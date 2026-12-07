/**
 * 分支摘要：两层名字（森林摘要 / 原生子树标题）、指纹、模型优先、标题清洗、级联重算。
 *
 * @module test-branch-summary
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, report } from './test-kit.mjs'
import {
	appendSessionTitle,
	branchFingerprint,
	branchRollupPrompt,
	branchSummaryPrompt,
	cleanBranchTitle,
	namingRouteOf,
	parseBranchModel,
	readBranchSummaries,
	summarizeBranches,
} from '../src/host/branch-summary.js'
import { foldOutline } from '../src/host/outline.js'

const dir = mkdtempSync(join(tmpdir(), 'forest-branch-summary-'))

/** 造一条最小会话日志：一轮提问 + turn/end + 命名路由。 */
function events(prompt = '修复登录页') {
	return [
		{ seq: 0, time: 1, type: 'turn/start', data: { turn: 1 } },
		{ seq: 1, time: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] } },
		{ seq: 2, time: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } },
		{ seq: 3, time: 4, type: 'request/header', data: { header: { config: { provider: 'main-p', model: 'main-m' } } } },
		{ seq: 4, time: 5, type: 'session/title-llm-request', data: { route: { provider: 'name-p', model: 'name-m' } } },
	]
}

/** 一条 fake 会话：读日志、可追加标题。 */
function fakeSession(id, log) {
	return {
		id,
		log,
		appended: [],
		append(type, data) { this.appended.push({ type, data }) },
	}
}

/** 伪造最小 ctx；llm 每次调用记一条 route。 */
function fakeCtx(id, session, log) {
	const calls = []
	const ctx = {
		logger: { warn() {} },
		sessionPersistence: {
			async list() { return [{ header: { id, cwd: '/x', createdAt: 1 }, revision: 'rev-' + id }] },
			async open(target, access) {
				if (target !== id || access !== 'read') throw new Error('unexpected open')
				return { async read() { return { events: log } }, async close() {} }
			},
		},
		get(name) {
			if (name === 'sessions') return { get: (target) => (target === id ? session : undefined) }
			if (name === 'llm') {
				return {
					stream(options) {
						calls.push({ provider: options.provider, model: options.model, prompt: options.messages[0].content[0].text })
						return (async function* () {
							yield { type: 'text-delta', index: 0, text: '  登录页修复  ' }
							yield { type: 'finish', reason: { kind: 'stop' } }
						})()
					},
				}
			}
			return undefined
		},
	}
	return { ctx, calls }
}

console.log('用例 1：模型写法与标题清洗')
{
	check(parseBranchModel('') === undefined, '空串 = 不覆盖，返回 undefined')
	check(parseBranchModel('ollama/qwen2.5')?.provider === 'ollama' && parseBranchModel('ollama/qwen2.5')?.model === 'qwen2.5', 'provider/model 要拆开')
	check(parseBranchModel('nope') === undefined, '没有斜杠的写法要判坏')
	check(cleanBranchTitle('  **修复登录页**  ') === '修复登录页', 'Markdown 粗体要剥掉')
	check(cleanBranchTitle('Title: 修复登录页') === '修复登录页', 'Title: 前缀要剥掉')
	check(cleanBranchTitle('"修复登录页"') === '修复登录页', '引号要剥掉')
	check(cleanBranchTitle('\n\n  ') === '', '空输出要返回空串')
}

console.log('用例 2：指纹只认自有轮次，只改标题不会变')
{
	const log = events()
	const outline = foldOutline(log)
	const first = branchFingerprint(outline.turns)
	check(typeof first === 'string' && first !== '', '有自有轮次就该有指纹')
	log.push({ seq: 5, time: 6, type: 'session/title', data: { title: '新名字', messageSeqs: [1], source: { kind: 'provider', provider: 'x' } } })
	check(branchFingerprint(foldOutline(log).turns) === first, '追加标题不能改变指纹')
	check(branchFingerprint([{ turn: 1, inherited: true }]) === undefined, '继承轮不算自有节点')
}

console.log('用例 3：命名路由优先 title-llm-request，其次 request/header')
{
	const withTitle = foldOutline(events())
	check(namingRouteOf(withTitle)?.provider === 'name-p' && namingRouteOf(withTitle)?.model === 'name-m', '优先用会话命名模型')
	const withoutTitle = foldOutline(events().filter((event) => event.type !== 'session/title-llm-request'))
	check(namingRouteOf(withoutTitle)?.provider === 'main-p' && namingRouteOf(withoutTitle)?.model === 'main-m', '没有命名请求时退回主请求模型')
}

