/**
 * 导轨上的几何：连线怎么拐、线在哪儿停、鼠标压着哪个点。
 *
 * 全是纯函数，坐标系一律是"导轨内"（左上角为原点）。
 */
import { BAND, Z, scaleZ } from './const.js'
import { STAR, dotSizeOf, shapeHeight, shapeOf } from './shapes.js'

/**
 * 导轨的一整套尺寸：行高、列宽、点多大、(列,行) 怎么换算成像素。
 *
 * 从渲染里抽出来是因为它**全是纯算术**，却是最容易出"差半个像素"那类毛病的地方；
 * 留在组件里的话，只能靠人眼在浏览器里比对。
 *
 * 小例子（聊天区高 600、缩放 100%、12 行、最宽 2 列、全是圆点、列间距 6）：
 *   available = 600 - 16×2 = 568；rowH = min(24, 568/12) = 24；树高 288；
 *   dotSize = min(11, 24-6) = 11；最宽形状就是圆点本身 11，
 *   lane = 6 + 11 = 17；edge = max(22, 17) = 22；
 *   railWidth = 22 + 2×17 = 56；第 0 列的圆心 x = 56 - 11 = 45。
 *
 * 同一棵树，把其中一个点收藏成五角星（1.67 倍）之后：
 *   最宽形状 = 11 × 1.67 = 18.4；lane = 6 + 18.4 = 24.4；edge = max(22, 24.4) = 24.4；
 *   railWidth = 24.4 + 2×24.4 = 73.2 —— 列跟着最宽形状撑开，星星不再和隔壁贴脸。
 *
 * 横向**不压列距**（2026-12-13 用户定的原则）：列距恒为「列间距 + 最宽形状」；
 * 横向放不下时裁的是**宽度**（见下面的 `room`），超出的列被切开，行距一个像素都不动。
 *
 * @param box - 聊天区的位置和大小
 * @param scale - 节点缩放百分比
 * @param rows - 省略之后实际要画几行
 * @param maxColumn - 图上最宽到第几列（**不是可见列** —— 省略随滚动变，导轨宽度不该跟着跳）
 * @param widestOf - `(dotSize) => 这棵树上画得最宽的那个形状占多少像素`；
 *                   省略就按"最宽的就是点本身"算（退回老几何）
 * @param room - 横向最多能占多宽的**上限**（`railRoom` 算的）。省略 / 不设限 = 不裁宽度。
 *               它只决定 `railWidth = min(自然宽, room)`，**不参与列距**
 * @param sizes - 覆盖 `Z` 的尺寸；`sizes.lane` 是**列间距**，实际列距由它加最宽形状算出
 * @returns 尺寸表 + 两个换算函数
 */
