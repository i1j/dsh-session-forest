/**
 * 分支摘要的生成，分两层：
 *
 *   1. 森林视角的分支摘要：树上每条分支各自一份，只看自己分叉点之后的轮次。
 *      存在 sidecar 的 `branches` 里，经 `/outlines` 的 `session.branchSummary` 给树用。
 *   2. 原生 session/title：本分支自己的摘要 + 下面各子分支的子树标题，自底向上归纳。
 *      叶子没有子分支，原生标题就直接用自身摘要。这一层才落回会话日志，给宿主侧栏 /
 *      窗口标题用。
 *
 * 点树根时，浏览器半只把「当前这棵树里的会话 id」送上来；这里判断哪条分支真的有对话节点
 * 变动（拿最近一轮的指纹），只重生成变动过的森林摘要，再按子树把原生标题重算一遍。
 *
 * 注意：正在跑的会话不改写。这里只生成标题、不读 dsh-claude 旁车，所以不碰 rewind.js
 * 那条「有轮次在跑就一个字节都不许读旁车」的规矩。
 */

import { randomUUID } from 'node:crypto'
import { atomicWrite, pluginFile, readJsonFile } from './paths.js'
import { outlineOf } from './outline.js'
import { inferParents } from './parent-infer.js'

/** 一次最多处理多少条分支；浏览器只送当前树，正常远小于这个数。 */
export const BRANCH_SUMMARY_LIMIT = 200
/** 标题最多多少 UTF-8 字节；DSH 原生标题上限是 80。 */
export const BRANCH_TITLE_MAX_BYTES = 80
/** 喂给模型的最近轮数。分支越长越只需要最近一段。 */
export const BRANCH_PROMPT_TURNS = 12
/** 单次模型调用的超时。命名是辅助请求，不该让用户等半分钟。 */
export const BRANCH_SUMMARY_TIMEOUT_MS = 30000
/** sidecar 版本；读不到 / 版本不对就当没有摘要（于是下一次会重生成）。 */
const STATE_VERSION = 2

/** 指纹文件位置。 */
export function branchSummariesPath() {
	return pluginFile('branch-summaries.json')
}

/**
 * 一条分支「对话节点有没有变动」的指纹。
 *
 * 只认自有轮次（继承段是父分支的），且用结束 seq / 提问 seq 一起算：
 * 新的一轮、答完一轮、撤回一轮都会让指纹变；只改标题不会。
 * @param turns - 大纲里的轮次
 * @returns 指纹；没有自有轮次时 undefined
 */
export function branchFingerprint(turns) {
	const own = (turns || []).filter((entry) => entry !== undefined && entry !== null && entry.inherited !== true && entry.rewound !== true)
	const last = own[own.length - 1]
	if (last === undefined) return undefined
	return [own.length, last.turn, last.seq, last.promptSeq, last.endSeq, last.time].map((value) => (value === undefined ? '' : String(value))).join(':')
}

/**
 * 把设置里的 provider/model 拆成路由。
 * 空串 = 不覆盖（沿用会话命名模型）；写坏 = undefined。
 * @param text - 设置值
 * @returns {provider, model} 或 undefined
 */
export function parseBranchModel(text) {
	const raw = typeof text === 'string' ? text.trim() : ''
	if (raw === '') return undefined
	const at = raw.indexOf('/')
	if (at <= 0 || at === raw.length - 1) return undefined
	const provider = raw.slice(0, at).trim()
	const model = raw.slice(at + 1).trim()
	if (provider === '' || model === '') return undefined
	return { provider, model }
}

/**
 * 设置里的模型写法是否合法。空串合法（= 不覆盖）。
 * @param text - 设置值
 * @returns 合不合法
 */
export function isBranchModelText(text) {
	return typeof text === 'string' && (text.trim() === '' || parseBranchModel(text) !== undefined)
}

/**
 * 取模型输出里的第一行，去掉常见的 Markdown / 引号包装，再按字节截断。
 * @param text - 模型原文
 * @returns 可以写进 session/title 的一行标题；空串表示模型没给东西
 */
