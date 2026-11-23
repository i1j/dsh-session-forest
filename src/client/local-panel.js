/**
 * 局部细节视图：中键节点后打开。
 *
 * 不再画第二棵会话树。只把 rail 这一帧真正展开的节点按顺序列成卡片：
 * 提问、横线、回答。鼠标移到卡片上时展开全文，并让 rail 高亮对应节点、
 * 在节点旁显示编号 tip。
 *
 * 卡片数据按需从 /detail 取；rail 只负责把可见节点的标记描述发布过来。
 */
import { h, react } from './runtime.js'
import { C } from './const.js'
import { getJson } from './net.js'
import { panelFocus, panelState, publishPanelHover, subscribePanel, subscribePanelFocus } from './panel-bridge.js'

const FONT = '-apple-system,"Segoe UI","PingFang SC",sans-serif'

/** 局部卡单个字段最多显示多少字。超过后先缩字号，缩到最小仍超再截断。 */
export const CARD_TEXT_MAX = 600

/** 局部卡正文的字号档位：默认 12，越长越小，最小 10。 */
export const CARD_FONT_MAX = 12
export const CARD_FONT_MIN = 10

/**
 * 把一段卡面文本压到可读范围。
 *
 * 先按长度选字号：不超过 120 用 12px，不超过 300 用 11px，再长用 10px。
 * 到 10px 仍超过 max 才截断，补省略号；不会在字号还很大时直接砍掉。
 * 纯函数，测试不需要真实布局。
 * @param value - 原文
 * @param max - 最大字数，缺省 600
 * @returns {text, fontSize, truncated}
 */
export function fitCardText(value, max = CARD_TEXT_MAX) {
	const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
	const cap = max === Infinity ? Infinity : Number.isFinite(max) ? Math.max(0, Math.trunc(max)) : CARD_TEXT_MAX
	const fontSize = text.length > 300 ? CARD_FONT_MIN : text.length > 120 ? 11 : CARD_FONT_MAX
	if (text.length <= cap) return { text, fontSize, truncated: false }
	const cut = Math.max(0, cap - 1)
	return { text: text.slice(0, cut).trimEnd() + '…', fontSize, truncated: true }
}

/**
 * 注释行上的标记文字：轮次 + 压缩 / 话题 / 撤回。
 * @param card - rail 发布的节点描述
 * @returns 例如 #71 L2 T2
 */
export function cardHeaderText(card) {
	// 编号跟 rail 节点走（node.no），不是 turn；多会话树上两者经常不同。
	const bits = ['#' + (card.no === undefined || card.no === null ? card.turn : card.no)]
	if (card.compression === 'l2') bits.push('L2')
	else if (card.compression === 'l1') bits.push('L1')
	else if (card.compression === 'compact') bits.push('压缩')
	if (card.topicId !== undefined && card.topicId !== null) bits.push('T' + card.topicId)
	if (card.rewound === true) bits.push('撤回')
	return bits.join(' ')
}

/**
 * 卡片按节点编号排；没有 node.no 的旧数据退回 turn。
 * @param cards - rail 发布的卡片
 * @returns 排好序的新数组
 */
export function sortPanelCards(cards) {
	const noOf = (card) => (Number.isFinite(card.no) ? card.no : card.turn)
	return [...cards].sort((left, right) => noOf(left) - noOf(right) || String(left.key).localeCompare(String(right.key)))
}

/**
 * 一张 rail 节点的卡片。不画标识栏，只放提问和回答：
 * 提问粗体最多两行，回答小一号、最多一行；悬停时这一张展开全文。
 * @param props - {card, active, compact, selected, onJump}
 */