export function railLayout(box, scale, rows, maxColumn, widestOf, room, rowHeight, sizes) {
	const z = sizes !== undefined && sizes !== null ? Object.assign({}, Z, sizes) : scaleZ(scale)
	const available = box.height - z.pad * 2
	// 固定行高：不再由 available / rows 反算。没给 rowHeight 时保留老算法，
	// 给旧测试和别的调用方留一条明确的路。
	const fixed = Number.isFinite(rowHeight) && rowHeight > 0
	const rowH = fixed ? rowHeight : Math.max(z.rowMin, Math.min(z.row, available / Math.max(1, rows)))
	// 行高很小时，上下留白也要跟着夹：否则 8px 行高 + 6px pad 会把点算得比行还高。
	const padY = Math.min(z.dotPad, rowH * 0.25)
	// 行高 = 行间距 + 节点直径；给了固定行高时点径不再被行高二次压缩。
	const dotSize = fixed && Number.isFinite(z.dot) && rowH >= z.dot + 2 ? z.dot : Math.max(Math.min(z.dotMin, rowH * 0.8), Math.min(z.dot, rowH - padY))
	// ⚠️ 列距 = **列间距 + 这棵树上真画出来最宽的那个形状**，不能只按下限留。
	//    `Z.lane` 是设置里的列间距（默认 6px），收藏的五角星画出来 18.4px、
	//    四角星（sparkle）更要 19.9px —— 按形状宽度加上间距，相邻两列才留得下空白。
	//    这里只认"画多宽"，所以以后再加什么形状、用户传什么图标都自动跟着让。
	//    ⚠️ 形状宽度是加在间距上的，不是 max 出来的；否则把列间距调小会被形状宽度吃掉，
	//    设置看起来完全失效（2026-11 修的就是这条）。
	const widest = Math.max(dotSize, typeof widestOf === 'function' ? widestOf(dotSize) : 0)
	const spacing = Number.isFinite(z.lane) ? Math.max(0, z.lane) : 0
	// 第 0 列靠着导轨右缘，留的宽度同理要够它自己画完，否则星星的右半边会探到导轨外面
	const edge = Math.max(z.hit, widest + spacing)
	// ⚠️ 列距**恒为**「列间距 + 最宽形状」，`room` 一概不参与（2026-12-13 用户定的原则：
	//    "就不应该在行间距上压缩……如果小于设定最大宽度就采用小值，如果大于最大宽度就用最大宽度"）。
	//    以前横向放不下就压列距，压到 6 / 12 / 40 三个列间距算出来是同一个数 —— 设置整个失效。
	const lane = widest + spacing
	// 树**自然**画出来多宽（不设任何上限时的宽度）。
	const naturalWidth = edge + maxColumn * lane
	// 宽度上限。`room` 就是它：量不出来 / `railBand = 0`（不预留带子）都算**不设上限**，
	// 那时候树就该伸到正文上方去 —— 这是用户明确要的语义，不是漏判。
	const cap = Number.isFinite(room) && room > 0 ? room : Infinity
	// 超宽只裁宽度：右边那列钉死在右缘不动，多出来的列从左边被切掉（导轨容器 overflow: hidden）。
	const railWidth = Math.min(naturalWidth, cap)
	return {
		z,
		available,
		rowH,
		treeHeight: rows * rowH,
		railWidth,
		naturalWidth,
		cap,
		capped: naturalWidth > cap,
		lane,
		edge,
		dotSize,
		/** 第 column 列的圆心 x。列号从右往左长，所以是减。 */
		xOf: (column) => railWidth - edge / 2 - column * lane,
		/** 第 row 行的圆心 y。 */
		yOf: (row) => row * rowH + rowH / 2,
	}
}

/**
 * 一个形状塞不进给它的那条缝时，该等比缩到几分之几。
 *
 * ⚠️ 列的缝现在**不会再变窄**：`railLayout` 的列距恒为「列间距 + 最宽形状」（2026-12-13 起
 * 超宽只裁宽度、不压列距），所以在导轨上按列距算这一步恒为 1。它还在两处真的会用上：
 *   · 字框走 `rowSlots` 分到的那块地盘（地盘可能比框窄）；
 *   · 极窄的退化场面（列距给得比形状还小）兜底 —— 宁可缩成圆点那么大，也别叠到隔壁列。
 * 留下的另一个理由：`rail.js` 的 `fitOf` / `reachOf` 都从这里拿倍数，删了得改一串调用点。
 *
 * 规矩：塞得进就 1；塞不进就缩到塞得进，但**最小缩到一个圆点那么大**（再小就认不出来了）。
 *
 * 小例子（点 11px、间隙 5px）：
 *   星星 18.4px、缝 24.4 → 房间 max(11, 18.4) = 18.4 → 1，原样；
 *   星星 18.4px、缝 13 → 房间 max(11, 8) = 11 → 11/18.4 = 0.6，星星画成 11px。
 * @param wide - 这个形状按当前点直径画出来多宽（`drawnWidth`）
 * @param lane - 给它的缝（导轨上是列距，字框是那一行的地盘宽）
 * @param gap - 两边各让多少（`Z.laneGap`）
 * @param dotSize - 点的直径 —— 缩的下限
 * @returns 0..1 的倍数
 */
export function shrinkToLane(wide, lane, gap, dotSize) {
	if (!(wide > 0) || !Number.isFinite(lane)) return 1
	const room = Math.max(dotSize > 0 ? dotSize : 0, lane - (Number.isFinite(gap) ? gap : 0))
	return room > 0 ? Math.min(1, room / wide) : 1
}

