/**
 * 横向折叠树：分支关联度、分支标识、关键节点、省略段节点。
 *
 * 这里只测**显示模型**，不测画法：折叠发生在分列之前，所以断言的是节点还在不在、
 * 分支标识挂在哪、后面的节点 depth 有没有重新压实。
 *
 * @module test-fold-tree
 */

import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()

/** 造一条会话的连续轮次。 */
const turns = (id, count, from = 1) => Array.from({ length: count }, (_, i) => ({
	turn: from + i, seq: (from + i) * 100, time: from + i, prompt: '',
}))

/** 一条主会话 + 若干从它岔出去的会话。 */
function tree(extra) {
	return [{ id: 'S0', createdAt: 1, turns: turns('S0', 6) }, ...extra]
}

const keys = (graph) => graph.nodes.map((node) => node.key)
const opts = (extra) => Object.assign({ branchWindow: 20, maxBranchColumns: 5, favorites: new Set() }, extra || {})

console.log('用例 1：没有关键节点的分支只留 -N 标识')
{
	const sessions = tree([
		{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) },
		{ id: 'NEAR', createdAt: 3, parentId: 'S0', forkTurn: 4, turns: turns('NEAR', 2, 5) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ branchWindow: 1 }))
	const all = keys(graph)
	check(!all.includes('NEAR:5') && !all.includes('OLD:3'), '没有关键节点的侧分支一律不画节点')
	const fork = graph.nodes.find((node) => node.key === 'S0:2')
	check(fork.branchRoots !== undefined && fork.branchRoots[0].key === 'OLD:3', '远分支要挂在分叉节点的 branchRoots 上')
	const nearFork = graph.nodes.find((node) => node.key === 'S0:4')
	check(nearFork.branchRoots !== undefined && nearFork.branchRoots[0].key === 'NEAR:5', '近但没有关键节点的分支也只留 -N')
	check(graph.nodes.every((node) => node.synthetic !== 'branches'), '不再生成分支摘要节点')
}

console.log('用例 2：maxBranchColumns 是硬上限；0 = 不限制')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 2, 3) },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 3, turns: turns('B', 2, 4) },
		{ id: 'C', createdAt: 4, parentId: 'S0', forkTurn: 4, turns: turns('C', 2, 5) },
	])
	const one = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ maxBranchColumns: 1, favorites: new Set(['A:3', 'B:4', 'C:5']) }))
	const markers = one.nodes.reduce((sum, node) => sum + (node.branchRoots ? node.branchRoots.length : 0), 0)
	check(markers === 2, `上限 1 时另外两条分支该各留一个 -N，实际 ${markers}`)
	check(one.nodes.filter((node) => node.entry !== undefined && node.session.id !== 'S0').length === 1, '只该展开一条关键分支的首节点 + 数字')

	const all = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ maxBranchColumns: 0, favorites: new Set(['A:3', 'B:4', 'C:5']) }))
	check(['A:3', 'B:4', 'C:5'].every((key) => keys(all).includes(key)), '0 表示不限制，三条分支都该展开')
	check(all.nodes.every((node) => !node.branchRoots), '不限制时不该有 -N')
}

console.log('用例 3：关键节点（运行中 / 未读 / 收藏 / 导航）不受分支窗口限制')
{
	const running = tree([{ id: 'RUN', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('RUN', 2, 3), running: true }])
	const one = pure.buildGraph(running, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ branchWindow: 1 }))
	check(keys(one).includes('RUN:3'), '运行中的分支即使很远也要展开第一个节点')

	const keyed = tree([{ id: 'B', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('B', 5, 3) }])
	const two = pure.buildGraph(keyed, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ branchWindow: 1, favorites: new Set(['B:5']) }))
	check(keys(two).includes('B:3') && keys(two).includes('B:5'), '关键节点所在分支要展开到关键节点')
	const gapBefore = two.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'B:3')
	check(gapBefore !== undefined && gapBefore.count === 1 && gapBefore.children[0].key === 'B:5', '关键节点前的普通轮次折成数字')
	const gapAfter = two.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'B:5')
	check(gapAfter !== undefined && gapAfter.count === 2, '关键节点后的普通轮次折成数字')
}

console.log('用例 3b：导航足迹只画标记，不自动撑开侧分支')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 1, 3) },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 3, turns: turns('B', 1, 4) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ maxBranchColumns: 1, navSessions: new Set(['A']) }))
	check(!keys(graph).includes('A:3'), '点过一次的分支不该因此永久展开')
	const fork = graph.nodes.find((node) => node.key === 'S0:2')
	check(fork !== undefined && fork.branchRoots !== undefined && fork.branchRoots[0].key === 'A:3', '足迹分支仍以 -N 保留入口')
	check(!keys(graph).includes('B:4'), '没有足迹的分支仍按预算折掉')
}

console.log('用例 4：没有关键节点时只留第一个节点，后续全折成数字')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 8, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ expanded: new Set(['LONG:3']) }))
	const gap = graph.nodes.find((node) => node.synthetic === 'gap')
	check(gap !== undefined, '8 轮的单链该折出省略段')
	check(gap.count === 7 && gap.hiddenNodes.length === 7, '根之后的 7 轮该进省略段')
	check(gap.label === '7', '省略段标签直接用数字')
	check(gap.parent.key === 'LONG:3' && gap.children.length === 0, '省略段接在第一个节点后面，不强行加尾部节点')
	check(!keys(graph).includes('LONG:4') && !keys(graph).includes('LONG:10'), '后面的轮次不再直接出现在图上')
}

