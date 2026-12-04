/**
 * 纵向行窗口：固定行高之后，屏幕能放几行、窗口从第几行开始、滚到哪。
 *
 * 这是 P1「固定行高 + 行窗口」的纯算术部分，不碰 React / DOM / 设置。
 * 目标语义（DESIGN.md「纵向：固定行高 + 行窗口」）：
 *
 *   · `visibleRows` 是窗口总行数（旧 `visibleDepth` 的新语义），0 = 不限；
 *   · 窗口以焦点行为中心，头尾夹紧；
 *   · 窗口比屏幕容量小：整块在可用高度里居中，不滚动；
 *   · 窗口比屏幕容量大：占满容量，只在窗口内部滚动；
 *   · `scrollRow` 是用户在窗口内部滚了多少行，不是全局滚动位置。
 *
 * 这里只算行号，不乘行高；像素换算留给 geometry.js。窗口只裁行，
 * 不再对节点做鱼眼缩放或淡化。
 *
 * 小例子（容量 10、窗口 18、总行数 100、焦点第 50 行）：
 *   requested = 18，start = 50 − floor(18/2) = 41，viewportRows = 10，
 *   scrollMax = 8；scrollRow = 0 时看到 41..50，滚到底看到 49..58。
 */

/**
 * 屏幕能放几行。至少 1 行，避免除零 / 空图。
 * @param available - 可用高度（像素）
 * @param rowHeight - 固定行高（像素）
 * @returns 容量行数
 */
export function rowCapacity(available, rowHeight) {
	const height = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : 24
	const room = Number.isFinite(available) && available > 0 ? available : 0
	return Math.max(1, Math.floor(room / height))
}

/**
 * 算一帧的行窗口。
 *
 * @param {object} input
 * @param {number} input.totalRows - 折叠后图里一共几行
 * @param {number} input.capacity - 屏幕容量，通常来自 `rowCapacity`
 * @param {number} input.visibleRows - 窗口总行数；0 = 不限
 * @param {number} input.focusRow - 焦点行（0 起）
 * @param {number} [input.scrollRow] - 窗口内部已经滚了几行；省略 = 0
 * @returns {object} 窗口范围、滚动上限、居中偏移
 */
export function windowPlan(input) {
	const source = input || {}
	const totalRows = Math.max(0, Math.trunc(Number(source.totalRows)) || 0)
	const capacity = Math.max(1, Math.trunc(Number(source.capacity)) || 1)
	const focusRow = Math.min(Math.max(0, Math.trunc(Number(source.focusRow)) || 0), Math.max(0, totalRows - 1))

	if (totalRows === 0) {
		return {
			totalRows: 0, capacity, requested: 0, viewportRows: 0,
			start: 0, viewportStart: 0, viewportEnd: 0, scrollRow: 0, scrollMax: 0,
			offsetRows: Math.floor(capacity / 2), centered: true,
		}
	}

	const want = Number.isFinite(source.visibleRows) ? Math.trunc(source.visibleRows) : 18
	const requested = want <= 0 ? totalRows : Math.min(want, totalRows)
	const viewportRows = Math.min(requested, capacity)
	const start = Math.min(Math.max(0, focusRow - Math.floor(requested / 2)), totalRows - requested)
	const scrollMax = Math.max(0, requested - viewportRows)
	const rawScroll = Number.isFinite(source.scrollRow) ? Math.trunc(source.scrollRow) : 0
	const scrollRow = Math.min(Math.max(0, rawScroll), scrollMax)
	const viewportStart = start + scrollRow
	const offsetRows = viewportRows < capacity ? Math.floor((capacity - viewportRows) / 2) : 0

	return {
		totalRows,
		capacity,
		requested,
		viewportRows,
		start,
		viewportStart,
		viewportEnd: viewportStart + viewportRows,
		scrollRow,
		scrollMax,
		offsetRows,
		centered: viewportRows < capacity,
	}
}

/**
 * 窗口顶部优先露出“分支头”。
 *
 * 行窗口只按 depth 切，切点很容易落在分支头的下一行：分支头被挡在窗口外，
 * 屏幕上只剩它下面的 …n…，看起来像分支凭空从省略段开始（用户 报的）。
 * 这里从窗口顶行往上补父行，直到分支头（以及它的分叉点）都进来；
 * 只对“从连接线岔出去”的节点和省略段生效，当前链的普通行不额外顶窗口。
 *
 * @param list - 全部图节点
 * @param depthRow - depth → 行号
 * @param start - 初始窗口顶行
 * @param viewportRows - 窗口行数
 * @returns 上提后的窗口顶行
 */