/**
 * 同一行上每个节点能摊多宽：自定义字的框向**这一行**的空位借地方（BACKLOG T2）。
 *
 * 【为什么】老规则按列距一刀切：列距一压，每个字框都只剩"列距 − 间隙"那么宽，
 * 2~4 个字的名字全画成「…」。可同一行上往往只有一两格有东西 —— 左右的空位白空着。
 * 这里把一行当成一条线段来分：每个节点圈一块地盘 `[x − left, x + right]`，
 * 相邻两块之间留 `gap`，字框就画在自己的地盘里（不一定居中，见 `boxShift`）。
 *
 * 规矩：
 *   · 每块地盘至少盖住自己的**核心** `[x − coreL, x + coreR]`。圆点 / 星星的核心就是
 *     它自己（半个画宽）；字框的核心是"线从框的平边进出、不戳在圆角上"那么宽。
 *     核心可以不对称：一个节点自己的岔路拐角（横段拐下去的那一列）也算进它的核心 ——
 *     自己的字框可以盖住自己的拐角（线从框底下出去），邻居借不过来。
 *   · 两边都要不够时**公平分**（按宽度对半，谁要的少谁先满足）；一边有富余就让给另一边。
 *     来回扫几遍，富余会顺着一行传过去 —— 夹在中间的那个不会被两头挤成「…」。
 *   · 两边都够时分界线尽量落在"两个框都居中"的位置，空间够的场面一个像素都不挪。
 *   · 连线**不算**占位（别人的拐角除外，见上）。
 *
 * 小例子（三列全是字、每个想要 44px、导轨 [0, 100]、间隙 5、列在 x = 24.5 / 50 / 75.5）：
 *   一刀切的老规则：每个框 ≤ 列距 25.5 − 5 = 20.5px → 只剩「…」；
 *   这里：先按"居中"分出 34.75 / 20.5 / 34.75，再来回扫：两头分给中间，收敛到约 30 / 30 / 30。
 *
 * @param items - 这一行的节点（任意顺序），形如 `{x, coreL, coreR, want}`；
 *                `want` = 它最多想要多宽（字框 = 全宽，圆点 = 自己的宽）
 * @param lo - 左边最远借到哪（导轨坐标，可以是负数 = 借到导轨外的空当里）
 * @param hi - 右边最远借到哪
 * @param gap - 相邻两块地盘之间留多少
 * @returns 和 `items` 同序的 `{left, right}`：地盘从 x 往左 / 往右各多远（恒非负）
 */
export function rowSlots(items, lo, hi, gap) {
	const g = Number.isFinite(gap) ? gap : 0
	const num = (value) => (Number.isFinite(value) ? value : 0)
	const order = items.map((item, at) => ({ item, at })).sort((a, b) => a.item.x - b.item.x)
	const n = order.length
	const x = (k) => order[k].item.x
	const want = (k) => num(order[k].item.want)
	const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
	// 第 k 条分界线（夹在第 k 和第 k+1 个之间）能落的范围：两边的核心都得留住
	const lowOf = (k) => x(k) + num(order[k].item.coreR) + g / 2
	const highOf = (k) => x(k + 1) - num(order[k + 1].item.coreL) - g / 2
	const cut = []
	const stuck = []
	for (let k = 0; k + 1 < n; k += 1) {
		// 两个核心已经挤在一起了（列距压到底）：分界线钉在中间，谁也别借
		stuck[k] = lowOf(k) > highOf(k)
		// 起点：两个框都居中时，它们外缘的中点
		const natural = (x(k) + want(k) / 2 + x(k + 1) - want(k + 1) / 2) / 2
		cut[k] = stuck[k] ? (lowOf(k) + highOf(k)) / 2 : clamp(natural, lowOf(k), highOf(k))
	}
	const from = (k) => (k === 0 ? lo : cut[k - 1] + g / 2)
	const to = (k) => (k === n - 1 ? hi : cut[k] - g / 2)
	// 来回扫：每次只动一条分界线，看它两边那两块地盘该怎么分。
	// 扫的遍数和节点数同阶就够让富余从一头传到另一头。
	for (let sweep = 0; sweep < 2 * n + 2; sweep += 1) {
		for (let step = 0; step + 1 < n; step += 1) {
			const k = sweep % 2 === 0 ? step : n - 2 - step
			if (stuck[k]) continue
			const a = from(k)
			const b = to(k + 1)
			const total = b - a - g
			let next
			// 两个都够：分界线别动，除非动了才能两个都装下
			if (want(k) + want(k + 1) <= total) next = clamp(cut[k], a + want(k) + g / 2, b - want(k + 1) - g / 2)
			// 不够：对半分，谁要的少谁先满足、剩下的归另一个
			else next = a + Math.min(want(k), Math.max(total - want(k + 1), total / 2)) + g / 2
			cut[k] = clamp(next, lowOf(k), highOf(k))
		}
	}
	const out = new Array(n)
	for (let k = 0; k < n; k += 1) out[order[k].at] = { left: Math.max(0, x(k) - from(k)), right: Math.max(0, to(k) - x(k)) }
	return out
}