export function cleanBranchTitle(text) {
	const line = String(text === undefined || text === null ? '' : text)
		.split(/\r?\n/u)
		.map((one) => one.trim())
		.find((one) => one !== '')
	if (line === undefined) return ''
	let title = line
		.replace(/^#{1,6}\s+/u, '')
		.replace(/^(?:标题|title|branch title)\s*[:：]\s*/iu, '')
		.replace(/^\*\*(.*?)\*\*$/u, '$1')
		.replace(/^__(.*?)__$/u, '$1')
		.replace(/^\x60(.*?)\x60$/u, '$1')
		.replace(/^["'\u201c\u201d\u2018\u2019]+|["'\u201c\u201d\u2018\u2019]+$/gu, '')
		.replace(/\s+/gu, ' ')
		.trim()
	if (title === '') return ''
	let bytes = 0
	let out = ''
	for (const char of title) {
		const size = Buffer.byteLength(char, 'utf8')
		if (bytes + size > BRANCH_TITLE_MAX_BYTES) break
		bytes += size
		out += char
	}
	return out.trimEnd()
}

/** 截一段给人看的文本，别把整个日志塞进提示词。 */
function clip(text, max = 500) {
	const one = String(text === undefined || text === null ? '' : text).replace(/\s+/gu, ' ').trim()
	return one.length <= max ? one : one.slice(0, max - 1) + '…'
}

/**
 * 拼分支摘要的提示词。只喂分支自己的轮次，所以兄弟分支不会互相污染。
 * @param turns - 大纲里的轮次
 * @returns 一段中文提示词
 */
export function branchSummaryPrompt(turns) {
	const own = (turns || []).filter((entry) => entry !== undefined && entry !== null && entry.inherited !== true && entry.rewound !== true && entry.promptSeq !== undefined)
	const recent = own.slice(-BRANCH_PROMPT_TURNS)
	const lines = recent.map((entry) => {
		const question = clip(entry.promptFull || entry.prompt || '')
		const answer = clip(entry.answer || entry.summary || '')
		return '#' + entry.turn + ' 提问：' + (question || '（无文字提问）') + (answer === '' ? '' : '\n   回答：' + answer)
	})
	return [
		'这是对话森林里的一条分支，下面只列它自己的轮次：',
		...lines,
		'',
		'请为这条分支起一个能区分于其他分支的简短名称，概括它实际在做什么。',
		'只返回名称本身，不要引号、Markdown、解释或编号。',
	].join('\n')
}

/** 分支摘要的系统提示。 */
export const BRANCH_SUMMARY_SYSTEM = [
	'Name one branch of a conversation forest from the supplied branch-local turns.',
	'Return only the name on one line, in plain text of the conversation language, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes.',
	'Be specific enough to tell this branch apart from its siblings; prefer about 2-8 words or at most 20 CJK characters.',
].join('\n')

/**
 * 拼原生 session/title 的归纳提示词。
 *
 * 森林视角的分支摘要各自独立；原生标题是另一层：它把本分支自己的摘要和
 * 下面各子分支的子树标题放在一起，归纳成这个会话在原生侧的名字。
 * @param own - 本分支自己的摘要（可为空）
 * @param childTitles - 直接子分支的子树标题
 * @returns 一段中文提示词
 */
export function branchRollupPrompt(own, childTitles) {
	const kids = (childTitles || []).filter((title) => typeof title === 'string' && title.trim() !== '')
	const lines = []
	if (typeof own === 'string' && own.trim() !== '') lines.push('本分支自身：' + own.trim())
	if (kids.length > 0) {
		lines.push('下属分支：')
		for (const title of kids) lines.push('- ' + title.trim())
	}
	return [
		'下面是一条对话及其下属分支的摘要：',
		...lines,
		'',
		'请为这条对话起一个简短标题，概括它和下属分支整体在做什么。',
		'只返回标题本身，不要引号、Markdown、解释或编号。',
	].join('\n')
}

/** 原生会话标题（子树归纳）的系统提示。 */
export const BRANCH_ROLLUP_SYSTEM = [
	'Name a conversation in a conversation forest from its own branch summary and the summaries of its child branches.',
	'Return only the title on one line, in plain text of the conversation language, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes.',
	'Prefer about 2-8 words or at most 20 CJK characters.',
].join('\n')

/**
 * 从会话日志里找命名模型：优先最近一次 session/title-llm-request 的路由，
 * 其次最近一次 request/header 的会话模型。前者才是「会话命名模型」。
 * @param outline - foldOutline / outlineOf 的结果
 * @returns {provider, model} 或 undefined
 */
export function namingRouteOf(outline) {
	if (outline === undefined || outline === null) return undefined
	return outline.titleRoute || outline.requestRoute
}

/**
 * 读摘要 sidecar。
 *
 * v1 只存了 `fingerprints`；升级时把旧指纹接过来，摘要留空，下一次点根节点会重生成。
 * v2 分开存两层：
 *   branches[id] = { fingerprint, summary }  森林视角：这条分支自己的摘要
 *   titles[id]   = { input, title }         原生视角：session/title 的子树归纳结果
 * 两层分开，改写原生标题不会反过来污染森林分支摘要。
 */
function readState(file) {
	const empty = { branches: {}, titles: {} }
	const raw = readJsonFile(file)
	if (raw === null || typeof raw !== 'object') return empty
	if (raw.version === 1 && raw.fingerprints !== null && typeof raw.fingerprints === 'object') {
		const branches = {}
		for (const [id, value] of Object.entries(raw.fingerprints)) {
			if (typeof id === 'string' && typeof value === 'string' && value !== '') branches[id] = { fingerprint: value, summary: '' }
		}
		return { branches, titles: {} }
	}
	if (raw.version !== STATE_VERSION) return empty
	const branches = {}
	if (raw.branches !== null && typeof raw.branches === 'object') {
		for (const [id, value] of Object.entries(raw.branches)) {
			if (typeof id !== 'string' || value === null || typeof value !== 'object') continue
			if (typeof value.fingerprint !== 'string' || typeof value.summary !== 'string') continue
			branches[id] = { fingerprint: value.fingerprint, summary: value.summary }
		}
	}
	const titles = {}
	if (raw.titles !== null && typeof raw.titles === 'object') {
		for (const [id, value] of Object.entries(raw.titles)) {
			if (typeof id !== 'string' || value === null || typeof value !== 'object') continue
			if (typeof value.input !== 'string' || typeof value.title !== 'string' || value.title === '') continue
			titles[id] = { input: value.input, title: value.title, written: value.written === true }
		}
	}
	return { branches, titles }
}

/** 写摘要 sidecar。 */
function writeState(file, state) {
	atomicWrite(file, JSON.stringify({ version: STATE_VERSION, branches: state.branches, titles: state.titles }, null, 2) + '\n')
}

/** 这条标题是不是已经成功写过（同一个 input / title）。 */
function titleWritten(state, id, input, title) {
	const saved = state.titles[id]
	return saved !== undefined && saved.written === true && saved.input === input && saved.title === title
}

/**
 * 森林视角的分支摘要，给 `/outlines` 贴到会话项上。
 * @param file - sidecar 路径；默认 branch-summaries.json
 * @returns {[id]: summary}
 */
export function readBranchSummaries(file = branchSummariesPath()) {
	const state = readState(file)
	const out = {}
	for (const [id, value] of Object.entries(state.branches)) {
		if (typeof value.summary === 'string' && value.summary !== '') out[id] = value.summary
	}
	return out
}

/** 一条会话的 live 对象；没有就是 undefined。 */
function liveSessionOf(ctx, id) {
	const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions
	return sessions && typeof sessions.get === 'function' ? sessions.get(id) : undefined
}

/**
 * 把标题写回会话日志。
 *
 * 活着的会话走 SessionFace.append（和宿主同一个写入口）；没在内存里的会话
 * 才拿 persistence 的 write handle 追加一条事件。两条路写出来的都是同一种
 * session/title 事件，宿主下次投影就能看到。
 * @param ctx - 插件 context
 * @param id - 会话 id
 * @param title - 新标题
 * @param messageSeqs - 这次摘要引用的用户消息 seq
 * @param route - 实际使用的模型路由
 */
export async function appendSessionTitle(ctx, id, title, messageSeqs, route) {
	const data = {
		title,
		messageSeqs: [...new Set(messageSeqs)],
		source: {
			kind: 'provider',
			provider: 'dsh-session-forest',
			...(route === undefined ? {} : { model: { provider: route.provider, model: route.model } }),
		},
	}
	const live = liveSessionOf(ctx, id)
	if (live !== undefined && typeof live.append === 'function') {
		live.append('session/title', data)
		return
	}
	if (ctx.sessionPersistence === undefined || typeof ctx.sessionPersistence.open !== 'function') throw new Error('会话既不在内存里，也没有持久化入口')
	const handle = await ctx.sessionPersistence.open(id, 'write')
	try {
		const read = await handle.read()
		const events = (read && read.events) || []
		const last = events[events.length - 1]
		await handle.append([{ type: 'session/title', seq: last === undefined ? 0 : last.seq + 1, time: Date.now(), data }])
		await handle.flush()
	} finally {
		await handle.close().catch(() => {})
	}
}

/**
 * 预热本地模型。
 *
 * llama.cpp 的 `--sleep-idle-seconds` 会在空闲后把模型进程停掉；补全一批工作区时，
 * 两次摘要之间要读大纲，空档可能超过这个时间。先发一个极小的请求把模型叫醒，
 * 后面真正的摘要调用就不用撞冷启动超时。
 * @param ctx - 插件 context
 * @param route - provider/model
 * @param options - {sessionId, signal, timeoutMs}
 * @returns 预热是否完成
 */
export async function warmBranchModel(ctx, route, options = {}) {
	const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
	if (llm === undefined || llm === null || typeof llm.stream !== 'function') throw new Error('宿主没有 llm 服务')
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(new Error('模型预热超时')), options.timeoutMs || 30000)
	const signal = options.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, options.signal])
	try {
		const stream = llm.stream({
			provider: route.provider,
			model: route.model,
			maxTokens: 8,
			system: 'Reply with OK.',
			sessionId: options.sessionId,
			purpose: 'session-title',
			signal,
			messages: [{
				id: randomUUID(),
				role: 'user',
				source: { kind: 'dsh-session-title-llm' },
				content: [{ type: 'text', text: 'warm' }],
			}],
		})
		for await (const chunk of stream) {
			if (chunk.type !== 'finish') continue
			if (chunk.reason !== undefined && chunk.reason.kind !== 'stop' && chunk.reason.kind !== 'length') {
				throw new Error('模型预热没有正常结束：' + String(chunk.reason.kind || 'unknown'))
			}
		}
		return true
	} finally {
		clearTimeout(timer)
	}
}

