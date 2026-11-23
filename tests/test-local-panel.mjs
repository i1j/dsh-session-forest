/**
 * 局部细节视图：rail 可见节点卡片（不画第二棵树）。
 *
 * 钉住：卡片按 rail 顺序、注释行带形状 / 颜色 / #turn / 压缩 / 话题标记，
 * 正文是 user / agent 两格；点卡片跳到卡片自己的会话。
 *
 * @module test-local-panel
 */

import { check, h, loadClient, mount, report, tick } from './test-kit.mjs'

const { __pure: pure } = await loadClient()
const { LocalPanel, SidebarLocalView, buildGraph, publishPanelState, panelHover, panelHoverLabel, fitCardText, cardHeaderText, sortPanelCards } = pure

const turns = (id, count) => Array.from({ length: count }, (_, i) => ({ turn: i + 1, seq: (i + 1) * 10, time: i + 1, prompt: id + ' 第' + (i + 1) + '问', done: true }))
const sessions = [
	{ id: 'A', createdAt: 1, title: '会话 A', turns: turns('A', 4) },
	{ id: 'B', createdAt: 2, parentId: 'A', forkTurn: 2, title: '会话 B', turns: turns('B', 3) },
]
const graph = buildGraph(sessions, 'A')

/**
 * 把一棵图压成 rail 发布的卡片描述。测试只关心字段形状，颜色固定成蓝色。
 * @param g - buildGraph 的结果
 * @returns 卡片数组
 */
const cardsOf = (g) => g.nodes
	.filter((node) => node.entry !== undefined)
	.map((node) => {
		const l2 = node.key === 'A:2'
		return {
			key: node.key,
			sessionId: node.session.id,
			sessionTitle: node.session.title,
			no: node.no,
			turn: node.entry.turn,
			seq: node.entry.seq,
			depth: node.depth,
			column: node.column,
			compression: l2 ? 'l2' : 'normal',
			state: l2 ? 'current' : 'normal',
			color: '#58a6ff',
			dashed: false,
			shape: { value: 'circle', radius: '50%', spin: false },
			iconPx: 13,
			topicId: l2 ? 2 : undefined,
			rewound: false,
		}
	})

const cards = cardsOf(graph)
const calls = []
const props = {
	cards,
	activeKey: 'A:2',
	title: '会话 A',
	onJump: (card) => calls.push(['jump', card.sessionId, card.turn]),
	onClose: () => calls.push(['close']),
}

/**
 * 每个轮次返回自己的 user / agent，方便断言卡片没有串数据。
 * @param url - /detail 的地址
 * @returns fetch 的假响应
 */
const detailFetch = async (url) => {
	const parsed = new URL(String(url), 'http://dsh.test')
	const turn = Number(parsed.searchParams.get('turn'))
	return {
		ok: true,
		json: async () => ({ turns: [{ turn, seq: turn * 10, prompt: 'U' + turn, answer: 'A' + turn }] }),
	}
}