console.log('用例 5：不传 foldOptions 时保持旧图，不偷偷折叠')
{
	const sessions = tree([{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5')
	check(keys(graph).every((key) => !key.startsWith('fold:')), '旧调用方不该看到省略段')
	check(keys(graph).includes('OLD:3'), '旧调用方该看到全部分支')
}

console.log('用例 6：折叠后 parent / depth / children 仍然自洽')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 6, 3) },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 3, turns: turns('B', 2, 4) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ branchWindow: 0, maxBranchColumns: 2 }))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	for (const node of graph.nodes) {
		if (node.parent === undefined) continue
		check(byKey.get(node.parent.key) === node.parent, node.key + ' 的 parent 不在图里')
		check(node.parent.children.includes(node), node.key + ' 不在父亲的 children 里')
		check(node.depth === node.parent.depth + 1, node.key + ' 的 depth 没压实')
	}
	const visible = new Set(graph.nodes)
	for (const node of graph.nodes) {
		for (const kid of node.children) check(visible.has(kid), node.key + ' 的孩子不在图里')
	}
}

console.log('用例 7：省略超过 9 轮时标签只写小写 n，避免超出节点宽度')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 16, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:9', opts({ expanded: new Set(['LONG:3']) }))
	const gap = graph.nodes.find((node) => node.synthetic === 'gap')
	check(gap !== undefined && gap.count > 9 && gap.label === 'n', `超过 9 轮该写小写 n，实际 ${gap && gap.label}`)
}

console.log('用例 8：点击 -N 后，手动展开的分支不再被折掉')
{
	const sessions = tree([{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ branchWindow: 1, expanded: new Set(['OLD:3']) }))
	check(keys(graph).includes('OLD:3'), '手动展开后该出现第一个节点')
	check(keys(graph).includes('OLD:4') === false, '后续仍折成数字')
}

console.log('用例 9：切到侧分支节点时，中间轮次折成数字省略段')
{
const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 10, 3) }])
const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'LONG:8', opts({ keyNodes: new Set(['LONG:8']), focusMode: true }))
const all = keys(graph)
check(all.includes('LONG:3') && all.includes('LONG:8') && all.includes('LONG:12'), '分支首节点、焦点、分支尾节点要保留')
check(!all.includes('LONG:4') && !all.includes('LONG:7'), '焦点之前的中间轮次不该全部展开')
check(!all.includes('LONG:9') && !all.includes('LONG:11'), '焦点之后的中间轮次不该全部展开')
const before = graph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'LONG:3')
const after = graph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'LONG:8')
check(before !== undefined && before.count === 4 && before.children[0].key === 'LONG:8', '焦点前折成数字，接到焦点')
check(after !== undefined && after.count === 3 && after.children[0].key === 'LONG:12', '焦点后折成数字，接到分支尾')
}

console.log('用例 9b：点击跳转把当前会话切到侧分支后，仍压缩中间轮次')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 10, 3) }])
	const graph = pure.buildGraph(sessions, 'LONG', new Set(), {}, 'S0', 'LONG:8', opts({ keyNodes: new Set(['LONG:8']), focusMode: true }))
	const all = keys(graph)
	check(all.includes('LONG:3') && all.includes('LONG:8') && all.includes('LONG:12'), '切过去之后仍保留分支首节点、焦点和分支尾节点')
	check(!all.includes('LONG:4') && !all.includes('LONG:9'), '切过去之后中间轮次仍折成数字')
	check(graph.nodes.filter((node) => node.synthetic === 'gap').length === 2, '焦点前后各有一个省略段，才能继续导航')
}

console.log('用例 10：当前链上的焦点不做中间压缩')
{
const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 2, 3) }])
const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:4', opts({ keyNodes: new Set(['S0:4']) }))
const all = keys(graph)
check(all.includes('S0:1') && all.includes('S0:4') && all.includes('S0:6'), '当前链保持完整展开')
check(graph.nodes.every((node) => node.synthetic !== 'gap'), '当前链不凭空出现省略段')
}

console.log('用例 11：新提问即使是空 prompt，也应成为最后提问节点')
{
	const sessions = tree([])
	sessions[0].turns.push({ turn: 7, seq: 700, time: 7, prompt: '' })
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:7', opts({ keyNodes: new Set(['S0:7']) }))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	check(byKey.get('S0:7').keyReasons.includes('question'), '新生成的节点要立刻成为最后提问')
	check(!byKey.get('S0:6').keyReasons.includes('question'), '旧节点的最后提问标记必须移走')
}

console.log('用例 3c：关键节点统一记在节点的 keyNode 字段上')
{
	const bTurns = turns('B', 5, 3)
	bTurns[2].prompt = 'B5 question'
	bTurns[2].answer = 'ok'
	const cTurns = turns('C', 2, 4)
	cTurns[0].compacted = true
	const sessions = tree([
		{ id: 'B', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: bTurns },
		{ id: 'C', createdAt: 3, parentId: 'S0', forkTurn: 4, turns: cTurns },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ branchWindow: 1, keyNodes: new Set(['B:5']), expanded: new Set(['B:3', 'C:4']) }))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	check(byKey.get('B:5').keyNode === true && byKey.get('B:5').keyReasons.includes('navigation') && !byKey.get('B:5').keyReasons.includes('question'), '点过的节点要把 navigation 足迹置 true；最后提问仍在当前会话')
	check(byKey.get('S0:2').keyNode === true && byKey.get('S0:2').keyReasons.includes('fork'), '分叉点要算关键节点')
	check(byKey.get('B:3').keyNode === false, '分支首节点不自动成为关键节点')
	check(byKey.get('S0:6').keyNode === true && byKey.get('S0:6').keyReasons.includes('question'), '当前会话最后一轮是最后提问')
	check(byKey.get('C:4').keyNode === false, '侧分支首节点和压缩节点不该自动成为关键节点')
}

report()
