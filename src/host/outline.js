/**
 * 把一个分支的事件折成轮次大纲。**全部的日志格式知识都在这个文件里。**
 *
 * 宿主对 seeded 会话不给投影，而 fork 出来的会话正是"分支"，只能自己折。
 *
 * 【surface replace 有三种含义，别都当成"撤回"】
 *   · **用户撤回**（dsh-rewind-plugin / dsh-retrace）：一次 `{op:'replace'}` 把一段
 *     surface 节点遮掉，提问行不在对话里了。
 *   · **模型侧压缩**：原生 compaction 的 `compact-checkpoint`、CA-slim 的 L2 轮摘要
 *     同样会遮掉整轮（含提问行）。但人类 transcript 仍按 append 事件显示这些轮 ——
 *     它们只是"模型记的是摘要"，不是"用户撤回了"。
 *   · **CA-slim L1 操作折叠**：只遮工具块，不遮提问行；用来显示轮内折叠次数。
 *   这三类都从 surface 折出来，但最终落到不同的字段，见 `surfaceReplacements` 和
 *   `foldOutline` 末尾。旁车 `ranges` 那条仍只在 rewind.js 里盖 `rewound`。
 */

/** 提问预览截断长度。宿主 turnOutline 也是这个量级，保持一致。 */
export const PREVIEW_MAX = 64

/**
 * 用户提问的首句，超长再按 PREVIEW_MAX 截断。
 * 默认摘要来源就是它；不依赖 CA / 任何外部插件。
 * @param text - 原始提问
 * @param max - 最大字数
 * @returns 首句（压缩空白后）
 */
export function firstSentence(text, max = PREVIEW_MAX) {
	const normalized = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
	if (normalized === '') return ''
	const stop = normalized.search(/[。！？!?；;]/)
	return (stop >= 0 ? normalized.slice(0, stop) : normalized).slice(0, max)
}

/** 局部细节卡用的提问上限。 */
/**
 * 取一条消息的首段纯文本。
 * @param data - user/message 或 assistant/message 的 data
 * @returns 文本，没有就空串
 */
export function textOf(data) {
	const content = data && (data.content || (data.message && data.message.content))
	if (!Array.isArray(content)) return ''
	for (const part of content) {
		if (part && part.type === 'text' && typeof part.text === 'string' && part.text.length > 0) return part.text
	}
	return ''
}

/**
 * 是不是真人发的那条。每轮有两条 user/message：用户打的字，和宿主注入的
 * runtime-context 快照；后者 `source.kind` 不是 'user'。
 * @param data - user/message 的 data
 * @returns 是否为真人输入
 */
export function isHumanPrompt(data) {
	return !!(data && data.source && data.source.kind === 'user')
}

/**
 * 折宿主的 surface，并记下"每个被遮节点是谁遮的"。
 *
 * 宿主的规则（dsh-session/surface）：带 `surfaceOp:'append'` 的事件接在 surface 尾部；
 * `{op:'replace', startSeq, endSeq}` 把 surface 里从 startSeq 到 endSeq（含）那一段节点
 * 换成这一条自己。模型看到的历史就是折完之后的节点序列 —— 被遮掉的节点，模型不记得。
 *
 * 只记**直接遮掉它的那一条**。压缩会套压缩：L2 摘要后来又被更大的 L2 或原生 compaction
 * 遮掉，提问行的直接来源不变，但最终来源要顺着链往上找（见 `latestReplacementOf`）。
 *
 * ⚠️ 这是宿主 `foldSurface` 的**宽容版**，不 import 它：官方那份对任何不一致都 throw
 *    （seq 不连续、replace 指到不存在的节点……），而我们折的是从盘上读回来的整份日志，
 *    一条坏事件不该让整棵树消失。这里遇到认不得的 replace 就当它没发生。
 *    宿主每次刷新系统提示也是一次 replace（换 surface 第 0 个节点），遮掉的是
 *    system/message，不会命中任何一轮的提问行 —— 所以不用特意排除。
 *
 * 小例子（seq → 事件）：
 *   5 user(append)  6 assistant(append)  9 user(append)  10 assistant(append)
 *   12 user(plugin 标记, replace 9..10)
 *   折：[5,6] → [5,6,9,10] → replace 找到 9、10 在位置 2..3 → 遮掉 {9,10}，surface 变 [5,6,12]
 * @param events - 该会话的全部事件
 * @returns `{shadowed, originOf, eventOf}`；originOf 是 seq → 替换事件 seq，eventOf 是替换事件 seq → 事件
 */