console.log('用例 1：只列 rail 卡片，unfold 摘要行不进列表')
{
	globalThis.fetch = detailFetch
	calls.length = 0
	const panel = mount(h(LocalPanel, props))
	await tick(10)
	const a2Card = cards.find((card) => card.key === 'A:2')
	const a2No = a2Card.no === undefined || a2Card.no === null ? a2Card.turn : a2Card.no
	check(panel.byText('会话 A · #' + a2No) !== undefined, '标题该带会话名和焦点节点编号')
	check(panel.byText('#' + a2No) !== undefined, 'user 提问前该显示节点编号 #' + a2No)
	check(panel.byText('U2') !== undefined, '焦点卡的 user 该显示')
	check(panel.byText('A2') !== undefined, '焦点卡的 agent 该显示')
	check(panel.findAll((el) => el.props['data-local-focus'] !== undefined).length === 0, '不能再画第二棵会话树')
	check(panel.find((el) => el.props['data-local-card'] === 'A:2') !== undefined, '焦点卡该存在')
	check(panel.find((el) => el.props.title === cardHeaderText(a2Card)) !== undefined, '注释行该带节点编号 / L2 / 话题 T2')
	const labels = panel.findAll((el) => el.textContent === 'user：' || el.textContent === 'agent：')
	check(labels.length === 0, '卡片不再显示 user / agent 标签，实际 ' + labels.length)
	const boldUser = panel.findAll((el) => el.textContent === 'U2' && el.style !== undefined && Number(el.style.fontWeight) === 600)
	check(boldUser.length >= 1, '提问该用粗体')
	const dividers = panel.findAll((el) => el.tag === 'div' && el.style !== undefined && typeof el.style.borderTop === 'string' && el.style.borderTop.includes('solid'))
	check(dividers.length >= cards.length, '提问与回答之间该有横线，实际 ' + dividers.length)
	check(panel.findAll((el) => el.tag === 'div' && el.style !== undefined && typeof el.style.borderRight === 'string').length === 0, '卡片不再有竖排标识栏')
	check(panel.findAll((el) => el.style !== undefined && (el.style.textShadow !== undefined || el.style.filter !== undefined)).length === 0, '卡片不要阴影')
	const clamped = panel.findAll((el) => el.style !== undefined && el.style.WebkitLineClamp !== undefined)
	check(clamped.length === cards.length * 2, '默认所有卡片都折叠：每张问题的 2 行 + 回答的 1 行，实际 ' + clamped.length)
	check(clamped.filter((el) => el.style.WebkitLineClamp === 2).length === cards.length, '提问该 clamp 到 2 行')
	check(clamped.filter((el) => el.style.WebkitLineClamp === 1).length === cards.length, '简略态回答该 clamp 到 1 行')
	const compactQuestion = panel.findAll((el) => el.textContent === 'U2' && el.style !== undefined && el.style.fontSize !== undefined)[0]
	const compactReply = panel.findAll((el) => el.textContent === 'A2' && el.style !== undefined && el.style.fontSize !== undefined)[0]
	check(compactQuestion !== undefined && parseFloat(compactQuestion.style.fontSize) === 12, '紧凑提问该是 12px')
	check(compactReply !== undefined && parseFloat(compactReply.style.fontSize) === 11, '紧凑回答该比提问小一号')
	const toggle = panel.find((el) => el.tag === 'button' && el.textContent === '展开全部')
	check(toggle !== undefined, '面板标题该有展开全部按钮')
	if (toggle !== undefined) panel.fire(toggle, 'onClick')
	await tick()
	check(panel.byText('收起其余') !== undefined, '切到全文后按钮该变成收起其余')
	check(panel.findAll((el) => el.style !== undefined && el.style.WebkitLineClamp !== undefined).length === 0, '全文模式不该再 clamp')
	panel.unmount()
}

console.log('用例 1d：卡片按节点编号排序，不按 rail 传入顺序')
{
	globalThis.fetch = detailFetch
	const reversed = cards.slice().reverse()
	const sorted = sortPanelCards(reversed)
	const noOf = (card) => (Number.isFinite(card.no) ? card.no : card.turn)
	check(sorted.every((card, index) => index === 0 || noOf(sorted[index - 1]) <= noOf(card)), '排序结果应按 node.no 递增')
	const panel = mount(h(LocalPanel, Object.assign({}, props, { cards: reversed })))
	await tick(10)
	const shown = panel.findAll((el) => typeof el.props['data-local-card'] === 'string').map((el) => el.props['data-local-card'])
	check(JSON.stringify(shown) === JSON.stringify(sorted.map((card) => card.key)), '卡片 DOM 顺序应按节点编号，实际 ' + shown.join(','))
	panel.unmount()
}