/**
 * 调模型生成一句分支标题。
 * @param ctx - 插件 context
 * @param route - provider/model
 * @param prompt - 用户提示
 * @param options - {sessionId, signal, timeoutMs}
 * @returns 清洗后的标题
 */
export async function generateBranchTitle(ctx, route, prompt, options = {}) {
	const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
	if (llm === undefined || llm === null || typeof llm.stream !== 'function') throw new Error('宿主没有 llm 服务')
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(new Error('分支摘要生成超时')), options.timeoutMs || BRANCH_SUMMARY_TIMEOUT_MS)
	const signal = options.signal === undefined ? controller.signal : AbortSignal.any([controller.signal, options.signal])
	try {
		const stream = llm.stream({
			provider: route.provider,
			model: route.model,
			maxTokens: 96,
			system: options.system || BRANCH_SUMMARY_SYSTEM,
			sessionId: options.sessionId,
			purpose: 'session-title',
			signal,
			messages: [{
				id: randomUUID(),
				role: 'user',
				source: { kind: 'dsh-session-title-llm' },
				content: [{ type: 'text', text: prompt }],
			}],
		})
		let text = ''
		let finish
		for await (const chunk of stream) {
			if (chunk.type === 'text-delta') text += chunk.text
			else if (chunk.type === 'finish') finish = chunk.reason
		}
		if (finish === undefined) throw new Error('模型没有返回结束原因')
		if (finish.kind !== 'stop') {
			const why = finish.kind === 'error' || finish.kind === 'aborted' ? (finish.failure && finish.failure.message) || finish.kind : finish.kind
			throw new Error('模型调用没有正常结束：' + why)
		}
		const title = cleanBranchTitle(text)
		if (title === '') throw new Error('模型没有给出可用标题')
		return title
	} finally {
		clearTimeout(timer)
	}
}

