/**
 * 局部细节视图（local-panel.js）—— 组件级用例。
 *
 * 钉住三件事：树只改焦点不跳聊天；摘要卡才跳；窄屏两栏会改成上下。
 * /detail 的 HTTP 外壳在 test-detail / test-http 里，这里只喂一个假 fetch。
 *
 * @module test-local-panel
 */

import { check, h, loadClient, mount, report, tick } from './test-kit.mjs'

const { __pure: pure } = await loadClient()
const { LocalPanel, SidebarLocalView, buildGraph, publishPanelState } = pure

const turns = (id, count) => Array.from({ length: count }, (_, i) => ({ turn: i + 1, seq: (i + 1) * 10, time: i + 1, prompt: id + ' 第' + (i + 1) + '问', done: true }))
const sessions = [
	{ id: 'A', createdAt: 1, title: '会话 A', turns: turns('A', 4) },
	{ id: 'B', createdAt: 2, parentId: 'A', forkTurn: 2, title: '会话 B', turns: turns('B', 3) },
]
const graph = buildGraph(sessions, 'A')
const node = (key) => graph.nodes.find((one) => one.key === key)

const calls = []
const props = {
	api: {},
	fullGraph: graph,
	focus: node('A:2'),
	sessionId: 'A',
	onFocus: (one) => calls.push(['focus', one.key]),
	onJump: (one) => calls.push(['jump', one.turn]),
	onClose: () => calls.push(['close']),
}

console.log('用例 1：挂起来有整棵树和焦点轮摘要')
{
	globalThis.fetch = async () => ({
		ok: true,
		json: async () => ({ turns: [
			{ turn: 2, seq: 20, prompt: '第二问', answer: '第二答', summary: '第二轮的摘要' },
			{ turn: 3, seq: 30, prompt: '第三问', answer: '', summary: '' },
		] }),
	})
	const panel = mount(h(LocalPanel, props))
	await tick()
	check(panel.byText('会话 A · #2') !== undefined, '标题该带会话名和焦点轮')
	check(panel.byText('#2 第二问') !== undefined || panel.byText('第二问') !== undefined, '摘要卡该显示焦点轮的提问')
	check(panel.byText('第二轮的摘要') !== undefined, '有 L2 摘要时该显示摘要全文')
	check(panel.byText('摘要未生成') !== undefined, '没有摘要的轮要明确提示，而不是留白')

	const treeRows = panel.findAll((el) => el.tag === 'button' && el.props['data-local-focus'] !== undefined)
	check(treeRows.length === graph.nodes.length, `整棵树该有 ${graph.nodes.length} 行，实际 ${treeRows.length}`)
	panel.unmount()
}

console.log('用例 2：点树只改焦点，点摘要卡才跳')
{
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [] }) })
	calls.length = 0
	const panel = mount(h(LocalPanel, props))
	await tick()
	const b3 = panel.find((el) => el.tag === 'button' && el.props.title === '#3 B 第3问')
	check(b3 !== undefined, '树上该有 B:3')
	if (b3 === undefined) { panel.unmount(); report(); }
	panel.fire(b3, 'onClick')
	check(calls.length === 1 && calls[0][0] === 'focus' && calls[0][1] === 'B:3', '单击树节点只改焦点')
	panel.fire(b3, 'onDoubleClick')
	check(calls.some((one) => one[0] === 'jump' && one[1] === 3), '双击树节点才跳聊天')
	panel.unmount()
}

console.log('用例 3：窄屏两栏改成上下')
{
	const old = globalThis.window.innerWidth
	globalThis.window.innerWidth = 600
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [] }) })
	const panel = mount(h(LocalPanel, props))
	await tick()
	const body = panel.find((el) => el.style && el.style.flexDirection !== undefined)
	check(body !== undefined && body.style.flexDirection === 'column', '窄屏内容区该竖向排列')
	panel.unmount()
	globalThis.window.innerWidth = old
}

console.log('用例 4：关闭按钮')
{
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [] }) })
	calls.length = 0
	const panel = mount(h(LocalPanel, props))
	await tick()
	const close = panel.find((el) => el.props['aria-label'] === '关闭局部视图')
	check(close !== undefined, '该有关闭按钮')
	panel.fire(close, 'onClick')
	check(calls.some((one) => one[0] === 'close'), '点关闭要回调 onClose')
	panel.unmount()
}

console.log('用例 5：宿主有右侧栏时，tab 页按 params 找焦点')
{
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [{ turn: 2, seq: 20, prompt: '侧栏第二问', answer: '', summary: '侧栏摘要' }] }) })
	publishPanelState({ sessionId: 'A', graph, fullGraph: graph })
	const jumps = []
	const info = {
		tab: {
			navigation: { params: { session: 'A', turn: 2, key: 'A:2' } },
			actions: { close: () => {} },
		},
	}
	const panel = mount(h(SidebarLocalView, { api: { jump: (...args) => jumps.push(args) }, useTabInfo: () => info }))
	await tick()
	check(panel.byText('会话 A · #2') !== undefined, '右侧栏页该按 params 找到焦点轮')
	check(panel.byText('侧栏摘要') !== undefined, '右侧栏页该显示 L2 摘要')
	const card = panel.byText('侧栏第二问')
	check(card !== undefined, '摘要卡该出现')
	if (card !== undefined) panel.fire(card, 'onClick')
	check(jumps.length === 1 && jumps[0][0] === 'A' && jumps[0][1] === 2, '点摘要卡要叫 api.jump')
	panel.unmount()
}

console.log('用例 6：右侧栏没有参数 / 树没准备好时给空态')
{
	publishPanelState({ sessionId: undefined, graph: undefined, fullGraph: undefined })
	const empty = mount(h(SidebarLocalView, { api: {}, useTabInfo: () => ({ tab: { navigation: { params: {} }, actions: {} } }) }))
	await tick()
	check(empty.byText('没有焦点轮次') !== undefined, '缺参数该显示空态')
	empty.unmount()
}

report()