console.log('用例 1a：提问行保持用户原文，turn_hdl 不能冒充')
{
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [{ turn: 2, seq: 20, prompt: '原始提问', answer: '回答', folded: { level: 'l2' }, turnHdl: '第二轮要旨' }] }) })
	const one = cards.filter((card) => card.key === 'A:2')
	const panel = mount(h(LocalPanel, Object.assign({}, props, { cards: one })))
	await tick(10)
	check(panel.byText('原始提问') !== undefined, '提问行必须显示原提问')
	check(panel.byText('第二轮要旨') === undefined, 'turn_hdl 不能替换提问原文')
	panel.unmount()

	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [{ turn: 1, seq: 10, prompt: '普通原始提问', answer: '回答', turnHdl: '普通轮要旨' }] }) })
	const ordinary = cards.filter((card) => card.key === 'A:1')
	const normal = mount(h(LocalPanel, Object.assign({}, props, { cards: ordinary })))
	await tick(10)
	check(normal.byText('普通原始提问') !== undefined, '普通轮提问行也必须是原文')
	check(normal.byText('普通轮要旨') === undefined, '普通轮的 turn_hdl 也不能替换原文')
	normal.unmount()
}

console.log('用例 1b：鼠标移上卡片展开全文，并通知 rail 高亮')
{
	globalThis.fetch = detailFetch
	const panel = mount(h(LocalPanel, props))
	await tick(10)
	const before = panel.findAll((el) => el.style !== undefined && el.style.WebkitLineClamp !== undefined).length
	const b3 = panel.find((el) => el.props['data-local-card'] === 'B:3')
	check(b3 !== undefined, 'B:3 卡片该存在')
	if (b3 !== undefined) panel.fire(b3, 'onMouseEnter')
	await tick()
	check(panelHover() === 'B:3', '悬停应发布卡片 key，实际 ' + panelHover())
	const b3Card = cards.find((card) => card.key === 'B:3')
	check(panelHoverLabel() === cardHeaderText(b3Card), 'rail 编号要用卡片发布的节点编号，实际 ' + panelHoverLabel())
	check(panel.findAll((el) => el.style !== undefined && el.style.WebkitLineClamp !== undefined).length < before, '悬停卡应展开，其余仍折叠')
	const q3 = panel.findAll((el) => el.textContent === 'U3' && el.style !== undefined && el.style.fontSize !== undefined).pop()
	const a3 = panel.findAll((el) => el.textContent === 'A3' && el.style !== undefined && el.style.fontSize !== undefined).pop()
	check(q3 !== undefined && a3 !== undefined && parseFloat(q3.style.fontSize) === parseFloat(a3.style.fontSize), '全文里回答和提问同字号，实际 ' + (q3 && q3.style.fontSize) + ' / ' + (a3 && a3.style.fontSize))
	if (b3 !== undefined) panel.fire(b3, 'onMouseLeave')
	await tick()
	check(panelHover() === undefined && panelHoverLabel() === '', '移出应清掉悬停 key / label')
	panel.unmount()
}

console.log('用例 1c：rail 焦点让对应卡片选中并展开')
{
	globalThis.fetch = detailFetch
	const panel = mount(h(LocalPanel, { ...props, focusKey: 'B:3' }))
	await tick(10)
	const b3 = panel.find((el) => el.props['data-local-card'] === 'B:3')
	check(b3 !== undefined && b3.props['data-local-selected'] === '1', 'B:3 该被标成 rail 焦点卡')
	check(b3 !== undefined && typeof b3.props.style.outline === 'string' && b3.props.style.outline.includes('#58a6ff'), '焦点卡该有蓝色外框')
	const a2 = panel.find((el) => el.props['data-local-card'] === 'A:2')
	check(a2 !== undefined && a2.props['data-local-selected'] === '0', '其它卡不该被选中')
	const clamps = panel.findAll((el) => el.style !== undefined && el.style.WebkitLineClamp !== undefined)
	check(clamps.length === (cards.length - 1) * 2, '焦点卡展开，其余仍折叠')
	panel.unmount()
}

console.log('用例 2b：/detail 返回别的轮次时，不能拿第一轮冒充这张卡')
{
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [{ turn: 9, seq: 90, prompt: '错误轮次', answer: '错误回答' }] }) })
	const one = cards.filter((card) => card.key === 'A:2')
	const panel = mount(h(LocalPanel, { ...props, cards: one }))
	await tick(10)
	check(panel.byText('错误轮次') === undefined && panel.byText('错误回答') === undefined, '不能显示返回里的第一轮')
	check(panel.byText('#' + one[0].no) !== undefined, '卡片编号仍应是节点编号 #' + one[0].no)
	panel.unmount()
}