console.log('用例 4：提示词只喂分支自己的轮次')
{
	const outline = foldOutline([
		...events('父分支的问题'),
		{ seq: 5, time: 6, type: 'session/end-seed', data: { inherited: true } },
		{ seq: 6, time: 7, type: 'turn/start', data: { turn: 2 } },
		{ seq: 7, time: 8, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '分支自己的问题' }] } },
		{ seq: 8, time: 9, type: 'turn/end', data: { reason: { kind: 'completed' } } },
	])
	const prompt = branchSummaryPrompt(outline.turns)
	check(prompt.includes('分支自己的问题'), '自有提问要在提示词里')
	check(!prompt.includes('父分支的问题'), '继承段的提问不能混进分支摘要')
}

console.log('用例 5：按需生成并写回原生 session/title；第二次 unchanged')
{
	const id = 'branch-a'
	const log = events()
	const session = fakeSession(id, log)
	const { ctx, calls } = fakeCtx(id, session, log)
	const statePath = join(dir, 'state.json')
	const first = await summarizeBranches(ctx, { sessions: [id], statePath })
	check(first.updated.length === 1 && first.updated[0].title === '登录页修复', `第一次该生成并清洗标题，实际 ${JSON.stringify(first)}`)
	check(calls.length === 1 && calls[0].provider === 'name-p' && calls[0].model === 'name-m', '默认该沿用会话命名模型')
	check(session.appended.length === 1, '应写回一条 session/title')
	check(session.appended[0].type === 'session/title' && session.appended[0].data.title === '登录页修复', '写回的事件类型 / 标题不对')
	check(session.appended[0].data.source.kind === 'provider' && session.appended[0].data.source.provider === 'dsh-session-forest', '标题来源要记成我们的 provider')
	const saved = JSON.parse(readFileSync(statePath, 'utf8'))
	check(saved.version === 2 && typeof saved.branches[id].fingerprint === 'string', '分支摘要 sidecar 要落盘')
	check(saved.branches[id].summary === '登录页修复', '森林视角的分支摘要要单独存')
	check(saved.titles[id].title === '登录页修复' && saved.titles[id].written === true, '叶子的原生标题也要缓存已写状态')
	const second = await summarizeBranches(ctx, { sessions: [id], statePath })
	check(second.unchanged.length === 1 && second.updated.length === 0, '没有节点变动时第二次该 unchanged')
	check(calls.length === 1, 'unchanged 不该再打模型')
}

