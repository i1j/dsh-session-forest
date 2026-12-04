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
	const turnsS0 = turns('S0', 6)
	// 夹具里固定 S0 是整棵树最后一次提问；否则空 prompt 的侧枝会被当成主干。
	turnsS0[turnsS0.length - 1].time = 100
	turnsS0[turnsS0.length - 1].seq = 10000
	return [{ id: 'S0', createdAt: 1, turns: turnsS0 }, ...extra]
}

const keys = (graph) => graph.nodes.map((node) => node.key)
const opts = (extra) => Object.assign({ maxBranchColumns: 5, favorites: new Set() }, extra || {})

console.log('用例 1：没有关键节点的分支只留 ├N 标识')
{
	const sessions = tree([
		{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) },
		{ id: 'NEAR', createdAt: 3, parentId: 'S0', forkTurn: 4, turns: turns('NEAR', 2, 5) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({}))
	const all = keys(graph)
	check(!all.includes('NEAR:5') && !all.includes('OLD:3'), '没有关键节点的侧分支一律不画节点')
	const fork = graph.nodes.find((node) => node.key === 'S0:2')
	check(fork.branchRoots !== undefined && fork.branchRoots[0].key === 'OLD:3', '远分支要挂在分叉节点的 branchRoots 上')
	const nearFork = graph.nodes.find((node) => node.key === 'S0:4')
	check(nearFork.branchRoots !== undefined && nearFork.branchRoots[0].key === 'NEAR:5', '近但没有关键节点的分支也只留 ├N')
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
	check(markers === 2, `上限 1 时另外两条分支该各留一个 ├N，实际 ${markers}`)
	check(one.nodes.filter((node) => node.entry !== undefined && node.session.id !== 'S0').length === 2, '只展开一条 2 轮的关键分支；1–2 轮直接显示，不折成省略段')

	const all = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ maxBranchColumns: 0, favorites: new Set(['A:3', 'B:4', 'C:5']) }))
	check(['A:3', 'B:4', 'C:5'].every((key) => keys(all).includes(key)), '0 表示不限制，三条分支都该展开')
	check(all.nodes.every((node) => !node.branchRoots), '不限制时不该有 ├N')
}

console.log('用例 3：运行中 / 收藏等强信号分支自动展开')
{
	const running = tree([{ id: 'RUN', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('RUN', 2, 3), running: true }])
	const one = pure.buildGraph(running, 'S0', new Set(), {}, 'S0', 'S0:5', opts({}))
	check(keys(one).includes('RUN:3'), '运行中的分支即使很远也要展开第一个节点')
	const longRunning = tree([{ id: 'RUN', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('RUN', 5, 3), running: true }])
	const long = pure.buildGraph(longRunning, 'S0', new Set(), {}, 'S0', 'S0:5', opts({}))
	check(keys(long).includes('RUN:3') && keys(long).includes('RUN:7'), '运行中只保留分支首节点和最后存活节点')
	check(keys(long).includes('RUN:4') && keys(long).includes('RUN:6'), '中间只有 3 轮时直接显示，不折成 n')
	check(!long.nodes.some((node) => node.synthetic === 'gap'), '3 轮以内不产生省略段')

	const keyed = tree([{ id: 'B', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('B', 5, 3) }])
	const two = pure.buildGraph(keyed, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ favorites: new Set(['B:5']) }))
	check(['B:3', 'B:4', 'B:5', 'B:6', 'B:7'].every((key) => keys(two).includes(key)), '关键节点前后都不到 4 轮，整条直接显示')
	check(!two.nodes.some((node) => node.synthetic === 'gap'), '1–3 个隐藏轮次不该折成省略段')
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
	check(fork !== undefined && fork.branchRoots !== undefined && fork.branchRoots[0].key === 'A:3', '足迹分支仍以 ├N 保留入口')
	check(!keys(graph).includes('B:4'), '没有足迹的分支仍按预算折掉')
}

