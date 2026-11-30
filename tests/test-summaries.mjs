/**
 * 第三方摘要 provider 的注册 / 调用 / 失败降级用例。
 *
 * 只测 host 的纯注册表，不碰真实会话：provider 拿不到就返回空，
 * 树仍用浏览器半的 prompt（用户提问首句）兜底。
 *
 * @module test-summaries
 */

import { check, report } from './test-kit.mjs'
import { SUMMARY_TEXT_MAX, attachSummaries, registerSummaryProvider, resetSummaryProviders, summarySources } from '../src/host/summaries.js'

resetSummaryProviders()

console.log('用例 1：内置来源固定是 prompt（默认）和 hdl')
{
	const list = summarySources()
	check(list[0].id === 'prompt' && list[0].builtin === true, '第一个内置来源必须是 prompt')
	check(list.some((one) => one.id === 'hdl' && one.builtin === true), '内置来源里该有 hdl')
}

console.log('用例 2：第三方 provider 只补 summaries[id]，不改原对象')
{
	const seen = []
	const off = registerSummaryProvider({
		id: 'memory',
		label: '本地记忆',
		summaryOf: (context) => {
			seen.push(context)
			return context.entry.turn === 1 ? '  记忆里的第一轮  ' : ''
		},
	})
	const turns = [{ turn: 1, prompt: '提问一' }, { turn: 2, prompt: '提问二' }]
	const out = await attachSummaries(turns, { sessionId: 'S', cwd: '/work', title: 'T' })
	check(seen.length === 2 && seen[0].sessionId === 'S' && seen[0].cwd === '/work', 'provider 该收到会话上下文')
	check(out[0].summaries.memory === '记忆里的第一轮', '摘要该压空白并挂到 summaries.memory')
	check(out[1].summaries === undefined, '空摘要不挂字段')
	check(turns[0].summaries === undefined, '不要修改调用方传进来的 entry')
	check(out !== turns, '返回新数组')
	check(summarySources().some((one) => one.id === 'memory' && one.builtin === false), 'list 该能看到第三方来源')
	off()
	check(!summarySources().some((one) => one.id === 'memory'), '注销函数该移除 provider')
}

console.log('用例 3：异步 provider、超长截断、重复 id 覆盖')
{
	const one = registerSummaryProvider({ id: 'slow', summaryOf: async () => '慢摘要' })
	const two = registerSummaryProvider({ id: 'slow', summaryOf: () => 'x'.repeat(SUMMARY_TEXT_MAX + 20) })
	const out = await attachSummaries([{ turn: 1, prompt: 'p' }], {})
	check(out[0].summaries.slow.length === SUMMARY_TEXT_MAX, '超长摘要要截到上限')
	check(out[0].summaries.slow.endsWith('x'), '截断后仍是文本')
	one()
	two()
	const after = await attachSummaries([{ turn: 1, prompt: 'p' }], {})
	check(after[0].summaries === undefined, '两个 disposer 都执行后 provider 该消失')
}

console.log('用例 4：保留字 / 非法 id / 缺 summaryOf 会被拒绝')
{
	const reject = (fn, why) => {
		let threw = false
		try { fn() } catch { threw = true }
		check(threw, why)
	}
	reject(() => registerSummaryProvider({ id: 'prompt', summaryOf: () => 'x' }), 'prompt 是内置保留字')
	reject(() => registerSummaryProvider({ id: 'hdl', summaryOf: () => 'x' }), 'hdl 是内置保留字')
	reject(() => registerSummaryProvider({ id: 'bad id', summaryOf: () => 'x' }), 'id 不能带空格')
	reject(() => registerSummaryProvider({ id: 'no-fn' }), '缺 summaryOf 要拒绝')
}

console.log('用例 5：provider 抛错只告警一次，其它轮继续画')
{
	const warnings = []
	const off = registerSummaryProvider({
		id: 'broken',
		summaryOf: () => { throw new Error('boom') },
	})
	const out = await attachSummaries([{ turn: 1, prompt: 'p1' }, { turn: 2, prompt: 'p2' }], {
		log: { warn: (line) => warnings.push(line) },
	})
	check(out.length === 2 && out.every((entry) => entry.summaries === undefined), '失败 provider 不该挂字段')
	check(warnings.length === 1, '同一 provider 只该告警一次')
	check(warnings[0].includes('broken'), '告警里要带 provider id')
	off()
}

resetSummaryProviders()
report()