/** 整批生成的生成在途表。同一次点树根（同一批 id / 模型 / sidecar）共用一份，不重复打模型。 */
const inflight = new Map()

/** 这条分支自己的用户提问 seq；原生标题事件必须引用它们（至少一条）。 */
function promptSeqsOf(outline) {
	return (outline.turns || [])
		.filter((entry) => entry !== undefined && entry.inherited !== true && entry.rewound !== true && Number.isFinite(entry.promptSeq))
		.map((entry) => entry.promptSeq)
}

/**
 * 为一批分支按需重生成两层名字：
 *   - 森林视角的分支摘要：每条分支各自一份，存 sidecar，不碰原生标题；
 *   - 原生 session/title：本分支自身摘要 + 下面各子分支的子树标题，归纳而成。
 *
 * 点树根时浏览器只送当前树的会话 id；这里按父子关系自底向上算，子分支换了名，
 * 父分支的原生标题会跟着重算。叶子没有子分支，原生标题就等于它自己的分支摘要。
 *
 * @param ctx - 插件 context（要 sessionPersistence / llm / sessions）
 * @param options - {sessions, model, statePath, timeoutMs, warm, maxFailures}
 * @returns {updated, unchanged, skipped, failed, aborted?}，每项带 id
 */
export async function summarizeBranches(ctx, options = {}) {
	const ids = [...new Set((Array.isArray(options.sessions) ? options.sessions : []).filter((id) => typeof id === 'string' && id !== ''))].slice(0, BRANCH_SUMMARY_LIMIT)
	const key = ids.join(',') + '|' + (typeof options.model === 'string' ? options.model : '') + '|' + String(options.statePath || '') + '|' + (options.warm === true ? 'warm' : '') + '|max=' + String(options.maxFailures || 0)
	let task = inflight.get(key)
	if (task === undefined) {
		task = summarizeBatch(ctx, options, ids).finally(() => inflight.delete(key))
		inflight.set(key, task)
	}
	return task
}