/**
 * 一个宽 `width` 的框在地盘 `[x − left, x + right]` 里该往哪边挪多少（正 = 往右）。
 *
 * 能居中就居中（返回 0）；居中会出界就贴着那一边，往另一边挪。
 * 比地盘还宽（只在压到底时发生）就居中在地盘里。
 *
 * 小例子（框 44、地盘往左 60、往右 12 —— 第 0 列贴着导轨右缘）：
 *   居中的话右边要 22 > 12 → 往左挪 10，框 = [x − 32, x + 12]。
 * @param width - 框宽
 * @param left - 地盘从 x 往左多远
 * @param right - 地盘从 x 往右多远
 * @returns 框中心相对 x 的偏移
 */
export function boxShift(width, left, right) {
	if (width >= left + right) return (right - left) / 2
	return Math.min(Math.max(0, width / 2 - left), right - width / 2)
}

/**
 * 单字符 Unicode / emoji 是**点**，不是字框：它必须钉在列心，旁支把一行的
 * 地盘分窄了也不许借位。以前这里和普通字框共用 `boxShift`，结果有旁支的行
 * 字符被往右/往左挪 1–2px，看着就是"字符标记没在中心"（2026-11-22 报告）。
 *
 * 多字标签才需要按行内空位借位，避免压到隔壁列。
 * @param shape - 已解析的形状
 * @param width - 画出来的宽
 * @param left - 地盘往左多远
 * @param right - 地盘往右多远
 * @returns 相对圆心的横向偏移
 */
export function glyphShift(shape, width, left, right) {
	if (shape !== undefined && shape !== null && shape.glyph !== undefined && shape.icon === true) return 0
	return boxShift(width, left, right)
}

/**
 * 给树留的带子实际多宽：设置里要多少就多少，但不许超过聊天区的一半，也不许是负的 / 认不得的值。
 *
 * 小例子：设置 240、聊天区 1200 宽 → 240；设置 600、聊天区 900 宽 → 450；设置 'x' → 默认 BAND.fallback。
 * @param want - 设置或拖动给的宽度
 * @param boxWidth - 聊天区宽度；不知道就只按 BAND.max 夹
 * @returns 像素，恒在 [0, min(BAND.max, boxWidth/2)] 内
 */
export function bandWidth(want, boxWidth) {
	const value = Number.isFinite(want) ? want : BAND.fallback
	const cap = Number.isFinite(boxWidth) && boxWidth > 0 ? Math.min(BAND.max, boxWidth / 2) : BAND.max
	return Math.max(0, Math.min(cap, value))
}

/**
 * 导轨离视口右缘多远（CSS 的 `right`，**值越大越靠左**）。
 *
 * **就是贴着聊天区右缘**，一个像素都不挪。
 *
 * ⚠️ 中间试过"在空当里居中"，用户 试完说还是靠右好，撤回了。别再改回去：
 *    居中会让树的横坐标随树宽（岔路数、有没有宽图标）浮动，眼睛得重新找一遍它在哪；
 *    靠右则是钉死的，扫一眼就知道往哪看。空间不够是**裁掉左边的列**解决的
 *    （见 railLayout 的 `cap` 与 railRoom），不是靠挪位置、也不是靠压列距。
 *
 * 参数留着 `railWidth` 没用上，是为了调用方不用记"这个函数现在不需要宽度了"——
 * 将来真要按宽度调整位置，签名不用再动一次。
 *
 * @param box - 聊天区的位置和大小
 * @param railWidth - 导轨宽度（当前不参与计算）
 * @param viewWidth - 视口宽度
 * @param gap - 树和聊天区右缘之间留多少，缺省 `Z.gap`
 * @returns CSS 的 `right`，像素
 */
export function railRight(box, railWidth, viewWidth, gap) {
	const pad = Number.isFinite(gap) ? gap : Z.gap
	return Math.max(0, viewWidth - box.right) + pad
}

/**
 * 浮层（详情卡 / 折叠列表）和触发点之间留多少空白（px）。
 *
 * 规则：**小于一个列距**（默认 17px），但不要贴着点放。
 * 留 10px，比原来再往左一点，提高下方行情的可见量；仍然小于一个列距。
 * 进入左邻命中区靠 `restMs`（250ms）和浮层自己的 `onMouseEnter` 兜住。
 */
export const CARD_GAP = 10