export function surfaceReplacements(events) {
	const nodes = []
	const shadowed = new Set()
	const originOf = new Map()
	const eventOf = new Map()
	for (const event of events) {
		const op = event && event.surfaceOp
		if (op === undefined || op === null || typeof event.seq !== 'number') continue
		if (op === 'append') {
			nodes.push(event.seq)
			continue
		}
		if (typeof op !== 'object' || op.op !== 'replace') continue
		const startIdx = nodes.indexOf(op.startSeq)
		const endIdx = nodes.indexOf(op.endSeq)
		if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) continue // 认不得就当没发生
		eventOf.set(event.seq, event)
		for (const seq of nodes.slice(startIdx, endIdx + 1)) {
			shadowed.add(seq)
			originOf.set(seq, event.seq)
		}
		nodes.splice(startIdx, endIdx - startIdx + 1, event.seq)
	}
	return { shadowed, originOf, eventOf }
}

/**
 * 向后兼容的窄口径：只问"哪些 seq 被遮了"。
 * @param events - 该会话的全部事件
 * @returns 被遮掉的 seq 集合
 */
export function shadowedSeqs(events) {
	return surfaceReplacements(events).shadowed
}

/**
 * 顺着替换链找到最终遮掉这个 seq 的那条事件。
 *
 * 小例子：提问 100 先被 L2 摘要 500 遮掉，500 后来又被原生压缩 900 遮掉 ——
 * 最终来源是 900（原生压缩），不是 500。只看直接来源会把"已经升级成压缩"的轮
 * 还画成 CA 折叠。
 * @param seq - 原始节点 seq
 * @param surface - `surfaceReplacements` 的结果
 * @returns 最终替换事件，或 undefined
 */
export function latestReplacementOf(seq, surface) {
	if (surface === undefined || seq === undefined) return undefined
	let at = surface.originOf.get(seq)
	const seen = new Set()
	let event
	while (at !== undefined && !seen.has(at)) {
		seen.add(at)
		event = surface.eventOf.get(at)
		at = surface.originOf.get(at)
	}
	return event
}

/**
 * 扁平化 sourceEventSeqs —— L2 的批次里会混进 `[652,654]` 这种子数组。
 * @param value - sourceEventSeqs
 * @returns 整数 seq 数组
 */
export function flattenSeqs(value) {
	const out = []
	const visit = (item) => {
		if (Array.isArray(item)) {
			for (const one of item) visit(one)
		} else if (Number.isInteger(item)) out.push(item)
	}
	if (Array.isArray(value)) for (const one of value) visit(one)
	return out
}

/**
 * 一次 replace 是哪种压缩。认不出来就是普通 replace（撤回 / 其它插件记号）。
 * @param event - 替换事件
 * @returns 'fold-l2' | 'fold-l1' | 'compact' | undefined
 */
