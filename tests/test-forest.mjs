/**
 * 会话森林：树归属键、allTrees、树级标注 / 最近树。
 * 跑法：node tests/test-forest.mjs
 * @module test-forest
 */
import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()

const A = {
	id: 'A', cwd: '/x', title: '会话A',
	turns: [1, 2, 3, 4].map((turn) => ({ turn, seq: turn * 10, endSeq: turn * 10 + 5, time: turn, prompt: '第' + turn + '问', done: true })),
}
const B = {
	id: 'B', cwd: '/x', parentId: 'A', forkTurn: 2, title: '会话B',
	turns: [
		{ turn: 1, seq: 1, time: 1, inherited: true, done: true },
		{ turn: 2, seq: 2, time: 2, inherited: true, done: true },
		{ turn: 3, seq: 3, endSeq: 8, time: 3, prompt: 'B3', done: true },
		{ turn: 4, seq: 4, endSeq: 9, time: 4, prompt: 'B4', done: true },
	],
}
const sessions = [A, B]

console.log('用例 1：未剪开的树只有一个树归属键，根节点仍沿用 root:<会话>')
{
	const graph = pure.buildGraph(sessions, 'A')
	check(graph.treeKey === 'root:A', '当前树归属键该是 root:A，实际 ' + graph.treeKey)
	check(graph.owner === 'root:A', '未剪开树的 owner 该是根节点')
	check(Array.isArray(graph.allTrees) && graph.allTrees.length === 1, 'allTrees 该只有一棵树')
	const tree = graph.allTrees[0]
	check(tree.key === 'root:A' && tree.defaultSessionId === 'A', '树卡片该指向 root:A / 会话 A')
	check(tree.navigable === true, '有会话尾巴的树该能打开')
	check(tree.sessions.includes('A') && tree.sessions.includes('B'), '同一棵树的会话都要登记')
	check(pure.treeKeyOf('A:2') === 'root:A:2', '节点归属键要折成树键（剪点才是树归属）')
}

console.log('用例 1b：同一个 root 下的两条无父会话是两棵树，不能被并成一棵')
{
	const C = {
		id: 'C', cwd: '/x', title: '会话C',
		turns: [{ turn: 1, seq: 1, endSeq: 2, time: 5, prompt: 'C1', done: true }],
	}
	const forest = pure.forestTrees([A, C], {})
	const keys = forest.map((tree) => tree.key).sort()
	check(keys.join(',') === 'root:A,root:C', '两条无父会话该各成一棵树，实际 ' + keys.join(','))
	const treeC = forest.find((tree) => tree.key === 'root:C')
	check(treeC !== undefined && treeC.defaultSessionId === 'C', '第二棵树该指向会话 C')
	check(treeC.navigable === true, '第二棵树有尾巴，该能打开')
	const graph = pure.buildGraph([A], 'A')
	check(graph.allTrees.length === 1 && graph.allTrees[0].key === 'root:A', '当前树只该把当前树喂给 buildGraph')
}

console.log('用例 2：剪开之后出现两棵树，旧树和剪开树各自有自己的键')
{
	const graph = pure.buildGraph(sessions, 'A', new Set(['A:2']))
	check(graph.treeKey === 'root:A:2', '当前树该是剪开的 root:A:2，实际 ' + graph.treeKey)
	const keys = graph.allTrees.map((tree) => tree.key).sort()
	check(keys.join(',') === 'root:A,root:A:2', 'allTrees 该同时有旧树和剪开树，实际 ' + keys.join(','))
	const oldTree = graph.allTrees.find((tree) => tree.key === 'root:A')
	const cutTree = graph.allTrees.find((tree) => tree.key === 'root:A:2')
	check(oldTree !== undefined && cutTree !== undefined, '两棵树都要在 allTrees 里')
	check(cutTree.defaultSessionId === 'A', '剪开树默认打开它自己的会话')
	check(cutTree.navigable === true, '剪开树该能打开')
	check(oldTree.navigable === false, '只剩前缀的旧树不该放进森林列表')
	check(oldTree.key !== cutTree.key, '两棵树的键不能撞')
	check(pure.treeKeyOf('A:2') === 'root:A:2' && pure.treeKeyOf('A:3') === 'root:A:3', '剪点 / 后面的节点各自归到剪开树')
}