console.log('用例 4：没有关键节点时只留第一个节点，后续全折成数字')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 8, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ expanded: new Set(['LONG:3']) }))
	const gap = graph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'LONG:3')
	check(gap !== undefined, '8 轮的单链该折出省略段')
	check(gap.count === 6 && gap.hiddenNodes.length === 6, '分支尾巴要留，中间的 6 轮进省略段')
	check(gap.label === '6', '省略段标签直接用数字')
	check(gap.parent.key === 'LONG:3' && gap.children.length === 1 && gap.children[0].key === 'LONG:10', '省略段接在分支最后一个节点前面')
	check(keys(graph).includes('LONG:10'), '展开分支的最后一个节点也要出现在图上')
	check(!keys(graph).includes('LONG:4') && !keys(graph).includes('LONG:9'), '中间轮次不再直接出现在图上')
	const closed = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ expanded: new Set(['LONG:3']), collapsed: new Set(['LONG:3']) }))
	check(!keys(closed).includes('LONG:10'), '折回后分支最后一个节点也退出关键节点清单')
}

console.log('用例 4b：展开分支内部的分叉点必须保留，分支标识不能挂到省略段')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 8, 3) },
		{ id: 'B', createdAt: 3, parentId: 'A', forkTurn: 4, turns: turns('B', 6, 5) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ expanded: new Set(['A:3']) }))
	const fork = graph.nodes.find((node) => node.key === 'A:4')
	check(fork !== undefined, '展开分支内部的 A:4 是分叉点，必须画出来，不能折进数字')
	check((fork && fork.branchRoots || []).some((one) => one.key === 'B:5'), 'B:5 的 N 入口要挂在真实分叉节点 A:4 上')
	check(!graph.nodes.some((node) => node.synthetic !== undefined && (node.branchRoots || []).length > 0), '分支标识不能挂到省略段数字上')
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
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ maxBranchColumns: 2 }))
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

console.log('用例 7：省略段显示两位数字，100 轮以上才写小写 n')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 16, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:9', opts({ expanded: new Set(['LONG:3']) }))
	const gap = graph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'LONG:3')
	check(gap !== undefined && gap.count > 9 && gap.label === String(gap.count), `10–99 轮该显示两位数字，实际 ${gap && gap.label}`)

	const huge = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 110, 3) }])
	const hugeGraph = pure.buildGraph(huge, 'S0', new Set(), {}, 'S0', 'S0:9', opts({ expanded: new Set(['LONG:3']) }))
	const hugeGap = hugeGraph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'LONG:3')
	check(hugeGap !== undefined && hugeGap.count > 99 && hugeGap.label === 'n', `100 轮以上该写小写 n，实际 ${hugeGap && hugeGap.label}`)
}

console.log('用例 8：点击 ├N 后，手动展开的分支不再被折掉')
{
	const sessions = tree([{ id: 'OLD', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('OLD', 2, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ expanded: new Set(['OLD:3']) }))
	check(keys(graph).includes('OLD:3'), '手动展开后该出现第一个节点')
	check(keys(graph).includes('OLD:4'), '手动展开后分支最后一个节点也要出现')
}

console.log('用例 9：切到侧分支节点时，1–3 个窗口外节点直接显示')
{
const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 10, 3) }])
const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'LONG:8', opts({ keyNodes: new Set(['LONG:8']), focusMode: true }))
const all = keys(graph)
check(all.includes('LONG:3') && all.includes('LONG:8'), '分支首节点和焦点要保留')
for (let turn = 5; turn <= 11; turn += 1) check(all.includes('LONG:' + turn), `焦点前后 3 个节点要保留：LONG:${turn}`)
check(all.includes('LONG:4') && all.includes('LONG:12'), '窗口外只剩 1 轮时直接显示，不折成 n')
check(!graph.nodes.some((node) => node.synthetic === 'gap'), '1–3 个隐藏轮次不产生省略段')
}