console.log('用例 2：卡片按 rail 顺序排列，点卡片跳到卡片自己的会话')
{
	globalThis.fetch = detailFetch
	calls.length = 0
	const panel = mount(h(LocalPanel, props))
	await tick(10)
	const keys = panel.findAll((el) => el.props['data-local-card'] !== undefined).map((el) => el.props['data-local-card'])
	check(keys[0] === 'A:1' && keys.includes('B:3'), '卡片该按 depth / 列顺序列出，实际 ' + JSON.stringify(keys))
	const b3 = panel.find((el) => el.props['data-local-card'] === 'B:3')
	check(b3 !== undefined, 'B:3 卡片该存在')
	if (b3 !== undefined) panel.fire(b3, 'onClick')
	check(calls.length === 1 && calls[0][0] === 'jump' && calls[0][1] === 'B' && calls[0][2] === 3, '点 B:3 该跳 B 的同一个 turn')
	panel.unmount()
}

console.log('用例 3：关闭按钮')
{
	globalThis.fetch = detailFetch
	calls.length = 0
	const panel = mount(h(LocalPanel, props))
	await tick(10)
	const close = panel.find((el) => el.props['aria-label'] === '关闭局部视图')
	check(close !== undefined, '该有关闭按钮')
	panel.fire(close, 'onClick')
	check(calls.some((one) => one[0] === 'close'), '点关闭要回调 onClose')
	panel.unmount()
}

console.log('用例 4：右侧栏页只按发布的 rail 卡片渲染')
{
	globalThis.fetch = detailFetch
	publishPanelState({ sessionId: 'A', graph, cards, focusKey: 'A:2' })
	const jumps = []
	const info = { tab: { navigation: { params: { session: 'A', turn: 2, key: 'A:2' } }, actions: { close: () => {} } } }
	const panel = mount(h(SidebarLocalView, { api: { jump: (...args) => jumps.push(args) }, useTabInfo: () => info }))
	await tick(10)
	check(panel.byText('U2') !== undefined, '侧栏该显示焦点轮的 user')
	check(panel.findAll((el) => el.props['data-local-focus'] !== undefined).length === 0, '侧栏也不该画第二棵树')
	const b3 = panel.find((el) => el.props['data-local-card'] === 'B:3')
	check(b3 !== undefined, '侧栏该列出 rail 上可见的 B:3 卡片')
	if (b3 !== undefined) panel.fire(b3, 'onClick')
	check(jumps.length === 1 && jumps[0][0] === 'B' && jumps[0][1] === 3, '侧栏点 B:3 该跳 B 的同一个 turn')
	panel.unmount()
}

console.log('用例 4b：rail 隐藏后，tab 参数里的 cards 还能撑住内容')
{
	globalThis.fetch = detailFetch
	publishPanelState({ sessionId: 'A', graph: undefined, cards: [], focusKey: undefined })
	const jumps = []
	const info = { tab: { navigation: { params: { session: 'A', turn: 2, key: 'A:2', cards } }, actions: { close: () => {} } } }
	const panel = mount(h(SidebarLocalView, { api: { jump: (...args) => jumps.push(args) }, useTabInfo: () => info }))
	await tick(10)
	check(panel.byText('U2') !== undefined, 'panel-bridge 为空时也要用 params.cards 渲染')
	const b3 = panel.find((el) => el.props['data-local-card'] === 'B:3')
	check(b3 !== undefined, 'params.cards 里的 B:3 该出现')
	if (b3 !== undefined) panel.fire(b3, 'onClick')
	check(jumps.length === 1 && jumps[0][0] === 'B' && jumps[0][1] === 3, '参数回退里的卡片仍然跳 B')
	panel.unmount()
}