/**
 * 浮层的 `right`（离导轨**右**缘多远，值越大越靠左）。
 *
 * 规矩：**锚在触发点边缘，不锚在命中区外缘。**
 *
 * 命中区比点本身宽（`Z.hit` 22px，点直径 11px）。按命中区留白时，卡片会退到
 * 左邻节点的命中区后面；鼠标从点走向卡片，先压到左边那个节点，`restMs` 一到
 * 卡片就被换成邻居的 —— 用户 报的"tip 离鼠标太远，永远点不到前一个节点的 tip"。
 * 现在从点的边缘直接开卡片，中间只留 `CARD_GAP`；鼠标在邻居命中区边缘就
 * 进入卡片，卡片上的 `onMouseEnter` 会把切换计时器撤掉。
 *
 * 卡片会盖住左边的岔路线，这是图形界面 hover 卡片的常规代价；走开就还回去。
 *
 * @param railWidth - 导轨宽
 * @param x - 点的圆心 x（导轨内坐标系，左缘为 0）
 * @param edge - 触发点到圆心的水平半径（圆点用 `dotSize / 2`）
 * @returns CSS `right` 的像素值
 */
export function cardAnchor(railWidth, x, edge) {
	const half = Number.isFinite(edge) ? Math.max(0, edge) : 0
	return railWidth - x + half + CARD_GAP
}

/**
 * 折叠列表（…n…）的 fixed `right`：同样锚在标记边缘，而不是整条导轨左边。
 *
 * 以前列表固定甩在导轨左侧 `railWidth + 8` 处，标记在第 0 列时要横穿整棵树，
 * 路上每压到一个节点都可能把列表换掉。现在列表紧贴标记打开，鼠标向左一步就进去。
 *
 * @param railRightPx - 导轨右缘离视口右缘的距离
 * @param railWidth - 导轨宽
 * @param x - 标记的圆心 x（导轨内坐标系）
 * @param edge - 标记到圆心的水平半径
 * @returns CSS `right` 的像素值
 */
export function foldAnchor(railRightPx, railWidth, x, edge) {
	const half = Number.isFinite(edge) ? Math.max(0, edge) : 0
	return railRightPx + railWidth - x + half + CARD_GAP
}

/**
 * 带子实际宽度：不超过用户设置，也不超过树自己画出来需要的宽度。
 *
 * 树很窄时继续占 240px 只会白空一条；树变宽时再跟着长。滚轮和 hover 不改树宽，
 * 所以带子不会因为浏览而抖；只有 agent 回答完 / 焦点换分支导致 graph 变了才重算。
 *
 * @param want - 设置里的上限（像素）
 * @param naturalWidth - 树自然画出来的宽度（railLayout 不传 room 时的 railWidth）
 * @param gap - 两侧各留多少
 * @returns 实际带子宽度；不想留或没有树就是 0
 */
export function fitBand(want, naturalWidth, gap) {
	if (!(Number.isFinite(want) && want > 0)) return 0
	const pad = Number.isFinite(gap) ? gap : Z.gap
	if (!(Number.isFinite(naturalWidth) && naturalWidth > 0)) return 0
	return Math.min(want, Math.ceil(naturalWidth + 2 * pad))
}

/**
 * 「聊天正文右缘 ～ 聊天区右缘」那条空当有多宽 —— 导轨横向能用多少地方。
 *
 * ⚠️ 2026-12-13 起 `rail.js` **不再调它**：留了带子时上限是 `railBand - 2·gap`，没留
 *    （`railBand = 0`）时是"不设上限"，两种情况都轮不到这条空当（用户要的就是
 *    "不留带子时树可以伸到正文上方"）。留着它的理由：这是那条空当唯一的算法，`contentRight`
 *    也还在量（hooks.js），将来若要回到"没留带子就限在正文旁边"，只有这一处要接回去。
 * 它的语义仍然是**宽度上限**：长过这个数就从左边被裁掉，列距一个像素都不变
 * （见 railLayout 的 `cap`；2026-12-13 之前这里是"压列距"）。
 *
 * ⚠️ 量不到正文右缘时**不能当作"随便长"**，要退回"到聊天区左缘为止"
 *    （`content = 0`）—— 那至少挡住了"从屏幕左边长出去"这一半。
 *
 * 小例子（聊天区右缘 1600、正文右缘 1100、gap 20）：
 *   room = 1600 - 20 - 1100 - 20 = 460，树自然宽超过 460 的部分从左边裁掉。
 * @param box - 聊天区的位置和大小，`contentRight` = 正文栏右缘
 * @param gap - 两头各让多少，缺省 `Z.gap`
 * @returns 像素，恒非负
 */
