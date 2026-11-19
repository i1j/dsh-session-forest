/**
 * 横向折叠树：分支关联度、摘要节点、省略段节点。
 *
 * 这里只测**显示模型**，不测画法：折叠发生在分列之前，所以断言的是节点还在不在、
 * 摘要节点挂在哪、后面的节点 depth 有没有重新压实。
 *
 * @module test-fold-tree
 */

import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()

/** 造一条会话的连续轮次。 */
const turns = (id, count, from = 1) => Array.from({ length: count }, (_, i) => ({
	turn: from + i, seq: (from + i) * 100, time: from + i, prompt: id + ' #' + (from + i),
}))

/** 一条主会话 + 若干从它岔出去的会话。 */
function tree(extra) {
	return [{ id: 'S0', createdAt: 1, turns: turns('S0', 6) }, ...extra]
}

const keys = (graph) => graph.nodes.map((node) => node.key)

console.log('用例 1：远分支折成摘要节点，近分支照常展开')
{
	const sessions = tree([
		{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) },
		{ id: 'NEAR', createdAt: 3, parentId: 'S0', forkTurn: 4, turns: turns('NEAR', 2, 5) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 1, maxBranchColumns: 5, favorites: new Set() })
	const all = keys(graph)
	check(all.includes('NEAR:5') && all.includes('NEAR:6'), '离焦点 1 层的分支该展开')
	check(!all.includes('OLD:3') && !all.includes('OLD:4'), '离焦点 3 层的分支该折掉')
	const summary = graph.nodes.find((node) => node.synthetic === 'branches')
	check(summary !== undefined && summary.parent.key === 'S0:2', '摘要节点该挂在分叉点 S0:2 下面')
	check(summary.count === 1 && summary.hiddenBranches.length === 1 && summary.hiddenBranches[0].key === 'OLD:3', '摘要节点要记住被藏起来的那条分支')
	check(summary.depth === 3, '摘要节点占分叉点的下一行')
	check(summary.active === false && summary.canDetach === false, '摘要节点不是当前路径，也不能分离')
}

console.log('用例 2：maxBranchColumns 是硬上限；0 = 不限制')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 2, 3) },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 3, turns: turns('B', 2, 4) },
		{ id: 'C', createdAt: 4, parentId: 'S0', forkTurn: 4, turns: turns('C', 2, 5) },
	])
	const one = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 20, maxBranchColumns: 1, favorites: new Set() })
	const summaries = one.nodes.filter((node) => node.synthetic === 'branches')
	check(summaries.length === 2 && summaries.reduce((sum, node) => sum + node.count, 0) === 2, '上限 1 时另两条分支该各自在自己的分叉点折成摘要节点')
	check(one.nodes.filter((node) => node.entry !== undefined && node.session.id !== 'S0' && node.session.id !== undefined).length === 2, '只该展开一条侧分支')

	const all = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 20, maxBranchColumns: 0, favorites: new Set() })
	check(all.nodes.filter((node) => node.synthetic === 'branches').length === 0, '0 表示不限制，不该再有分支摘要')
	check(['A:3', 'B:4', 'C:5'].every((key) => keys(all).includes(key)), '三条分支都该展开')
}

console.log('用例 3：强信号（运行中 / 未读 / 收藏）不受分支窗口限制')
{
	const running = tree([{ id: 'RUN', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('RUN', 2, 3), running: true }])
	const one = pure.buildGraph(running, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 1, maxBranchColumns: 0, favorites: new Set() })
	check(keys(one).includes('RUN:3') && keys(one).includes('RUN:4'), '运行中的分支即使很远也要展开')

	const unread = tree([{ id: 'NEW', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('NEW', 1, 3), completed: true }])
	const two = pure.buildGraph(unread, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 1, maxBranchColumns: 0, favorites: new Set('NEW:3') })
	check(keys(two).includes('NEW:3'), '收藏的分支要展开')
}

console.log('用例 4：展开的侧分支里，长单链折成 ⋯N 省略段节点')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 8, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', { branchWindow: 20, maxBranchColumns: 5, favorites: new Set() })
	const gap = graph.nodes.find((node) => node.synthetic === 'gap')
	check(gap !== undefined, '8 轮的单链该折出省略段节点')
	check(gap.count === 6 && gap.hiddenNodes.length === 6, '中间 6 轮该进省略段')
	check(gap.label === '6', '省略段标签直接用数字，不带省略号')
	check(gap.parent.key === 'LONG:3' && gap.children[0].key === 'LONG:10', '省略段接在头尾之间')
	check(keys(graph).includes('LONG:4') === false && keys(graph).includes('LONG:9') === false, '中间的轮次不再直接出现在图上')
	check(gap.children[0].depth === gap.parent.depth + 2, '省掉几轮后 depth 要重新压实')
}

console.log('用例 5：不传 foldOptions 时保持旧图，不偷偷折叠')
{
	const sessions = tree([{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5')
	check(keys(graph).every((key) => !key.startsWith('fold:')), '旧调用方不该看到摘要节点')
	check(keys(graph).includes('OLD:3'), '旧调用方该看到全部分支')
}

console.log('用例 6：折叠后 parent / depth / children 仍然自洽')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 6, 3) },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 3, turns: turns('B', 2, 4) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', { branchWindow: 0, maxBranchColumns: 2, favorites: new Set() })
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

console.log('用例 7：省略超过 9 轮时标签只写 N，避免超出节点宽度')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 16, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:9', { branchWindow: 20, maxBranchColumns: 5, favorites: new Set() })
	const gap = graph.nodes.find((node) => node.synthetic === 'gap')
	check(gap !== undefined && gap.count > 9 && gap.label === 'N', `超过 9 轮该写 N，实际 ${gap && gap.label}`)
}

report()