console.log('用例 5：没有参数 / 没有 rail 卡片时给空态')
{
	publishPanelState({ sessionId: 'A', graph: undefined, cards: [], focusKey: undefined })
	const noParams = mount(h(SidebarLocalView, { api: {}, useTabInfo: () => ({ tab: { navigation: { params: {} }, actions: {} } }) }))
	await tick()
	check(noParams.byText('对话局部：在左侧对话树上中键点一个节点') !== undefined, '缺参数且无卡片时给可操作提示')
	noParams.unmount()

	publishPanelState({ sessionId: 'A', graph: undefined, cards, focusKey: undefined })
	const restored = mount(h(SidebarLocalView, { api: {}, useTabInfo: () => ({ tab: { navigation: { params: {} }, actions: {} } }) }))
	await tick(10)
	check(restored.byText('U1') !== undefined, '宿主重启后丢参数时，用 rail cards 恢复一个焦点卡')
	restored.unmount()

	publishPanelState({ sessionId: 'A', graph: undefined, cards: [], focusKey: undefined })
	const empty = mount(h(SidebarLocalView, { api: {}, useTabInfo: () => ({ tab: { navigation: { params: { session: 'A', turn: 2 } }, actions: {} } }) }))
	await tick()
	check(empty.byText('导轨当前没有可显示的节点') !== undefined, '没有卡片该显示空态')
	empty.unmount()
}

console.log('用例 6：注释行标记和文本压缩')
{
	check(cardHeaderText({ turn: 71, compression: 'l2', topicId: 2 }) === '#71 L2 T2', '注释行文本该是 #71 L2 T2')
	check(cardHeaderText({ turn: 3, compression: 'normal' }) === '#3', '普通轮不硬塞状态')
	const shortText = fitCardText('短'.repeat(120))
	check(shortText.fontSize === pure.CARD_FONT_MAX && shortText.truncated === false, '120 字以内该用最大字号，不截断')
	const mid = fitCardText('中'.repeat(121))
	check(mid.fontSize === 11 && mid.truncated === false, '121..300 字该缩到 11px')
	const long = fitCardText('长'.repeat(301))
	check(long.fontSize === pure.CARD_FONT_MIN && long.truncated === false, '301..600 字该缩到最小字号')
	const tooLong = fitCardText('超'.repeat(pure.CARD_TEXT_MAX + 1))
	check(tooLong.fontSize === pure.CARD_FONT_MIN, '超过最大字数时停最小字号')
	check(tooLong.truncated === true && [...tooLong.text].length <= pure.CARD_TEXT_MAX && tooLong.text.endsWith('…'), '最小字号仍超才截断并加省略号')
}

console.log('用例 7：长文不按字数截断，紧凑态只靠行数收')
{
	const longPrompt = '提'.repeat(700)
	const longAnswer = '答'.repeat(700)
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ turns: [{ turn: 2, seq: 20, prompt: longPrompt, answer: longAnswer }] }) })
	const one = cards.filter((card) => card.key === 'A:2')
	const panel = mount(h(LocalPanel, { ...props, cards: one }))
	await tick(10)
	const bodies = panel.findAll((el) => (el.tag === 'div' || el.tag === 'span') && el.style !== undefined && el.style.fontSize !== undefined && typeof el.textContent === 'string' && el.textContent.length === 700)
	check(bodies.length === 2, '长提问和长回答都该完整保留，实际 ' + bodies.length)
	check(bodies.every((el) => el.style.fontSize === (el.textContent[0] === '提' ? '12px' : '11px')), '紧凑态提问 12px、回答 11px')
	check(bodies.every((el) => !el.textContent.endsWith('…')), '不再按 600 字截断正文')
	const toggle = panel.find((el) => el.tag === 'button' && el.textContent === '展开全部')
	if (toggle !== undefined) panel.fire(toggle, 'onClick')
	await tick()
	const fullBodies = panel.findAll((el) => el.style !== undefined && el.style.fontSize !== undefined && typeof el.textContent === 'string' && el.textContent.length === 700)
	check(fullBodies.length === 2 && fullBodies.every((el) => parseFloat(el.style.fontSize) === 12), '全文态提问和回答同字号 12px，且不截断')
	panel.unmount()
}

report()