/** 真正干活的那一批。 */
async function summarizeBatch(ctx, options, ids) {
	const statePath = options.statePath || branchSummariesPath()
	const state = readState(statePath)
	const override = parseBranchModel(options.model)
	const snapshots = await ctx.sessionPersistence.list()
	const byId = new Map(snapshots.map((snapshot) => [snapshot.header && snapshot.header.id, snapshot]))
	const updated = []
	const unchanged = []
	const skipped = []
	const failed = []
	const updatedIds = new Set()
	const failedIds = new Set()
	let stateDirty = false
	const markUpdated = (item) => {
		if (updatedIds.has(item.id)) return
		updatedIds.add(item.id)
		updated.push(item)
	}
	const markFailed = (id, reason) => {
		if (failedIds.has(id)) return
		failedIds.add(id)
		failed.push({ id, reason })
	}

	// 先把这批会话的日志读成大纲。父子关系以 header 的血缘为准，缺父边的（宿主 0.2.2
	// 起的普通 fork）按继承前缀认回来，和 /outlines 画树用的是同一套判据。
	const entries = new Map()
	for (const id of ids) {
		const snapshot = byId.get(id)
		if (snapshot === undefined || snapshot.header === undefined) {
			skipped.push({ id, reason: '找不到这条会话' })
			continue
		}
		try {
			const outline = await outlineOf(ctx, snapshot)
			entries.set(id, {
				id,
				snapshot,
				outline,
				fingerprint: branchFingerprint(outline.turns),
				ownSeqs: promptSeqsOf(outline),
			})
		} catch (error) {
			markFailed(id, String((error && error.message) || error))
		}
	}
	const known = new Set(entries.keys())

	// 宿主的 header 里没有父边的分支（0.2.2 起的普通 fork），按继承前缀认父。
	// 不认的话这些分支的子树标题永远不并进父树 —— 每棵 fork 都成一片孤立的叶子。
	const inferred = new Map(inferParents(
		[...entries.values()].map((entry) => ({
			id: entry.id,
			createdAt: entry.snapshot.header.createdAt,
			isSeeded: entry.snapshot.header.isSeeded === true,
			parentId: entry.snapshot.header.parentSession,
		})),
		new Map([...entries.values()].map((entry) => [entry.id, entry.outline])),
	).map((one) => [one.id, one.parentId]))

	// 本地 llama.cpp 会在 `--sleep-idle-seconds` 后停掉模型进程；补全一批工作区时，
	// 两次摘要之间读大纲的空档可能超过它，下一次就撞冷启动。先按实际路由预热一遍。
	if (options.warm === true) {
		const routes = new Map()
		for (const id of ids) {
			const entry = entries.get(id)
			if (entry === undefined) continue
			const route = override || namingRouteOf(entry.outline)
			if (route === undefined) continue
			const key = route.provider + '/' + route.model
			if (!routes.has(key)) routes.set(key, { route, sessionId: id })
		}
		for (const { route, sessionId } of routes.values()) {
			try {
				await warmBranchModel(ctx, route, { sessionId, timeoutMs: options.warmTimeoutMs })
			} catch (error) {
				ctx.logger?.warn?.('dsh-session-forest: 模型预热失败（继续尝试生成）：' + String((error && error.message) || error))
			}
		}
	}

	// 第一层：森林视角的分支摘要。每条分支只吃自己的轮次，兄弟分支互不污染。
	// 指纹只算这条分支自己的轮次，所以子分支新增节点不会向祖先递归重写森林摘要。
	const branchStatus = new Map()
	const maxFailures = Number.isFinite(options.maxFailures) ? Math.max(0, Math.trunc(options.maxFailures)) : 0
	let consecutiveFailures = 0
	let aborted = false
	for (let index = 0; index < ids.length; index += 1) {
		const id = ids[index]
		const entry = entries.get(id)
		if (entry === undefined) continue
		if (entry.fingerprint === undefined) {
			// 撤回 / 重开后可能连自有轮次都不剩了，旧摘要不能继续冒充这条分支。
			if (state.branches[id] !== undefined) {
				delete state.branches[id]
				stateDirty = true
			}
			branchStatus.set(id, { status: 'skipped', reason: '这条分支还没有自己的对话节点' })
			consecutiveFailures = 0
			continue
		}
		const saved = state.branches[id]
		if (saved !== undefined && saved.fingerprint === entry.fingerprint && saved.summary !== '') {
			branchStatus.set(id, { status: 'unchanged', summary: saved.summary })
			consecutiveFailures = 0
			continue
		}
		const route = override || namingRouteOf(entry.outline)
		if (route === undefined) {
			branchStatus.set(id, { status: 'skipped', reason: '找不到会话命名模型；可以在设置里指定本地模型' })
			consecutiveFailures = 0
			continue
		}
		const prompt = branchSummaryPrompt(entry.outline.turns)
		if (!prompt.includes('提问：')) {
			branchStatus.set(id, { status: 'skipped', reason: '这条分支还没有可摘要的提问' })
			consecutiveFailures = 0
			continue
		}
		try {
			const summary = await generateBranchTitle(ctx, route, prompt, { sessionId: id, timeoutMs: options.timeoutMs })
			state.branches[id] = { fingerprint: entry.fingerprint, summary }
			stateDirty = true
			branchStatus.set(id, { status: 'updated', summary, route })
			consecutiveFailures = 0
		} catch (error) {
			const reason = String((error && error.message) || error)
			branchStatus.set(id, { status: 'failed', reason })
			markFailed(id, reason)
			consecutiveFailures += 1
			// 模型挂了时别让 200 条分支各等 30 秒；连续失败到阈值就提前收尾。
			if (maxFailures > 0 && consecutiveFailures >= maxFailures) {
				aborted = true
				for (const rest of ids.slice(index + 1)) {
					branchStatus.set(rest, { status: 'skipped', reason: '模型连续失败，本批提前停止' })
					skipped.push({ id: rest, reason: '模型连续失败，本批提前停止' })
				}
				break
			}
		}
	}

	// 连续失败提前收尾：只保留已经生成好的森林摘要，不再逐条试原生标题。
	// 剩下的分支留在 sidecar 外面，下次点补全会按指纹继续。
	if (aborted) {
		for (const id of ids) {
			const forest = branchStatus.get(id)
			if (forest !== undefined && forest.status === 'updated') updated.push({ id, title: '', summary: forest.summary, route: forest.route })
		}
		if (stateDirty) {
			try {
				writeState(statePath, state)
			} catch (error) {
				ctx.logger?.warn?.('dsh-session-forest: 分支摘要没写成（不影响本次标题）：' + String(error && error.message ? error.message : error))
			}
		}
		return { updated, unchanged, skipped, failed, aborted: true, reason: '模型连续失败' }
	}

	// 第二层：原生 session/title。自底向上归纳：本分支摘要 + 直接子分支的子树标题。
	const childrenOf = new Map()
	for (const id of known) {
		const parentId = inferred.has(id) ? inferred.get(id) : entries.get(id).snapshot.header.parentSession
		if (typeof parentId !== 'string' || parentId === '' || parentId === id || !known.has(parentId)) continue
		const list = childrenOf.get(parentId) || []
		list.push(id)
		childrenOf.set(parentId, list)
	}
	const resolved = new Map()
	const resolving = new Set()
	const resolve = async (id) => {
		if (resolved.has(id)) return resolved.get(id)
		if (resolving.has(id)) return undefined
		const entry = entries.get(id)
		if (entry === undefined) return undefined
		resolving.add(id)
		const kids = []
		for (const childId of childrenOf.get(id) || []) {
			const child = await resolve(childId)
			if (child !== undefined && child.title !== '') kids.push(child)
		}
		const own = state.branches[id] === undefined ? '' : state.branches[id].summary
		const route = override || namingRouteOf(entry.outline)
		let input = ''
		let title = ''
		if (kids.length === 0) {
			// 叶子：原生标题就是自己的分支摘要。
			input = 'leaf|' + own
			title = own
			const cached = state.titles[id]
			if (cached === undefined || cached.input !== input || cached.title !== title) {
				state.titles[id] = { input, title, written: false }
				stateDirty = true
			}
		} else {
			// 原生标题只认输入：自身摘要 + 直接子分支的子树标题。输入没变就复用缓存，
			// 不因为当前原生标题看起来不一样而重写（那可能是用户手动改的名）。
			input = 'rollup|' + own + '|' + kids.map((child) => child.id + ':' + child.title).join('|')
			const cached = state.titles[id]
			if (cached !== undefined && cached.input === input && cached.title !== '') {
				title = cached.title
			} else if (route === undefined) {
				title = cached === undefined ? own : cached.title
			} else if (entry.ownSeqs.length === 0) {
				// provider 标题必须至少引用一条本会话的用户消息；空壳会话写不了，保留旧名字。
				title = cached === undefined ? own : cached.title
			} else {
				try {
					title = await generateBranchTitle(ctx, route, branchRollupPrompt(own, kids.map((child) => child.title)), {
						sessionId: id,
						timeoutMs: options.timeoutMs,
						system: BRANCH_ROLLUP_SYSTEM,
					})
					state.titles[id] = { input, title, written: false }
					stateDirty = true
				} catch (error) {
					markFailed(id, String((error && error.message) || error))
					title = cached === undefined ? own : cached.title
				}
			}
		}
		const result = title === '' ? undefined : { id, title, input, route, own, kids, fingerprint: entry.fingerprint }
		resolved.set(id, result)
		resolving.delete(id)
		return result
	}

	// 写原生标题。只有内容真的变了才追加 session/title；叶子之外还要有本会话的提问 seq。
	for (const id of ids) {
		const entry = entries.get(id)
		if (entry === undefined) continue
		const result = await resolve(id)
		const forest = branchStatus.get(id)
		if (result === undefined) {
			if (forest === undefined) skipped.push({ id, reason: '这条分支还没有可用的摘要' })
			else if (forest.status === 'skipped') skipped.push({ id, reason: forest.reason })
			continue
		}
		let wrote = false
		const already = titleWritten(state, id, result.input, result.title)
		if (entry.outline.title === result.title) {
			// 宿主已经投影出这个名字（可能上一轮写成功后才刷到），把缓存标成已写。
			const cached = state.titles[id]
			if (cached !== undefined && cached.written !== true) {
				cached.written = true
				stateDirty = true
			}
		} else if (!already) {
			if (entry.ownSeqs.length === 0) {
				skipped.push({ id, reason: '这条分支没有自己的用户提问，写不了 provider 标题' })
			} else {
				try {
					await appendSessionTitle(ctx, id, result.title, entry.ownSeqs, result.route)
					wrote = true
					state.titles[id] = { input: result.input, title: result.title, written: true }
					stateDirty = true
				} catch (error) {
					markFailed(id, String((error && error.message) || error))
				}
			}
		}
		if (wrote || (forest !== undefined && forest.status === 'updated')) {
			markUpdated({ id, title: result.title, summary: forest === undefined ? '' : forest.summary, route: result.route })
		} else {
			unchanged.push({ id, title: result.title, summary: forest === undefined ? '' : forest.summary })
		}
	}

	// 清理已经删掉的会话，别让 sidecar 只增不减。
	const allIds = new Set(snapshots.map((snapshot) => snapshot.header && snapshot.header.id))
	for (const id of Object.keys(state.branches)) {
		if (allIds.has(id)) continue
		delete state.branches[id]
		stateDirty = true
	}
	for (const id of Object.keys(state.titles)) {
		if (allIds.has(id)) continue
		delete state.titles[id]
		stateDirty = true
	}
	if (stateDirty) {
		try {
			writeState(statePath, state)
		} catch (error) {
			ctx.logger?.warn?.('dsh-session-forest: 分支摘要没写成（不影响本次标题）：' + String(error && error.message ? error.message : error))
		}
	}
	return { updated, unchanged, skipped, failed }
}
