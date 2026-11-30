/**
 * /detail 的数据切片：按焦点轮取前后几轮，带 L2 摘要 / 回答预览。
 *
 * 路由外壳和鉴权在 index.js；这里只钉字段规则，避免把 HTTP 拉进纯函数测试。
 *
 * @module test-detail
 */

import { check, report } from './test-kit.mjs'
import { detailOf } from '../src/host/detail.js'

const outline = {
	title: '测试会话',
	turns: [
		{ turn: 1, seq: 10, prompt: '问题 1', promptFull: '问题 1 的完整提问，比 /outlines 的 64 字预览长。', answer: '回答 1', turnHdl: '第一轮要旨' },
		{ turn: 2, seq: 20, prompt: '问题 2', answer: '', summary: '[轮摘要 turn 2] 摘要正文', folded: { level: 'l2' }, turnHdl: '第二轮要旨' },
		{ turn: 3, seq: 30, prompt: '问题 3', l1Folds: 2 },
		{ turn: 8, seq: 80, prompt: '问题 8', rewound: true },
	],
}

console.log('用例 1：按焦点前后取轮次，半径夹紧')
{
	const one = detailOf(outline, 2, 1)
	check(one.turns.length === 3 && one.turns[0].turn === 1 && one.turns[2].turn === 3, '半径 1 该取 1..3')
	const wide = detailOf(outline, 2, 99)
	check(wide.turns.length === 4, '半径 99 应夹到 10，取到全部 4 轮')
	const zero = detailOf(outline, 3, 0)
	check(zero.turns.length === 1 && zero.turns[0].turn === 3, '半径 0 只取焦点轮')
	check(detailOf(outline, 2, undefined).turns.length === 3, '非法半径按 2 处理（1..4 里只有 1、2、3）')
}

console.log('用例 2：字段只带局部卡需要的，L2 摘要和状态一起过去')
{
	const body = detailOf(outline, 2, 0)
	const hit = body.turns[0]
	check(body.title === '测试会话', '标题要带出去')
	check(hit.seq === 20 && hit.prompt === '问题 2', 'seq / 提问要带出去')
	check(hit.summary.includes('摘要正文'), 'L2 摘要要带出去')
	check(hit.folded.level === 'l2', 'L2 标记要带出去')
	check(hit.turnHdl === '第二轮要旨', 'L2 轮要旨要带出去')
	const l1 = detailOf(outline, 3, 0).turns[0]
	check(l1.l1Folds === 2 && l1.summary === '', '有 L1 次数、没有摘要时给空串而不是 undefined')
	const gone = detailOf(outline, 8, 0).turns[0]
	check(gone.rewound === true, '撤回标记要带出去')
	const plain = detailOf(outline, 1, 0).turns[0]
	check(plain.answer === '回答 1', '回答预览要带出去')
	check(plain.turnHdl === '第一轮要旨', '普通轮有 turn_hdl 也要带出去')
	check(plain.prompt === '问题 1 的完整提问，比 /outlines 的 64 字预览长。', '有 promptFull 时局部卡该拿完整提问')
	const fallback = detailOf({ turns: [{ turn: 9, prompt: '只有短预览' }] }, 9, 0).turns[0]
	check(fallback.prompt === '只有短预览', '没有 promptFull 时退回 prompt')
	const custom = detailOf({ turns: [{ turn: 1, summaries: { memory: '记忆摘要' } }] }, 1, 0).turns[0]
	check(custom.summaries !== undefined && custom.summaries.memory === '记忆摘要', '第三方摘要字段要带到局部卡')
}

report()