export function railRoom(box, gap) {
	const pad = Number.isFinite(gap) ? gap : Z.gap
	const content = Number.isFinite(box.contentRight) ? box.contentRight : 0
	return Math.max(0, box.right - pad - content - pad)
}

/**
 * 一个节点在竖直方向要让开多少。
 *
 * ⚠️ 线必须在节点**边缘**停住，不能画到圆心：节点填充是半透明的（路径上垫一层淡色），
 *    画到圆心的话线会从圆环 / 菱形正中间透出来，很难看。
 *    菱形是正方形转 45°，半高是半边长的 √2 倍，得多让一点。
 * @param kind - 节点形态
 * @param active - 在当前路径上（形状可能和路径外不同）
 * @param dotSize - 当前点的直径
 * @param theme - 主题（形状会影响让开量）
 * @param grow - 额外等比缩放（列距不够时用），缺省 1；形状缩小后线按实际大小让位
 * @param starred - 这个点被收藏了。`true` = 默认的五角星；也可以直接给一个算好的
 *                  shapeSpec（用户在详情卡里换过收藏图标）
 * @param shapeOverride - 已解析的形状画法；给了就不按角色表查
 * @returns 像素，恒大于 0
 */
export function reachFor(kind, active, dotSize, theme, grow, starred, shapeOverride) {
	const size = dotSizeOf(kind, dotSize, grow, shapeOverride === undefined || shapeOverride === null ? undefined : shapeOverride.scale)
	// ⚠️ 收藏的点也得按**它实际画多大**让，不然收藏一个点，连线立刻戳进它下面那两个角里。
	//    收藏图标可换，所以这里认两种写法：true（默认星）和一个具体的 shapeSpec。
	const shape = starred === true
		? STAR
		: starred !== undefined && starred !== null && starred !== false && starred.value !== undefined
			? starred
			: shapeOf(kind, active, theme, undefined, shapeOverride)
	// 多边形按它实际画多大让（三角放大了 1.34 倍），不然尖角会戳到线上。
	// 走 shapeHeight 而不是 shapeBox：自定义字横着摊开，竖直方向还是一个字高。
	return (shape.spin ? size * 0.71 : shapeHeight(shape, size) / 2) + 1
}

/**
 * 一条折线拆成几段矩形（导轨内坐标系）。
 *
 * 走法是**先横后竖**：先在父节点那一行横向挪到自己那一列，再往下走。
 * ⚠️ 反过来（先竖后横）的话，从节点 2 岔到节点 4 的竖线会一路压过节点 3 再拐弯，
 *    看着像"经过 3 之后转个弯到 4"。
 *
 * 两端各让开 gapFrom / gapTo；折角处不让（那里没有节点）。
 *
 * ⚠️ 线是 1px 宽的方块，**要把它的中心压在节点中心上**，所以 left/top 各减半个线宽。
 *    不减的话线占的是 [x, x+1)，中心在 x+0.5，而点的中心在 x —— 整条线整体偏右
 *    半个像素，线性的树看着就是"一段线一个点"左右不对称（用户 报的）。
 * @param xFrom - 父节点圆心 x
 * @param xTo - 子节点圆心 x
 * @param yFrom - 父节点圆心 y
 * @param yTo - 子节点圆心 y
 * @param gapFrom - 父这端让开多少
 * @param gapTo - 子这端让开多少
 * @param sideFrom - 父这端**横向**让开多少（朝孩子那一侧）。缺省 = `gapFrom`。
 *                   父节点是个横着摊开的字框时，横段得从框边起，不然线从字中间穿过去；
 *                   框一直盖到孩子那一列的话横段整个不画，竖段从框的下沿起。
 * @returns 若干段 `{tag, left, top, width, height}`，长度为 0 的段不返回
 */
export function segments(xFrom, xTo, yFrom, yTo, gapFrom, gapTo, sideFrom) {
	const out = []
	const half = 0.5 // 线宽的一半：把线的中心对齐到节点中心
	const side = Number.isFinite(sideFrom) ? sideFrom : gapFrom
	// 孩子那一列被父节点的框盖住了：当成"不拐弯"，竖段从框的下沿直接下去
	const bent = xTo !== xFrom && side < Math.abs(xTo - xFrom)
	if (bent) {
		const near = xFrom + (xTo > xFrom ? side : -side)
		// 横段往折角那头多伸半个线宽，好和竖段的笔画严丝合缝（否则拐角缺个小口）
		const width = Math.abs(near - xTo)
		if (width > 0) out.push({ tag: 'hz', left: Math.min(xTo, near) - half, top: yFrom - half, width: width + 2 * half, height: 1 })
	}
	const down = yTo > yFrom
	const top = yFrom + (bent ? 0 : down ? gapFrom : -gapFrom)
	const bottom = yTo + (down ? -gapTo : gapTo)
	const height = Math.abs(bottom - top)
	if (height > 0) out.push({ tag: 'v', left: xTo - half, top: Math.min(top, bottom), width: 1, height })
	return out
}

