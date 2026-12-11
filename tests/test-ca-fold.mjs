/**
 * dsh-session-forest —— CA-slim 折叠 / 原生压缩 / 折纸形状的回归用例。
 *
 * 【导读】
 * 症状：CA-slim 的 L2 轮摘要把整轮（含提问行）replace 掉，旧实现把这种 replace
 * 和用户撤回归成一类，整棵树被画成“已撤回”。本文件钉住三件事：
 *   · L2 / 原生压缩 = 模型侧折叠，不能设 rewound；
 *   · L1 只数次数，不改变轮的状态；
 *   · 形状只按压缩 / 摘要状态走，颜色 / 线型按原插件那几行走，两维互不覆盖。
 *
 * 跑法：node tests/test-ca-fold.mjs（先 npm run build）
 *
 * @module test-ca-fold
 */

import { join } from 'node:path'
import { check, loadClientPure, report } from './test-kit.mjs'
import { foldOutline, __test } from '../index.js'

const pure = await loadClientPure()
const { effectiveForkTurn, compressionKindOf, surfaceReplacements, latestReplacementOf, applyTopicStarts, parseTopicLog, topicLogPath } = __test

/**
 * 捏一轮带 surface 标记的事件。seq 连续，方便 replace 区间指到真实节点。
 * @param turn - 轮次号
 * @param from - 起始 seq
 * @param reason - turn/end 的 reason
 * @returns 事件数组
 */
function turnEvents(turn, from, reason = { kind: 'completed' }) {
	return [
		{ seq: from, type: 'turn/start', time: turn, data: { turn } },
		{ seq: from + 1, type: 'user/message', surfaceOp: 'append', data: { content: [{ type: 'text', text: `问题 ${turn}` }], source: { kind: 'user' } } },
		{ seq: from + 2, type: 'assistant/message', surfaceOp: 'append', data: { content: [{ type: 'text', text: `回答 ${turn}` }] } },
		{ seq: from + 3, type: 'turn/end', data: { turn, reason } },
	]
}

/**
 * 一条 L2 轮摘要 replace：遮掉提问 + 回答两个 surface 节点。
 * @param seq - 摘要事件自己的 seq
 * @param startSeq - 区间起点（提问行）
 * @param endSeq - 区间终点（回答行）
 * @param from - 覆盖的起始轮
 * @param to - 覆盖的结束轮
 * @param source - source 上的额外字段
 * @returns 事件
 */
function l2Event(seq, startSeq, endSeq, from, to, source = {}) {
	return {
		seq, type: 'user/message', surfaceOp: { op: 'replace', startSeq, endSeq }, sourceEventSeqs: [startSeq, endSeq],
		data: {
			source: { kind: 'ca-op-slim', form: 'snapshot', fold: 'l2', turnFrom: from, turnTo: to, ...source },
			content: [{ type: 'text', text: `[轮摘要 turn ${from}${to === from ? '' : `–${to}`}]` }],
		},
	}
}

const base = [...turnEvents(1, 10), ...turnEvents(2, 20), ...turnEvents(3, 30)]

console.log('用例 1：CA L2 折叠是 folded，不是 rewound')
{
	const outline = foldOutline([...base, l2Event(40, 21, 22, 2, 2)])
	const second = outline.turns[1]
	check(second.folded !== undefined && second.folded.level === 'l2', '第 2 轮该有 L2 折叠标记')
	check(second.folded.from === 2 && second.folded.to === 2, '折叠区间该来自 turnFrom/turnTo')
	check(second.rewound !== true, 'L2 折叠轮不该被当成用户撤回')
	check(typeof second.summary === 'string' && second.summary.includes('轮摘要'), 'L2 的摘要正文要留在 entry.summary 里，供局部卡显示')
	check(outline.turns[0].folded === undefined, '没被区间覆盖的第 1 轮不该跟着折')
	check(outline.turns[0].answer === '回答 1', '回答首段要留在 entry.answer 里')
	check(outline.turns[0].summary === undefined, '没有 L2 的轮不该凭空有摘要')
	check(outline.turns.every((entry) => entry.rewound !== true), '整条大纲都不该出现 rewound')
	console.log('  turn 2 → folded.l2；turn 1 / 3 不动')
}