console.log('用例 9b：点击跳转把当前会话切到侧分支后，仍按窗口显示')
{
	const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 10, 3) }])
	const graph = pure.buildGraph(sessions, 'LONG', new Set(), {}, 'S0', 'LONG:8', opts({ keyNodes: new Set(['LONG:8']), focusMode: true }))
	const all = keys(graph)
	check(all.includes('LONG:3') && all.includes('LONG:8'), '切过去之后仍保留分支首节点和焦点')
	check(all.includes('LONG:4') && all.includes('LONG:12'), '切过去之后 1–3 个窗口外节点仍直接显示')
	check(!graph.nodes.some((node) => node.synthetic === 'gap'), '没有超过 3 的连续隐藏段，就不该有省略段')
}

console.log('用例 10：没有显式焦点时主链也只保留窗口')
{
const sessions = tree([{ id: 'LONG', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('LONG', 2, 3) }])
const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:4', opts({ keyNodes: new Set(['S0:4']) }))
const all = keys(graph)
check(all.includes('S0:1') && all.includes('S0:2') && all.includes('S0:6'), '主链只藏 1 轮时直接显示，不折成省略段')
check(!graph.nodes.some((node) => node.synthetic === 'gap' && node.parent.key === 'root:S0'), '1 轮不该产生省略段')
}

console.log('用例 12：主链只保留最后 5 个节点，焦点前后各 3 个')
{
	const turnsS0 = turns('S0', 20)
	for (let i = 0; i < turnsS0.length; i += 1) turnsS0[i].time = i + 1
	const sessions = [{ id: 'S0', createdAt: 1, turns: turnsS0 }]
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', undefined, opts({}))
	const all = keys(graph)
	check(!all.includes('S0:15') && all.includes('S0:16') && all.includes('S0:20'), '无焦点时只留最后提问前 5 个节点')
	const hidden = graph.nodes.find((node) => node.synthetic === 'gap' && node.parent.key === 'root:S0')
	check(hidden !== undefined && hidden.count === 15, '前面 15 个节点折成一个省略段')
	const focused = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:4', opts({ focusMode: true }))
	const focusedKeys = keys(focused)
	for (let turn = 1; turn <= 7; turn += 1) check(focusedKeys.includes('S0:' + turn), `焦点前后 3 个节点要保留：S0:${turn}`)
	check(!focusedKeys.includes('S0:8'), '焦点窗口之外继续折叠')
}

console.log('用例 13：maxBranchColumns 按真实列数收口')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 4, 3) },
		{ id: 'A1', createdAt: 3, parentId: 'A', forkTurn: 3, turns: turns('A1', 2, 4) },
		{ id: 'A2', createdAt: 4, parentId: 'A', forkTurn: 3, turns: turns('A2', 2, 4) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ maxBranchColumns: 1, favorites: new Set(['A:3', 'A1:4', 'A2:4']) }))
	check(graph.maxColumn <= 1, `列预算 1 时不该画出 ${graph.maxColumn} 列`)
}

console.log('用例 14：树根是独立节点类型')
{
	const graph = pure.buildGraph(tree([]), 'S0', new Set(), {}, 'S0', 'S0:5', opts({}))
	check(graph.nodes[0].root === true, '图根节点要标 root')
	check(pure.SPECIAL_SHAPE_ROWS.some((row) => row.key === 'treeRoot' && row.shape === 'treeRootShape'), '根节点要有独立的形状设置项')
}

console.log('用例 14b：展开中的分支头必须保留，不能被折成省略段')
{
	const sessions = tree([{ id: 'H', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('H', 3, 3) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ favorites: new Set(['H:4']) }))
	const all = keys(graph)
	check(all.includes('H:3'), '分支头 H:3 即使自己不是关键节点也要留下')
	const fork = graph.nodes.find((node) => node.key === 'S0:2')
	check(fork.openBranches !== undefined && fork.openBranches.some((one) => one.root.key === 'H:3'), '分叉点要记得这条展开分支')
	check(!graph.nodes.some((node) => node.synthetic === 'gap' && node.parent.key === 'S0:2'), '分叉点下不能直接挂省略段，必须先是分支头')
}