/**
 * 分叉支线离开竖连接线的位置：靠近顶端，节点圆点下沿只留 `stub` 像素，最晚半行。
 * 只看圆点半径、不看节点形状，折叠标识、展开分支和各层级因此同高；
 * 大形状（星 / 字框）会盖住线段，但不会再让某个层级的横线掉回半行。
 */
export function branchTop(y, dotRadius, rowH, stub) {
	const keep = Number.isFinite(stub) ? Math.max(0, stub) : 2
	return Math.min(y + rowH / 2, y + dotRadius + keep)
}

/**
 * 展开分支的支线：从父节点下方的竖向连接线拐出，但拐点靠近连接线**顶端**，
 * 只在节点下沿留一小截竖茎。左侧分支画出来是 `┤`，右侧是 `├`。
 *
 * 三段各自返回：父节点圆点下沿到拐点的短竖茎、拐点处的横段、再到子节点上沿的
 * 竖段。拐点默认在父节点圆点下沿 + `stub` 像素，最晚不超过半行；只看圆点半径，
 * 各层级分支因此同高。
 * @param xFrom - 父节点列心
 * @param xTo - 子节点列心
 * @param yFrom - 父节点行心
 * @param yTo - 子节点行心
 * @param parentReach - 父节点圆点半径（不按星形 / 字框放大）
 * @param childReach - 子节点形状让出的半径
 * @param rowH - 固定行高
 * @param stub - 顶端保留多长一截竖茎，默认 2px
 * @returns `{ branchY, stem, hz, down }`，没有的那段为 undefined
 */
export function branchBus(xFrom, xTo, yFrom, yTo, parentReach, childReach, rowH, stub) {
	const half = 0.5
	const branchY = branchTop(yFrom, parentReach, rowH, stub)
	const stemTop = yFrom + parentReach
	const childTop = yTo - childReach
	const stem = branchY > stemTop
		? { tag: 'v', left: xFrom - half, top: stemTop, width: 1, height: branchY - stemTop }
		: undefined
	const hz = xTo !== xFrom
		? { tag: 'hz', left: Math.min(xFrom, xTo) - half, top: branchY - half, width: Math.abs(xTo - xFrom) + 1, height: 1 }
		: undefined
	const down = childTop > branchY
		? { tag: 'v', left: xTo - half, top: branchY, width: 1, height: childTop - branchY }
		: undefined
	return { branchY, stem, hz, down }
}

/** 短到这个地步的残段直接丢掉：浮点减法留下的渣，画出来只是一个更黑的像素。 */
export const MIN_RUN = 0.5

/**
 * 同一行上重复画的横段，**一像素只许画一次**。
 *
 * 【症状】一个父节点有好几个孩子时，横线一会儿粗一会儿细、还上下起伏（用户 报的）。
 *
 * 【为什么】走法是先横后竖，于是同一个父节点的每个孩子**各画一条横段**，
 * 它们都贴在父节点那一行、右端都停在父节点边上，只是往左伸的长度不同 ——
 * 换句话说是一组**同心嵌套**的线段。靠父节点那一截于是被画了 N 遍：
 *   · 每条 span 带着自己的 `opacity`（额外透明度用的），叠 N 层就比别处黑一截 → 忽粗忽细
 *   · `top` 是 `yFrom - 0.5`，通常是小数，浏览器把这 1px 抹到**两行**物理像素上；
 *     叠几层之后那两行都被填实 → 看着就是上下起伏
 *
 * 【怎么修】不靠"谁后画谁赢"，直接让这些横段**互不重叠**：
 * 按优先级挨个来，每条只画还没被占掉的那截，画完把自己占的区间记下。
 * 嵌套的那几条里，第一条占完，剩下的整条都被盖住，自然一条都不画。
 *
 * 优先级：**蓝的（当前路径）先占**，同色里**长的先占**。
 * 蓝的先占 = 靠父节点那一截归蓝线，和原来"蓝线压在最上面"看到的是同一个结果；
 * 区别是现在每个像素只被画一次，所以既不依赖 DOM 顺序，也不会叠出更黑的一段。
 *
 * @param runs - 横段，形如 `{left, top, width, active, ...}`，其余字段原样带过去
 * @returns 互不重叠的横段；被完全盖住的那些不出现。多出一个 `part` 字段用来配 key
 */