console.log('用例 1b：第三方 source.fold 也按自选折叠处理，不写死 CA')
{
	const outline = foldOutline([...base, l2Event(40, 21, 22, 2, 2, { kind: 'local-memory', label: '本地摘要' })])
	const second = outline.turns[1]
	check(second.folded !== undefined && second.folded.level === 'l2', '第三方 fold=l2 也该标 folded')
	check(second.rewound !== true, '第三方折叠轮不该被当成用户撤回')
	check(second.summary.includes('轮摘要'), '第三方折叠仍保留摘要正文')
	console.log('  local-memory fold=l2 → folded.l2；不是 rewound')
}

console.log('用例 2：替换链取最终来源')
{
	// 提问 21 先被 L2 40 遮；40 又被原生压缩 50 遮。最终应该是 compacted，不是 folded。
	const compact = {
		seq: 50, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 40, endSeq: 40 }, sourceEventSeqs: [40],
		data: { source: { kind: 'compact-checkpoint', compactionId: 'c1' }, content: [{ type: 'text', text: 'checkpoint' }] },
	}
	const replacement = latestReplacementOf(21, surfaceReplacements([...base, l2Event(40, 21, 22, 2, 2), compact]))
	check(replacement !== undefined && replacement.seq === 50, `最终来源该是 50，实际 ${replacement && replacement.seq}`)
	const outline = foldOutline([...base, l2Event(40, 21, 22, 2, 2), compact])
	check(outline.turns[1].folded === undefined, '被更外层压缩后，不该还标 L2')
	check(outline.turns[1].compacted !== undefined && outline.turns[1].compacted.compactionId === 'c1', '最终该标 compacted')
	check(outline.turns[1].rewound !== true, '压缩升级不该变成撤回')
	console.log('  21 → L2 40 → compact 50；最终 compacted')
}

console.log('用例 3：原生压缩不设 rewound')
{
	const compact = {
		seq: 40, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 21, endSeq: 22 }, sourceEventSeqs: [21, 22],
		data: { source: { kind: 'compact-checkpoint', compactionId: 'c2' }, content: [{ type: 'text', text: 'checkpoint' }] },
	}
	const outline = foldOutline([...base, compact])
	check(outline.turns[1].compacted !== undefined, '第 2 轮该标 compacted')
	check(outline.turns[1].rewound !== true, '原生压缩轮不该被当成撤回')
	console.log('  compact-checkpoint → compacted')
}

console.log('用例 4：CA L1 只计次数，不改变轮的状态')
{
	const l1 = {
		seq: 40, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 11, endSeq: 12 }, sourceEventSeqs: [11, [12]],
		data: { source: { kind: 'ca-op-slim', form: 'snapshot' }, content: [{ type: 'text', text: '[操作块摘要 turn 1]' }] },
	}
	const outline = foldOutline([...base, l1])
	check(outline.turns[0].l1Folds === 1, '第 1 轮该记 1 次 L1')
	check(outline.turns[0].rewound !== true, 'L1 不遮提问行，不该撤回')
	check(outline.turns[1].l1Folds === undefined, '别把 L1 算到别的轮上')
	const kind = compressionKindOf(l1)
	check(kind === 'fold-l1', `L1 分类该是 fold-l1，实际 ${kind}`)
	console.log('  turn 1 → l1Folds=1；不设 rewound')
}

console.log('用例 5：真正的撤回仍然是 rewound')
{
	const rewind = {
		seq: 40, type: 'user/message', surfaceOp: { op: 'replace', startSeq: 21, endSeq: 22 }, sourceEventSeqs: [21, 22],
		data: { content: [{ type: 'text', text: '(empty message)' }], source: { kind: 'plugin', plugin: 'dsh-rewind' } },
	}
	const outline = foldOutline([...base, rewind])
	check(outline.turns[1].rewound === true, 'dsh-rewind 的 replace 仍该是 rewound')
	check(outline.turns[1].folded === undefined && outline.turns[1].compacted === undefined, '撤回不该被误标成折叠')
	console.log('  dsh-rewind → rewound')
}