function LocalCard(props) {
	const { card, active, compact, selected, onJump } = props
	const [hovered, setHovered] = react.useState(false)
	const full = compact === false || hovered || selected === true
	const [data, setData] = react.useState(null)

	react.useEffect(() => {
		let alive = true
		setData({ loading: true, turns: [] })
		getJson('/detail', { session: card.sessionId, turn: String(card.turn), radius: '0' })
			.then((body) => { if (alive) setData({ loading: false, turns: body.turns || [] }) })
			.catch((error) => { if (alive) setData({ loading: false, turns: [], error: String(error && error.message ? error.message : error) }) })
		return () => { alive = false }
	}, [card.sessionId, card.turn])

	const entry = data !== null && data.loading !== true && Array.isArray(data.turns)
		? data.turns.find((one) => Number(one.turn) === Number(card.turn))
		: undefined
	// 卡片预览和全文都不按字数截断；紧凑态只靠行数收起来。
	// 提问行永远显示用户原文；turn_hdl 是摘要，不能冒充提问。
	const question = fitCardText(entry === undefined ? '' : entry.prompt, Infinity)
	const replyText = entry === undefined ? '' : (entry.answer || entry.summary || '')
	const reply = fitCardText(replyText, Infinity)
	const loading = data === null || data.loading === true
	const error = data !== null && data.error !== undefined
	const placeholder = loading ? '读取中…' : error ? '读取失败' : '（没有记录）'
	const bodySize = CARD_FONT_MAX

	const textBlock = (fit, fallback, bold, key, limit, size) => h('div', {
		key,
		style: Object.assign({
			flex: '1 1 auto', minWidth: 0, color: fit.text ? C.text : C.muted,
			// 全文两段同字号；紧凑态提问 12、回答 11。
			fontSize: (full ? bodySize : size) + 'px', lineHeight: '1.45',
			whiteSpace: 'pre-wrap', fontWeight: bold ? 600 : 400,
		}, full ? {} : { display: '-webkit-box', WebkitLineClamp: limit, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
	}, fit.text || fallback)

	const number = h('span', {
		key: 'num',
		style: { flex: '0 0 auto', color: C.muted, font: '700 11px/1.45 ' + FONT, marginTop: '1px' },
	}, '#' + (card.no === undefined || card.no === null ? card.turn : card.no))

	return h('button', {
		type: 'button',
		'data-local-card': card.key,
		'data-local-selected': selected === true ? '1' : '0',
		onClick: () => onJump(card),
		onMouseEnter: () => { setHovered(true); publishPanelHover(card.key, cardHeaderText(card)) },
		onMouseLeave: () => { setHovered(false); publishPanelHover(undefined) },
		title: cardHeaderText(card),
		style: Object.assign({
			display: 'block', width: 'calc(100% - 16px)', margin: '0 8px', padding: '6px 8px',
			border: 0, borderBottom: '1px solid ' + C.line, textAlign: 'left', cursor: 'pointer',
			background: selected === true ? 'rgba(88,166,255,.10)' : active ? 'rgba(88,166,255,.05)' : 'transparent', color: C.text, overflow: 'hidden',
		}, selected === true ? { outline: '2px solid #58a6ff', outlineOffset: '-2px' } : {}),
	}, loading || error
		? h('div', { key: 'msg', style: { display: 'flex', gap: '4px', alignItems: 'flex-start' } }, [
			number,
			h('div', { style: { color: C.muted, font: '12px/1.45 ' + FONT } }, placeholder),
		])
		: [
			// 编号只占提问首行；回答不再给编号列让位，整行用满卡片宽度。
			h('div', { key: 'qrow', style: { display: 'flex', gap: '4px', alignItems: 'flex-start' } }, [
				number,
				textBlock(question, '（没有提问）', true, 'q', 2, CARD_FONT_MAX),
			]),
			h('div', { key: 'sep', style: { borderTop: '1px solid ' + C.line, margin: '2px 0' } }),
			textBlock(reply, '（没有回答预览）', false, 'a', 1, CARD_FONT_MAX - 1),
		])
}

/**
 * 局部细节视图：只显示 rail 展开节点，不再有第二棵会话树。
 * @param props - {cards, activeKey, title, onJump, onClose, variant}
 */
export function LocalPanel(props) {
	const { cards, activeKey, focusKey, title, onJump, onClose } = props
	const sidebar = props.variant === 'sidebar'
	const [compact, setCompact] = react.useState(true)
	const listRef = react.useRef(null)
	// 关闭 / 切走时不能把 rail 的环留在那儿。
	react.useEffect(() => () => publishPanelHover(undefined), [])
	const list = Array.isArray(cards) ? sortPanelCards(cards) : []
	const active = list.find((card) => card.key === activeKey)
	const focused = list.find((card) => card.key === focusKey)
	const shown = focused || active
	const heading = title || (shown && shown.sessionTitle) || (list[0] && list[0].sessionTitle) || '局部详情'
	const suffix = shown === undefined ? '' : ' · #' + (shown.no === undefined || shown.no === null ? shown.turn : shown.no)

	// rail 指到哪个节点，就把那张卡滚到第四张的位置：它前面留三张，
	// 这样不用把视线从 rail 上移太远。卡片比视口少时只能停在顶部，不硬造空白。
	react.useEffect(() => {
		if (focusKey === undefined) return
		const root = listRef.current
		if (root === null || root === undefined || typeof root.querySelectorAll !== 'function' || typeof root.getBoundingClientRect !== 'function') return
		const all = [...root.querySelectorAll('[data-local-card]')]
		const at = all.findIndex((el) => el.getAttribute('data-local-card') === String(focusKey))
		if (at < 0) return
		const start = all[Math.max(0, at - 3)]
		if (start === undefined || typeof start.getBoundingClientRect !== 'function') return
		const box = root.getBoundingClientRect()
		const top = start.getBoundingClientRect().top - box.top + (root.scrollTop || 0)
		if (typeof root.scrollTo === 'function') root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
		else root.scrollTop = Math.max(0, top)
	}, [focusKey, list.length])
	return h('div', {
		style: sidebar
			? { position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.card, overflow: 'hidden', pointerEvents: 'auto' }
			: { position: 'fixed', left: '8px', top: '8px', width: 'min(680px, calc(100vw - 32px))', height: 'calc(100vh - 16px)', zIndex: 60, display: 'flex', flexDirection: 'column', border: '1px solid ' + C.line, borderRadius: '8px', background: C.card, overflow: 'hidden', pointerEvents: 'auto' },
	}, [
		h('div', { key: 't', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 9px', borderBottom: '1px solid ' + C.line, font: '12px/1.4 ' + FONT, color: C.text } }, [
			h('span', { key: 'n', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, heading + suffix),
			h('button', {
				key: 'd', type: 'button', 'aria-label': compact ? '展开全部卡片' : '收起其余卡片',
				onClick: () => setCompact((value) => !value),
				style: { flex: '0 0 auto', border: 0, background: 'transparent', color: C.muted, cursor: 'pointer', font: '11px/1.4 ' + FONT, padding: 0 },
			}, compact ? '展开全部' : '收起其余'),
			sidebar ? null : h('button', { key: 'x', type: 'button', 'aria-label': '关闭局部视图', onClick: onClose, style: { border: 0, background: 'transparent', color: C.muted, cursor: 'pointer', font: '14px/1' } }, '×'),
		]),
		h('div', { key: 'c', ref: listRef, style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 0 2px' } },
			list.length === 0
				? h('div', { style: { padding: '10px', color: C.muted, font: '12px/1.5 ' + FONT } }, '导轨当前没有可显示的节点')
				: list.map((card) => h(LocalCard, { key: card.key, card, active: card.key === activeKey, selected: card.key === focusKey, compact, onJump }))),
	])
}

/**
 * 右侧栏里的局部页。
 *
 * Rail 把这一帧展开的节点卡片发布到 panel-bridge；这里不再自己找树节点。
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
	react.useEffect(() => subscribePanel(() => setShared(panelState())), [])
	const [panelKey, setPanelKey] = react.useState(() => panelFocus())
	react.useEffect(() => subscribePanelFocus(setPanelKey), [])

	const cards = Array.isArray(shared.cards) && shared.cards.length > 0
		? shared.cards
		: Array.isArray(params.cards) ? params.cards : []
	// 右侧栏 tab 在宿主重启后可能只剩类型、没有 navigation.params。
	// 这时用 rail 发布的 cards / focusKey 恢复焦点，别让整页只剩一句"没有焦点轮次"。
	const wantedSession = params.session === undefined ? shared.sessionId : params.session
	const wantedKey = params.key === undefined ? shared.focusKey : params.key
	const fallback = cards.find((card) => card.sessionId === wantedSession && card.key === wantedKey)
		|| cards.find((card) => card.key === wantedKey)
		|| cards[0]
	const sessionId = wantedSession === undefined ? (fallback === undefined ? undefined : fallback.sessionId) : wantedSession
	const turn = params.turn === undefined ? (fallback === undefined ? undefined : fallback.turn) : params.turn
	if (sessionId === undefined || turn === undefined) {
		return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '对话局部：在左侧对话树上中键点一个节点')
	}
	if (cards.length === 0) {
		return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '导轨当前没有可显示的节点')
	}
	const selected = cards.find((card) => card.key === wantedKey && card.sessionId === sessionId)
	const activeKey = (selected === undefined ? fallback : selected).key
	return h(LocalPanel, {
		variant: 'sidebar',
		cards,
		activeKey,
		focusKey: panelKey,
		onJump: (card) => api.jump(card.sessionId, card.turn, card.seq),
		onClose: () => {
			const actions = info && info.tab && info.tab.actions
			if (actions && typeof actions.close === 'function') actions.close()
		},
	})
}