export function trimRuns(runs) {
	const claimed = new Map()
	const out = []
	// 稳定排序：优先级一样时保持原来的先后，免得同一棵树每次重画挑中的是不同那条
	const ranked = runs.map((run, seat) => ({ run, seat })).sort((a, b) => {
		if (a.run.active !== b.run.active) return a.run.active === true ? -1 : 1
		if (b.run.width !== a.run.width) return b.run.width - a.run.width
		return a.seat - b.seat
	})
	for (const { run } of ranked) {
		// 同一行（= 同一个树深度）的横段才会撞上。父节点不同也照样撞，所以按 top 分组，
		// 不是按父节点分组。
		const lane = run.top.toFixed(2)
		const taken = claimed.get(lane) || []
		let pieces = [[run.left, run.left + run.width]]
		for (const [from, to] of taken) {
			const next = []
			for (const [a, b] of pieces) {
				if (to <= a || from >= b) { next.push([a, b]); continue } // 不相交
				if (a < from) next.push([a, from]) // 左边露出来的一截
				if (to < b) next.push([to, b]) // 右边露出来的一截
			}
			pieces = next
		}
		let part = 0
		for (const [a, b] of pieces) {
			if (b - a < MIN_RUN) continue
			out.push(Object.assign({}, run, { left: a, width: b - a, part }))
			part += 1
		}
		// ⚠️ 记下的是**原来那整条**，不是画出来的那几截。被当成残渣丢掉的那点宽度
		//    也得算占过，否则后面每一条都会在同一个位置再补一根发丝线。
		taken.push([run.left, run.left + run.width])
		claimed.set(lane, taken)
	}
	return out
}

/**
 * 连线的绘制顺序：灰的在前，蓝的在后。
 *
 * 横段的压盖关系现在归 `trimRuns` 管（它让那些线压根不重叠），这里只剩两件事：
 * 给 `trimRuns` 一个稳定的输入顺序，以及决定竖段的 DOM 先后 —— 竖段各在各的列上，
 * 本来就不会互相盖，所以先后无所谓。
 * @param nodes - 图上全部节点
 * @returns 有父节点的那些，灰的在前蓝的在后
 */
export function edgeOrder(nodes) {
	const linked = nodes.filter((node) => node.parent !== undefined)
	return [...linked.filter((node) => !node.active), ...linked.filter((node) => node.active)]
}

/**
 * hover intent 的决策：鼠标现在压着 `at`，卡片当前停在 `hover`，该怎么办？
 *
 * ⚠️ 这是 ＋ 够不够得着的**唯一**关键。卡片开着时换目标一律返回 'rest'
 *    （= 等鼠标停下来），绝不能图省事返回 'now'：从点走到卡片上的 ＋ 要横穿
 *    左边每一列（列挨着列，命中区还互相重叠），沿途每个点都会抢走卡片，
 *    ＋ 就永远够不着。改成 'now' 等于退回挂 onMouseEnter 的老做法。
 * @param hover - 当前停着的点，null = 还没开卡片
 * @param at - 鼠标正压着的点，undefined = 没压着
 * @returns 'keep' 不动 / 'now' 立刻换 / 'rest' 等停下来再换
 */
export function hoverNext(hover, at) {
	if (at === undefined || at === hover) return 'keep'
	// 连第一张卡也要停够 restMs 才开：鼠标只是横扫过去时，任何节点都不弹 tip。
	return 'rest'
}

/**
 * 鼠标正压着哪个点（导轨内坐标系）。
 *
 * 命中区是每个点周围的一个矩形；重叠时取圆心最近的那个。
 * @param seats - 可见的点，形如 {x, y, node}
 * @param x - 鼠标横坐标
 * @param y - 鼠标纵坐标
 * @param w - 命中区宽
 * @param hgt - 命中区高
 * @returns 压着的点，没压着就 undefined
 */
export function nodeAt(seats, x, y, w, hgt) {
	let best
	for (const seat of seats) {
		const dx = Math.abs(seat.x - x)
		const dy = Math.abs(seat.y - y)
		if (dx > w / 2 || dy > hgt / 2) continue
		const far = dx * dx + dy * dy
		if (best === undefined || far < best.far) best = { far, node: seat.node }
	}
	return best === undefined ? undefined : best.node
}