console.log('用例 6：折叠不改变岔路点')
{
	const inherited = [
		{ turn: 1, inherited: true },
		{ turn: 2, inherited: true, folded: { level: 'l2' } },
		{ turn: 3, inherited: true, compacted: { atSeq: 9 } },
		{ turn: 4, inherited: false },
	]
	check(effectiveForkTurn(inherited) === 3, '折叠 / 压缩的继承轮仍该算进岔路点')
	check(effectiveForkTurn([{ turn: 1, inherited: true, rewound: true }, { turn: 2, inherited: true }]) === 2, '只有 rewound 才该让岔路点后退')
	console.log('  folded / compacted 不影响 effectiveForkTurn')
}

console.log('用例 7：话题 marker 只挂边界，不造节点')
{
	const marker = {
		seq: 40, type: 'plugin:ca-op-slim/topic', ignorable: true,
		data: { v: 1, topicId: 2, previousTopicId: 1, turn: 3, reason: 'forced', jaccard: 0.03 },
	}
	const outline = foldOutline([...base, marker])
	check(outline.turns.length === 3, '话题 marker 不该多出一轮')
	check(outline.turns[2].topicStart !== undefined && outline.turns[2].topicStart.id === 2, '边界该挂在切换后的第一轮')
	check(outline.turns[2].topicStart.reason === 'forced', '原因该保留，供 title 用')
	console.log('  turn 3 → topicStart.id=2，导轨只画折痕，不写文字')
}

console.log('用例 8：CA 话题 sidecar 解析与挂边界')
{
	const session = 'session-ca-1'
	const text = [
		JSON.stringify({ v: 1, sessionId: session, turn: 3, topicId: 2, previousTopicId: 1, reason: 'forced', jaccard: 0.03 }),
		'不是 JSON',
		JSON.stringify({ v: 99, sessionId: session, turn: 9, topicId: 9 }),
		JSON.stringify({ v: 1, sessionId: 'other', turn: 10, topicId: 10 }),
		JSON.stringify({ v: 1, sessionId: session, turn: 4, topicId: 3, previousTopicId: 2, reason: 'jaccard', jaccard: 0.01 }),
	].join('\n')
	const starts = parseTopicLog(text, session)
	check(starts.size === 2, `坏行 / 错版本 / 错会话都该忽略，实际 ${starts.size} 条`)
	check(starts.get(3).id === 2 && starts.get(3).from === 1, 'turn 3 该挂 T2')
	check(starts.get(4).id === 3, 'turn 4 该挂 T3')
	const turns = [{ turn: 2 }, { turn: 3 }, { turn: 4 }]
	const marked = applyTopicStarts(turns, starts)
	check(marked[1].topicStart.id === 2 && marked[2].topicStart.id === 3, '边界该挂到切换后的第一轮')
	check(turns[1].topicStart === undefined, 'applyTopicStarts 不该改原数组')
	// 跨平台：Windows 用反斜杠，Linux / Android / HarmonyOS 用正斜杠，所以按段比而不是按字面量比。
	check(topicLogPath(session).includes(join('plugins', 'ca-op-slim', 'topics')), 'sidecar 路径该和 CA 侧一致')
	check(topicLogPath(session).endsWith('.jsonl'), 'sidecar 该是 JSONL')
	console.log('  T2 挂 turn 3，T3 挂 turn 4；坏行忽略')
}