console.log('用例 5b：森林分支摘要各自独立；原生标题按子分支摘要自底向上归纳')
{
	const logs = { P: events('父分支工作'), C: events('子分支工作') }
	const sessions = { P: fakeSession('P', logs.P), C: fakeSession('C', logs.C) }
	const revisions = { P: 'r1', C: 'r1' }
	const calls = []
	const ctx = {
		logger: { warn() {} },
		sessionPersistence: {
			async list() {
				return [
					{ header: { id: 'P', cwd: '/x', createdAt: 1 }, revision: revisions.P },
					{ header: { id: 'C', cwd: '/x', createdAt: 2, parentSession: 'P' }, revision: revisions.C },
				]
			},
			async open(id, access) {
				if (access !== 'read') throw new Error('unexpected open')
				return { async read() { return { events: logs[id] } }, async close() {} }
			},
		},
		get(name) {
			if (name === 'sessions') return { get: (target) => sessions[target] }
			if (name === 'llm') {
				return {
					stream(options) {
						const prompt = options.messages[0].content[0].text
						calls.push({ id: options.sessionId, prompt })
						let text = '森林:?'
						if (prompt.includes('下属分支：')) text = '归纳[' + prompt.split('\n').filter((line) => line.startsWith('本分支自身：') || line.startsWith('- ')).join(';') + ']'
						else if (prompt.includes('子分支新问题')) text = '森林:C2'
						else if (prompt.includes('子分支工作')) text = '森林:C'
						else if (prompt.includes('父分支工作')) text = '森林:P'
						return (async function* () {
							yield { type: 'text-delta', index: 0, text }
							yield { type: 'finish', reason: { kind: 'stop' } }
						})()
					},
				}
			}
			return undefined
		},
	}
	const statePath = join(dir, 'state-rollup.json')
	const first = await summarizeBranches(ctx, { sessions: ['P', 'C'], statePath })
	check(first.updated.length === 2, `父分支和子分支都该更新，实际 ${JSON.stringify(first)}`)
	check(calls.length === 3, '两次森林摘要 + 一次父分支归纳')
	check(calls[0].prompt.includes('这是对话森林里的一条分支'), '森林摘要提示词不区分主支 / 旁支')
	check(calls[2].prompt.includes('本分支自身：森林:P') && calls[2].prompt.includes('- 森林:C'), '父分支归纳要同时看到自己的摘要和子分支的子树标题')
	check(sessions.P.appended[0].data.title === '归纳[本分支自身：森林:P;- 森林:C]', '父分支原生标题要由下面的分支摘要归纳')
	check(sessions.C.appended[0].data.title === '森林:C', '叶子子分支的原生标题就是它自己的森林摘要')
	check(readBranchSummaries(statePath).P === '森林:P' && readBranchSummaries(statePath).C === '森林:C', '森林摘要按分支分别存，父分支不覆盖子分支')
	const saved = JSON.parse(readFileSync(statePath, 'utf8'))
	check(saved.titles.P.written === true && saved.titles.C.written === true, '原生标题写成功后要标已写')

	const second = await summarizeBranches(ctx, { sessions: ['P', 'C'], statePath })
	check(second.updated.length === 0 && second.unchanged.length === 2, '没有变动时两层都不该重复生成')
	check(calls.length === 3 && sessions.P.appended.length === 1 && sessions.C.appended.length === 1, 'unchanged 不该再打模型或重复写标题')

	// 子分支新增一轮：它自己的森林摘要变，父分支即使自己的轮次没动也要跟着重算原生标题。
	logs.C.push(
		{ seq: 5, time: 20, type: 'turn/start', data: { turn: 2 } },
		{ seq: 6, time: 21, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '子分支新问题' }] } },
		{ seq: 7, time: 22, type: 'turn/end', data: { reason: { kind: 'completed' } } },
	)
	revisions.C = 'r2'
	const third = await summarizeBranches(ctx, { sessions: ['P', 'C'], statePath })
	check(third.updated.length === 2, '子分支变动要级联到父分支原生标题')
	check(calls.length === 5, '子分支森林摘要 + 父分支归纳各一次')
	check(calls[3].id === 'C' && calls[3].prompt.includes('子分支新问题'), '有变动的子分支只重生成自己的森林摘要')
	check(calls[4].id === 'P' && calls[4].prompt.includes('下属分支：'), '父分支只重算原生标题，不重写森林摘要')
	check(calls.filter((call) => call.id === 'P' && call.prompt.includes('这是对话森林里的一条分支')).length === 1, '森林摘要不能向祖先追溯')
	check(readBranchSummaries(statePath).P === '森林:P' && readBranchSummaries(statePath).C === '森林:C2', '森林摘要只更新变动的那条分支')
	check(sessions.C.appended[1].data.title === '森林:C2', '子分支原生标题跟着自己的新摘要走')
	check(sessions.P.appended[1].data.title.includes('森林:C2'), '父分支归纳输入要换成子分支的新标题')
}

console.log('用例 5e：父边缺失的 fork（宿主 0.2.2）也要归纳进父分支的原生标题')
{
	const logs = { P: events('父分支工作') }
	// 子分支：抄父的前 5 条 + end-seed + 自己的一轮；header 里**没有** parentSession
	logs.C = [
		...logs.P,
		{ seq: 5, time: 6, type: 'session/end-seed', data: { inherited: true } },
		{ seq: 6, time: 7, type: 'turn/start', data: { turn: 2 } },
		{ seq: 7, time: 8, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '子分支工作' }] } },
		{ seq: 8, time: 9, type: 'turn/end', data: { reason: { kind: 'completed' } } },
	]
	const sessions = { P: fakeSession('P', logs.P), C: fakeSession('C', logs.C) }
	const calls = []
	const ctx = {
		logger: { warn() {} },
		sessionPersistence: {
			async list() {
				return [
					{ header: { id: 'P', cwd: '/x', createdAt: 1 }, revision: 'r1' },
					{ header: { id: 'C', cwd: '/x', createdAt: 2, isSeeded: true }, revision: 'r1' },
				]
			},
			async open(id, access) {
				if (access !== 'read') throw new Error('unexpected open')
				return { async read() { return { events: logs[id] } }, async close() {} }
			},
		},
		get(name) {
			if (name === 'sessions') return { get: (target) => sessions[target] }
			if (name === 'llm') {
				return {
					stream(options) {
						const prompt = options.messages[0].content[0].text
						calls.push({ id: options.sessionId, prompt })
						let text = '森林:?'
						if (prompt.includes('下属分支：')) text = '归纳[' + prompt.split('\n').filter((line) => line.startsWith('本分支自身：') || line.startsWith('- ')).join(';') + ']'
						else if (prompt.includes('子分支工作')) text = '森林:C'
						else if (prompt.includes('父分支工作')) text = '森林:P'
						return (async function* () {
							yield { type: 'text-delta', index: 0, text }
							yield { type: 'finish', reason: { kind: 'stop' } }
						})()
					},
				}
			}
			return undefined
		},
	}
	const statePath = join(dir, 'state-infer-rollup.json')
	const first = await summarizeBranches(ctx, { sessions: ['P', 'C'], statePath })
	check(first.updated.length === 2, `两条分支都该更新，实际 ${JSON.stringify(first)}`)
	check(calls.length === 3, `两次森林摘要 + 一次父分支归纳，实际 ${calls.length}`)
	check(sessions.P.appended.length === 1 && sessions.P.appended[0].data.title === '归纳[本分支自身：森林:P;- 森林:C]', `无父边也要认出来，父分支原生标题该由两条分支归纳，实际 ${JSON.stringify(sessions.P.appended)}`)
	check(sessions.C.appended.length === 1 && sessions.C.appended[0].data.title === '森林:C', '叶子子分支的原生标题就是它自己的森林摘要')
}

