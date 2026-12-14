/**
 * 「回到底部」按钮给导轨让出来的下缘空白。
 *
 * 宿主的聊天区右下角有一个浮动的圆形按钮（`aria-label` 是 `chat.toBottom`，画一个向下箭头），
 * 用户不贴在底部时才出现。导轨以前一路画到聊天区底边，最后一两轮会被这个按钮压住 ——
 * 现在把它的高度从导轨的可用高度里扣掉，导轨下缘正好齐着按钮上缘。
 *
 * 两个数都得从**输入区的实时位置**来，不能写死：
 *   · 字体 / 缩放 / 移动端会让按钮尺寸变；
 *   · 按钮在贴底时根本不渲染，这时只能退回一个常量（见 JUMP_RESERVE）。
 *
 * ⚠️ 不能直接量「滚动容器底边 − 按钮上边」：滚动容器的底边在视口底部，而按钮
 * 浮在输入区上方（槽的 bottom = 输入区高度 + 16px），两者相减会把整段输入区高度
 * 也扣进导轨。那个值只在按钮可见时出现，于是每滚一下按钮一显一隐，导轨就缩放并
 * 重新居中，整棵树上下跳一百多像素。按钮上边恒定在「输入区顶边 − JUMP_RESERVE」，
 * 所以以输入区顶边为锚、无论按钮是否渲染都用同一个值。
 *
 * @module rail-bottom
 */

/**
 * 拿不到按钮时预留的高度（像素）。
 *
 * 宿主的槽 `[class*="_toBottomSlot"]` 是 `position: sticky; bottom: 输入区高度 + 16px`，
 * 按钮本身 `margin-top:-34px`、高约 34px —— 16 + 34 就是按钮上缘到输入区顶边的距离。
 * 改宿主版本时先量一遍再改这个数。
 */
export const JUMP_RESERVE = 50

/**
 * 量出「聊天容器底边 → 回到底部按钮上边」应当扣掉的高度。
 *
 * 以输入区（`[data-composer-seat]`）的顶边为锚：`容器底边 − 输入区顶边 + JUMP_RESERVE`。
 * 这个值在按钮显隐之间不变，所以按钮出现不会让导轨跳动；输入区变高时按钮本身也会
 * 跟着上移，导轨下缘跟着让位。
 *
 * 拿不到输入区时退回旧办法（量按钮上边）；连按钮也没有 / 量出非有限值 / 抛异常就退回
 * {@link JUMP_RESERVE}：这条链上任何一环缺席都不该把树画歪。
 *
 * @param doc - 宿主文档（浏览器里传 `document`；测试里传假对象）
 * @returns 要预留的像素数，永远是正数
 */
export function measureJumpReserve(doc) {
	try {
		if (doc === undefined || doc === null || typeof doc.querySelector !== 'function') return JUMP_RESERVE
		const scroll = doc.querySelector('[data-conversation-scroll]')
		if (scroll === null || scroll === undefined || typeof scroll.querySelector !== 'function') return JUMP_RESERVE
		if (typeof scroll.getBoundingClientRect !== 'function') return JUMP_RESERVE
		const bottom = scroll.getBoundingClientRect().bottom
		if (!Number.isFinite(bottom)) return JUMP_RESERVE
		const composer = scroll.querySelector('[data-composer-seat]')
		if (composer !== null && composer !== undefined && typeof composer.getBoundingClientRect === 'function') {
			const seatTop = composer.getBoundingClientRect().top
			const fromSeat = bottom - seatTop + JUMP_RESERVE
			if (Number.isFinite(fromSeat) && fromSeat >= JUMP_RESERVE) return fromSeat
		}
		// 类名带哈希前缀（V4vHZW_toBottom），只能按子串找；槽 toBottomSlot 不匹配这个选择器。
		const button = scroll.querySelector('button[class*="_toBottom"]')
		if (button === null || button === undefined || typeof button.getBoundingClientRect !== 'function') return JUMP_RESERVE
		const reserve = bottom - button.getBoundingClientRect().top
		if (!Number.isFinite(reserve) || reserve <= 0) return JUMP_RESERVE
		return reserve
	} catch (error) {
		return JUMP_RESERVE
	}
}

/**
 * 把盒子的高度扣掉一块，给下缘留白。**返回新对象，不改入参** —— 调用方还拿原 box 算带子和右缘。
 *
 * @param box - 聊天区的 `{top, height, right, width}`；undefined 原样返回
 * @param reserve - 要扣掉的像素；非有限数当 0
 * @returns 扣过高度的新盒子
 */
export function withBottomReserve(box, reserve) {
	if (box === undefined || box === null) return box
	const drop = Number.isFinite(reserve) ? Math.max(0, reserve) : 0
	return Object.assign({}, box, { height: Math.max(0, box.height - drop) })
}