console.log('用例 9：压缩状态形状、已阅线型与话题断边')
{
	const { compressionShapeOf, compressionStateOf, specialShapeOf, inkFor, lineOf, shapeSpec, dotStyle, polyProps, glyphBoxStyle, PICK_SHAPES, foldLineProps, FOLD2, THEME, themeFrom, breaksTopic } = pure
	check(compressionStateOf({ kind: 'normal', entry: {} }) === 'normal', '普通轮该是 normal')
	check(compressionStateOf({ kind: 'normal', entry: { folded: { level: 'l2' } } }) === 'l2', 'L2 摘要该是 l2')
	check(compressionStateOf({ kind: 'normal', entry: { l1Folds: 2 } }) === 'l1', 'L1 操作摘要该是 l1')
	check(compressionStateOf({ kind: 'compact', entry: {} }) === 'compact', '原生压缩优先')
	check(compressionStateOf({ kind: 'normal', entry: { compacted: { atSeq: 1 } } }) === 'compact', 'entry.compacted 也该认成原生压缩')
	check(compressionStateOf({ kind: 'empty', entry: undefined }) === 'empty', '空节点单独一档')
	// 老版本的 normalShape / compactShape 是角色形状；新模型不复用这两个字段，否则
	// 用户以前存过的 char:○ 会突然变成所有普通节点的字框（2026-11-16 实际炸过）。
	const migrated = themeFrom({ normalShape: 'char:○', compactShape: 'char:□' }, { normalShape: true, compactShape: true })
	check(migrated.plainShape === 'square' && migrated.nativeShape === 'triangle', '旧角色形状字段不该漏进新的压缩形状维度')
	check(compressionShapeOf('normal', THEME).value === 'square', '普通轮默认大方形')
	check(compressionShapeOf('l2', THEME).value === 'diamond', 'L2 摘要默认菱形')
	check(compressionShapeOf('l1', THEME).value === 'fold2', 'L1 摘要默认折两角')
	check(compressionShapeOf('compact', THEME).value === 'triangle', '原生压缩默认三角')
	check(specialShapeOf('empty', THEME).value === 'circle', '空节点默认圆')
	check(specialShapeOf('favorite', THEME).value === 'star', '收藏默认五角星')
	check(PICK_SHAPES.some((one) => one.value === 'fold2') && shapeSpec('fold2').value === 'fold2', '折两角必须能被用户选到')
	check(lineOf('normal', THEME) === 'solid' && lineOf('unread', THEME) === 'dashed', '已阅实线 / 未阅虚线')
	const dashedCircle = dotStyle('normal', false, false, 10, false, THEME, undefined, undefined, shapeSpec('circle'), 'dashed')
	check(dashedCircle.borderStyle === 'dashed', '方框类形状的线型画在形状轮廓上')
	check(polyProps(shapeSpec('triangle'), 10, inkFor('normal', false, THEME), 1.5, true).strokeDasharray !== 'none', '多边形形状的线型画在轮廓描边上')
	check(glyphBoxStyle(shapeSpec('char:★'), 10, inkFor('normal', false, THEME), 1.5, true).borderStyle === 'dashed', '字框形状的线型也走轮廓')
	check(inkFor('normal', false, THEME).ink === THEME.normalColor, '已阅颜色来自普通节点色')
	check(inkFor('compact', false, THEME).ink === THEME.compactColor, '压缩节点仍保留自己的颜色')
	const custom = Object.assign({}, THEME, { l2Shape: 'hexagon', normalLine: 'dashed', unreadLine: 'solid' })
	check(compressionShapeOf('l2', custom).value === 'hexagon', '形状跟着压缩状态自己的字段走')
	check(lineOf('normal', custom) === 'dashed' && lineOf('unread', custom) === 'solid', '线型跟着已阅状态自己的字段走')
	check(foldLineProps(FOLD2, 10, { ink: '#fff' }, 1.5).length === 2, '折两角该有两条折痕')
	check(FOLD2.poly.length === 6, '折两角该是切掉两个角的六边形')
	check(breaksTopic({ entry: { topicStart: { id: 2 } } }) === true, '话题边界后的第一轮该断开它和上一轮的连线')
	check(breaksTopic({ entry: { turn: 3 } }) === false, '普通轮仍该连到上一轮')
	check(breaksTopic(undefined) === false, '没有节点时不该误判')
	const span = pure.branchSpanOf({ column: 0, children: [{ column: 1, children: [{ column: 2 }] }, { column: 3 }] })
	check(span.min === 0 && span.max === 3, '话题切线要取整棵子树的列跨度，不能横穿并行的支线')
	check(pure.branchSpanOf(undefined).min === 0 && pure.branchSpanOf(undefined).max === 0, '空节点退回 0..0')
	const graph = pure.buildGraph([{ id: 's', cwd: '/x', createdAt: 1, title: 't', turns: [{ turn: 1 }, { turn: 2, topicStart: { id: 2 } }] }], 's')
	check(graph.nodes.some((node) => node.entry && node.entry.turn === 2 && breaksTopic(node)), '语义边界要一路带到图上，rail 才断得掉那条边')
	console.log('  形状按压缩状态走；颜色/线型按原角色走；话题边界不画纵向连线')
}

report()