console.log('用例 14c：分叉后沿当前路径走的第一节必须留下')
{
	// 两个分支都算当前路径：A 是焦点所在，B 是整棵树最后一次提问。
	// 只留分叉点的话，compactPath 会从 S0:2 直接接 …n…，分支头和分支后的
	// 第一个节点一起消失，rail 上既没有 ┌ / ┬ 可画，也点不到折回。
	const aTurns = turns('A', 10, 3)
	const bTurns = turns('B', 10, 3)
	bTurns[bTurns.length - 1].time = 200
	bTurns[bTurns.length - 1].seq = 20000
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: aTurns },
		{ id: 'B', createdAt: 3, parentId: 'S0', forkTurn: 2, turns: bTurns },
	])
	const graph = pure.buildGraph(sessions, 'A', new Set(), {}, 'S0', 'A:8', opts({ focusMode: true }))
	const all = keys(graph)
	check(all.includes('A:3'), '焦点分支 A 的第一节 A:3 必须留下')
	check(all.includes('B:3'), '最后提问分支 B 的第一节 B:3 必须留下')
	const fork = graph.nodes.find((node) => node.key === 'S0:2')
	check(!graph.nodes.some((node) => node.synthetic === 'gap' && node.parent === fork), '分叉点下不能直接挂省略段，必须先画分支头')
	const open = (fork.openBranches || []).map((one) => one.root.key)
	check(open.includes('A:3') && open.includes('B:3'), '当前路径上的两个分支头都要登记 openBranches；rail 再过滤掉同列延续')
	const folded = pure.buildGraph(sessions, 'A', new Set(), {}, 'S0', 'A:8', opts({ focusMode: true, collapsed: new Set(['B:3']) }))
	const foldedFork = folded.nodes.find((node) => node.key === 'S0:2')
	check(!keys(folded).includes('B:3'), '点 B 分支头的折回后，B 这整条从图上收起')
	check((foldedFork.branchRoots || []).some((one) => one.key === 'B:3'), '收起后分叉点要留 B 的 N 入口')
	check((foldedFork.openBranches || []).some((one) => one.root.key === 'A:3'), '另一条路径分支仍然可折，不被一起折掉')
}

console.log('用例 14d：二级分支也要能折回')
{
	// S0 → A → B：B 是二级分支。把 A、B 都展开后，B 的父节点 A:3
	// 在压缩后往往只剩 B 一个可见孩子；不能因此就丢掉它的折回热区。
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 6, 3) },
		{ id: 'B', createdAt: 3, parentId: 'A', forkTurn: 3, turns: turns('B', 4, 4) },
		{ id: 'C', createdAt: 4, parentId: 'A', forkTurn: 3, turns: turns('C', 4, 4) },
	])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: new Set(['A:3', 'B:4']) }))
	const a3 = graph.nodes.find((node) => node.key === 'A:3')
	const a8 = graph.nodes.find((node) => node.key === 'A:8')
	const b7 = graph.nodes.find((node) => node.key === 'B:7')
	check(a8 !== undefined && a8.keyReasons.includes('navigation'), '展开分支 A 的最后一个节点 A:8 要算关键节点')
	check(b7 !== undefined && b7.keyReasons.includes('navigation'), '展开分支 B 的最后一个节点 B:7 也要算关键节点')
	check(keys(graph).includes('B:4'), '前提：二级分支 B:4 已展开')
	check(!keys(graph).includes('C:4'), 'A 展开只展开这一层；未点开的 C:4 不能跟着露头')
	check((a3.openBranches || []).some((one) => one.root.key === 'B:4'), '已展开的 B:4 要登记 openBranches')
	check((a3.branchRoots || []).some((one) => one.key === 'C:4'), '未展开的 C:4 要留 N 入口，不能折成 …n…')

	const opened = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: new Set(['A:3', 'B:4', 'C:4']) }))
	const openedA3 = opened.nodes.find((node) => node.key === 'A:3')
	check(keys(opened).includes('C:4'), '点开 C:4 之后它才露头')
	check((openedA3.openBranches || []).some((one) => one.root.key === 'C:4'), '点开 C:4 后要登记 openBranches，rail 才有折回热区')

	const folded = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: new Set(['A:3', 'B:4', 'C:4']), collapsed: new Set(['C:4']) }))
	const foldedA3 = folded.nodes.find((node) => node.key === 'A:3')
	check(!keys(folded).includes('C:4'), '二级分支折回后整条子树收起')
	check(!folded.nodes.some((node) => node.synthetic === 'gap' && node.key.includes('C:4')), '折回后不能留下代表 C:4 的省略段 n')
	check((foldedA3.branchRoots || []).some((one) => one.key === 'C:4'), '二级分支折回后要在 A:3 上留 N 入口')
	check((foldedA3.openBranches || []).some((one) => one.root.key === 'B:4'), '折 C 不能把同级的 B 也折掉')
}

