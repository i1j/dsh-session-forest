/**
 * 局部细节视图：中键节点后打开。
 *
 * 左 / 上：整棵会话树（**不参与导轨的横向折叠**）；
 * 右 / 下：焦点前后几轮的摘要卡（数据来自 /detail）。
 *
 * 它先是 shell.overlay 里的浮层；宿主有 sidebarRight 时换成右侧栏的事另做，
 * 但这一层的树 / 卡数据模型不变。
 */
import { h, react } from './runtime.js'
import { C } from './const.js'
import { getJson } from './net.js'
import { panelState, subscribePanel } from './panel-bridge.js'

const FONT = '-apple-system,"Segoe UI","PingFang SC",sans-serif'

/**
 * 焦点前后几轮的摘要卡。
 * @param props - {api, fullGraph, focus, sessionId, onFocus, onJump, onClose}
 */
export function LocalPanel(props) {
	const { fullGraph, focus, sessionId, onFocus, onJump, onClose } = props
	const sidebar = props.variant === 'sidebar'
	const focusTurn = focus !== undefined && focus !== null && focus.entry !== undefined ? focus.entry.turn : undefined
	const [data, setData] = react.useState(null)
	const treeRef = react.useRef(null)

	react.useEffect(() => {
		if (focusTurn === undefined) return undefined
		let alive = true
		setData({ loading: true, turns: [] })
		getJson('/detail', { session: sessionId, turn: String(focusTurn), radius: '4' })
			.then((body) => { if (alive) setData({ loading: false, turns: body.turns || [] }) })
			.catch((error) => { if (alive) setData({ loading: false, turns: [], error: String(error && error.message ? error.message : error) }) })
		return () => { alive = false }
	}, [sessionId, focusTurn])

	// 焦点变化时把树里的那一行滚进视野；不改变聊天滚动。
	react.useEffect(() => {
		const root = treeRef.current
		if (root === null || root === undefined) return
		const row = root.querySelector && root.querySelector('[data-local-focus="1"]')
		if (row !== undefined && row !== null && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
	}, [focus && focus.key])

	const nodes = ((fullGraph && fullGraph.nodes) || [])
		.filter((node) => node.synthetic === undefined)
		.slice()
		.sort((left, right) => left.depth - right.depth || (left.entry && left.entry.time || 0) - (right.entry && right.entry.time || 0))
	const labelOf = (node) => {
		if (node.kind === 'empty') return '新对话'
		return '#' + node.entry.turn + ' ' + ((node.entry.prompt || '').slice(0, 46) || '（没有提问预览）')
	}
	const focused = (node) => focus !== undefined && focus !== null && node.key === focus.key
	const narrow = typeof window !== 'undefined' && window.innerWidth < 760

	const tree = h('div', {
		ref: treeRef,
		style: { flex: narrow ? '0 0 42%' : '1 1 52%', minWidth: 0, overflowY: 'auto', borderRight: narrow ? 0 : '1px solid ' + C.line, borderBottom: narrow ? '1px solid ' + C.line : 0, padding: '4px 0' },
	}, nodes.map((node) => h('button', {
		key: node.key, type: 'button',
		'data-local-focus': focused(node) ? '1' : '0',
		onClick: () => onFocus(node),
		onDoubleClick: () => { if (node.entry !== undefined) onJump(node.entry) },
		style: { display: 'block', width: '100%', padding: '3px 8px 3px ' + (8 + Math.min(10, node.depth) * 10) + 'px', border: 0, background: focused(node) ? 'rgba(88,166,255,.16)' : 'transparent', color: focused(node) ? C.text : C.muted, textAlign: 'left', font: '11px/1.45 ' + FONT, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
		title: labelOf(node),
	}, labelOf(node))))

	const cards = data === null || data.loading === true
		? h('div', { style: { padding: '10px', color: C.muted, font: '12px/1.5 ' + FONT } }, '读取局部记录…')
		: data.error !== undefined
			? h('div', { style: { padding: '10px', color: C.muted, font: '12px/1.5 ' + FONT } }, '读不到：' + data.error)
			: h('div', { style: { padding: '2px 0' } }, (data.turns || []).map((entry) => h('button', {
				key: 'c' + entry.turn, type: 'button',
				onClick: () => onJump(entry),
				style: { display: 'block', width: '100%', padding: '7px 9px', border: 0, borderTop: '1px solid ' + C.line, background: entry.turn === focusTurn ? 'rgba(88,166,255,.10)' : 'transparent', color: C.text, textAlign: 'left', font: '12px/1.5 ' + FONT, cursor: 'pointer' },
			}, [
				h('div', { key: 'h', style: { color: C.muted, font: '11px/1.4 ' + FONT } }, '#' + entry.turn + (entry.folded && entry.folded.level === 'l2' ? ' · L2 摘要' : '') + (entry.rewound === true ? ' · 已撤回' : '') + (entry.l1Folds ? ' · L1×' + entry.l1Folds : '')),
				h('div', { key: 'p', style: { marginTop: '2px', whiteSpace: 'pre-wrap' } }, entry.prompt || '（没有提问预览）'),
				entry.summary ? h('div', { key: 's', style: { marginTop: '4px', padding: '4px 6px', borderLeft: '2px solid ' + C.line, color: C.muted, whiteSpace: 'pre-wrap' } }, entry.summary) : h('div', { key: 'ns', style: { marginTop: '3px', color: C.muted, fontSize: '11px' } }, '摘要未生成'),
				entry.answer ? h('div', { key: 'a', style: { marginTop: '4px', color: C.muted, whiteSpace: 'pre-wrap' } }, entry.answer) : null,
			].filter(Boolean))))

	return h('div', {
		style: sidebar
			? { position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.card, overflow: 'hidden', pointerEvents: 'auto' }
			: { position: 'fixed', left: '8px', top: '8px', width: narrow ? 'calc(100vw - 16px)' : 'min(760px, calc(100vw - 32px))', height: 'calc(100vh - 16px)', zIndex: 60, display: 'flex', flexDirection: 'column', border: '1px solid ' + C.line, borderRadius: '8px', background: C.card, boxShadow: '0 10px 36px rgba(0,0,0,.35)', overflow: 'hidden', pointerEvents: 'auto' },
	}, [
		h('div', { key: 't', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 9px', borderBottom: '1px solid ' + C.line, font: '12px/1.4 ' + FONT, color: C.text } }, [
			h('span', { key: 'n', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (focus && focus.session && focus.session.title ? focus.session.title : '局部详情') + (focus && focus.entry ? ' · #' + focus.entry.turn : '')),
			sidebar ? null : h('button', { key: 'x', type: 'button', 'aria-label': '关闭局部视图', onClick: onClose, style: { border: 0, background: 'transparent', color: C.muted, cursor: 'pointer', font: '14px/1' } }, '×'),
		]),
		h('div', { key: 'b', style: { display: 'flex', flexDirection: narrow ? 'column' : 'row', flex: 1, minHeight: 0 } }, [tree, h('div', { key: 'c', style: { flex: '1 1 48%', minWidth: 0, overflowY: 'auto' } }, cards)]),
	])
}

/**
 * 右侧栏里的局部页。
 *
 * Rail 把当前树发布到 panel-bridge；这里只按 tab 的 navigation.params 找焦点。
 * 服务晚到 / 树还没算好时给空态，不抛错。
 */
export function SidebarLocalView(props) {
	const api = (props && props.api) || {}
	const useTabInfo = props && props.useTabInfo
	let info
	try {
		info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
	} catch {
		info = undefined
	}
	const params = (info && info.tab && info.tab.navigation && info.tab.navigation.params) || {}
	const [shared, setShared] = react.useState(() => panelState())
	const [focused, setFocused] = react.useState(null)
	react.useEffect(() => subscribePanel(() => setShared(panelState())), [])

	const graph = shared.fullGraph || shared.graph
	const wanted = typeof params.key === 'string' ? params.key : undefined
	const found = graph && wanted !== undefined ? graph.nodes.find((node) => node.key === wanted) : undefined
	react.useEffect(() => {
		if (found !== undefined) setFocused(found)
	}, [found && found.key, graph])

	if (params.session === undefined || params.turn === undefined) {
		return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '没有焦点轮次')
	}
	if (graph === undefined || found === undefined) {
		return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '会话森林还没准备好')
	}
	return h(LocalPanel, {
		variant: 'sidebar',
		fullGraph: graph,
		focus: focused || found,
		sessionId: params.session,
		onFocus: (node) => setFocused(node),
		onJump: (entry) => api.jump(params.session, entry.turn, entry.seq),
		onClose: () => {
			const actions = info && info.tab && info.tab.actions
			if (actions && typeof actions.close === 'function') actions.close()
		},
	})
}
