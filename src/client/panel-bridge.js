/**
 * Rail 与右侧栏局部页之间的一张小桥。
 *
 * 局部页是独立 slot，拿不到 Rail 的 graph；而树又只在 Rail 里算。这里只放
 * "当前会话 + 折叠图 + 全量图"三样引用，不读盘、不发请求。
 *
 * 没有订阅者时它就是三个变量； Rail 每帧 publish 一次，右侧栏页按需取快照。
 */

let state = { sessionId: undefined, graph: undefined, fullGraph: undefined }
const fans = new Set()

/**
 * 发布当前树。引用没变就不通知，免得 Rail 每一帧都把右侧栏重画一遍。
 * @param next - {sessionId, graph, fullGraph}
 */
export function publishPanelState(next) {
	if (next === undefined || next === null) return
	if (state.sessionId === next.sessionId && state.graph === next.graph && state.fullGraph === next.fullGraph) return
	state = { sessionId: next.sessionId, graph: next.graph, fullGraph: next.fullGraph }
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