console.log('用例 15：展开中的分支能折回，并优先于强信号')
{
	const sessions = tree([{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 2, 3) }])
	const open = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ favorites: new Set(['A:3']) }))
	const fork = open.nodes.find((node) => node.key === 'S0:2')
	check(fork.openBranches !== undefined && fork.openBranches.some((one) => one.root.key === 'A:3'), '展开的分支要在父节点记 openBranches，供折回点击区使用')
	const closed = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ favorites: new Set(['A:3']), collapsed: new Set(['A:3']) }))
	check(!keys(closed).includes('A:3'), '用户折回后强信号也不该把它重新撑开')
	const closedFork = closed.nodes.find((node) => node.key === 'S0:2')
	check(closedFork.branchRoots !== undefined && closedFork.branchRoots[0].key === 'A:3', '折回后仍保留 ├N 入口')
}

console.log('用例 16：焦点在分支节点上时，子会话里的后续 3 个节点也要展开')
{
	const sessions = tree([{ id: 'F', createdAt: 2, parentId: 'S0', forkTurn: 4, turns: turns('F', 6, 5) }])
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:4', opts({ focusMode: true }))
	const all = keys(graph)
	for (const key of ['F:5', 'F:6', 'F:7']) check(all.includes(key), `焦点后面跨会话的 ${key} 该展开`)
	check(!all.includes('F:9'), '只展开焦点后 3 个节点，不把整条子会话全摊开')
}

console.log('用例 11：新提问即使是空 prompt，也应成为最后提问节点')
{
	const sessions = tree([])
	sessions[0].turns.push({ turn: 7, seq: 10100, time: 110, prompt: '' })
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:7', opts({ keyNodes: new Set(['S0:7']) }))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	check(byKey.get('S0:7').keyReasons.includes('question'), '新生成的节点要立刻成为最后提问')
	check(!byKey.get('S0:6').keyReasons.includes('question'), '旧节点的最后提问标记必须移走')
}

console.log('用例 11b：跨会话的最后提问看时间，不看各自 seq')
{
	const s0 = turns('S0', 6)
	// 父分支的 seq 很大、时间更早；子分支从自己的 seq 1 起，但时间更晚。
	s0[5].seq = 600
	s0[5].time = 1000
	const b = turns('B', 2, 5)
	b[1].seq = 100
	b[1].time = 1200
	const sessions = [
		{ id: 'S0', createdAt: 1, turns: s0 },
		{ id: 'B', createdAt: 2, parentId: 'S0', forkTurn: 4, turns: b },
	]
	const graph = pure.buildGraph(sessions, 'B', new Set(), {}, 'S0', undefined, opts({}))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	check(byKey.get('B:6').keyReasons.includes('question'), '子会话里更晚的提问必须接替最后提问')
	check(byKey.get('S0:6') === undefined || !byKey.get('S0:6').keyReasons.includes('question'), '旧父分支的 seq 再大也不能继续占着最后提问')
	check(graph.spineSessionId === 'B' && graph.spineKey === 'B:6', '脊柱分支要指向最后提问所在的会话，摘要优先与根节点提示都用它')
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
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ keyNodes: new Set(['B:5']), expanded: new Set(['B:3', 'C:4']) }))
	const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
	check(byKey.get('B:5').keyNode === true && byKey.get('B:5').keyReasons.includes('navigation') && !byKey.get('B:5').keyReasons.includes('question'), '点过的节点要把 navigation 足迹置 true；最后提问仍在当前会话')
	check(byKey.get('S0:2') === undefined || !byKey.get('S0:2').keyReasons.includes('fork'), '普通分叉点不再自动成为关键节点')
	check(byKey.get('B:3').keyNode === true && byKey.get('B:3').keyReasons.includes('navigation'), '手动展开的分支首节点要进入关键节点清单')
	check(byKey.get('S0:6').keyNode === true && byKey.get('S0:6').keyReasons.includes('question'), '当前会话最后一轮是最后提问')
	check(byKey.get('C:4').keyNode === true && byKey.get('C:4').keyReasons.includes('navigation'), '手动展开的侧分支首节点也要进入关键节点清单')
	const folded = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:5', opts({ keyNodes: new Set(['B:5']), expanded: new Set() }))
	const foldedByKey = new Map(folded.nodes.map((node) => [node.key, node]))
	check(foldedByKey.get('B:3') === undefined || foldedByKey.get('B:3').keyNode === false, '折回后分支首节点要退出关键节点清单')
}

