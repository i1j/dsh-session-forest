/**
 * Rail 与右侧栏局部页之间的一张小桥。
 *
 * 局部页是独立 slot，拿不到 Rail 的 graph；而树又只在 Rail 里算。这里只放
 * "当前会话 + 折叠图 + 这一帧展开的节点卡片"几样引用，不读盘、不发请求。
 *
 * 没有订阅者时它就是几个变量； Rail 每帧 publish 一次，右侧栏页按需取快照。
 */

let state = { sessionId: undefined, graph: undefined, cards: [], focusKey: undefined }
const fans = new Set()
// 鼠标下的卡片 → rail 上的节点。单独一条通道：悬停只让 rail 重画一个环，
// 不重发布 cards，也不让右侧栏整列重渲染。
let hoverKey
let hoverLabel = ''
const hoverFans = new Set()
// rail 节点 → 侧栏卡片。只记 key，不搬运几何；侧栏自己负责把它滚到第四张的位置。
let focusKey
const focusFans = new Set()

/**
 * 发布当前树和这一帧的节点卡片。引用没变就不通知，免得 Rail 每一帧都把右侧栏重画一遍。
 * @param next - {sessionId, graph, cards, focusKey}
 */
export function publishPanelState(next) {
	if (next === undefined || next === null) return
	const cards = Array.isArray(next.cards) ? next.cards : []
	if (state.sessionId === next.sessionId && state.graph === next.graph && state.cards === cards && state.focusKey === next.focusKey) return
	state = { sessionId: next.sessionId, graph: next.graph, cards, focusKey: next.focusKey }
	for (const fn of [...fans]) fn()
}

/** @returns 当前快照 */
export function panelState() {
	return state
}

/**
 * 订阅树变化。
 * @param fn - 回调
 * @returns 退订函数
 */
export function subscribePanel(fn) {
	fans.add(fn)
	return () => fans.delete(fn)
}

/**
 * 发布鼠标下的卡片 key；undefined 表示离开。
 * @param key - 卡片 key
 */
export function publishPanelHover(key, label) {
	const next = key === undefined || key === null ? undefined : String(key)
	const nextLabel = label === undefined || label === null ? '' : String(label)
	if (hoverKey === next && hoverLabel === nextLabel) return
	hoverKey = next
	hoverLabel = nextLabel
	for (const fn of [...hoverFans]) fn(hoverKey)
}

/** @returns 当前鼠标下的卡片 key */
export function panelHover() {
	return hoverKey
}

/** @returns 当前鼠标下卡片的编号标签（例如 #8 L2 T2） */
export function panelHoverLabel() {
	return hoverLabel
}

/**
 * 订阅卡片悬停变化。
 * @param fn - 回调，收到 key 或 undefined
 * @returns 退订函数
 */
export function subscribePanelHover(fn) {
	hoverFans.add(fn)
	return () => hoverFans.delete(fn)
}

/**
 * 发布 rail 当前指着的节点 key；侧栏据此滚动并展开对应卡片。
 * @param key - 节点 key
 */
export function publishPanelFocus(key) {
	const next = key === undefined || key === null ? undefined : String(key)
	if (focusKey === next) return
	focusKey = next
	for (const fn of [...focusFans]) fn(focusKey)
}

/** @returns rail 当前指着的节点 key */
export function panelFocus() {
	return focusKey
}

/**
 * 订阅 rail 节点焦点。
 * @param fn - 回调，收到 key 或 undefined
 * @returns 退订函数
 */
export function subscribePanelFocus(fn) {
	focusFans.add(fn)
	return () => focusFans.delete(fn)
}