function liftStartForHeads(list, depthRow, start, viewportRows) {
	let at = start
	let changed = true
	let guard = 0
	while (changed && at > 0 && guard < 16) {
		guard += 1
		changed = false
		for (const node of list) {
			const row = depthRow.get(node.depth)
			if (row === undefined || row < at || row >= at + viewportRows) continue
			const parent = node.parent
			if (parent === undefined || parent === null) continue
			const parentRow = depthRow.get(parent.depth)
			if (parentRow === undefined || parentRow >= at) continue
			// 省略段：把父节点带上，下一轮才可能继续带上分支头 / 分叉点。
			// 普通节点：只处理从连接线岔出去的那一行（同一列继续的是当前链）。
			if (node.synthetic !== 'gap' && node.column === parent.column) continue
			at = parentRow
			changed = true
		}
	}
	return Math.max(0, at)
}

/**
 * 把节点集合套进纵向行窗口。
 *
 * 输入是 buildGraph 的节点（每个都有 depth），输出是这一帧真正要画的节点、
 * 每个可见 depth 对应第几行，以及上 / 下各藏了几行。
 *
 * 窗口按 **depth 行**移动，不按节点移动：同一层的兄弟节点必须同进同出，
 * 否则一横排会缺一块。
 *
 * @param {Array} nodes - 全部图节点
 * @param {object} anchor - 焦点节点（用于决定窗口中心）；没有就取第一行
 * @param {object} options
 * @param {number} options.visibleRows - 窗口最多几行；0 = 全部
 * @param {number} options.capacity - 屏幕容量
 * @param {number} [options.scrollRow] - 窗口内滚了几行
 * @returns {object} plan + shown / rowOf / topHidden / bottomHidden
 */
export function indexView(nodes, anchor, options) {
	const list = Array.isArray(nodes) ? nodes : []
	const source = options || {}
	const depths = [...new Set(list.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
	const totalRows = depths.length
	const capacity = Math.max(1, Math.trunc(Number(source.capacity)) || 1)
	const want = Number.isFinite(source.rows) ? Math.trunc(source.rows) : 18
	const requested = want <= 0 ? totalRows : Math.min(want, totalRows)
	const viewportRows = Math.min(requested, capacity)
	const maxStart = Math.max(0, totalRows - requested)
	const depthRow = new Map(depths.map((depth, at) => [depth, at]))
	const focusRow = anchor !== undefined && anchor !== null && depthRow.has(anchor.depth) ? depthRow.get(anchor.depth) : 0
	const fallback = Math.min(Math.max(0, focusRow - Math.floor(requested / 2)), maxStart)
	const raw = Number.isFinite(source.start) ? Math.trunc(source.start) : fallback
	const anchored = Math.min(Math.max(0, raw), maxStart)
	// 滚轮已经在移动窗口时不要再把顶行往上提：分支头补位只服务于"刚打开窗口"，
	// 否则展开全部节点后每一行都能把窗口拉回分支头，滚轮看起来完全不动。
	const start = source.lift === false ? anchored : liftStartForHeads(list, depthRow, anchored, viewportRows)
	const rowOf = new Map()
	const shown = new Set()
	for (const node of list) {
		const at = depthRow.get(node.depth)
		if (at === undefined || at < start || at >= start + viewportRows) continue
		shown.add(node)
		rowOf.set(node.depth, at - start)
	}
	return {
		totalRows, capacity, requested, viewportRows, start, viewportStart: start, viewportEnd: start + viewportRows,
		scrollRow: start, scrollMax: maxStart, offsetRows: viewportRows < capacity ? Math.floor((capacity - viewportRows) / 2) : 0,
		centered: viewportRows < capacity, shown, rowOf, rows: viewportRows, topHidden: start,
		bottomHidden: Math.max(0, totalRows - start - viewportRows),
	}
}

export function windowView(nodes, anchor, options) {
	const list = Array.isArray(nodes) ? nodes : []
	const depths = [...new Set(list.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
	const depthRow = new Map(depths.map((depth, at) => [depth, at]))
	const focusRow = anchor !== undefined && anchor !== null && depthRow.has(anchor.depth) ? depthRow.get(anchor.depth) : 0
	const plan = windowPlan(Object.assign({}, options || {}, { totalRows: depths.length, focusRow }))
	const start = options && options.lift === false ? plan.viewportStart : liftStartForHeads(list, depthRow, plan.viewportStart, plan.viewportRows)
	const rowOf = new Map()
	const shown = new Set()
	for (const node of list) {
		const at = depthRow.get(node.depth)
		if (at === undefined || at < start || at >= start + plan.viewportRows) continue
		shown.add(node)
		rowOf.set(node.depth, at - start)
	}
	return Object.assign({}, plan, {
		shown,
		rowOf,
		rows: plan.viewportRows,
		start,
		viewportStart: start,
		viewportEnd: start + plan.viewportRows,
		scrollRow: Math.max(0, start - plan.start),
		topHidden: start,
		bottomHidden: Math.max(0, depths.length - start - plan.viewportRows),
	})
}