console.log('用例 17：根节点总开关展开 / 收起所有层级的分支')
{
	const sessions = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 6, 3) },
		{ id: 'B', createdAt: 3, parentId: 'A', forkTurn: 3, turns: turns('B', 2, 4) },
		{ id: 'C', createdAt: 4, parentId: 'S0', forkTurn: 4, turns: turns('C', 2, 5) },
	])
	// 根节点“展开所有分支”走的就是手动逐条展开的 expanded 集合：
	// 列预算压到 1 也不能把已展开的分支折回 N；分支内部超过 3 轮的隐藏段仍要折成 n。
	const expandKeys = new Set(['A:3', 'B:4', 'C:5'])
	const all = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: expandKeys, maxBranchColumns: 1, expandAll: true }))
	const allKeys = keys(all)
	const allByKey = new Map(all.nodes.map((node) => [node.key, node]))
	check(['A:3', 'A:8', 'B:4', 'B:5', 'C:5', 'C:6'].every((key) => allKeys.includes(key)), '展开所有分支要露出每一级分支的头和尾')
	check(!allKeys.includes('A:4'), '展开所有分支后，4 轮以上的隐藏段仍要折成 n，不能把每一轮都铺开')
	check(all.nodes.some((node) => node.synthetic === 'gap' && node.parent.key === 'A:3' && node.count === 4), '展开所有分支后，4 轮隐藏段要有一个省略段 n')
	check(all.nodes.every((node) => !(node.branchRoots || []).length), '已展开的分支不能被列预算折回 N')
	check((allByKey.get('S0:2').openBranches || []).some((one) => one.root.key === 'A:3'), '一级分支 A:3 要登记为展开')
	check((allByKey.get('A:3').openBranches || []).some((one) => one.root.key === 'B:4'), '二级分支 B:4 也要登记为展开')
	check((allByKey.get('A:8').keyReasons || []).includes('navigation'), '展开分支 A 的最后一个节点也要成为关键节点')
	check((allByKey.get('C:6').keyReasons || []).includes('navigation'), '展开分支 C 的最后一个节点也要成为关键节点')
	// 省略段会把尾巴重新挂到 gap 下；一个节点只能有一个父，depth 也必须是父 + 1。
	const parented = all.nodes.filter((node) => node.parent !== undefined)
	check(parented.every((node) => (node.parent.children || []).includes(node)), '节点必须真的在父节点的 children 里，不能只改 parent 指针')
	check(parented.every((node) => node.depth === node.parent.depth + 1), '节点 depth 必须是父 depth + 1')

	// 回归 4c 那类结构：外层分支的省略段不能把内层已展开分支的尾巴抢走。
	// 抢走后 tail 会同时挂在两条父链下，rail 上画出一段横向回折线。
	const nested = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 6, 3) },
		{ id: 'Q', createdAt: 3, parentId: 'A', forkTurn: 7, turns: [] },
		{ id: 'R', createdAt: 4, parentId: 'Q', forkTurn: 7, turns: turns('R', 3, 8) },
	])
	const nestedGraph = pure.buildGraph(nested, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: new Set(['A:3', 'R:8']), expandAll: true }))
	const nestedByKey = new Map(nestedGraph.nodes.map((node) => [node.key, node]))
	const tail = nestedByKey.get('R:10')
	check(tail !== undefined, '内层已展开分支的尾巴要留在图上')
	check(tail !== undefined && tail.parent !== undefined && (tail.parent.children || []).includes(tail), '内层尾巴只能挂在它自己的父链下')
	check(tail !== undefined && tail.parent !== undefined && nestedByKey.get('R:8') !== undefined && tail.depth === nestedByKey.get('R:8').depth + 2, '内层尾巴要在自己的支路上（头 → n → 尾），不能回到外层行')
	check(tail !== undefined && tail.parent !== undefined && tail.column === nestedByKey.get('R:8').column, '内层尾巴必须和分支头同列')

	// 同一个分叉点的兄弟分支：编号小的先占靠近主干的列，编号大的继续向左。
	const ordered = tree([
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 1, 3) },
		{ id: 'C', createdAt: 4, parentId: 'S0', forkTurn: 2, turns: turns('C', 1, 3) },
	])
	const orderedGraph = pure.buildGraph(ordered, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ expanded: new Set(['A:3', 'C:3']) }))
	const orderedSeat = new Map(orderedGraph.nodes.filter((node) => node.entry !== undefined).map((node) => [node.key, node]))
	check(orderedSeat.get('A:3').column < orderedSeat.get('C:3').column, '同一分叉的兄弟分支按首节点编号从小到大向左排：A:3 比 C:3 更靠右')

	const closed = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:6', opts({ collapseAll: true }))
	const closedKeys = keys(closed)
	const closedByKey = new Map(closed.nodes.map((node) => [node.key, node]))
	check(!closedKeys.includes('A:3') && !closedKeys.includes('B:4') && !closedKeys.includes('C:5'), '完全收起要收起所有层级的侧分支')
	check((closedByKey.get('S0:2').branchRoots || []).some((one) => one.key === 'A:3'), '收起后一级分支留 N 入口')
	check(closedKeys.includes('S0:6'), '完全收起不能收起当前提问链本身')
}