console.log('用例 3：树图标独立于收藏，最近树按最近打开排序、去重、有上限')
{
	localStorage.clear()
	const first = pure.writeTreeIcon('root:A', 'char:树')
	check(first['root:A'] === 'char:树', '树图标该写进 treeIcons')
	check(pure.readTreeIcons()['root:A'] === 'char:树', '树图标该能读回来')
	check(pure.readFavorites().size === 0, '写树图标不该顺手收藏')
	pure.writeTreeIcon('root:A', '')
	check(!('root:A' in pure.readTreeIcons()), '恢复默认该删掉这一条')

	let recent = pure.nextRecentTrees([], 'root:A')
	recent = pure.nextRecentTrees(recent, 'root:B')
	recent = pure.nextRecentTrees(recent, 'root:A')
	check(recent.join(',') === 'root:A,root:B', '最近树该新的在前并去重，实际 ' + recent.join(','))
	for (let i = 0; i < 12; i += 1) recent = pure.nextRecentTrees(recent, 'root:' + i)
	check(recent.length === pure.TREE_RECENTS_MAX, '最近树最多留 ' + pure.TREE_RECENTS_MAX + ' 条')
	pure.writeRecentTree('root:C')
	check(pure.readRecentTrees()[0] === 'root:C', '写最近树后读回来新的在前')
}

console.log('用例 4：根节点自动标签 —— 四字两行（T15），且手填 / 全局图标优先')
{
	check(pure.firstGlyphOf('  主对话标题') === '主', '该取标题第一个字，并忽略前导空白')
	check(pure.firstGlyphOf('👨‍👩‍👧 一家人') === '👨‍👩‍👧', 'ZWJ 组合 emoji 该整个算一个字')
	check(pure.firstGlyphOf('   ') === '', '全空白没有首字')
	// T15 起默认四字两行：三字标题降成 2+1
	check(pure.rootIconOf('主对话', { auto: true }) === 'char2:主对|话', '自动开关打开时该写 char2:<动词>|<名词>（这里没有动词，取开头四字窗口的 2+1）')
	check(pure.rootIconOf('主对话', { auto: false }) === '', '自动开关关掉时不该有自动图标')
	check(pure.rootIconOf('', { auto: true }) === '', '没有标题时不该凭空造一个字')
	check(pure.rootIconOf('主对话', { auto: true, own: 'char:手' }) === 'char:手', '单树手填图标必须压过自动首字')
	check(pure.rootIconOf('主对话', { auto: true, globalIcon: 'char:◆' }) === '', '全局根节点 Unicode 是明确设置，不能被自动首字盖掉')
	check(pure.rootIconOf('主对话', { auto: true, globalIcon: 'img:' + 'a'.repeat(32) }) === '', '全局根节点图片也要挡住自动首字')
	check(pure.rootIconOf('主对话', { auto: true, globalIcon: 'hexagon' }) === 'char2:主对|话', '全局只是 CSS 形状时，自动标签该顶替它')
}

console.log('用例 5：快捷树按首次出现槽位固定，活动不换位，满了才按最久没活动淘汰')
{
	const trees = [
		{ key: 'root:A', lastAt: 10 },
		{ key: 'root:B', lastAt: 30 },
		{ key: 'root:C', lastAt: 20 },
		{ key: 'root:D', lastAt: 5 },
		{ key: 'root:E', lastAt: 40 },
	]
	const slots = new Map()
	const first = pure.orderForestQuick(trees, ['root:B', 'root:C'], 'root:A', 4, slots)
	check(first.map((tree) => tree.key).join(',') === 'root:A,root:B,root:C', '首次顺序该按树出现顺序，当前树不置顶也不额外插队：' + first.map((tree) => tree.key).join(','))

	// 活动时间 / 传入顺序都变了，槽位不能跟着变。
	const shuffled = [trees[4], trees[3], trees[2], trees[1], trees[0]]
	const second = pure.orderForestQuick(shuffled, ['root:E', 'root:C', 'root:B'], 'root:E', 4, slots)
	check(second.map((tree) => tree.key).join(',') === 'root:B,root:C,root:E', '活动或切树不该重排快捷图标：' + second.map((tree) => tree.key).join(','))

	// 五个候选、上限四个：当前树保留，淘汰 lastAt 最小的 D，而不是截断数组尾巴。
	const third = pure.orderForestQuick(trees, ['root:B', 'root:C', 'root:D', 'root:E'], 'root:A', 4, slots)
	check(third.map((tree) => tree.key).join(',') === 'root:A,root:B,root:C,root:E', '满了该淘汰最久没活动的 D，实际：' + third.map((tree) => tree.key).join(','))
}

console.log('用例 4：每棵树记住最后打开的会话')
{
	localStorage.clear()
	pure.writeTreeSession('root:A', 'A')
	pure.writeTreeSession('root:A:2', 'B')
	const all = pure.readTreeSessions()
	check(all['root:A'] === 'A' && all['root:A:2'] === 'B', '树 → 最后会话该各自独立')
}

report()