export function compressionKindOf(event) {
	const data = event && event.data
	const source = data && data.source
	if (source && source.kind === 'compact-checkpoint') return 'compact'
	// 自选接口：任何 provider 只要在 surface replace 的 source 上标了 fold=l1/l2，
	// 就按模型侧折叠处理。CA-slim 只是其中一种，不再写死 source.kind === 'ca-op-slim'。
	if (source && typeof source.fold === 'string') {
		const fold = source.fold.toLowerCase()
		if (fold === 'l2') return 'fold-l2'
		if (fold === 'l1') return 'fold-l1'
	}
	// 摘要事件的 source 标记是后来才稳定下来的。老日志 / 手写事件可能没有 fold 字段，
	// 但摘要头是稳定的；人类提问以 '[' 开头也几乎不可能，且真人 source.kind=user 会先被排除。
	if (event && event.type === 'user/message' && data && !isHumanPrompt(data)) {
		const text = textOf(data)
		if (/^\[轮摘要/.test(text)) return 'fold-l2'
		if (/^\[(操作块摘要|遮蔽批)/.test(text)) return 'fold-l1'
	}
	return undefined
}

/**
 * 从 L2 摘要里取它覆盖的轮次区间。优先用 source 上的 turnFrom/turnTo，
 * 老日志退回摘要头 `[轮摘要 turn a–b]`。
 * @param event - L2 替换事件
 * @returns `{from,to}`；认不出来时 from/to 都是 undefined
 */
export function foldedTurnRangeOf(event) {
	const source = event && event.data && event.data.source
	const from = Number.isInteger(source && source.turnFrom) ? source.turnFrom : undefined
	const to = Number.isInteger(source && source.turnTo) ? source.turnTo : from
	if (from !== undefined) return { from, to }
	const matched = /^\[轮摘要\s+turn\s+(\d+)(?:\s*[–-]\s*(\d+))?/.exec(textOf(event && event.data))
	if (matched === null) return { from: undefined, to: undefined }
	const first = Number.parseInt(matched[1], 10)
	const last = matched[2] === undefined ? first : Number.parseInt(matched[2], 10)
	return { from: first, to: last }
}

/**
 * 岔路点在父分支的第几轮 —— **按这条分支自己的眼光算**。
 *
 * 原来的算法是"继承前缀里最后一轮"。可分支可以撤回它继承来的轮：从父分支第 3 轮岔出来，
 * 然后把 3 撤掉、重发一句 —— 这时它的对话是 1-2-4，岔路点是 2，不是 3。
 * 还按 3 算的话，新发的 4 就挂在一个在这条分支里已经不存在的节点底下：
 * 用户 报的"1-2-3-4，可 3 已经被删了"就是这么画出来的。盘上带撤回记录的分支，
 * 两条都是撤到了继承段里。
 *
 * 全撤光了就 undefined：成图那边找不到挂载点会退到父分支自己的挂载点，
 * 也就是"从头再来"。
 * @param turns - 已经盖过撤回戳的轮次（含继承的）
 * @returns 最后一个在本分支里还活着的继承轮，或 undefined
 */
/**
 * 从 L2 批次摘要里取某一轮自己的那段。找不到精确段就退回整段。
 * @param text - 替换事件的纯文本
 * @param turn - 当前轮
 * @returns 该轮摘要段
 */
export function summaryForTurn(text, turn) {
	const source = typeof text === 'string' ? text : ''
	if (source === '' || !Number.isInteger(turn)) return source.trim()
	const header = /\[轮摘要\s+turn\s+(\d+)(?:\s*[–-]\s*(\d+))?/g
	const marks = []
	let matched
	while ((matched = header.exec(source)) !== null) {
		const close = source.indexOf(']', header.lastIndex)
		if (close === -1) break
		marks.push({
			start: matched.index,
			end: close + 1,
			from: Number.parseInt(matched[1], 10),
			to: matched[2] === undefined ? undefined : Number.parseInt(matched[2], 10),
		})
		header.lastIndex = close + 1
	}
	const exact = marks.find((one) => one.to === undefined && one.from === turn)
		|| marks.find((one) => one.to === turn && one.from === turn)
	if (exact === undefined) return source.trim()
	const next = marks.find((one) => one.start > exact.start)
	const body = source.slice(exact.end, next === undefined ? source.length : next.start).trim()
	return body === '' ? source.trim() : body
}

export function effectiveForkTurn(turns) {
	let at
	for (const entry of turns || []) {
		if (entry.inherited === true && entry.rewound !== true) at = entry.turn
	}
	return at
}

/**
 * 把一个分支的事件折成大纲。这是全部的日志格式知识所在。
 * @param events - 该会话的全部事件
 * @returns {turns, title, model, forkTurn}
 */
export function foldOutline(events) {
	const turns = []
	const seqTurn = new Map() // seq → 当时那一轮，给 L1 的 sourceEventSeqs 归轮用
	const topicMarkers = [] // CA-slim 的话题切换记号；事件顺序可能早于 turn/start，先攒着
	let current
	let title
	let model
	let titleRoute // 最近一次会话命名模型（session/title-llm-request 的路由）
	let requestRoute // 最近一次主请求的模型；没有命名请求时兜底
	let seedSeq // fork 继承前缀的终点
	// 整份日志的 (type, time) 列，给 parent-infer.js 认父用：fork 把父的前 N 条原样抄过来
	// （time 不改），逐条比这一列就能对上父。seq 必须连续（等于下标），否则列会错位 ——
	// 那种情况认不出父就算了，别拿错位的列去比出个假父来。
	const stamps = { times: [], types: [], dense: true }

	for (const event of events) {
		if (stamps.dense) {
			if (event.seq === stamps.times.length) {
				stamps.times.push(event.time)
				stamps.types.push(event.type)
			} else stamps.dense = false
		}
		const data = event.data || {}
		switch (event.type) {
			case 'turn/start':
				current = { turn: data.turn, seq: event.seq, time: event.time, prompt: '', compact: false, done: false }
				turns.push(current)
				break
			case 'turn/end':
				if (current !== undefined) {
					current.endSeq = event.seq
					// ⚠️ 只有 `completed` 才算"这一轮答完了"。中止（aborted）/ 出错（error）/
					//    被打断（interrupted）都是半截。**别退化成"有 turn/end 就算答完"**——
					//    盘上 34 条 aborted 也都老老实实带着 turn/end。
					//    半截和答完的差别只在撤回时才看得出来，见 rewind.js。
					current.done = (data.reason || {}).kind === 'completed'
					// 0.2 宿主 fork 切在一轮中间时会补一条 `{kind:'forked'}` 的合成 turn/end
					// （dsh-session 的 openTurnClosers）。留着这个字段，下面好认出空壳轮。
					current.endReason = (data.reason || {}).kind
				}
				break
			case 'session/end-seed':
				// resume 留下的是 `{}`，**只有 fork 留下的带 `inherited: true`**
				if (data.inherited === true) seedSeq = event.seq
				break
			case 'assistant/message':
				// 局部细节卡要显示 agent 回答的首段。这里只留一段预览，不把全文塞进 /outlines。
				if (current !== undefined && current.answer === undefined) {
					const answer = textOf(data).replace(/\s+/g, ' ').trim()
					if (answer !== '') current.answer = answer
				}
				break
			case 'user/message':
				// 只认每轮第一条真人消息
				if (current !== undefined && current.prompt === '' && isHumanPrompt(data)) {
					// 撤回区间记的是**界面行**的 seq，而行就是这条真人消息。判"这一轮撤回没"
					// 要的正是它，不是 turn/start 的 seq —— turn/start 落在区间起点之前。
					current.promptSeq = event.seq
					const prompt = textOf(data).replace(/\s+/g, ' ').trim()
					current.prompt = firstSentence(prompt)
					current.promptFull = prompt
					// 桥接类 provider 的压缩兼容：走 dsh-claude 时 `/compact` 不会被 dsh 的
					// 命令分发拦下，而是当普通提示词发给外部引擎，压缩全程在引擎内部
					// 完成，dsh 的日志里一条 compaction/* 都没有（盘上 64 个会话实测为 0）。
					// 只能从提示词认。原生 provider 走下面 compaction/end 那条，两者不冲突。
					if (/^\/compact\b/.test(current.prompt)) current.compact = true
				}
				break
			case 'compaction/end':
				{
					// ⚠️ 压缩失败也会发 end，只是带上 `error`（宿主校验器原话：
					//    成功的 compaction/end 必须配一条 compaction/summary）。
					//    不看 error 的话，压缩失败的那一轮也会被画成菱形 —— 明明什么都没压掉。
					if (data.error !== undefined) break
					const at = typeof data.turn === 'number' ? turns.find((item) => item.turn === data.turn) : current
					if (at !== undefined) at.compact = true
				}
				break
			case 'plugin:ca-op-slim/topic':
				// CA-slim 的 reality-topic 在切换时落一条 plugin record。它不是 surface 事件，
				// 模型看不到；chat-tree 只拿它画“折痕”分隔，不把它当一轮。
				topicMarkers.push({ data, seq: event.seq })
				break
			case 'session/title':
				if (typeof data.title === 'string') title = data.title
				break
			case 'session/title-llm-request':
				// 会话命名模型实际发出的那次辅助请求。下一次再生成分支摘要时沿用它。
				if (data.route !== undefined && data.route !== null && typeof data.route.provider === 'string' && typeof data.route.model === 'string') {
					titleRoute = { provider: data.route.provider, model: data.route.model }
				}
				break
			case 'request/header':
				{
					const config = data.header !== undefined && data.header !== null ? data.header.config : undefined
					if (config !== undefined && config !== null && typeof config.provider === 'string' && typeof config.model === 'string') {
						requestRoute = { provider: config.provider, model: config.model }
					}
				}
				break
			case 'model/selection':
				if (typeof data.model === 'string') {
					model = data.reasoningEffort ? `${data.model}·${data.reasoningEffort}` : data.model
				}
				break
			default:
				break
		}
		if (current !== undefined && typeof event.seq === 'number') seqTurn.set(event.seq, current.turn)
	}

	// 空壳轮不算轮：dsh 0.2 的 fork 把 `atSeq` 当**精确的包含式切点**（0.1.5 是"切到这一轮的
	// turn/end"）。切点落在 turn/start 和提问之间时，新分支抄到的只有一条 turn/start，
	// 宿主再补一条 `{kind:'forked'}` 的 turn/end 把它合上 —— 这一轮在新分支里**什么都没有**：
	// 没有提问、没有回答、模型也不记得它。本插件 0.2.1 以前传的正是 turn/start 的 seq，
	// 盘上所有在桌面版开出来的分支头上都顶着这么一个空壳（用户 报的"分叉就失忆"的另一半：
	// 树上接在第 N 轮下面，模型实际只记得到 N-1）。
	// 剔掉它，岔路点才落在模型真正记得的那一轮上；graft 那边（adopt.js 的 forkTurnOf）
	// 看的是原始事件，合成的 turn/end 不在继承段里，算出来天然就是 N-1，两边一致。
	// ⚠️ 只剔"forked 且没有提问"的：切在提问之后的半截轮（有提问、没答完）是真的走过一步，留着。
	const kept = turns.filter((entry) => !(entry.endReason === 'forked' && entry.promptSeq === undefined))
	turns.length = 0
	turns.push(...kept)

	// 标出哪些轮是从父分支抄来的 —— 树上只画自己的那部分，
	// 否则父子两条链都把继承段画一遍，看着像"直线中间拐个弯"而不是分叉。
	//
	// ⚠️ 这里的 forkTurn 是**继承前缀的最后一轮**，是"日志说的"岔路点。
	//    真正拿去成图的岔路点要等旁车 ranges 也盖完戳之后再算（effectiveForkTurn），
	//    在 collect.js。这一个留着给 outlineOf 判"半成品"用。
	let forkTurn
	for (const entry of turns) {
		entry.inherited = seedSeq !== undefined && entry.seq < seedSeq
		if (entry.inherited) forkTurn = entry.turn
	}

	// surface replace 分三类，不能都盖成 `rewound`：
	//   · CA L2 / 原生压缩 → 模型侧折叠，人类 transcript 还在，树要保持当前路径；
	//   · CA L1 → 只折工具块，记次数，不改轮的状态；
	//   · 其它（dsh-rewind-plugin 等）→ 真正的撤回。
	// 只认提问行：回答被单独换掉（重新生成）的轮，问题还在，不算撤回 / 折叠。
	const surface = surfaceReplacements(events)
	for (const entry of turns) {
		if (entry.promptSeq === undefined) continue
		const replacement = latestReplacementOf(entry.promptSeq, surface)
		if (replacement === undefined) continue
		const kind = compressionKindOf(replacement)
		if (kind === 'fold-l2') {
			const range = foldedTurnRangeOf(replacement)
			entry.folded = { level: 'l2', atSeq: replacement.seq, from: range.from, to: range.to }
			const summary = textOf(replacement.data).replace(/\s+/g, ' ').trim()
			if (summary !== '') entry.summary = summaryForTurn(summary, entry.turn).slice(0, 2000)
		} else if (kind === 'fold-l1') {
			entry.folded = { level: 'l1', atSeq: replacement.seq }
		} else if (kind === 'compact') {
			const compactionId = replacement.data && replacement.data.source && replacement.data.source.compactionId
			entry.compacted = { atSeq: replacement.seq, ...(typeof compactionId === 'string' && compactionId !== '' ? { compactionId } : {}) }
		} else {
			entry.rewound = true
		}
	}

	// L1 只遮工具块，不遮提问行；按 sourceEventSeqs 归轮，给卡片显示"L1×N"。
	for (const event of surface.eventOf.values()) {
		if (compressionKindOf(event) !== 'fold-l1') continue
		let turn
		for (const seq of flattenSeqs(event.sourceEventSeqs)) {
			const hit = seqTurn.get(seq)
			if (hit !== undefined) {
				turn = hit
				break
			}
		}
		if (turn === undefined) {
			const matched = /turn\s+(\d+)/.exec(textOf(event.data))
			if (matched !== null) turn = Number.parseInt(matched[1], 10)
		}
		const entry = turns.find((item) => item.turn === turn)
		if (entry !== undefined) entry.l1Folds = (entry.l1Folds || 0) + 1
	}

	// 话题切换：边界挂在“切换后的第一轮”上，不是单独画一个节点。
	for (const marker of topicMarkers) {
		const data = marker.data || {}
		const turn = Number.isInteger(data.turn) ? data.turn : undefined
		const entry = turns.find((item) => item.turn === turn)
		if (entry === undefined || !Number.isInteger(data.topicId)) continue
		entry.topicStart = {
			id: data.topicId,
			from: Number.isInteger(data.previousTopicId) ? data.previousTopicId : undefined,
			reason: typeof data.reason === 'string' ? data.reason : undefined,
			jaccard: Number.isFinite(data.jaccard) ? data.jaccard : undefined,
			atSeq: marker.seq,
		}
	}

	// `seeded`：日志里有没有 fork 留下的 end-seed。有它却没有 forkTurn 不是半成品 ——
	// 是继承段里一轮完整的都没有（只有被剔掉的空壳），这条分支从头开始，缓存照常。
	return {
		turns, title, model, forkTurn, titleRoute, requestRoute,
		seeded: seedSeq !== undefined,
		// fork 的继承段长度（= end-seed 那条的 seq）；不是分支就没有。
		seedLength: seedSeq,
		// 整份日志的 (type, time) 列；seq 不连续时给 undefined（见上面那段）。
		stamps: stamps.dense ? { times: stamps.times, types: stamps.types } : undefined,
	}
}

// ===== 按 revision 缓存 =====

/** 大纲缓存：sessionId → {revision, outline}。revision 没变就不重读日志。 */
export const cache = new Map()

/**
 * 缓存用的 revision：去掉 0.2 宿主给**老格式文件**附加的那截"语料库哈希"。
 *
 * 【为什么】0.2 宿主的 `list()` 对还是 v3 的会话（0.1.5 写的、还没在 0.2 里打开过）给的
 * revision 是 `<文件 stat>:<sha256(全部会话文件的 stat)>`（persistence-jsonl 的
 * `historicalCorpusRevision`）。后半截只要**任何**一条会话写一个字节就变 —— 正在对话时
 * 每隔几秒就变一次。于是这些会话的大纲缓存永远命不中，每拉一次树就把它们**全部**重新
 * 解码 + v3→v4 迁移一遍（宿主只在用户打开会话时才把 v4 落盘，光读不落）。本机 TEST 桶
 * 51 条、INIT 桶 67 条都是这种，用户 报的"切换很慢"大半是它。
 * 这截哈希对我们没有意义：v3 文件本身不会再被写，前半截的 stat 足够判"变没变"。
 * v4 会话的 revision 没有这截，原样返回。只认 64 位十六进制，别的冒号一概不动
 * （前半截自己就是用冒号拼的 dev:ino:size:mtime:ctime）。
 * @param revision - `list()` 给的 revision
 * @returns 缓存键
 */
export function cacheKeyOf(revision) {
	return typeof revision === 'string' ? revision.replace(/:[0-9a-f]{64}$/, '') : revision
}

/**
 * 读一个会话的大纲（命中缓存就不读盘）。
 * @param ctx - 插件 context
 * @param snapshot - sessionPersistence.list() 的一项
 * @returns 大纲对象
 */
export async function outlineOf(ctx, snapshot) {
	const id = snapshot.header.id
	const hit = cache.get(id)
	const key = cacheKeyOf(snapshot.revision)
	if (hit !== undefined && hit.revision === key) return hit.outline

	let handle
	try {
		handle = await ctx.sessionPersistence.open(id, 'read')
		const result = await handle.read()
		const outline = foldOutline(result.events || [])
		// ⚠️ 半成品不许进缓存：分支刚建出来时 end-seed 可能还没落盘，这时继承轮会被
		// 全当成"自有"。缓存住的话要等它下次写日志才刷得掉，闲着就一直错。
		// 判据是"宿主说它 seeded，日志里却还没有 end-seed"。有 end-seed 但没 forkTurn 的
		// 不算（继承段只有一个被剔掉的空壳轮，见 foldOutline），那是定局，该缓存。
		const halfBaked = snapshot.header.isSeeded === true && outline.seeded !== true
		if (halfBaked) ctx.logger?.warn?.(`dsh-session-forest: ${id} 的日志还没写完（找不到岔路点），这次不缓存`)
		else cache.set(id, { revision: key, outline })
		return outline
	} catch (error) {
		// 失败降级成空大纲：这个分支在树上只是没有轮次，不影响其它分支。
		ctx.logger?.warn?.(`dsh-session-forest: outline for ${id} failed: ${String(error)}`)
		return { turns: [], title: undefined, model: undefined, forkTurn: undefined }
	} finally {
		if (handle !== undefined) await handle.close().catch(() => {})
	}
}