console.log('用例 5c：补全前先预热模型，避免 llama.cpp 空闲退出后的冷启动超时')
{
	const id = 'branch-warm'
	const log = events()
	const session = fakeSession(id, log)
	const { ctx, calls } = fakeCtx(id, session, log)
	const result = await summarizeBranches(ctx, { sessions: [id], warm: true, statePath: join(dir, 'state-warm.json') })
	check(result.updated.length === 1, '预热后仍要正常生成')
	check(calls.length === 2 && calls[0].prompt === 'warm', `第一次请求该是预热，实际 ${JSON.stringify(calls.map((one) => one.prompt))}`)
	check(session.appended.length === 1, '预热不能写 session/title')
}

console.log('用例 5d：模型连续失败时提前收尾，不再逐条等 30 秒')
{
	const ids = ['fail-a', 'fail-b', 'fail-c']
	const logs = new Map(ids.map((id) => [id, events()]))
	const sessions = new Map(ids.map((id) => [id, fakeSession(id, logs.get(id))]))
	const calls = []
	const ctx = {
		logger: { warn() {} },
		sessionPersistence: {
			async list() { return ids.map((id) => ({ header: { id, cwd: '/x', createdAt: 1 }, revision: 'rev-' + id })) },
			async open(target, access) {
				if (access !== 'read' || !logs.has(target)) throw new Error('unexpected open')
				return { async read() { return { events: logs.get(target) } }, async close() {} }
			},
		},
		get(name) {
			if (name === 'sessions') return { get: (target) => sessions.get(target) }
			if (name === 'llm') {
				return {
					stream(options) {
						calls.push(options)
						return (async function* () { throw new Error('model down') })()
					},
				}
			}
			return undefined
		},
	}
	const result = await summarizeBranches(ctx, { sessions: ids, maxFailures: 2, statePath: join(dir, 'state-fail.json') })
	check(result.aborted === true, '连续失败到阈值要标记 aborted')
	check(result.failed.length === 2 && calls.length === 2, `只该试两条，实际 failed=${result.failed.length} calls=${calls.length}`)
	check(result.skipped.length === 1 && result.skipped[0].id === 'fail-c', '剩下的分支要标成跳过')
}

console.log('用例 6：设置里的本地模型覆盖命名模型')
{
	const id = 'branch-local'
	const log = events()
	const session = fakeSession(id, log)
	const { ctx, calls } = fakeCtx(id, session, log)
	const result = await summarizeBranches(ctx, { sessions: [id], model: 'ollama/qwen2.5', statePath: join(dir, 'state-local.json') })
	check(result.updated.length === 1, '本地模型也该生成')
	check(calls.length === 1 && calls[0].provider === 'ollama' && calls[0].model === 'qwen2.5', `该用本地模型路由，实际 ${JSON.stringify(calls)}`)
	check(session.appended[0].data.source.model.provider === 'ollama', '标题来源里要记下本地模型')
}

console.log('用例 7：非 live 会话走 persistence write handle 追加标题')
{
	const appended = []
	let flushed = 0
	let closed = 0
	const ctx = {
		get: () => undefined,
		sessionPersistence: {
			async open(id, access) {
				check(id === 'stored' && access === 'write', '非 live 会话该用 write handle')
				return {
					async read() { return { events: [{ seq: 7, time: 1, type: 'turn/start', data: { turn: 1 } }] } },
					async append(events) { appended.push(...events) },
					async flush() { flushed += 1 },
					async close() { closed += 1 },
				}
			},
		},
	}
	await appendSessionTitle(ctx, 'stored', '持久化分支', [1], { provider: 'p', model: 'm' })
	check(appended.length === 1 && appended[0].seq === 8, '新标题要接在日志最后一 seq 之后')
	check(appended[0].type === 'session/title' && appended[0].data.title === '持久化分支', '写入的事件不对')
	check(flushed === 1 && closed === 1, '写完要 flush 并释放 write handle')
}

rmSync(dir, { recursive: true, force: true })
report()