console.log('用例 18：双击摘要列表的「展开全部节点」不折分支、也不折轮次')
{
	const longS0 = turns('S0', 12)
	const sessions = [
		{ id: 'S0', createdAt: 1, turns: longS0 },
		{ id: 'A', createdAt: 2, parentId: 'S0', forkTurn: 2, turns: turns('A', 8, 3) },
		{ id: 'B', createdAt: 3, parentId: 'A', forkTurn: 3, turns: turns('B', 6, 4) },
	]
	const graph = pure.buildGraph(sessions, 'S0', new Set(), {}, 'S0', 'S0:12', opts({ maxBranchColumns: 1, expandAllNodes: true }))
	const all = keys(graph)
	check(!graph.nodes.some((node) => node.synthetic !== undefined), '展开全部节点后不该再留省略段 / 分支标识')
	check(graph.nodes.every((node) => !(node.branchRoots || []).length), '展开全部节点后不该再折任何分支')
	for (let turn = 1; turn <= 12; turn += 1) check(all.includes('S0:' + turn), '主链每一轮都该在图上：S0:' + turn)
	for (let turn = 3; turn <= 10; turn += 1) check(all.includes('A:' + turn), '一级分支每一轮都该在图上：A:' + turn)
	for (let turn = 4; turn <= 9; turn += 1) check(all.includes('B:' + turn), '二级分支每一轮都该在图上：B:' + turn)
	const parented = graph.nodes.filter((node) => node.parent !== undefined)
	check(parented.every((node) => (node.parent.children || []).includes(node)), '展开全部节点后父子链仍要自洽')
	check(parented.every((node) => node.depth === node.parent.depth + 1), '展开全部节点后 depth 仍要压实')
}

report()
