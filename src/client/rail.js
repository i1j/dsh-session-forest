/**
 * 树本体：把 graph + window 的结果画成一条贴着聊天区右缘的导轨。
 */
import { h, portal, react } from './runtime.js'
import { BAND, C, OUTLINES_REFRESH_EVENT, Z } from './const.js'
import { warn } from './net.js'
import { readFavColors, readFavIcons, readFavorites, readLabels, readRecentChars, readRecentTrees, readTreeIcons, readTreeSessions, writeFavColor, writeFavIcon, writeFavorite, writeLabel, writeRecentTree, writeTreeIcon, writeTreeSession } from './labels.js'
import { branchAction, breaksTopic, compressionStateOf, conversationOf, currentFromSelection, cutPointOf, cutSet, escapeFrom, forkBlockedWhy, forkCutSeq, indexOf, isFocusedNode, isRootKey, jumpTarget, keyOf, mergeTargets, shapeOps, treeOf, treeOfSession, visibleTree, withStatus, workspaceOf, workspacePathOf } from './tree.js'
import { branchSpanOf, buildGraph, forestTrees, orderForestQuick } from './graph.js'
import { installDiagnostics } from './diagnose.js'
import { anchorNode } from './elide.js'
import { rowCapacity, windowView } from './window.js'
import { CUSTOM, GLYPH_RADIUS, PICTURE, ROOT_FONT_SCALE, rootBadgeHit, ROOT_LABEL_FONT, ROOT_LINE_HEIGHT, ROOT_PAD_Y, TWO_LINE, TREE_ROOT_FAVORITE, rootBadgeOf, compressionShapeOf, dotInside, dotSizeOf, dotStyle, drawnWidth, fade, favShape, glyphSpanFor, inkFor, lineOf, shapeHeight, specialShapeOf, starSkin, subagentShapeOf } from './shapes.js'
import { CARD_GAP, bandWidth, branchBus, branchTop, cardAnchor, edgeOrder, fitBand, foldAnchor, glyphShift, hoverNext, nodeAt, railLayout, railRight, reachFor, rowSlots, segments, shrinkToLane, trimRuns } from './geometry.js'
import { measureJumpReserve, withBottomReserve } from './rail-bottom.js'
import { indexView } from './window.js'
import { RAIL_MARK, STAR_ANIM_MS, hideNativeRail, installStarAnimation, listStamp, nextReadBoundary, readAnimation, readPhase, starAnimation, unpinActiveTurn, useActiveTurn, useChatBox, useObservable, useOutlines } from './hooks.js'
import { useColorScheme } from './theme.js'
import { foldReport, useSidebarFold } from './sidebar.js'
import { TAPPABLE, overRail, tapNext, useHover } from './pointer.js'
import { branchMarkText, dotPxOf, iconSizeOf, laneSpacingOf, listFontOf, rowPitchOf, rowSpacingOf, summaryFontOf, themeFrom, tipBackgroundOf, tipDelayOf, tipFontOf, topicBoundaryOn, visibleRows } from './settings-model.js'
import { graphemesOf, rootLabelOf, rootLabelsOf } from './autolabel.js'

/**
 * 量宿主对话正文字号（像素）：提示 / 列表的「自动」就是它减一档。
 * 宿主改版、测试环境（没有 document / getComputedStyle）里量不到就返回 undefined，
 * 由 settings-model 的 fontSizeOf 落到 13px 正文再减一档。
 * @returns 正文字号；量不到时 undefined
 */
function chatFontPx() {
	try {
		if (typeof document === 'undefined' || document === null) return undefined
		const el = document.querySelector('[data-conversation-scroll]')
		if (el === null || el === undefined || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return undefined
		const px = Number.parseFloat(window.getComputedStyle(el).fontSize)
		return Number.isFinite(px) ? px : undefined
	} catch (error) {
		return undefined
	}
}
import { SUMMARY_SOURCE_DEFAULT, turnSummaryOf } from './summary.js'
import { CARD_MARK, Detail } from './ui-detail.js'
import { LocalPanel, cardHeaderText } from './local-panel.js'
import { panelHoverLabel, publishPanelFocus, publishPanelState, subscribePanelHover } from './panel-bridge.js'

/**
 * 折叠 / 省略段节点列表的一行文字：`#编号 + 摘要`。
 * 不把 L1 / L2 / 压缩 / 话题状态塞进来；那些在导轨形状和详情卡里表达。
 * @param entry - 轮次大纲
 * @param no - 全局节点编号；缺省用 turn
 * @param source - 设置里的摘要来源：prompt（默认）/ hdl / 第三方 provider id
 * @returns 单行文本
 */
export function foldItemText(entry, no, source = SUMMARY_SOURCE_DEFAULT) {
	const item = entry === undefined || entry === null ? {} : entry
	const label = turnSummaryOf(item, source) || '（没有提问摘要）'
	return '#' + (no === undefined ? item.turn : no) + ' ' + label
}

/**
 * 一条分支在森林视角的摘要。
 *
 * 这不是原生 session/title：原生标题是“本分支 + 下面各子分支”的子树归纳，
 * 用来给宿主侧栏 / 窗口标题；树上每一条分支是平等的，读的是 sidecar 里的
 * `branchSummary`。还没生成（老数据 / 刚 fork）才退回原生标题和轮摘要。
 * @param item - 分支头节点或会话项
 * @param source - 设置的轮摘要来源，只在兜底时用
 * @returns 一行分支名
 */
export function branchTitleOf(item, source = SUMMARY_SOURCE_DEFAULT) {
	const one = item === undefined || item === null ? {} : item
	const session = one.session === undefined ? one : one.session
	const branch = session !== undefined && session !== null && typeof session.branchSummary === 'string' ? session.branchSummary.trim() : ''
	if (branch !== '') return branch
	const title = session !== undefined && session !== null && typeof session.title === 'string' ? session.title.trim() : ''
	if (title !== '') return title
	if (one.entry !== undefined) return foldItemText(one.entry, one.no, source)
	return session !== undefined && session !== null && typeof session.id === 'string' && session.id !== '' ? session.id : '（未命名分支）'
}

/**
 * 取一段文字的第一个 grapheme（用户眼里的一个字）。
 *
 * 用 `Intl.Segmenter` 而不是 `[...str][0]`：ZWJ 组合 emoji、带变体选择符的符号
 * 按码点取会只剩半个。老环境没有 Segmenter 就退回码点。
 * @param text - 原文
 * @returns 第一个字；空串 / 全是空白时为空串
 */
export function firstGlyphOf(text) {
	const raw = String(text === undefined || text === null ? '' : text).trim()
	if (raw === '') return ''
	try {
		if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
			const first = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(raw)][0]
			return first === undefined ? '' : first.segment
		}
	} catch {
		/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
	}
	return [...raw][0] || ''
}

/**
 * 根节点图标最终用哪个形状值。
 *
 * 优先级：**单树手填 > 全局根节点的 Unicode / 图片 > 自动标签 > 全局根节点形状**。
 * 全局那个 Unicode / 图片是用户明确设过的根节点外观，不能被自动标签悄悄盖掉；
 * 反过来，全局只设了 CSS 形状时，自动标签就应该顶替它。
 *
 * 自动标签是**两个字**（`autoRootIconChars: 1` 时退回一个字），由 `autolabel.js` 选词，
 * 并由 Rail 按整屏森林一次算完、去重（`rootLabelsOf`）。`options.label` 就是那份结果：
 * 传进来就原样用，没传就按标题单独算一个（离线测试、以及不在森林里的兜底路径）。
 * @param title - 主对话标题
 * @param options - `{own, auto, globalIcon, label, chars}`：单树值 / 开关 / 全局根节点生效形状 / 已去重的标签 / 几个字
 * @returns 形状值；空串 = 没有自动图标，继续走全局形状
 */
export function rootIconOf(title, options) {
	const opt = options === undefined || options === null ? {} : options
	const own = typeof opt.own === 'string' ? opt.own.trim() : ''
	if (own !== '') return own
	const globalIcon = typeof opt.globalIcon === 'string' ? opt.globalIcon.trim() : ''
	if (globalIcon.startsWith(CUSTOM) || globalIcon.startsWith(PICTURE)) return ''
	if (opt.auto !== true) return ''
	const label = typeof opt.label === 'string' ? opt.label : rootLabelOf(title, { chars: opt.chars })
	if (label === '') return ''
	// 四字（和 3 字 2+1）是两行：`char2:动词|名词`；1 / 2 字仍走单行 `char:`（老观感）
	return label.includes('|') ? TWO_LINE + label : CUSTOM + label
}

/**
 * 根部方块向上溢出的量（像素）。
 *
 * 两行字框（T17）**底边贴着所在行下沿、只向上长**，比一个点高得多，所以上面那大截会探出首行。
 * T15 的做法是：方块自己溢出，不挤动各行中心；导轨顶部把这段量让出来
 * （见 `railTopOf`）。单行 `char:`（1.7em）仍以行心居中，也有一点溢出，一视同仁地让。
 * @param icon - 根节点最终图标值（`''` = 没有自动图标）
 * @param size - 点径（像素）
 * @returns 让位量（像素）；没有图标 / 图标不比点高时为 0
 */
/**
 * 徽章元素顶边（相对导轨容器）：**底边落在行上沿**（`y − rowH/2`），整块在行上方。
 *
 * 0.1.11 的 `y − rowSpacing/2 − 高/2` 只上移半个行间距，再被 `railTopOf` 的 rowsDown 往下推，
 * 净效果是往下 6px —— 用户在真机上看到「错误的下移」。这一条只有一个来源，测试直接钉它。
 * @param y - 根节点行心（容器内坐标）
 * @param rowH - 行高
 * @param height - 徽章框高
 * @returns 徽章框的顶边（未含外框那圈呼吸位 `pad`）
 */
/**
 * 徽章的视觉样式（T19）：**只剩文字**。
 *
 * 用户 2026-12-13：「将外部的框与底色去掉吧，仅文字。等于变成一个常驻的说明。」
 * 所以这里刻意没有 `border` / `background` / `boxShadow` / `outline`：
 * 字框只是浮层的范围（`rootBadgeHit` 外扩的 2px 呼吸位），不再是画出来的框。
 * `borderRadius` 一并去掉 —— 没有边框和底色时它什么也画不出来，留着只会让人以为还有框。
 *
 * ⚠️ `pointerEvents: 'none'`：这是一块**浮层**，不是节点。整块穿透，底下的邻居 /
 *    根节点照常接鼠标；点击语义不变（点根节点那个点打开这棵树）。
 *
 * 字色取**主题里的蓝**（`theme.currentColor`，根节点 / 当前路径那一档）：
 * 徽章是这棵树的标记，蓝色是它的身份（用户 2026-12-13：「颜色保持蓝色啊」）。
 * 不跟节点皮肤（`solid` 去底后会"深底深字"），也不用宿主主文字色（T19 那版是我理解错了）。
 * @param badge - `rootBadgeOf` 的结果
 * @param hit - `rootBadgeHit` 的结果
 * @returns 视觉样式（不含定位）
 */
export function rootBadgeStyleOf(badge, hit, theme) {
	return {
		width: `${hit.width}px`,
		height: `${hit.height}px`,
		padding: `${hit.pad}px`,
		boxSizing: 'border-box',
		display: 'flex', alignItems: 'center', justifyContent: 'center',
		// ⚠️ 两行时两行长度常常不等（`迁|宿主`）：flex 只把**整个文本块**居中，行内对齐
		//    还得 textAlign —— 少了它，短的那一行贴着框左沿。
		whiteSpace: 'pre-line', textAlign: 'center', lineHeight: ROOT_LINE_HEIGHT, fontSize: `${badge.font}px`,
		pointerEvents: 'none',
		color: theme !== undefined && theme !== null && typeof theme.currentColor === 'string' ? theme.currentColor : C.accent,
	}
}

export function rootBadgeTopOf(y, rowH, height) {
	const row = Number.isFinite(rowH) ? rowH : 0
	const box = Number.isFinite(height) ? height : 0
	return y - row / 2 - box
}

export function rootLetUpOf(icon, size, opts) {
	const dot = Number.isFinite(size) && size > 0 ? size : 0
	if (dot === 0 || typeof icon !== 'string' || icon === '') return 0
	const badge = rootBadgeOf(icon, opts === undefined || opts === null ? undefined : opts.font)
	if (badge !== undefined) {
		// 徽章中心在行中心上方 rowSpacing/2；行高 = 点径 + rowSpacing，两项相消后
		// 要腾出来的顶部余量正好是 (徽章高 − 点径)/2。
		// 底边 = 行上沿、整块在行上方：要让徽章上沿不越过 forestHeader，就得腾出整个高度
		return badge.height
	}
	const shape = favShape(icon, undefined, opts)
	const height = shapeHeight(shape, dot)
	if (!(height > dot)) return 0
	// 两行方块（T17）**底边贴着所在行下沿、只向上长**：整块高出来多少就溢出多少，
	// 所以 needed = 方块高 − 点径；单行 char: / 图片 / CSS 形状仍以行心居中，溢出只有一半。
	return shape.lines !== undefined ? height - dot : (height - dot) / 2
}

/**
 * 树容器（第一行的容器）的顶边该落在哪 —— T15「让位量的正确算法」。
 *
 * 根部方块高 ≈2.7em，它以节点圆心为中心，上面那半截会探出首行。算式：
 *   `needed = (方块高 − 点径) / 2`
 *   `slack = max(0, (可用高 − forestHeader − treeHeight) / 2)`（居中时树上方本来就有的空地）
 *   `consumed = min(slack, needed)`（先吃天然余量，吃掉的部分不需要动行）
 *   `rowsDown = needed − consumed`（只有不够的部分才下移行）
 * 于是居中场景行一律不动；顶到天花板时才下移 `rowsDown`，且方块上沿恒 ≥ `forestHeader`。
 *
 * ⚠️ 这个返回值是容器顶边的**唯一来源**。上一版在样式里又写 `top: treeTop − letUp`，
 *    和 `+lift` 正好抵消：居中时首行反而上移了 `letUp/2`，紧凑时让位净效果为 0。
 * @param forestHeader - 顶部常驻图标区占掉的高度
 * @param height - 导轨可用高度
 * @param treeHeight - 树本身的高度（行数 × 行高）
 * @param needed - 端口方块要的让位量（`rootLetUpOf` 给的）
 * @returns `{slack, consumed, rowsDown, top}`；`top` 是容器真实顶边（相对导轨框）
 */
export function railTopOf(forestHeader, height, treeHeight, needed) {
	const header = Number.isFinite(forestHeader) ? forestHeader : 0
	const tall = Number.isFinite(height) ? height : 0
	const tree = Number.isFinite(treeHeight) ? treeHeight : 0
	const want = Number.isFinite(needed) && needed > 0 ? needed : 0
	// 居中时树上方本来就有的空地
	const slack = Math.max(0, (tall - header - tree) / 2)
	// 先吃天然余量：吃掉的部分不需要下移行 —— 居中场景行一律不动
	const consumed = Math.min(slack, want)
	// 只有不够的部分才允许下移行；顶到天花板时 rowsDown = needed
	const rowsDown = want - consumed
	// ⚠️ 容器顶边**只有这一个来源**：谁也别说"再加上 letUp"—— 那会和上一版一样自相抵消。
	return { slack, consumed, rowsDown, top: header + slack + rowsDown }
}

/**
 * 森林条 / 森林面板那种小格子里画哪个图标。
 *
 * 格子里只有十几像素，而带框的多字标签会被 `glyphFit` 截成「…」—— 一排省略号比首字还糟。
 * 所以 `char:` 的多字标签在格子里退回首字（完整标签仍在 `title` / `aria-label` 上）；
 * 图片 / CSS 形状 / 单字一律原样。
 * @param icon - 树卡片的图标值（`char:…` / `img:…` / 形状 id / 空串）
 * @returns 小格子里真正要画的值
 */
/**
 * 这颗节点要不要参与列的宽度预算（`widestOf`）—— T17：根节点不算。
 *
 * 根节点可能画两行字框（点径 11 时高 37.8px、宽 41px），比一个点宽得多也高得多。
 * 它按"溢出"处理：探出自己那一列，不撑列距、不挤别的列。让它参与，整棵树的列距
 * 会被一个根节点从 17px 撑到 35.7px（用户 2026-12-13 装机报的「列距变宽」）。
 * @param node - 图节点
 * @returns 要不要算进最宽形状
 */
/**
 * 根节点**节点本身**画什么字（T18）：两行徽章不是节点形状，所以 `char2:` 一律给空串。
 *
 * 空串 = 交给 `specialShapeOf('treeRoot')` 画那个点；两行字由容器里的浮层徽章负责。
 * 这一条断了就会出「…」：`char2` 一旦回到节点路径，`spanFor` 按 17px 列宽算，
 * `glyphFit` 当场把 41px 的框截成省略号 —— 用户 2026-12-13 装机看到的就是这个。
 * @param icon - 根节点最终图标值
 * @returns 节点该画的字形（`''` = 不画字形）
 */
/**
 * `lookOf` 建节点形状时该用哪个字形（T18 返工一）。
 *
 * `shapeAt` 早就过滤了 `char2:`，但 `lookOf` 里另有一条直连分支（`treeIcon !== '' ? favShape(...)`），
 * 于是 0.1.11 装机后旧框和徽章叠在一起。这里把同一条过滤抽出来，两处共用；
 * **只对根节点生效**：普通节点身上挂的 `char:` 收藏图标不许被这条规则吃掉。
 * @param icon - 根节点图标值
 * @param isRoot - 是不是根节点
 * @returns 该建形状的字形（`''` = 不建字形，让 star / shapeAt 接管）
 */
export function rootLookGlyphOf(icon, isRoot) {
	const text = typeof icon === 'string' ? icon : ''
	if (isRoot !== true) return text
	return rootNodeGlyphOf(text)
}

export function rootNodeGlyphOf(icon) {
	const text = typeof icon === 'string' ? icon : ''
	return text !== '' && !text.startsWith(TWO_LINE) ? text : ''
}

export function countsForLane(node) {
	if (node === undefined || node === null) return false
	return !(node.root === true || isRootKey(node.key))
}

export function forestCellIcon(icon) {
	const text = typeof icon === 'string' ? icon : ''
	// 两行字框在小格子里只保留第一行的第一个字：20px 放不下两行更放不下两字
	if (text.startsWith(TWO_LINE)) {
		const glyph = firstGlyphOf(text.slice(TWO_LINE.length).split('|')[0])
		return glyph === '' ? text : CUSTOM + glyph
	}
	if (!text.startsWith(CUSTOM)) return text
	const label = text.slice(CUSTOM.length).trim()
	return label === '' ? text : CUSTOM + firstGlyphOf(label)
}

/**
 * 折叠列表一行前面的节点图标：形状、颜色、线型都来自导轨同一份 `look`
 *（Rail 里的 `lookOf`），所以展开前后看到的是同一颗节点，不是另画一套摘要图标。
 * 这里只少了连线、标记、编号和悬停放大。
 * @param node - 被折叠的节点
 * @param look - 已解析的形状 / 皮肤 / 线型；见 Rail 的 `lookOf`
 * @param size - 导轨上这颗节点的直径
 * @param stroke - 描边宽度
 * @param iconPx - 单字符图标的字号
 * @param hotspot - 是不是最后一次点开的节点
 * @returns 图标元素
 */
export function foldItemIcon(node, look, size, stroke, iconPx, hotspot) {
	const width = Math.max(size, drawnWidth(look.shape, size))
	const dot = h('span', {
		key: 'dot',
		style: Object.assign(
			{ position: 'relative', display: 'inline-block', flex: '0 0 auto' },
			dotStyle(look.compression, node.active === true, false, size, look.focused, look.theme, undefined, look.star, look.shape, look.line, look.star === undefined ? look.skin : undefined, hotspot === true),
		),
	}, dotInside(look.shape, size, look.skin, stroke, look.line === 'dashed', undefined, iconPx))
	return h('span', {
		key: 'icon',
		'data-fold-icon': '1',
		'aria-hidden': 'true',
		style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto', width: `${width}px`, height: `${size}px`, overflow: 'visible' },
	}, dot)
}

/** 森林图标：1.5 倍（18 → 27px）。 */
const FOREST_ICON = 27

/** 顶端常驻树图标最多几个；多出来的进弹出列表。 */
const TREE_QUICK_MAX = 4
// 根节点单击 / 双击判定：等这么久没有第二下才当单击。
const ROOT_DOUBLE_MS = 260
// boot 级固定槽位：树第一次出现时发一个号，之后活动 / 切树都不改号。
const forestSlots = new Map()
const TREE_RAIL_COLUMNS = 2
const TREE_RAIL_SIZE = 20
const TREE_RAIL_GAP = 1
const TREE_RAIL_WIDTH = TREE_RAIL_SIZE * TREE_RAIL_COLUMNS + TREE_RAIL_GAP * (TREE_RAIL_COLUMNS - 1)

// ===== 森林层的树卡片：纯函数 + 单槽缓存 =====
//
// 为什么要缓存：这些卡片原先在**每次渲染**里现算 —— 分组（forestTrees）、整批自动标签
// （`rootLabelsOf` 会为每棵树跑一遍 `Intl.Segmenter`）、图标（`rootIconOf`）、标题、
// 状态。滚动时"当前看到第几轮"一变导轨就重渲染，于是每一帧都把这些重算一遍；
// 主代理用 Argus 量到滚动 30s 宿主 CPU 从 3.9% 涨到 6.9%、内存峰值多 800 MB，
// 就是这条热路径。树键 / 标题 / 手填图标 / 设置这些**输入**在滚动时一个字都不变，
// 所以按输入指纹缓存：指纹没变就**返回上一次那个对象**（同一个引用），Rail 里
// 后面的 `treeCards.map` / `orderForestQuick` 也就不会重建数组。
//
// ⚠️ 单槽缓存：同一时刻只有一个 Rail 在渲染（插件本来就只挂一处）。
//    两个 Rail 交替调用会让命中率归零 —— 但结果仍然是对的，只是回到没有缓存的开销。

/**
 * 指纹里的分隔符 / 转义符。
 *
 * ⚠️ 统一用 `\u0000`：以前用 `|` 和 `\u0001` 混着拼，标题里真出现 `|` 时会出现
 *    边界歧义（`a|b` + `c` 与 `a` + `b|c` 拼出同一个指纹）—— 那正好是"改了名但没重算"。
 *    值里出现的 `\u0000` 一律转义成 `\u0001`，保证分隔符在值里不可能出现。
 */
const STAMP_SEP = '\u0000'
const STAMP_ESC = '\u0001'

/**
 * 把一个值转成不会和分隔符撞车的字符串。
 * @param value - 任意值
 * @returns 转义后的字符串
 */
function escOf(value) {
	return String(value).split(STAMP_SEP).join(STAMP_ESC)
}

/** 一眼看出"这个对象变了没有"的指纹：键 + 值，键序无关。 */
function stampOf(value) {
	if (value === undefined || value === null) return ''
	if (value instanceof Set) return [...value].map(escOf).join(STAMP_SEP)
	if (value instanceof Map) return [...value.entries()].map(([one, two]) => `${escOf(one)}=${escOf(two)}`).join(STAMP_SEP)
	if (typeof value !== 'object') return escOf(value)
	const keys = Object.keys(value).sort()
	return keys.map((key) => `${escOf(key)}=${stampOf(value[key])}`).join(STAMP_SEP)
}

/** 会话列表里的标题 / 分支摘要 / 状态。 */
export function sessionFieldsOf(listState, id) {
	const byId = listState !== undefined && listState !== null && listState.byId !== undefined && listState.byId !== null ? listState.byId : {}
	const item = byId[id]
	if (item === undefined || item === null) return { title: '', summary: '', running: false, completed: false }
	return {
		title: typeof item.title === 'string' ? item.title.trim() : '',
		summary: typeof item.branchSummary === 'string' ? item.branchSummary.trim() : '',
		running: item.running === true,
		completed: item.completed === true,
	}
}

/** 主对话 = 这棵树的归属会话（剪开的树就是剪点那条），不是最近活跃的分支。 */
export function mainTitleOfTree(listState, tree) {
	if (tree === undefined || tree === null) return ''
	return sessionFieldsOf(listState, tree.rootSessionId).title || sessionFieldsOf(listState, tree.defaultSessionId).title
}

/** 卡片上显示的名字：树标注 > 分支摘要 > 原生标题 > 未命名。 */
export function titleOfTree(listState, labels, tree) {
	if (tree === undefined || tree === null) return '未命名树'
	const label = labels === undefined || labels === null ? '' : labels[tree.key]
	if (typeof label === 'string' && label.trim() !== '') return label.trim()
	const summary = sessionFieldsOf(listState, tree.defaultSessionId).summary || sessionFieldsOf(listState, tree.rootSessionId).summary
	if (summary !== '') return summary
	return mainTitleOfTree(listState, tree) || '未命名树'
}

/** 这棵树里有没有在跑的、有没有跑完没读的。 */
export function statusOfTree(listState, tree) {
	const ids = Array.isArray(tree === undefined || tree === null ? undefined : tree.sessions) ? tree.sessions : []
	let running = false
	let unread = false
	for (const id of ids) {
		const item = sessionFieldsOf(listState, id)
		if (item.running) running = true
		if (item.completed) unread = true
	}
	return { running, unread }
}

/**
 * 森林卡片的输入指纹。**纯函数**。
 *
 * ⚠️ 这张表覆盖的是"卡片结果依赖的全部输入"，**包括派生出来的树级字段**。
 *    第一版只收了 `graph.allTrees` 的 key/rootSessionId/defaultSessionId，于是这三类
 *    改动会命中旧缓存（评审实测过，`sameRef === true` 但内容是旧的）：
 *      · 另一棵树**唯一一轮被撤回** → `forestTrees` 判 `navigable=false`，卡片该消失；
 *      · 另一棵树的 `parentId` 改指向当前树 → 两棵树该并成一棵；
 *      · 另一棵树的首选会话该从 C2 退到 C1（`defaultSessionId` 变了）。
 *    所以这里**直接把 `forestTrees(allSessions, groupOf)` 算一遍**（它只是分组 +
 *    扫一遍 turns 的计数，比 `rootLabelsOf` 里每棵树一次 `Intl.Segmenter` 便宜得多），
 *    把它的 `key/rootSessionId/defaultSessionId/navigable/navigableSessions/sessions/lastAt`
 *    收进指纹；`graph.allTrees` 那边再收 `sessions/navigable/navigableSessions`。
 *
 * 滚动位置、悬停、当前轮次**一律不在里面** —— 那才是这条缓存的意义。
 * @param input - 见 `forestCardsOf`
 * @param forest - 已经算好的 `forestTrees(...)`（`forestCardsOf` 传进来复用，省一遍分组）
 * @returns 指纹字符串
 */
export function forestKeyOf(input, forest) {
	const one = input === undefined || input === null ? {} : input
	const graph = one.graph === undefined || one.graph === null ? {} : one.graph
	const trees = Array.isArray(graph.allTrees) ? graph.allTrees : []
	const allSessions = Array.isArray(one.allSessions) ? one.allSessions : []
	const tuned = one.tuned === undefined || one.tuned === null ? {} : one.tuned
	const theme = one.theme === undefined || one.theme === null ? {} : one.theme
	const listState = one.listState === undefined || one.listState === null ? {} : one.listState
	const byId = listState.byId === undefined || listState.byId === null ? {} : listState.byId
	const grouped = Array.isArray(forest) ? forest : forestTrees(allSessions, one.groupOf)
	// ⚠️ `listStamp` 只看 updatedAt / running / completed，**不含标题**。卡片名字来自
	//    会话标题与分支摘要，改个名不该等下一次 updatedAt 变化才生效 —— 这里单独带上。
	const named = allSessions.map((session) => {
		const item = session === undefined || session === null ? undefined : byId[session.id]
		return item === undefined || item === null ? '' : `${item.title}${STAMP_ESC}${item.branchSummary}`
	}).join(STAMP_SEP)
	// 派生树：分组结果本身就吃 `parentId` 链、`groupOf`、以及"还有没有没被撤回的轮"。
	const derived = grouped.map((tree) => [
		tree.key,
		tree.rootSessionId,
		tree.defaultSessionId,
		tree.navigable === false ? '0' : '1',
		(tree.navigableSessions || []).join(','),
		(tree.sessions || []).join(','),
		tree.lastAt,
	].map(escOf).join(':'))
	return [
		escOf(graph.treeKey === undefined ? '' : graph.treeKey),
		escOf(one.current === undefined ? '' : one.current),
		// buildGraph 给的树：`sessions / navigable / navigableSessions` 都会进卡片
		trees.map((tree) => [tree.key, tree.rootSessionId, tree.defaultSessionId, tree.navigable === false ? '0' : '1', (tree.navigableSessions || []).join(','), (tree.sessions || []).join(',')].map(escOf).join(':')).join(STAMP_SEP),
		derived.join(STAMP_SEP),
		// 分组还要看 parentId 和轮次的 inherited/rewound/time（`forestTrees` 的输入）
		allSessions.map((session) => {
			if (session === undefined || session === null) return ''
			const turns = Array.isArray(session.turns) ? session.turns : []
			const live = turns.filter((turn) => turn !== undefined && turn !== null && turn.inherited !== true && turn.rewound !== true)
			const latest = live.reduce((at, turn) => (Number.isFinite(turn.time) && turn.time > at ? turn.time : at), -1)
			return [session.id, session.parentId, live.length, latest].map(escOf).join(':')
		}).join(STAMP_SEP),
		stampOf(one.groupOf),
		listStamp(listState),
		// ⚠️ 当前会话可能**不在** `listState.ids` 里（刚建、还没进列表），也可能**不在**
		//    `allSessions` 里（首帧兜底卡）—— 这两种情况下卡的 title / running / completed
		//    只从 `sessionFieldsOf(current)` 读得到，`listStamp` 与 `named` 都收不到。
		escOf(stampOf(sessionFieldsOf(listState, one.current))),
		named,
		stampOf(one.labels),
		stampOf(one.treeIcons),
		stampOf(one.favIcons),
		stampOf(one.treeSessions),
		stampOf(one.favorites),
		tuned.autoRootIcon === true ? '1' : '0',
		escOf(tuned.autoRootIconChars === undefined ? '' : tuned.autoRootIconChars),
		escOf(theme.treeRootShape === undefined ? '' : theme.treeRootShape),
	].join(STAMP_SEP)
}

/** 单槽缓存：指纹 + 上一次的结果 + 命中计数（测试用）。 */
let forestCache = { key: '', value: undefined, hits: 0, misses: 0 }

/**
 * 清掉森林缓存（测试 / 自诊断用；正常渲染不需要调）。
 */
export function resetForestCache() {
	forestCache = { key: '', value: undefined, hits: 0, misses: 0 }
}

/**
 * 缓存命中统计（测试与自诊断用）：`{hits, misses}`。
 * @returns 命中 / 未命中次数
 */
export function forestCacheStats() {
	return { hits: forestCache.hits, misses: forestCache.misses }
}

/**
 * 按指纹缓存地算森林卡片。**指纹一样就返回同一个对象引用**。
 * @param input - `{graph, current, allSessions, groupOf, listState, labels, treeIcons, favorites, favIcons, treeSessions, tuned, theme}`
 * @returns `{source, iconTrees, titleByKey, manualRootLabels, labels, cards, metaByKey}`
 */
export function forestCardsOf(input) {
	const one = input === undefined || input === null ? {} : input
	// 分组只算一遍：指纹要用它的树级派生字段，建卡片也要用它。
	const forest = forestTrees(Array.isArray(one.allSessions) ? one.allSessions : [], one.groupOf)
	const key = forestKeyOf(one, forest)
	if (forestCache.value !== undefined && forestCache.key === key) {
		forestCache = { key, value: forestCache.value, hits: forestCache.hits + 1, misses: forestCache.misses }
		return forestCache.value
	}
	const value = buildForestCards(one, forest)
	forestCache = { key, value, hits: forestCache.hits, misses: forestCache.misses + 1 }
	return value
}

/**
 * 真正算一遍森林卡片（`forestCardsOf` 的未命中分支）。
 * @param input - 同 `forestCardsOf`
 * @param forest - 已经算好的 `forestTrees(...)`（省一遍分组）
 * @returns 见 `forestCardsOf`
 */
function buildForestCards(input, forest) {
	const one = input === undefined || input === null ? {} : input
	const graph = one.graph === undefined || one.graph === null ? {} : one.graph
	const current = one.current
	const listState = one.listState === undefined || one.listState === null ? {} : one.listState
	const labels = one.labels === undefined || one.labels === null ? {} : one.labels
	const treeIcons = one.treeIcons === undefined || one.treeIcons === null ? {} : one.treeIcons
	const favorites = one.favorites instanceof Set ? one.favorites : new Set()
	const favIcons = one.favIcons === undefined || one.favIcons === null ? {} : one.favIcons
	const treeSessions = one.treeSessions === undefined || one.treeSessions === null ? {} : one.treeSessions
	const tuned = one.tuned === undefined || one.tuned === null ? {} : one.tuned
	const theme = one.theme === undefined || one.theme === null ? {} : one.theme
	const autoRootOn = tuned.autoRootIcon === true
	const autoRootChars = tuned.autoRootIconChars === 1 || tuned.autoRootIconChars === 2 ? tuned.autoRootIconChars : 4

	// 不能打开的树（剪开后只剩前缀的旧树）只保留标注，不放进森林列表。
	// 当前树用 buildGraph 的 allTrees（带剪开 / 认领）；其余树只按归属键分组，
	// 不能把它们塞进当前树的图里当隐藏分支。
	const currentTreeMap = new Map((graph.allTrees || []).map((tree) => [tree.key, tree]))
	const grouped = Array.isArray(forest) ? forest : forestTrees(Array.isArray(one.allSessions) ? one.allSessions : [], one.groupOf)
	const source = grouped.map((tree) => currentTreeMap.get(tree.key) || tree)
	for (const tree of graph.allTrees || []) if (!source.some((existing) => existing.key === tree.key)) source.push(tree)
	// 根节点的自动标签：**按显示顺序整批算一次**，先到先得（autolabel.js 的 rootLabelsOf）。
	// 一棵一棵算的话，后算的那棵不知道自己该让开谁 —— 顺序一换标签就会跳。
	// 顺序和森林条 / 森林面板完全一致：都是 treeCards 的那个顺序。
	const iconTrees = source.filter((tree) => tree.navigable !== false || tree.key === graph.treeKey)
	// 当前树不在森林里（首帧 / 极端兜底）时补在最后，和下面 cards.push 的那张卡对齐。
	if (!iconTrees.some((tree) => tree.key === graph.treeKey)) {
		iconTrees.push({ key: graph.treeKey, rootSessionId: current, defaultSessionId: current })
	}
	const titleByKey = new Map(iconTrees.map((tree) => [tree.key, mainTitleOfTree(listState, tree)]))
	// 手填的图标本身若是 1–3 个字的文字，也把这几个字占住：看起来一样就是一样糟。
	// 全局 `char:` / `img:` 不参与抢占 —— 那是用户显式设的根节点外观，不该被自动逻辑改动。
	const manualRootLabels = []
	for (const tree of iconTrees) {
		const own = treeIcons[tree.key]
		if (typeof own !== 'string' || !own.startsWith(CUSTOM)) continue
		const text = own.slice(CUSTOM.length).trim()
		const count = graphemesOf(text).length
		if (count >= 1 && count <= 3) manualRootLabels.push(text)
	}
	const rootLabels = rootLabelsOf(
		iconTrees.map((tree) => tree.key),
		(key) => titleByKey.get(key) || '',
		{ chars: autoRootChars, taken: manualRootLabels },
	)
	// 自动标签只补“没手填过图标”的树；全局 Unicode / 图片也会在 rootIconOf 里挡住它。
	const autoIconOf = (tree) => rootIconOf(mainTitleOfTree(listState, tree), {
		own: treeIcons[tree.key],
		auto: autoRootOn,
		globalIcon: theme.treeRootShape,
		label: rootLabels.get(tree.key),
	})
	const cards = source.filter((tree) => tree.navigable !== false || tree.key === graph.treeKey).map((tree) => {
		const status = statusOfTree(listState, tree)
		const preferred = treeSessions[tree.key]
		const allowed = Array.isArray(tree.navigableSessions) ? tree.navigableSessions : tree.sessions
		const defaultSessionId = typeof preferred === 'string' && Array.isArray(allowed) && allowed.includes(preferred)
			? preferred
			: tree.defaultSessionId
		return Object.assign({}, tree, {
			title: titleOfTree(listState, labels, tree),
			// 自动首字也走 tree.icon，森林条 / 森林列表 / 顶端常驻图标都读这一份。
			icon: autoIconOf(tree) || (favorites.has(tree.key) ? favIcons[tree.key] : ''),
			pinned: favorites.has(tree.key),
			currentTree: tree.key === graph.treeKey,
			running: status.running,
			unread: status.unread,
			defaultSessionId,
		})
	})
	if (!cards.some((tree) => tree.currentTree)) {
		// 当前会话自己的状态（上面那条循环按 tree.sessions 汇总，这里只有一条会话）
		const status = statusOfTree(listState, { sessions: [current] })
		cards.push({
			key: graph.treeKey,
			rootSessionId: current,
			sessions: [current],
			defaultSessionId: current,
			lastAt: 0,
			title: labels[graph.treeKey] || sessionFieldsOf(listState, current).title || '当前树',
			icon: autoIconOf({ key: graph.treeKey, rootSessionId: current, defaultSessionId: current }) || '',
			pinned: favorites.has(graph.treeKey),
			currentTree: true,
			running: status.running,
			unread: status.unread,
		})
	}
	return {
		source,
		iconTrees,
		titleByKey,
		manualRootLabels,
		labels: rootLabels,
		cards,
		metaByKey: new Map(cards.map((tree) => [tree.key, tree])),
	}
}

/** 树本体。 */
export function Rail(props) {
	const api = (props && props.api) || {}
	const rawList = useObservable(api.list)
	// 0.2 宿主把"在跑 / 跑完未读"挪到了一张单独的状态表；并回列表项，下面全按老形状读（tree.js 的 withStatus）
	const statuses = useObservable(api.status)
	const listState = react.useMemo(() => withStatus(rawList, statuses), [rawList, statuses])
	const workspaceState = useObservable(api.workspaces)
	const selection = useObservable(api.selection)
	const box = useChatBox()
	// 导轨的可用高度要扣掉「回到底部」按钮那一截：下缘齐着按钮上缘。带子 / 右缘 / 拖动条仍按原 box 算。
	const railBox = withBottomReserve(box, measureJumpReserve(document))
	const activeTurn = useActiveTurn()
	const settings = useObservable(api.settings) || {}
	const dark = useColorScheme()
	// 这块屏能不能悬停。能 → 原样走 hover intent；不能（iPad / iPhone / 触摸屏本）
	// → 换成"点一下开卡片，再点一下才跳"。判据和切换时机见 pointer.js。
	const canHover = useHover()
	const tuned = settings.values || {}
	const tipDelay = tipDelayOf(tuned)
	const tipBackground = tipBackgroundOf(tuned)
	// 提示 / 列表字号：默认比对话正文小一号；正文多大得问宿主（见 chatFontPx）。
	const chatPx = chatFontPx()
	const tipPx = tipFontOf(tuned, chatPx)
	const listPx = listFontOf(tuned, chatPx)
	// 话题边界是纯展示层：关掉后折痕不画，断边也恢复，树读起来是一条连续链。
	const showTopics = topicBoundaryOn(tuned)
	// 省略段 / 分支标识的字号比节点设置里的「图标字号」大一档，不再写死 10/11/12px。
	const markerPx = summaryFontOf(tuned)
	// 纵向：固定行高 + 窗口行数。兜底都在 settings-model 里，别在渲染里各写一套。
	const rowSpacing = rowSpacingOf(tuned)
	const rowHeight = rowPitchOf(tuned)
	const wheelStep = Math.max(1, Math.min(20, Number.isFinite(tuned.wheelStep) ? tuned.wheelStep : 3))
	const windowRows = visibleRows(tuned)
	// 主题：每个字段各自回退，缺一项不影响其他项
	// 没改过的颜色跟着配色方案 + 明暗走，改过的钉死（见 themeFrom）
	const theme = themeFrom(tuned, settings.user)
	const dotBase = dotPxOf(tuned)
	const laneSpacing = laneSpacingOf(tuned)
	const iconSizeFor = (state) => iconSizeOf(tuned, state)
	// 0.1.5 直接给 current，0.2 要从列表项的 retainedBy 里找（tree.js 的 currentOf）。
	// 0.3 的 `uiWorkspace.selection` 是主视图选择本身：它可能已经切到新会话，而列表投影
	// 还没来得及把那条会话带进来 —— 有它就优先用它，没有才退回列表推断。
	const current = currentFromSelection(selection, listState)
	// 最后一次点击的节点；和 activeTurn 各自表达"点过哪里"和"现在看到哪里"。
	// 不按会话清空：点跨会话节点后，目标树里同名 key 还在，热点要能跟着过去。
	const [hotspot, setHotspot] = react.useState(null)
	// 浏览态：滚轮 / 点节点进入。焦点独立于 activeTurn，聊天滚动和新消息都不改它。
	const [browse, setBrowse] = react.useState(false)
	// 只有显式点选才启用“焦点前后 3 个节点”的窗口；滚轮浏览不改变折叠。
	const [clickFocus, setClickFocus] = react.useState(false)
	const [browseKey, setBrowseKey] = react.useState(null)
	const [browseSession, setBrowseSession] = react.useState(null)
	const browsePending = react.useRef(null)
	const [scrollRow, setScrollRow] = react.useState(0)
	// 手动展开过的分支（点分支标识之后）。下一次建图时不再折掉它们。
	const [expandedBranches, setExpandedBranches] = react.useState(new Set())
	// 用户点“折回”的分支根；优先于自动强信号，避免被下一帧重新撑开。
	const [collapsedBranches, setCollapsedBranches] = react.useState(new Set())
	// 根节点的整树开关：expand = 展开所有分支，nodes = 展开全部节点，collapse = 收起所有侧分支。
	// 用户随后手动点任一分支时清空，回到逐分支记忆。
	const [allMode, setAllMode] = react.useState(null)
	// 森林层：悬停预览、单击固定、双击切换“全部树根 / 只当前树”。
	const [forestOpen, setForestOpen] = react.useState(false)
	const [forestPinned, setForestPinned] = react.useState(false)
	const [forestAll, setForestAll] = react.useState(false)
	const forestTimer = react.useRef(null)
	const forestRef = react.useRef(null)
	const forestButtonRef = react.useRef(null)
	const rootClickTimer = react.useRef(null)
	// 当前建出来的树属于哪一次 /outlines；最近树只认真实切换，不认悬停和预览。
	const graphTreeRef = react.useRef(null)
	const keepForest = () => {
		if (forestTimer.current !== null) {
			clearTimeout(forestTimer.current)
			forestTimer.current = null
		}
	}
	const openForestSoon = () => {
		keepForest()
		forestTimer.current = setTimeout(() => {
			forestTimer.current = null
			setForestOpen(true)
		}, tipDelay)
	}
	const closeForestSoon = () => {
		if (forestPinned) return
		keepForest()
		forestTimer.current = setTimeout(() => {
			forestTimer.current = null
			setForestOpen(false)
		}, Z.tipLeaveMs)
	}
	react.useEffect(() => () => keepForest(), [])
	react.useEffect(() => {
		if (!forestPinned) return undefined
		const onDown = (event) => {
			const panel = forestRef.current
			const button = forestButtonRef.current
			if (panel !== null && panel.contains(event.target)) return
			if (button !== null && button.contains(event.target)) return
			setForestOpen(false)
			setForestPinned(false)
		}
		document.addEventListener('pointerdown', onDown, true)
		return () => document.removeEventListener('pointerdown', onDown, true)
	}, [forestPinned])
	// 滚轮进入浏览后，窗口保持 visibleDepth 行，只在完整索引上移动起点。
	const [wheelMode, setWheelMode] = react.useState(false)
	// 导航关键节点：最后一次提问、本次点过的节点、最后点开的节点。
	const [visitedKeys, setVisitedKeys] = react.useState([])
	const [lastVisited, setLastVisited] = react.useState(null)
	// 每次点选（导轨或折叠列表）都记一次足迹；提问由 graph 的 question 原因记，
	// 两者最后都汇总成 keyNode，渲染只认 keyNode。
	const markVisited = (key) => {
		if (typeof key !== 'string') return
		setHotspot(key)
		setVisitedKeys((now) => (now.includes(key) ? now : [...now, key]))
		setLastVisited(key)
	}
	// 折叠摘要节点点开后列出的隐藏分支 / 省略段。更重型的局部侧栏是 P2，这里先用一个轻量浮层。
	const [foldList, setFoldList] = react.useState(null)
	// 点一下折叠数字后固定列表；只有点空白处才关。
	const [foldPinned, setFoldPinned] = react.useState(false)
	// 折叠 / 展开热区的说明 tip。和详情卡、折叠列表共用热座，三者只出现一个。
	const [actionTip, setActionTip] = react.useState(null)
	// 折叠列表用 hover 打开：离开数字和列表后自动收起，不再有“返回 / ×”表头。
	const foldTimer = react.useRef(null)
	// 折叠列表和节点详情卡共用一套 hover intent：先停够 restMs，再离开 tipLeaveMs 后关。
	const foldOpenTimer = react.useRef(null)
	// 折叠 / 展开热区的说明 tip 计时器。和 fold 计时器分开，互不抢。
	const actionTimer = react.useRef(null)
	const keepFold = () => { if (foldTimer.current !== null) { clearTimeout(foldTimer.current); foldTimer.current = null } }
	const keepFoldOpen = () => { if (foldOpenTimer.current !== null) { clearTimeout(foldOpenTimer.current); foldOpenTimer.current = null } }
	const keepAction = () => { if (actionTimer.current !== null) { clearTimeout(actionTimer.current); actionTimer.current = null } }
	// 说明 tip 离开热区就收，不做 tipLeaveMs 的悬挂：它只解释这一下要做什么。
	const closeAction = () => { keepAction(); setActionTip(null) }
	const openAction = (text, x, y) => {
		keepAction()
		dismiss()
		setFoldList(null)
		setFoldPinned(false)
		setActionTip({ text, x, y })
	}
	const openActionSoon = (text, x, y) => {
		// 固定住的折叠列表是热座，鼠标滑到别的热区也不许换走。
		if (foldPinned) return
		keepAction()
		actionTimer.current = setTimeout(() => { actionTimer.current = null; openAction(text, x, y) }, tipDelay)
	}
	const closeFoldSoon = () => {
		// 点过数字之后列表是固定的：只有点空白处 / 点别的控件才关。
		if (foldPinned) return
		keepFoldOpen()
		keepFold()
		foldTimer.current = setTimeout(() => { foldTimer.current = null; setFoldList(null) }, Z.tipLeaveMs)
	}
	// anchor / dx 只给「-N 分支标识」用：它的列表项是伪节点，不在 graph 里，
	// 但列表要贴着父节点重新定位。普通省略段不传，anchor 就是它自己。
	const openFold = (node, x, y, pin, anchor, dx, dy) => {
		keepFoldOpen()
		keepFold()
		closeAction()
		dismiss()
		setFoldPinned(pin === true)
		setFoldList({ node, anchor: anchor === undefined ? node : anchor, dx: dx || 0, dy: dy || 0, x, y })
	}
	const openFoldSoon = (node, x, y, anchor, dx, dy) => {
		// 已经开在同一个标识上就保持；换一个标识同样要停够 restMs 才切，
		// 和节点详情卡共用 restMs / tipLeaveMs。伪节点每帧都会重建，按 key 比。
		if (foldPinned) return
		if (foldList !== null && foldList.node !== undefined && foldList.node.key === node.key) return
		keepFold()
		keepFoldOpen()
		closeAction()
		dismiss()
		foldOpenTimer.current = setTimeout(() => { foldOpenTimer.current = null; setFoldPinned(false); setFoldList({ node, anchor: anchor === undefined ? node : anchor, dx: dx || 0, dy: dy || 0, x, y }) }, tipDelay)
	}
	react.useEffect(() => () => {
		if (foldTimer.current !== null) clearTimeout(foldTimer.current)
		if (foldOpenTimer.current !== null) clearTimeout(foldOpenTimer.current)
		if (actionTimer.current !== null) clearTimeout(actionTimer.current)
	}, [])
	// 固定住的折叠列表只在点空白 / 点别的控件时关；点列表内部和数字本身不算。
	react.useEffect(() => {
		if (!foldPinned) return undefined
		const onDown = (event) => {
			const target = event.target
			if (target && typeof target.closest === 'function' && (target.closest('[data-fold-pinned]') !== null || target.closest('[data-fold-tip]') !== null)) return
			setFoldList(null)
			setFoldPinned(false)
		}
		document.addEventListener('pointerdown', onDown, true)
		return () => document.removeEventListener('pointerdown', onDown, true)
	}, [foldPinned])
	// 局部细节视图：中键节点后打开。focus 是图节点，不是聊天轮次 —— 面板有自己的焦点。
	const [local, setLocal] = react.useState(null)
	const openLocal = (node) => {
		if (node === undefined || node === null || node.entry === undefined) return
		closeAction()
		setFoldList(null)
		setFoldPinned(false)
		// 把当前 cards 一并带过去：右侧栏一开，rail 可能被盖上而停止发布，
		// tab 恢复时也不能只等 panel-bridge。cards 是纯描述，可安全放进 params。
		if (typeof api.localView === 'function' && api.localView({ session: node.session.id, turn: node.entry.turn, key: node.key, cards: panelCardsRef.current })) return
		setLocal(node)
	}
	// 滚轮状态放 ref：监听器只挂一次，每帧把当前窗口/焦点写进来。
	const wheelState = react.useRef({ max: 0, scrollRow: 0, startRow: 0, totalRows: 0, capacity: 1, wheelMode: false, focus: undefined, browse: false })
	// 右侧栏局部页要的当前树。先写 ref，再用早退之前的 effect 发布 ——
	// 不能在本组件 return 之后再加 hook，否则会话一出现就违反 Hooks 顺序。
	const panelLive = react.useRef(null)
	// 这一帧 rail 上真正展开的节点卡片；publish 的 effect 在渲染结束后读它。
	const panelCardsRef = react.useRef([])
	// 鼠标下的卡片 key：rail 只给这一个节点画环，不重新发布整列卡片。
	const [panelHoverKey, setPanelHoverKey] = react.useState(undefined)
	react.useEffect(() => subscribePanelHover(setPanelHoverKey), [])
	const cwd = current && listState.byId[current] && typeof listState.byId[current].cwd === 'string'
		? listState.byId[current].cwd
		: workspacePathOf(workspaceState, current)
	// 点击跳转钉住的那一轮只在本会话里有意义：换了会话就解钉。
	// （jump 自己也会换会话：它是 open 之后隔了 loadThrough + 60ms 才钉，这条效果早就跑完了，不会把它解掉。）
	react.useEffect(() => unpinActiveTurn(), [current])
	// 从侧栏切走会话时退出浏览；点节点跨会话跳转时 browseSession 已经先设成目标，
	// 所以 current 变化后能对上，不会把刚进的浏览态清掉。
	react.useEffect(() => {
		// 跨会话点节点时 open 是异步的：先记下目标会话，等 current 真的到那边再放开，
		// 否则这一帧会被误判成「用户从侧栏切走了」而把刚进的浏览态清掉。
		if (browsePending.current !== null) {
			if (current === browsePending.current) browsePending.current = null
			return
		}
		if (browse && browseSession !== null && browseSession !== current) {
			setBrowse(false)
			setClickFocus(false)
			setBrowseKey(null)
			setBrowseSession(null)
			setScrollRow(0)
			setWheelMode(false)
		}
	}, [current, browse, browseSession])
	// 导轨上的滚轮：固定行窗口 + 完整索引起点移动；不退出浏览态。
	// 监听器挂一次，当前窗口从 wheelState 里读，避免每次滚动重挂。
	react.useEffect(() => {
		const node = shellRef.current
		if (node === null) return undefined
		const onWheel = (event) => {
			const now = wheelState.current
			const target = event.target
			if (target && typeof target.closest === 'function' && target.closest(`[${CARD_MARK}]`) !== null) return
			if (!(now.totalRows > now.visibleRows)) return
			event.preventDefault()
			if (!now.browse && now.focus !== undefined) {
				setBrowse(true)
				setBrowseKey(now.focus.key)
				setBrowseSession(now.focus.session)
			}
			// 滚动时保持 visibleDepth 行窗口，只移动窗口在完整索引上的起点；
			// 不要把窗口放宽到整棵树，否则一滚就超出显示行数约束。
			setWheelMode(true)
			const step = event.deltaY > 0 ? wheelStep : -wheelStep
			const size = now.windowRows > 0 ? Math.min(now.windowRows, now.totalRows) : Math.min(now.capacity, now.totalRows)
			const base = now.wheelMode ? now.scrollRow : Math.max(0, now.focusRow - Math.floor(size / 2))
			const max = Math.max(0, now.totalRows - size)
			setScrollRow(Math.min(max, Math.max(0, base + step)))
		}
		node.addEventListener('wheel', onWheel, { passive: false })
		return () => node.removeEventListener('wheel', onWheel)
	}, [wheelStep, current, box])
	const [nonce, setNonce] = react.useState(0)
	const [echo, setEcho] = react.useState(undefined)
	const outlines = useOutlines(cwd, listState, nonce)
	// 设置卡补完最近工作区后会发这个事件；当前树也立刻重拉一次，别等下一次切工作区。
	react.useEffect(() => {
		if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
		const refresh = () => setNonce((value) => value + 1)
		window.addEventListener(OUTLINES_REFRESH_EVENT, refresh)
		return () => window.removeEventListener(OUTLINES_REFRESH_EVENT, refresh)
	}, [])
	// 服务端答复一到就让位给它；回显只用来填补这一两百毫秒
	react.useEffect(() => setEcho(undefined), [outlines])
	/**
	 * 改树形：先本地回显（点下去立刻见效），再催一次重拉对齐服务端。
	 * 重复点是安全的 —— host 那边 detached 是个集合，同一个节点加两次等于加一次。
	 * @param patch - `{session, group?, detach?}`
	 */
	const reshape = (patch) =>
		api.reshape(patch).then((next) => {
			if (next !== undefined) setEcho(next)
			setNonce((value) => value + 1)
		})

	const [hover, setHover] = react.useState(null)
	// 指到真实节点就让侧栏滚到并展开那张卡；移开不清，方便鼠标移过去点。
	react.useEffect(() => {
		if (hover !== null && hover.node !== undefined && hover.node.entry !== undefined) publishPanelFocus(hover.node.key)
	}, [hover === null ? undefined : hover.node.key])
	const [tick, setTick] = react.useState(0)
	const lastGraph = react.useRef(undefined) // 数据空窗期顶上去的那棵树，见下面 ⚠️
	// 标注随 tick（本地改了）和 outlines（宿主那份到了）刷新
	const labels = react.useMemo(() => readLabels(), [tick, outlines])
	// 收藏清单和改名共用一个 `tick`：两者都存在 localStorage，都只在用户点了之后才变，
	// 各自开一个计数器只会让"点了收藏，名字也跟着重读一遍"这种无害的事看起来像 bug。
	const favorites = react.useMemo(() => readFavorites(), [tick, outlines])
	// 每个收藏点自己挑的图标（没挑过的不在里面，画默认的五角星）。
	// 跟着同一个 `tick` 重读，理由同上。
	const favIcons = react.useMemo(() => readFavIcons(), [tick, outlines])
	// 每个收藏点自己挑的颜色（没改过的不在里面，画默认的那个黄）。同一个 `tick`，理由同上。
	const favColors = react.useMemo(() => readFavColors(), [tick, outlines])
	// 树级标注 / 最近树 / 每树最后会话。树图标独立于收藏，所以取消标记后仍保留。
	const treeIcons = react.useMemo(() => readTreeIcons(), [tick, outlines])
	const recentTrees = react.useMemo(() => readRecentTrees(), [tick, outlines])
	const treeSessions = react.useMemo(() => readTreeSessions(), [tick, outlines])
	// 最近树只在“当前树真的变了”时写：悬停 / 预览 / 折叠都不算打开。
	react.useEffect(() => {
		const seen = graphTreeRef.current
		if (seen === null || seen.current !== current || seen.cwd !== cwd) return
		writeRecentTree(seen.key)
		writeTreeSession(seen.key, current)
		setTick((value) => value + 1)
	}, [current, cwd, outlines])
	// 收藏点没挑过图标时用设置里的默认收藏图标（已是合成后的 char: / img: / CSS 值）。
	const favStyleOf = (key) => favIcons[key] || theme.favoriteShape
	const favoriteDefault = theme.favoriteShape
	const favoriteTintOnly = tuned.favoriteTintOnly === true
	// 刚被点的那颗星，用来播一次性动画（见 hooks.js 的 starAnimation）
	const [flash, setFlash] = react.useState(null)
	// 未读节点读过之后的三段式（hooks.js 的 readPhase）：上一帧哪些点是未读、哪些点什么时候变成了读过。
	// 都是 ref：这是"这一帧和上一帧比"的账，不该触发重画；到点重画由下面那个定时器管。
	const wasUnread = react.useRef(new Set())
	const readAt = react.useRef(new Map())
	const [readTick, setReadTick] = react.useState(0)
	// 到下一个段落边界就重画一次（hold → fade → melt → done）。每次渲染都重算一遍
	// 离边界还有多久，所以别的原因引起的重画不会把节奏打乱。
	react.useEffect(() => {
		const wait = nextReadBoundary(readAt.current, Date.now())
		if (wait === undefined) return undefined
		const timer = setTimeout(() => setReadTick((value) => value + 1), wait)
		return () => clearTimeout(timer)
	})

	// 换悬停目标用 hover intent：卡片开着时，鼠标**停下来**才换目标，一直在动就什么都不抢。
	// 这样从点走到卡片上的 ＋ 全程安全 —— 赶路途中压过多少个点都无所谓。
	const restTimer = react.useRef(0)

	const closeTimer = react.useRef(0)
	// 鼠标此刻真正在哪。关卡片前拿它复核一次 —— 见下面 release 那段。
	const pointer = react.useRef(null)
	// 导轨最外层。触摸设备判"戳到外面了吗"和上面那次复核都要用它。
	const shellRef = react.useRef(null)
	// 卡片自己说"现在锁住"（名字改了还没定夺）。锁住期间**既不关也不换点** ——
	// 手一滑划过别的点就把刚敲的名字吞掉，是最气人的那种 bug。
	// 用 ref 不用 state：release 是个 useCallback([])，state 会让它一直拿到旧值。
	const locked = react.useRef(false)
	// 同理：release 是个 useCallback([])，直接闭包 canHover 会永远拿到第一帧那个值。
	const hoverable = react.useRef(true)
	hoverable.current = canHover
	const onLock = react.useCallback((value) => { locked.current = value === true }, [])
	// 「按住」= 别关卡片，**也别换目标**。
	//
	// ⚠️ restTimer 这一下是后补的，别删。卡片如今贴着点放（见 cardAnchor），会压在
	//    导轨的横向范围里；而卡片是**导轨那个 div 的子元素**，它上面的 mousemove 会
	//    冒泡到下面那个 hover intent。鼠标从点走向卡片的最后一下 mousemove 已经把
	//    restTimer 按 restMs 起了表，指针随后进了卡片就再没有 mousemove 来撤它 ——
	//    表照响，hover 换到别的点，**卡片从指针底下挪走**，这一下就点到了底下那个点。
	//    用户 报的原话是"鼠标已经在卡片上了，结果点到了卡片下的另一个结点，永远点不到卡片"。
	//    卡片那边还配了一条 onMouseMove 阻止冒泡，两条缺一不可：那条管住"进去之后"，
	//    这条管住"进去之前已经起了的表"。
	const hold = react.useCallback(() => {
		clearTimeout(closeTimer.current)
		clearTimeout(restTimer.current)
	}, [])
	// 卡片说"我不要了"（展开着点了外面）：计时器全撤、悬停清掉，整张卡当场消失
	const dismiss = react.useCallback(() => {
		clearTimeout(closeTimer.current)
		clearTimeout(restTimer.current)
		if (actionTimer.current !== null) { clearTimeout(actionTimer.current); actionTimer.current = null }
		locked.current = false
		setHover(null)
		setActionTip(null)
	}, [])
	// ===== 给树留的那条带子（BAND）=====
	// 宿主把正文栏居中在聊天区里，两边各空一条；树只能挤在右边那条里。这里往聊天区右侧
	// 垫一段 padding（installBand），正文栏在剩下的宽度里重新居中 —— 右边就多出整条带子给树。
	// 宽度来自设置 railBand；拖分隔线时先用本地值跟手，松手才写设置。
	const [bandDrag, setBandDrag] = react.useState(null)
	// 松手后设置要绕宿主一圈才回来；这段时间本地值继续顶着，等设置真的变成那个数再放手 ——
	// 否则会先闪回旧宽度再跳到新的（用户 报的）。宿主一直不回（写失败）就 3s 后放手。
	const [bandPending, setBandPending] = react.useState(null)
	react.useEffect(() => {
		if (bandPending === null) return undefined
		if (Math.round(Number(tuned.railBand)) === bandPending) {
			setBandPending(null)
			setBandDrag(null)
			return undefined
		}
		const timer = setTimeout(() => { setBandPending(null); setBandDrag(null) }, 3000)
		return () => clearTimeout(timer)
	}, [bandPending, tuned.railBand])
	const bandWant = bandDrag !== null ? bandDrag : Number.isFinite(tuned.railBand) ? tuned.railBand : BAND.fallback
	const bandMax = bandWidth(bandWant, box === undefined ? undefined : box.width)
	const bandOn = box !== undefined && !!listState && !!current
	// 实际带子宽度在拿到 graph 之后算：自然树宽 + 两侧留白，再夹到用户设置的上限。
	// 这个 ref 让下面那个 effect 能在渲染后读到本帧的真实宽度。
	const bandFit = react.useRef(0)
	const bandTag = react.useRef(null)
	react.useEffect(() => {
		const px = bandOn ? Math.max(0, Math.round(bandFit.current)) : 0
		if (px <= 0) {
			if (bandTag.current !== null) { bandTag.current.remove(); bandTag.current = null }
			return
		}
		if (bandTag.current === null) {
			const tag = document.createElement('style')
			tag.dataset.dshTree = 'band'
			document.head.appendChild(tag)
			bandTag.current = tag
		}
		bandTag.current.textContent = `[data-conversation-scroll]{padding-right:${px}px !important;box-sizing:border-box}`
	})
	react.useEffect(() => () => { if (bandTag.current !== null) { bandTag.current.remove(); bandTag.current = null } }, [])
	const release = react.useCallback(() => {
		if (locked.current) return
		// ⚠️ 触摸设备上这条**整个不能跑**。手指没有"移开"这个状态，可 iOS 在别处一戳
		//    会补发一串合成鼠标事件（含 mouseleave），计时器一旦起来，卡片会在手指
		//    还没够到 ＋ 的时候自己关掉。那边的关法是下面那个"戳到导轨外面去"。
		if (!hoverable.current) return
		clearTimeout(closeTimer.current)
		// ⚠️ 到点了**先复核鼠标到底在不在导轨上**，别一见 mouseleave 就关。
		//
		//    症状（用户 报的）：卡片展开着，点一下"取消收藏"，卡片自己收起来了，有时还不收。
		//    原因：那一下会改版式 —— 收藏图标那排整个消失、导轨宽度也跟着变，
		//    而卡片是 translateY(-50%) 竖直居中的，变矮就意味着**内容在鼠标底下挪走了**。
		//    鼠标一动没动，浏览器照样派一个 mouseleave 过来，老写法当场起表、到点就关掉。
		//    这一类"自己点自己引发的布局跳动"在改图标、改颜色、拆支线时全都会发生。
		//
		//    复核要等到计时器到点再做：点击那一帧版式还没落定，当场量到的是旧的。
		//    还在导轨上就**接着等**（自己续一次表）—— 这样鼠标真走的时候照样关得掉，
		//    不会因为漏了一次 mouseleave 就永远挂在那儿。
		const tick = () => {
			if (locked.current) return
			if (overRail(shellRef.current, pointer.current)) {
				closeTimer.current = setTimeout(tick, Z.tipLeaveMs)
				return
			}
			setHover(null)
		}
		closeTimer.current = setTimeout(tick, Z.tipLeaveMs)
	}, [])
	// 只记鼠标位置，不做别的。被动监听，整页一个。
	react.useEffect(() => {
		if (typeof document === 'undefined') return undefined
		const track = (event) => { pointer.current = { x: event.clientX, y: event.clientY } }
		document.addEventListener('mousemove', track, { passive: true, capture: true })
		return () => document.removeEventListener('mousemove', track, true)
	}, [])
	react.useEffect(() => () => clearTimeout(closeTimer.current), [])
	react.useEffect(() => hideNativeRail(), [])
	react.useEffect(() => installStarAnimation(), [])
	// 动画只播一次：播完把标记摘掉，否则这颗星每重画一次就重播一次
	react.useEffect(() => {
		if (flash === null) return undefined
		const timer = setTimeout(() => setFlash(null), STAR_ANIM_MS)
		return () => clearTimeout(timer)
	}, [flash])
	react.useEffect(() => () => clearTimeout(restTimer.current), [])
	react.useEffect(() => () => { if (rootClickTimer.current !== null) clearTimeout(rootClickTimer.current) }, [])

	// 触摸设备上卡片怎么关：戳导轨以外的任何地方。
	// （鼠标那边靠 onMouseLeave + Z.tipLeaveMs 计时器，手指上没有对应的东西。）
	// 锁住时不关 —— 名字改了还没定夺，和 release 一个规矩。
	react.useEffect(() => {
		if (canHover || typeof document === 'undefined') return undefined
		const away = (event) => {
			if (locked.current) return
			const shell = shellRef.current
			if (shell && typeof shell.contains === 'function' && shell.contains(event.target)) return
			clearTimeout(closeTimer.current)
			setHover(null)
		}
		// 捕获阶段：卡片里的按钮会 stopPropagation，冒泡阶段收不到。
		document.addEventListener('pointerdown', away, true)
		return () => document.removeEventListener('pointerdown', away, true)
	}, [canHover])

	// 左侧会话列表按会话森林折叠（sidebar.js）。放在下面那个早退**之前**：
	// 不在会话界面（设置页 / 全局面板）时左边的列表照样在，照样要折。
	// shape 用 Rail 手里的（改树形的回显也在里面）；还没开任何会话时它是 undefined，钩子自己拉。
	useSidebarFold(
		listState,
		echo || (outlines && outlines.shape) || undefined,
		tuned.sidebarFold !== false,
		(workspaceState && workspaceState.archivedSessionIds) || [],
		current,
		selection !== undefined && selection !== null,
	)
	react.useEffect(() => { publishPanelState(panelLive.current) }, [current, outlines, activeTurn, browse, browseKey, scrollRow, wheelMode, windowRows, rowHeight, box, tick, tuned])
	// 新的一问一答产生后，导航足迹归零。这个 effect 必须在下面的早退之前调用；
	// 用大纲里当前会话最后一轮做戳，不再依赖 picked（它在早退之后才成立）。
	const resetStamp = (() => {
		if (outlines === undefined || !Array.isArray(outlines.sessions)) return ''
		const treeShape = echo || (outlines && outlines.shape) || {}
		// 先建一次索引：以前下面每遇到一个会话就重建一次 Map，会话一多就是 O(n²)。
		const byId = indexOf(outlines.sessions)
		const tree = treeOf(byId, treeShape.groupOf, current)
		let latest = -1
		for (const item of outlines.sessions) {
			// 足迹按**整棵树**记：点旁支会切到别的会话，但同一棵树的足迹要一起保留 / 清零。
			if (tree !== undefined && treeOf(byId, treeShape.groupOf, item.id) !== tree) continue
			for (const entry of item.turns || []) {
				if (entry.inherited === true || entry.rewound === true) continue
				latest = Math.max(latest, Number.isFinite(entry.seq) ? entry.seq : (entry.time || 0))
			}
		}
		return String(latest)
	})()
	react.useEffect(() => {
		setVisitedKeys([])
		setLastVisited(null)
		setClickFocus(false)
	}, [resetStamp])

	// tip 同步必须在**早退之前**注册：早退之后加 hook 会让会话出现时 hook 数量变化，
	// React 直接把整条导轨卸载掉（表现就是退回原生快捷按钮）。
	// graph / view / xOf 在早退之后才算，所以先放 ref，effect 无依赖地读最新值。
	const tipGraph = react.useRef(undefined)
	const tipView = react.useRef(undefined)
	const tipXOf = react.useRef(undefined)
	const tipYOf = react.useRef(undefined)
	const tipRowOf = react.useRef(undefined)
	const tipActive = react.useRef(false)
	react.useEffect(() => {
		const graph = tipGraph.current
		const view = tipView.current
		if (tipActive.current !== true || graph === undefined || view === undefined) return
		const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
		if (hover !== null) {
			const node = byKey.get(hover.node.key)
			if (node === undefined || !view.shown.has(node)) {
				clearTimeout(closeTimer.current)
				clearTimeout(restTimer.current)
				setHover(null)
			} else {
				const x = tipXOf.current(node.column)
				const y = tipYOf.current(tipRowOf.current(node))
				if (x !== hover.x || y !== hover.y) setHover({ node, x, y })
			}
		}
		if (foldList !== null) {
			// 分支 -N 的 foldList.node 是伪节点（不在 graph 里），按 anchor 重新定位；
			// 省略段没有 anchor 以外的偏移，行为不变。
			const anchor = foldList.anchor === undefined ? foldList.node : foldList.anchor
			const node = byKey.get(anchor.key)
			if (node === undefined || !view.shown.has(node)) {
				setFoldList(null)
				setFoldPinned(false)
			} else {
				const x = tipXOf.current(node.column) + (foldList.dx || 0)
				const y = tipYOf.current(tipRowOf.current(node)) + (foldList.dy || 0)
				if (x !== foldList.x || y !== foldList.y) setFoldList(Object.assign({}, foldList, { x, y }))
			}
		}
	})

	// 导轨现在是全局常驻的（shell.overlay），所以必须自己判断"该不该露面"：
	// 量不到聊天区 = 用户不在会话界面（设置页/全局面板），收起来。
	// 组件本身不卸载，hover / box / 上一棵树都还在，切回来是瞬时的。
	if (!listState || !current || box === undefined) {
		panelLive.current = null
		tipActive.current = false
		return null
	}

	// 可见集 = 会话列表 减去 归档集（归档的会话仍留在 sessions.list 里，必须显式扣）
	const archived = new Set((workspaceState && workspaceState.archivedSessionIds) || [])
	const visible = new Set((listState.ids || []).filter((id) => !archived.has(id)))
	if (!visible.has(current)) visible.add(current)
	// 当前会话的祖先链必须一起可见：从旁支打开会话时，父会话可能不在当前工作区的
	// 会话列表里（或被视为归档）。只加 current 会让树的根变成旁支首节点，看不到来路。
	{
		const byList = listState.byId || {}
		const byOutline = new Map(((outlines && outlines.sessions) || []).map((item) => [item.id, item]))
		let at = current
		const guard = new Set()
		while (typeof at === 'string' && at !== '' && !guard.has(at)) {
			guard.add(at)
			visible.add(at)
			const item = byList[at] || byOutline.get(at)
			at = item === undefined ? undefined : item.parentId
		}
	}

	const shape = echo || (outlines && outlines.shape) || {}
	// ⚠️ 手里这份大纲是不是**这个目录**的。切到别的目录后、新数据到之前，`outlines` 还是上一个
	//    目录的（useOutlines 拉取期间保留旧数据，图才不闪空）——那份里当然找不到当前会话，
	//    不能拿它当"当前会话没有轮次"，更不能拿它建图。
	const fresh = outlines !== undefined && outlines.cwd === cwd
	// 森林层需要**全部树**的会话；当前树仍只画 picked，别把别的树塞进 rail。
	// 先按 visible 选出整个工作区的会话，再由 buildGraph 按归属过滤出当前树。
	const allSessions = fresh ? visibleTree(outlines.sessions || [], visible) : []
	const picked = fresh ? conversationOf(allSessions, current, shape.groupOf) : []

	// ⚠️ 新分支会先出现在会话列表里、后出现在 /outlines 里（拉取有 120ms 防抖），
	//    这中间 picked 是空的。直接 return null 会让整条导轨**整个消失再冒出来**，
	//    比"颜色晚 100ms 更新"难看得多 —— 所以拿上一棵树顶着，数据到了自然换掉。
	//    但只许拿**同一个目录**的上一棵顶：切到别的目录（另一组对话）还顶着旧树，就是
	//    用户 报的"完全是另一组对话了，树还显示着原来的那颗"。而且拉取**出了错**也不许顶 ——
	//    顶着的话错误被整棵旧树盖住，看起来像树卡住了，其实是 host 那边一直在报错。
	// 「跑完了你没在看」是宿主会话列表上的事（completed），大纲里没有 —— 建图前抄一份过去，
	// graph.js 据此把那条分支的最后一轮标成未读（绿点）。
	// 「在跑」host 的大纲里有一份（collect.js），但 0.2 宿主的实时状态在会话列表那张表上（withStatus 并进去的）——
	// 两边取或，开岔路要不要拦、删除要不要带 stopActivity 看的都是它。
	// 整片森林都要带状态：allTrees 在 buildGraph 过滤当前树之前算，别的树也要有运行 / 未读。
	const marked = allSessions.map((item) => Object.assign({}, item, {
		completed: (listState.byId[item.id] || {}).completed === true,
		running: item.running === true || (listState.byId[item.id] || {}).running === true,
	}))
	const keyNodes = new Set([...visitedKeys, lastVisited].filter((key) => typeof key === 'string'))
	// 足迹按分支会话记账：同一轮里点过多个分支时，这些分支不能被列预算折掉。
	const visitedSessions = new Set(visitedKeys.map((key) => (key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key)))
	const graphFocus = browse && browseKey !== null ? browseKey : Number.isFinite(activeTurn) ? keyOf(current, activeTurn) : undefined
	let graph
	try {
		const pickedIds = new Set(picked.map((item) => item.id))
		const currentMarked = marked.filter((item) => pickedIds.has(item.id))
		graph = picked.length > 0 ? buildGraph(currentMarked, current, cutSet(shape.detached, picked), shape.adopted, treeOfSession(picked, shape.groupOf, current), graphFocus, {
			maxBranchColumns: tuned.maxBranchColumns,
			favorites,
			keyNodes,
			// 只有用户点选（浏览态）才压侧分支；聊天滚动带来的 activeTurn 不改折叠。
			focusMode: clickFocus,
			markedKeys: new Set(Object.keys(labels)),
			navSessions: visitedSessions,
			expanded: expandedBranches,
			collapsed: collapsedBranches,
			expandAll: allMode === 'expand',
			expandAllNodes: allMode === 'nodes',
			collapseAll: allMode === 'collapse',
			pinCurrentPath: tuned.pinCurrentPath !== false,
		}) : undefined
	} catch (error) {
		warn('建图失败，先拿上一棵顶着', error)
	}
	const failed = outlines !== undefined && outlines.error !== undefined
	if (graph !== undefined) lastGraph.current = { cwd, graph }
	else if (!failed && lastGraph.current !== undefined && lastGraph.current.cwd === cwd) graph = lastGraph.current.graph
	// 最近树只认“建出来的这棵树真的对应现在的当前会话”，不认数据空窗期顶着的旧树。
	if (graph !== undefined) graphTreeRef.current = { cwd, current, key: graph.treeKey }
	// 一棵树都没有、而且宿主那边报了错 → 说一声，别整条导轨静悄悄消失
	if (graph === undefined) {
		panelCardsRef.current = []
		panelLive.current = { sessionId: current, graph: undefined, cards: [], focusKey: graphFocus }
		if (!failed) return null
		return h('div', {
			style: { position: 'fixed', right: '14px', top: `${box.top + Z.pad}px`, zIndex: 40, maxWidth: '220px', pointerEvents: 'none',
				font: tipPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted, whiteSpace: 'pre-wrap' },
		}, `会话森林拉不到数据：${outlines.error}`)
	}

	// 【未读 → 读过】和上一帧比：上一帧还是 unread、这一帧成了 normal 的点，记下时刻。
	// 之后 READ_HOLD_MS 内照旧画成未读，再播一段"要变了"，最后颜色化成普通（见 hooks.js）。
	{
		const now = Date.now()
		const seen = new Set()
		for (const node of graph.nodes) {
			if (node.kind === 'unread') seen.add(node.key)
			else if (node.kind === 'normal' && wasUnread.current.has(node.key) && !readAt.current.has(node.key)) readAt.current.set(node.key, now)
		}
		wasUnread.current = seen
	}
	const phaseOf = (node) => (readAt.current.has(node.key) ? readPhase(readAt.current.get(node.key), Date.now()) : 'done')
	// 森林层的树卡片：树归属键 + 标题 + 图标 + 状态。只消费 buildGraph 给的 allTrees，
	// 不在渲染里重新分树（左右两侧 / 剪开树才不会各算一套）。
	// ⚠️ 这一整块**按输入指纹缓存**（rail.js 顶部的 forestCardsOf）：滚动时当前轮次一变
	//    导轨就重渲染，而树键 / 标题 / 手填图标 / 设置一个字都没变 —— 指纹一样就直接拿
	//    上一次那个对象，不再重跑分组、`rootLabelsOf`（每棵树一次 `Intl.Segmenter`）和图标。
	const forest = forestCardsOf({ graph, current, allSessions, groupOf: shape.groupOf, listState, labels, treeIcons, favorites, favIcons, treeSessions, tuned, theme })
	const rootLabels = forest.labels
	const treeCards = forest.cards
	const treeMetaByKey = forest.metaByKey
	// 主对话 = 这棵树的归属会话（剪开的树就是剪点那条），不是最近活跃的分支。
	const mainTitleOf = (tree) => mainTitleOfTree(listState, tree)
	const autoRootOn = tuned.autoRootIcon === true
	const autoRootChars = tuned.autoRootIconChars === 1 || tuned.autoRootIconChars === 2 ? tuned.autoRootIconChars : 4
	const rootLabelFontOf = () => {
		const raw = Number.isFinite(tuned.rootLabelSize) ? tuned.rootLabelSize : 0
		return raw > 0 ? raw : ROOT_LABEL_FONT
	}

	// 脊柱分支（本树最后一次提问所在会话）的森林摘要。根节点没有自己的分支标识，
	// 悬停它时把当前路径的名字当提示，别让主路径成为唯一没有名字入口的一条。
	// 这里读 branchSummary，不读原生 session/title —— 后者是整棵子树的归纳名。
	const spineNode = graph !== undefined && typeof graph.spineKey === 'string' ? graph.nodes.find((node) => node.key === graph.spineKey) : undefined
	const spineTitle = spineNode === undefined ? '' : branchTitleOf(spineNode, tuned.summarySource)
	// 根节点画什么图标：单树手填、自动标签、全局图标三层在这里汇合。
	// 自动标签来自上面那张按 treeCards 顺序去重过的 Map（不在森林里的节点用标题单独算）。
	// 只认 `node.root`，普通空节点不走这条路。
	const rootIconOfNode = (node) => {
		if (node === undefined || node === null || node.root !== true) return ''
		const tree = treeMetaByKey.get(node.key)
		const title = tree === undefined
			? (node.session !== undefined && node.session !== null && typeof node.session.title === 'string' ? node.session.title : '')
			: mainTitleOf(tree)
		const label = rootLabels.has(node.key)
			? rootLabels.get(node.key)
			: rootLabelOf(title, { chars: autoRootChars })
		return rootIconOf(title, { own: treeIcons[node.key], auto: autoRootOn, globalIcon: theme.treeRootShape, label })
	}
	// 快捷区只决定“哪几棵常驻”，不决定顺序：顺序由 orderForestQuick 的首次出现槽位固定。
	// 当前树只保证在列表里；收藏 / 最近打开是成员来源，都不把图标往前挪。
	const quickMembership = [
		...treeCards.filter((tree) => tree.pinned && tree.key !== graph.treeKey).map((tree) => tree.key),
		...recentTrees,
	]
	const quickTrees = orderForestQuick(treeCards, quickMembership, graph.treeKey, TREE_QUICK_MAX, forestSlots)
	const quickKeys = new Set(quickTrees.map((tree) => tree.key))
	// 顶端常驻的树图标不再放进弹出列表；双击森林图标才展开“全部”。
	const restTrees = forestAll ? treeCards : treeCards.filter((tree) => !quickKeys.has(tree.key))
	const switchTree = (tree) => {
		if (tree === undefined || tree === null) return
		const target = typeof tree.defaultSessionId === 'string' && tree.defaultSessionId !== '' ? tree.defaultSessionId : tree.rootSessionId
		// 点选就是一次真实的“打开这棵树”：在切走之前记下来，不靠之后的大纲刷新。
		writeRecentTree(tree.key)
		if (typeof target === 'string' && target !== '') writeTreeSession(tree.key, target)
		setTick((value) => value + 1)
		if (typeof target === 'string' && target !== '' && target !== current) api.open?.(target)
		if (!forestPinned) setForestOpen(false)
	}
	/**
	 * 这一帧的**已阅状态**：颜色和线型从这里查。
	 * 读过没多久的仍按未读画；当前路径单独一档；空节点不是"阅没阅"。
	 */
	const stateOf = (node) => {
		if (favorites.has(node.key)) return 'favorite'
		// 树根是独立形状，但颜色 / 线型继承当前路径；不要跟着空节点的虚线走。
		if (node.root === true) return 'current'
		if (node.kind === 'empty') return 'empty'
		const phase = phaseOf(node)
		if (phase === 'hold' || phase === 'fade' || node.kind === 'unread') return 'unread'
		if (node.kind === 'compact') return 'compact'
		return node.active === true ? 'current' : 'normal'
	}
	/** 这个节点画什么形状。收藏是更高一层，仍然整个盖掉；空节点走自己的形状字段。 */
	const shapeAt = (node, span) => {
		// 树根自己的图标优先于收藏图标：树图标独立存在，取消标记后还要在。
		// 单树手填 / 自动首字 / 全局 Unicode 图片都在 rootIconOfNode 里排好序了。
		if (node.root === true) {
			const treeIcon = rootIconOfNode(node)
			// 两行徽章（T18）不是节点形状：节点本身照旧画根节点那个点，徽章在容器里单独浮着。
			// 这一行是「不出现 …」的关键 —— 一旦把 char2 交给节点，spanFor/glyphFit 就会把它截断。
			const nodeGlyph = rootNodeGlyphOf(treeIcon)
			if (nodeGlyph !== '') return favShape(nodeGlyph, span)
			return specialShapeOf('treeRoot', theme, span)
		}
		if (favorites.has(node.key)) {
			const icon = favIcons[node.key]
			return favShape(icon === undefined || icon === null || icon === '' ? theme.favoriteShape : icon, span)
		}
		if (node.kind === 'empty') return specialShapeOf('empty', theme, span)
		// 子代理支线的头一个自有轮次：固定画 `subagentShapeOf` 给的那个符号（见 shapes.js）。
		// ⚠️ 放在根节点 / 收藏**后面**是故意的：树根图标和收藏星是用户自己贴的记号，
		//    比"这条支线是谁开的"更高一层，照旧整个盖掉。
		// ⚠️ 放在压缩形状**前面**：符号优先于形状（一个既被压缩又是子代理支线头的节点画 `Ⓢ`）。
		//    状态那一维不参与这个判断：颜色照旧取 `inkFor(state)`、线型照旧取 `lineOf(state)`。
		//    但单字符字形没有边框（`dotStyle` 的 drawn 分支 borderWidth: 0），未读那圈虚线在
		//    `Ⓢ` 上画不出来 —— 颜色还在。用户自填的 Unicode 图标一直如此，见 shapes.js 那段说明。
		const subagent = subagentShapeOf(node)
		if (subagent !== undefined) return subagent
		return compressionShapeOf(compressionStateOf(node), theme, span)
	}
	/**
	 * 这颗节点此刻的形状 / 皮肤 / 线型 / 图标字号来源。导轨和折叠列表共用这一份，
	 * 展开前后才不会一个圆点、一个五角星，或者颜色对不上。
	 * @param node - 图节点
	 * @param span - 自定义字最多摊几倍宽
	 * @param focused - 是否正看着这一轮；缺省按聊天当前位置判断
	 * @returns 画这颗节点要的全部输入
	 */
	const lookOf = (node, span, focused) => {
		const isFocused = focused === undefined ? isFocusedNode(node, activeTurn) : focused
		const state = stateOf(node)
		const compression = compressionStateOf(node)
		const treeIcon = rootIconOfNode(node)
		// ⚠️ 必须和 `shapeAt` 走同一道过滤：0.1.11 就是漏了这一道，旧框和徽章叠着画。
		const lookGlyph = rootLookGlyphOf(treeIcon, node.root === true)
		const star = favorites.has(node.key)
			? Object.assign(starSkin(isFocused, favStyleOf(node.key), favColors[node.key] || (node.root === true ? TREE_ROOT_FAVORITE : undefined), theme, span), { keepShape: favoriteTintOnly })
			: undefined
		// 树图标压过收藏图标的外形，但收藏的金色 / 标记状态仍然保留。
		const shape = lookGlyph !== ''
			? favShape(lookGlyph, span)
			: (star === undefined ? shapeAt(node, span) : star.shape)
		const effectiveStar = star !== undefined && shape !== star.shape ? Object.assign({}, star, { shape }) : star
		const iconState = star === undefined ? (node.root === true ? 'treeRoot' : compression) : 'favorite'
		const skin = effectiveStar === undefined ? inkFor(state, isFocused, theme) : effectiveStar
		return { theme, state, focused: isFocused, compression, star: effectiveStar, iconState, shape, skin, line: lineOf(state, theme) }
	}
	/** 森林条 / 森林列表里的树根图标：和 rail 根节点同一套形状与配色。 */
	const forestDotOf = (tree, size = 18) => {
		// 格子里只有十几像素：多字标签退回首字（见 forestCellIcon），否则会被截成「…」。
		const explicit = typeof tree.icon === 'string' && tree.icon !== '' ? forestCellIcon(tree.icon) : undefined
		const shape = explicit === undefined ? specialShapeOf('treeRoot', theme, 1) : favShape(explicit, 1)
		const state = tree.currentTree ? 'current' : tree.pinned ? 'favorite' : tree.unread ? 'unread' : 'normal'
		const starBase = tree.pinned
			? starSkin(tree.currentTree, explicit === undefined ? favStyleOf(tree.key) : explicit, favColors[tree.key] || TREE_ROOT_FAVORITE, theme, 1)
			: undefined
		const star = starBase !== undefined && explicit !== undefined ? Object.assign({}, starBase, { shape }) : starBase
		const skin = star === undefined ? inkFor(state, tree.currentTree, theme) : star
		const line = lineOf(state, theme)
		const style = dotStyle('empty', tree.currentTree, false, size, tree.currentTree, theme, undefined, star, star === undefined ? shape : undefined, line, star === undefined ? skin : undefined)
		return h('span', { key: 'forest-dot', style: Object.assign({}, style, { position: 'relative' }) }, dotInside(shape, size, skin, 1.5 * size / dotBase, line === 'dashed', undefined, iconSizeFor(state)))
	}
	/** 顶端常驻的一个树根图标。 */
	const forestRailCell = (tree, index, count, size = dotBase) => {
		const status = tree.running ? ' · 运行中' : tree.unread ? ' · 未读' : ''
		const lastOdd = count % 2 === 1 && index === count - 1
		return h('button', {
			key: 'rail-' + tree.key,
			type: 'button',
			'data-forest-rail-cell': '1',
			title: tree.title + (tree.currentTree ? '（当前树）' : '') + status,
			'aria-label': '切换到 ' + tree.title,
			onClick: () => switchTree(tree),
			style: {
				width: TREE_RAIL_SIZE + 'px', height: TREE_RAIL_SIZE + 'px', padding: 0,
				border: tree.currentTree ? '1px solid ' + theme.favoriteColor : '1px solid transparent',
				borderRadius: '5px', background: tree.currentTree ? 'rgba(255,212,59,0.08)' : 'transparent',
				gridColumn: lastOdd ? '1 / span 2' : 'auto', justifySelf: 'center',
				display: 'flex', alignItems: 'center', justifyContent: 'center',
				cursor: 'pointer', pointerEvents: 'auto',
			},
		}, forestDotOf(tree, size))
	}
	/** 卡片悬停时贴在节点旁边的 tip：只拼编号 / 压缩 / 话题，不读正文。 */
	const panelTipOf = (node) => {
		if (node.entry === undefined) return ''
		const topic = node.entry.topicStart
		return cardHeaderText({
			no: node.no,
			turn: node.entry.turn,
			compression: compressionStateOf(node),
			topicId: topic !== undefined && topic !== null && Number.isInteger(topic.id) ? topic.id : undefined,
			rewound: node.rewound === true,
		})
	}
	void readTick // 只为让到点的那次 setReadTick 触发重画；值本身不用

	// 浏览态：焦点由点击 / 滚轮决定；否则跟聊天当前轮。
	// 关键：聊天滚动只改 activeTurn，不改 browseKey；新消息也不清窗口。
	const browseNode = browse && browseKey !== null ? graph.nodes.find((node) => node.key === browseKey) : undefined
	const focusNode = browseNode === undefined ? anchorNode(graph.nodes, activeTurn) : browseNode
	const capacity = rowCapacity(box.height - Z.pad * 2, rowHeight)
	// indexView 的 `rows=0` 表示"整棵树"，没有可滚的起点；不限行数时必须走
	// windowView，它才按容量开窗并用 scrollRow 移动。
	const indexMode = wheelMode && browse && windowRows > 0
	const view = indexMode
		? indexView(graph.nodes, focusNode, { rows: windowRows, capacity, start: scrollRow, lift: !wheelMode })
		: windowView(graph.nodes, focusNode, { visibleRows: windowRows, capacity, scrollRow, lift: !wheelMode })
	const focusKey = browse && browseNode !== undefined ? browseNode.key : undefined
	const rowOfNode = (node) => view.rowOf.get(node.depth)
	// 第一帧进入索引滚动时，从焦点在完整索引里的位置开始，不从折叠图的行号开始。
	const indexDepths = [...new Set(graph.nodes.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
	const indexFocusRow = focusNode === undefined ? 0 : Math.max(0, indexDepths.indexOf(focusNode.depth))
	wheelState.current = { max: view.scrollMax, scrollRow: view.scrollRow, startRow: view.viewportStart, focusRow: indexFocusRow, windowRows, totalRows: view.totalRows, visibleRows: view.viewportRows, capacity: view.capacity, wheelMode, focus: focusNode === undefined ? undefined : { key: focusNode.key, session: focusNode.session.id }, browse }

	// 局部细节页只列 rail 这一帧真正展开的节点，不列树、不列折叠摘要。
	// 卡片自己带形状 / 颜色 / 压缩状态，右栏不需要再拿一份 graph 去猜。
	const panelCards = []
	for (const node of graph.nodes) {
		if (!view.shown.has(node) || node.synthetic !== undefined || node.entry === undefined) continue
		const state = stateOf(node)
		const isFocused = isFocusedNode(node, activeTurn)
		const isFav = favorites.has(node.key)
		const star = isFav ? starSkin(isFocused, favStyleOf(node.key), favColors[node.key] || (node.root === true ? TREE_ROOT_FAVORITE : undefined), theme, 1) : undefined
		const shape = star === undefined ? shapeAt(node, 1) : star.shape
		const skin = star === undefined ? inkFor(state, isFocused, theme) : star
		const topic = node.entry.topicStart
		panelCards.push({
			key: node.key,
			sessionId: node.session.id,
			sessionTitle: node.session.title,
			turn: node.entry.turn,
			seq: node.entry.seq,
			no: node.no,
			depth: node.depth,
			column: node.column,
			compression: compressionStateOf(node),
			state,
			color: skin.ink,
			dashed: star === undefined && lineOf(state, theme) === 'dashed',
			shape,
			iconPx: iconSizeFor(state),
			topicId: topic !== undefined && topic !== null && Number.isInteger(topic.id) ? topic.id : undefined,
			rewound: node.rewound === true,
		})
	}
	panelCards.sort((left, right) => left.depth - right.depth || left.column - right.column || left.turn - right.turn)
	panelCardsRef.current = panelCards
	panelLive.current = { sessionId: current, graph, cards: panelCards, focusKey: graphFocus }

	// 导轨的“回到最新”是整棵树的最新一轮，不是原版聊天的本分支最新。
	const treeLatest = graph.nodes
		.filter((node) => node.entry !== undefined && node.entry.rewound !== true)
		.reduce((best, node) => (best === undefined || (node.entry.time || 0) > (best.entry.time || 0) ? node : best), undefined)
	const exitBrowse = () => {
		setBrowse(false)
		setClickFocus(false)
		setBrowseKey(null)
		setBrowseSession(null)
		setScrollRow(0)
		setWheelMode(false)
		if (treeLatest !== undefined) api.jump(treeLatest.session.id, treeLatest.entry.turn, treeLatest.entry.seq)
		else api.open(current)
	}
	// 自诊断钩子：症状出现时在浏览器控制台敲 __dshTree() 就能把当时的真实状态倒出来。
	// 加这个是因为"某些点莫名变白"这类问题光看代码猜不出来，
	// 而每猜错一轮都要 用户 重启一次。
	installDiagnostics({
		current, cwd, activeTurn, view, dotBase, laneSpacing, tuned, settings, picked, archived,
		radiusText: `${windowRows === 0 ? '不限制' : windowRows + ' 行'} / 容量 ${capacity} 行 / 行间距 ${rowSpacing}px（行高 ${rowHeight}px）`,
		nodes: graph.nodes,
		sessionCount: (listState.ids || []).length,
		sidebar: foldReport,
		browse, browseKey, scrollRow, expanded: expandedBranches, collapsed: collapsedBranches, wheelMode, windowRows,
	})

	// 这棵树上画出来最宽的那个形状占多少像素 —— 列距按它留（见 railLayout）。
	// ⚠️ 扫的是**整棵树**，不是这一屏画出来的那几个。只扫可见的话，一颗星星滚进
	//    省略窗口、又滚出去，导轨就会跟着变宽变窄 —— 和 maxColumn 用整棵树是同一条理由。
	// ⚠️ 自定义字**不按全宽算**，只按它缩成一个方块时的宽（= 框高）。按全宽算的话，一个节点
	//    挂个四字标签，整棵树每一列都跟着撑到那么宽（用户 说的"像 Excel 改一格宽整列跟着改"），
	//    而字框真正的宽度由它那一行的空位决定（下面的 rowSlots），和列距无关。
	const widestOf = (size) => {
		let most = 0
		for (const node of graph.nodes) {
			// 根节点不参与列距（T17）：两行方块比点宽、比点高，按"溢出"处理 ——
			// 让它参与 widest，整棵树的每一列都会被一个根节点撑开（17px → 35.7px）。
			if (!countsForLane(node)) continue
			const star = favorites.has(node.key) ? favShape(favStyleOf(node.key)) : undefined
			const shape = star === undefined ? shapeAt(node) : star
			const drawn = dotSizeOf(compressionStateOf(node), size, 1)
			most = Math.max(most, shape.glyph !== undefined ? shapeHeight(shape, drawn) : drawnWidth(shape, drawn))
		}
		return most
	}
	// 先算"自然宽度"，再把带子收缩到它：树窄的时候不该继续占 240px 的空白。
	// 只有 graph / 设置 / 窗口变化才重算；滚轮和 hover 不会让带子来回跳。
	// ⚠️ sizes.lane 是**列间距**；实际列距由 railLayout 加上最宽形状的宽度算出来。
	// ⚠️ hit 不能跟着列间距长：命中区变宽会跟着抬高第 0 列的 edge，横向不够时反而把
	//    用户调大的列距压得更窄。它只跟点径有关。
	const sizes = { dot: dotBase, lane: laneSpacing, hit: Math.max(Z.hit, dotBase * 2) }
	const natural = railLayout(railBox, 100, Math.max(1, view.rows), graph.maxColumn, widestOf, undefined, rowHeight, sizes)
	const wantedBand = bandDrag !== null
		? bandWidth(bandDrag, box.width)
		: fitBand(bandMax, natural.railWidth, Z.gap)
	bandFit.current = wantedBand
	const band = wantedBand
	// 留了带子就只许在带子里长（用户：树不在分隔线右边 = 没意义）；`railBand = 0` 表示**不预留带子**，
	// 这时不给上限 —— 树可以伸到正文上方，这是用户明确要的语义（不是漏判）。
	const room = band > 0 ? Math.max(0, band - 2 * Z.gap) : Infinity
	// 列距由「列间距 + 最宽形状」定死，`room` 只裁 railWidth（2026-12-13 用户定的原则）。
	const { z, available, rowH, treeHeight, railWidth, capped, lane, dotSize, xOf, yOf } = railLayout(railBox, 100, view.rows, graph.maxColumn, widestOf, room, rowHeight, sizes)
	// 列距**不再被压**，所以按列距算出来的 span 永远是"够用"的；这里留着是给不在 slotOf 里
	// 的节点（合成节点 / 极端兜底）一条明确的路，不是死代码：`lane` 一旦被别处改小它就生效。
	// ⚠️ 画出来的字框仍按下面 slotOf 给的那一行的空位截（T2），和列距无关。
	const spanAt = (size) => glyphSpanFor(lane, z.laneGap, size)
	// 左缘裁到哪（导轨坐标）。被 cap 截短时 `railWidth = room`，这里正好是 0 —— 负坐标的列
	// 整条落在裁掉的那一侧；没被截短时是负数，也就是"树没占满，最左那列还能往空当里借一点"。
	const clipLeft = Number.isFinite(room) ? Math.min(0, railWidth - room) : 0
	// 命中区宽度。列被宽形状撑开时得跟着撑，否则两列之间会裂出一条点不中的缝。
	// 反过来列距比 Z.hit 窄时**不收窄** —— 命中区互相重叠是故意的（点太小，靠 nodeAt 取最近的那个）。
	const hitW = Math.max(z.hit, lane)

	// 把这一帧的图和几何交给早退之前的同步 effect；hook 本身不能再放在这里。
	tipActive.current = true
	tipGraph.current = graph
	tipView.current = view
	tipXOf.current = xOf
	tipYOf.current = yOf
	tipRowOf.current = rowOfNode

	const parts = []
	// 连线颜色只有一个来源：当前路径上的边偏蓝，其余走基础线色。
	// 省略段 / 分支标识也读它，免得标识和它坐着的那条线两个颜色。
	const lineInk = (active) => (active === true ? fade(theme.currentColor, 0.6) : C.line)

	// 话题边界：一道折痕式分隔，默认不带文字。它不是节点 —— 不参与点击、fork、收藏。
	// 话题编号只在悬浮卡里读；导轨上保持干净。
	for (const node of graph.nodes) {
		if (!showTopics || !view.shown.has(node) || node.rewound === true) continue
		const topic = node.entry && node.entry.topicStart
		if (topic === undefined || topic === null) continue
		const y = yOf(rowOfNode(node))
		// 只画这条支线自己的宽度：紧凑树保证一棵子树占一段连续列，多个支线并行时
		// 别的列不该被这条切线横穿。最左列（max）到最右列（min）各带半个列距。
		const span = branchSpanOf(node)
		const left = Math.max(0, xOf(span.max) - lane / 2)
		const right = Math.min(railWidth, xOf(span.min) + lane / 2)
		const width = Math.max(1, right - left)
		parts.push(h('span', {
			key: `topic${node.key}`,
			style: { position: 'absolute', left: `${left}px`, top: `${y - rowH / 2}px`, width: `${width}px`, height: '1px', borderTop: `1px dashed ${C.line}`, opacity: 0.65, pointerEvents: 'none' },
		}))
		// 折痕：短斜线，和虚线一起读成"纸在这里折过"，而不是又一条分支连线。
		parts.push(h('span', {
			key: `topicfold${node.key}`,
			style: { position: 'absolute', left: `${left + 2}px`, top: `${y - rowH / 2 - 3}px`, width: '1px', height: '6px', background: C.line, opacity: 0.8, transform: 'rotate(28deg)', pointerEvents: 'none' },
		}))
	}

	// 先铺线。跨列的折角**必须先横后竖**：反过来的话从节点 2 岔到 4 的竖线
	// 会一路压过节点 3 再拐弯，看着像"经过 3 转个弯到 4"。
	const bar = (part, key) => h('span', {
		key,
		style: { position: 'absolute', left: `${part.left}px`, top: `${part.top}px`, width: `${part.width}px`, height: `${part.height}px`, background: part.color, opacity: part.alpha },
	})
	// ⚠️ 横段**先攒着**，等所有边都算完再交给 trimRuns 去重。
	//    同一个父节点的几个孩子，横段是一组同心嵌套的线段，靠父节点那一截会被画 N 遍 ——
	//    每层各带一个 opacity，叠出来就比别处黑，看着就是"横线一会粗一会细还上下起伏"
	//    （用户 报的）。竖段各在各的列上，不会撞，直接画。
	const runs = []
	const line = (key, xFrom, xTo, yFrom, yTo, color, gapFrom, gapTo, alpha, active, sideFrom) => {
		const cut = segments(xFrom, xTo, yFrom, yTo, gapFrom, gapTo, sideFrom)
		for (const part of cut) {
			const piece = Object.assign({ key, color, alpha, active }, part)
			if (part.tag === 'hz') runs.push(piece)
			else parts.push(bar(piece, `${part.tag}${key}`))
		}
	}

	// 收藏的图标可换，所以让位量得按**它实际挑的那个形状**算，不能一律按五角星。
	// 挑了个十字（1.11 倍）却按星星（1.67 倍）让位，连线会在点外面凭空断一截。
	const starOf = (node) => (favorites.has(node.key) ? favShape(favStyleOf(node.key)) : false)
	// 形状塞不进给它的那条缝时**等比缩小**，最小缩到一个普通圆点那么大（见 shrinkToLane）。
	// 列距从 2026-12-13 起不再被压，所以按列距算那一档恒为 1；真正会窄的是字框那一行的地盘
	// （见下面的 rowSlots）。留着是因为 `fitOf` / `reachOf` 都从这里拿倍数。
	/** 这一帧画多大。行窗口只决定画哪几行，不再缩小 / 淡化节点。 */
	const sizeOf = (node) => dotSizeOf(compressionStateOf(node), dotSize)

	// ===== 自定义字按"这一行"的空位摊开（BACKLOG T2，规则见 geometry.js 的 rowSlots）=====
	// 老规则按列距一刀切：列距一压，每个字框都只剩"列距 − 间隙"，2~4 个字全成「…」。
	// 这里把每一行当一条线段分给这一行上的节点：字框能向空着的格子借地方，
	// 但不压到同一行的邻居（圆点 / 星星原样留住自己那块）、不压到别人的岔路拐角。
	// 左边最远借到**上限**的边上（树没占满那条空当时，最左那列能往导轨外面借一点）。
	const slotOf = new Map()
	{
		const rows = new Map()
		const itemOf = new Map()
		for (const node of graph.nodes) {
			if (!view.shown.has(node)) continue
			const size = sizeOf(node)
			const base = shapeAt(node)
			const item = base.glyph !== undefined
				// 字框的核心：线从框的平边进出、不戳在圆角上
				? {
					glyph: true, x: xOf(node.column),
					// 单字符图标没有字框，核心区就是图标本身的一半
					core: base.icon === true ? drawnWidth(base, size) / 2 : shapeHeight(base, size) * GLYPH_RADIUS + 1,
					want: drawnWidth(base, size),
				}
				: { glyph: false, x: xOf(node.column), core: (drawnWidth(base, size) * shrinkToLane(drawnWidth(base, size), lane, z.laneGap, dotSize)) / 2 }
			item.coreL = item.core
			item.coreR = item.core
			if (item.want === undefined) item.want = 2 * item.core
			itemOf.set(node, item)
			const row = rowOfNode(node)
			if (!rows.has(row)) rows.set(row, [])
			rows.get(row).push({ node, item })
		}
		// 从这一行**经过**的竖线也算占位（1px 的核心）：不算的话字框会盖到别的分支的连线上，
		// 看着像线断在框里。只算竖线；横线只在父节点那一行，由上面"拐角"那条管。
		for (const node of graph.nodes) {
			if (!itemOf.has(node) || node.parent === undefined || !itemOf.has(node.parent)) continue
			if (showTopics && breaksTopic(node)) continue // 这条边不画，也不用给竖线占位
			const from = rowOfNode(node.parent)
			const to = rowOfNode(node)
			for (let row = from + 1; row < to; row += 1) {
				if (!rows.has(row)) continue // 这一行什么节点都没有，没人要借地方
				rows.get(row).push({ node: null, item: { glyph: false, x: xOf(node.column), core: 1, coreL: 1, coreR: 1, want: 2 } })
			}
		}
		// 自己的岔路拐角并进自己的核心：自己的框可以盖住它（线从框底下出去），邻居借不过来
		for (const node of graph.nodes) {
			const item = itemOf.get(node.parent)
			if (item === undefined || !itemOf.has(node) || node.column === node.parent.column) continue
			const corner = xOf(node.column)
			if (corner < item.x) item.coreL = Math.max(item.coreL, item.x - corner + 0.5)
			else item.coreR = Math.max(item.coreR, corner - item.x + 0.5)
		}
		// 左边最远借到哪：只在**没被裁短**时才借到上限的边上（见上面 clipLeft）。
		const lo = clipLeft
		for (const list of rows.values()) {
			if (!list.some((entry) => entry.item.glyph)) continue // 这一行没有字框，一切照旧
			const slots = rowSlots(list.map((entry) => entry.item), lo, railWidth, z.laneGap)
			list.forEach((entry, at) => {
				if (entry.node !== null && entry.item.glyph) slotOf.set(entry.node, slots[at])
			})
		}
	}
	/** 字最多摊几倍宽：画在这一屏上的字框按它那一行的空位算，别的退回按列距算。 */
	const spanFor = (node, size) => {
		const slot = slotOf.get(node)
		return slot === undefined ? spanAt(size) : glyphSpanFor(slot.left + slot.right, 0, size)
	}
	const fitOf = (node, size) => {
		const wide = drawnWidth(shapeAt(node, spanFor(node, size)), size)
		const slot = slotOf.get(node)
		return slot === undefined ? shrinkToLane(wide, lane, z.laneGap, dotSize) : shrinkToLane(wide, slot.left + slot.right, 0, dotSize)
	}
	/** 字框画出来多宽、相对圆心往哪边挪了多少（不是字框 → undefined）。连线的横段要从框边起。 */
	const boxOf = (node) => {
		const slot = slotOf.get(node)
		if (slot === undefined) return undefined
		const size = sizeOf(node)
		const shape = shapeAt(node, spanFor(node, size))
		const width = drawnWidth(shape, size) * fitOf(node, size)
		// 单字符图标是点，钉在列心；只有多字标签才按行内空位借位（见 glyphShift）。
		return { width, shift: glyphShift(shape, width, slot.left, slot.right) }
	}
	const reachOf = (node) => {
		// 形状可能因为列距不够被等比缩小，连线仍要按它实际画多大让位。
		return reachFor(compressionStateOf(node), node.active === true, dotSize, theme, fitOf(node, sizeOf(node)), starOf(node), shapeAt(node))
	}

	const branchStems = new Set()
	const edge = (node) => {
		// 两头都在才连。只剩一头的那条边整个不画 —— 窗口边界不画通向空处的线。
		if (!view.shown.has(node) || !view.shown.has(node.parent)) return
		// 话题切开的两个节点之间不画连线。横向折痕仍标出切口，但树不再把两段接回去。
		if (showTopics && breaksTopic(node)) return
		// 省略段两头按“节点边缘”让位，和普通节点一样：线不能从 …n… 的
		// 图标 / 数字中间穿过去。跨列时仍走“先横后竖”，横段从字框边起。
		if (node.synthetic === 'gap' || (node.parent !== undefined && node.parent.synthetic === 'gap')) {
			const gapInk = lineInk(node.active === true || node.parent.active === true || (node.children || []).some((child) => child.active === true))
			const markLine = Math.max(1, Math.round(markerPx * 1.25))
			const gapHalf = markLine / 2 + 2
			const parentGap = node.parent !== undefined && node.parent.synthetic !== undefined
			const ownGap = node.synthetic !== undefined
			const owner = parentGap ? undefined : boxOf(node.parent)
			const xFrom = xOf(node.parent.column)
			const xTo = xOf(node.column)
			const side = parentGap
				? gapHalf
				: owner === undefined ? undefined : owner.width / 2 + (xTo < xFrom ? -owner.shift : owner.shift) + 1
			line(node.key, xFrom, xTo, yOf(rowOfNode(node.parent)), yOf(rowOfNode(node)), gapInk, parentGap ? gapHalf : reachOf(node.parent), ownGap ? gapHalf : reachOf(node), 1, node.active === true, side)
			return
		}
		const color = lineInk(node.active)
		const alpha = 1
		const xFrom = xOf(node.parent.column)
		const xTo = xOf(node.column)
		const yFrom = yOf(rowOfNode(node.parent))
		const yTo = yOf(rowOfNode(node))
		// 展开分支从父节点下方**靠近顶端**的竖线拐出去：只在节点下沿留一小截
		// 竖茎就横拐（2px），比半行高、更容易点到；左侧 `┤`，右侧 `├`。
		if (xFrom !== xTo) {
			const bus = branchBus(xFrom, xTo, yFrom, yTo, dotSize / 2, reachOf(node), rowH, 2)
			if (bus.stem !== undefined && !branchStems.has(node.parent.key)) {
				parts.push(bar(Object.assign({ key: 'brstem' + node.parent.key, color, alpha }, bus.stem), 'brstem' + node.parent.key))
				branchStems.add(node.parent.key)
			}
			if (bus.hz !== undefined) runs.push(Object.assign({ key: 'brh' + node.key, color, alpha, active: node.active === true }, bus.hz))
			if (bus.down !== undefined) parts.push(bar(Object.assign({ key: 'brv' + node.key, color, alpha }, bus.down), 'brv' + node.key))
			return
		}
		// 同列延续：仍是父节点下沿到子节点上沿的一条竖线。
		line(node.key, xFrom, xTo, yFrom, yTo, color, reachOf(node.parent), reachOf(node), alpha, node.active === true)
	}
	for (const node of edgeOrder(graph.nodes)) edge(node)
	// 去重之后再画。出来的横段互不重叠，所以 DOM 先后不再影响观感。
	for (const run of trimRuns(runs)) parts.push(bar(run, `hz${run.key}~${run.part}`))

	// 展开中的分支根 → 折回动作。父节点在窗口外时拐角根本画不出来，
	// 这时要在分支头自己身上留一个热区，否则二级分支的点头部看起来在、点不动。
	const openOfRoot = new Map()
	for (const owner of graph.nodes) for (const open of owner.openBranches || []) openOfRoot.set(open.root, { owner, open })
	const foldOpen = (open) => (event) => {
		event.stopPropagation()
		closeAction()
		setFoldList(null)
		setFoldPinned(false)
		setAllMode(null)
		setExpandedBranches((now) => { const next = new Set(now); next.delete(open.root.key); return next })
		setCollapsedBranches((now) => new Set(now).add(open.root.key))
	}

	/**
	 * 「还有 N 条分支」这个标识的伪节点。它只服务折叠列表，不进 graph、不占行。
	 * @param owner - 分叉节点
	 * @param roots - 被折起来的分支头
	 * @returns foldList 能认的节点
	 */
	const branchFoldNode = (owner, roots) => ({
		key: 'branches:' + owner.key + ':' + roots.map((one) => one.key).join('|'),
		synthetic: 'branches',
		hiddenBranches: roots,
		count: roots.length,
		session: owner.session,
		parent: owner,
		tree: owner.tree,
		entry: undefined,
		label: branchMarkText(roots.length),
	})

	/**
	 * 省略段数字和分支 -N 共用的标识画法：一个数字 + 一块命中区，
	 * hover 开列表、单击固定列表。两者的区别只在位置和字体样式。
	 * @param spec - {key,label,x,y,ink,style,hitStyle,ariaLabel,node,anchor,dx}
	 */
	const summaryMarker = (spec) => {
		const node = spec.node
		const anchor = spec.anchor === undefined ? node : spec.anchor
		const dx = spec.dx || 0
		const dy = spec.dy || 0
		const enter = () => openFoldSoon(node, spec.x, spec.y, anchor, dx, dy)
		const leave = closeFoldSoon
		const open = (event) => {
			if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
			openFold(node, spec.x, spec.y, true, anchor, dx, dy)
		}
		const markLine = Math.max(1, Math.round(markerPx * 1.25))
		const height = spec.height === undefined ? markLine : spec.height
		const top = spec.top === undefined ? spec.y - height / 2 : spec.top
		parts.push(h('span', {
			key: `sum${spec.key}`,
			style: Object.assign({
				position: 'absolute', top: `${top}px`, height: `${height}px`, boxSizing: 'border-box',
				color: spec.ink, font: `${spec.font || markerPx + 'px/' + height + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif'}`,
				textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', pointerEvents: 'auto',
			}, spec.style || { left: `${spec.x}px`, transform: 'translateX(-50%)', minWidth: '10px', padding: '0 1px' }),
			TAPPABLE,
			'data-fold-tip': '1',
			'aria-label': spec.ariaLabel,
			onMouseEnter: enter,
			onMouseLeave: leave,
			onClick: open,
		}, spec.label))
		parts.push(h('span', {
			key: `hit${spec.key}`,
			style: Object.assign({ position: 'absolute', top: `${spec.y - rowH / 2}px`, height: `${rowH}px`, cursor: 'pointer' }, spec.hitStyle || {
				left: `${spec.x - hitW / 2}px`, width: `${hitW}px`,
			}),
			TAPPABLE,
			'data-fold-tip': '1',
			'aria-label': spec.ariaLabel,
			onMouseEnter: enter,
			onMouseLeave: leave,
			onClick: open,
		}))
	}

	const refreshBranchSummaries = () => {
		if (typeof api.branchSummaries !== 'function') return
		// 脊柱分支排最前：宿主按这个顺序一条条生成，用户先看到当前路径的名字更新。
		const spineId = graph !== undefined && typeof graph.spineSessionId === 'string' ? graph.spineSessionId : undefined
		const ids = [...new Set([spineId, ...picked.map((item) => item.id)].filter((id) => typeof id === 'string' && id !== ''))]
		Promise.resolve(api.branchSummaries(ids, tuned.branchSummaryModel)).then((result) => {
			if (result === undefined) return
			if (Array.isArray(result.updated) && result.updated.length > 0) setNonce((value) => value + 1)
			if (Array.isArray(result.failed) && result.failed.length > 0) warn('有分支摘要没生成成功', result.failed)
		}).catch((error) => warn('重生成分支摘要失败', error))
	}
	const closeRootTips = () => {
		setFoldList(null)
		setFoldPinned(false)
	}
	// 单击：展开 / 收起所有分支；双击展开全部节点（再双击收起）。
	const rootSingleClick = () => {
		closeRootTips()
		if (allMode === 'expand' || allMode === 'nodes') {
			setAllMode('collapse')
			setExpandedBranches(new Set())
			setCollapsedBranches(new Set())
		} else {
			setAllMode('expand')
			setExpandedBranches(new Set(graph && Array.isArray(graph.allBranchKeys) ? graph.allBranchKeys : []))
			setCollapsedBranches(new Set())
		}
		refreshBranchSummaries()
	}
	const rootDoubleClick = () => {
		closeRootTips()
		if (allMode === 'nodes') {
			setAllMode('collapse')
			setExpandedBranches(new Set())
			setCollapsedBranches(new Set())
		} else {
			setAllMode('nodes')
			setExpandedBranches(new Set())
			setCollapsedBranches(new Set())
		}
		refreshBranchSummaries()
	}
	const rootClickSoon = () => {
		if (rootClickTimer.current !== null) clearTimeout(rootClickTimer.current)
		rootClickTimer.current = setTimeout(() => {
			rootClickTimer.current = null
			rootSingleClick()
		}, ROOT_DOUBLE_MS)
	}
	const rootDoubleNow = () => {
		if (rootClickTimer.current !== null) {
			clearTimeout(rootClickTimer.current)
			rootClickTimer.current = null
		}
		rootDoubleClick()
	}
	// 再画点
	for (const node of graph.nodes) {
		if (!view.shown.has(node)) continue
		const x = xOf(node.column)
		const y = yOf(rowOfNode(node))
		const isFocused = focusKey !== undefined ? node.key === focusKey : isFocusedNode(node, activeTurn)
		const isHover = hover !== null && hover.node === node
		// 折叠摘要 / 省略段：不是真实轮次，不画点、不能跳转，点开列隐藏内容。
		if (node.synthetic !== undefined) {
			const gap = node.synthetic === 'gap'
			// 标识坐在哪条线上，就用哪条线的颜色：父节点在路径上，或它下面还有路径上的孩子。
			const syntheticInk = gap
				? lineInk((node.parent !== undefined && node.parent.active === true) || (node.children || []).some((child) => child.active === true))
				: lineInk(node.active)
			const label = node.synthetic === 'branches' && Number(node.count) > 9 ? 'N' : node.label
			summaryMarker({
				key: node.key, label, x, y, ink: syntheticInk, node,
				ariaLabel: gap ? `还有 ${node.count} 轮没有展开` : `还有 ${node.count} 条分支没有展开`,
				style: gap
					? undefined
					: { left: `${x - 13}px`, minWidth: '26px', padding: '0 2px', borderRadius: '4px', border: `1px solid ${syntheticInk}`, background: C.card, textAlign: 'center' },
			})
			continue
		}
		const size = sizeOf(node)
		// 窗口只裁行，不再按距离淡化 / 缩小；悬停仍然只放大，不改 left/top。
		const alpha = 1
		// ⚠️ 点上**不再**挂 onMouseEnter。换目标一律走容器那一个 mousemove 做 hover intent，
		//    否则赶路途中压过的每个点都会抢走卡片 —— ＋ 就永远够不着（DESIGN.md §6）。
		const jump = () => (node.entry === undefined ? api.open(node.session.id) : api.jump(jumpTarget(node, current), node.entry.turn, node.entry.seq))
		// 能悬停的机器上点一下就跳，和原来一模一样。手指上要两下：第一下把卡片开在
		// 这个点上（＋ / ☆ / 改名这些只在卡片里，不先开出来就永远够不着），
		// 第二下戳同一个点才真的跳过去 —— 规矩见 pointer.js 的 tapNext。
		const enterBrowse = () => {
			if (node.entry === undefined) {
				setFoldList(null)
				setFoldPinned(false)
				setBrowse(false)
				setClickFocus(false)
				setBrowseKey(null)
				setBrowseSession(null)
				setScrollRow(0)
				return
			}
			setBrowse(true)
			setClickFocus(true)
			setBrowseKey(node.key)
			setBrowseSession(node.session.id)
			if (node.session.id !== current) browsePending.current = node.session.id
			setScrollRow(0)
		}
		const go = () => {
			// 根节点是整棵会话森林的总开关：第一次点完全展开，再点完全收起。
			if (node.root === true) {
				rootClickSoon()
				return
			}
			setFoldList(null)
			setFoldPinned(false)
			markVisited(node.key)
			if (canHover || tapNext(hover === null ? null : hover.node, node) === 'go') {
				enterBrowse()
				return jump()
			}
			clearTimeout(restTimer.current)
			clearTimeout(closeTimer.current)
			setHover({ node, x, y })
			return undefined
		}
		// 收藏过的点整个换成黄色五角星。收藏和"角色"（普通/当前/压缩/空）正交，
		// 所以这里是**盖在上面**的一层：形状和颜色都让给 star，别的一概不动。
		// 三角这类多边形、以及自定义的字，方框画不出来，得往里放东西。
		const look = lookOf(node, spanFor(node, size), isFocused)
		const { star, compression, iconState } = look
		const drawnShape = look.shape
		// 字框在自己那块地盘里可能不居中（贴着导轨右缘、或者邻居那边挤）：挪多少交给 glyphBoxStyle。
		// 单字符图标例外：它是点，必须钉在列心，旁支行的地盘再窄也不借位。
		const placed = boxOf(node)
		const shift = placed !== undefined && !(drawnShape.glyph !== undefined && drawnShape.icon === true) ? placed.shift : 0
		const shape = shift === 0 ? drawnShape : Object.assign({}, drawnShape, { shift })
		const skin = look.skin
		const line = look.line
		const isHotspot = hotspot !== null && hotspot === node.key
		// 列距压到比这个形状还窄时等比缩小（见上面 fitOf）；没压时 drawn === size
		const drawn = size * fitOf(node, size)
		// 卡片悬停时给对应节点画一个环 + 编号 tip，回答"这张卡是哪个符号"。
		// 热座：导轨上同时只留一个提示，别的提示开着时不画这个编号。
		if (panelHoverKey === node.key && hover === null && foldList === null) {
			const ring = Math.max(dotSize + 8, Math.min(drawn + 6, dotSize + 16))
			parts.push(h('span', {
				key: `panelring${node.key}`,
				style: { position: 'absolute', boxSizing: 'border-box', left: `${x - ring / 2}px`, top: `${y - ring / 2}px`, width: `${ring}px`, height: `${ring}px`, border: '1.5px solid ' + C.accent, borderRadius: '50%', pointerEvents: 'none', zIndex: 2 },
			}))
			// 编号以卡片为准：悬停时发布的就是这张卡自己的 #turn 标签。
			const tip = panelHoverLabel() || panelTipOf(node)
			if (tip !== '') {
				parts.push(h('span', {
					key: `paneltip${node.key}`,
					style: { position: 'absolute', right: `${railWidth - x + 9}px`, top: `${y - 7}px`, padding: '2px 5px', border: '1px solid ' + C.line, borderRadius: '4px', background: C.card, color: C.text, font: tipPx + 'px/1.3 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 5 },
				}, tip))
			}
		}
		parts.push(h('span', {
			key: `d${node.key}`,
			style: Object.assign(
				{ position: 'absolute', left: `${x - drawn / 2}px`, top: `${y - drawn / 2}px`, cursor: 'pointer' },
				TAPPABLE,
				dotStyle(compression, node.active === true, isHover, drawn, isFocused, theme, alpha, star, drawnShape, line, star === undefined ? skin : undefined, isHotspot),
				// ⚠️ 这个键**每一帧都要在**（哪怕是 'none'）。只在播动画那一帧才加的话，
				//    下一帧 React 会把它当"属性没了"清空，而清空和赋 none 的时机差一帧，
				//    星星会抖一下（DESIGN.md §5 那条"key 集合必须恒定"的同一个坑）。
				//    收藏那一下的动画优先；没有的话看"读过之后要变了"那一段（readAnimation）。
				{ animation: starAnimation(flash, node.key) !== 'none' ? starAnimation(flash, node.key) : readAnimation(phaseOf(node), shape.poly !== undefined || shape.glyph !== undefined || shape.image !== undefined, shape.spin === true) },
				// melt 那一段：配色已经是普通的了，但让颜色化过去，别硬切。`transition` 本来就在 dotStyle 里，只是换值，key 集合不变。
				phaseOf(node) === 'melt' ? { transition: 'border-color .4s ease, background .4s ease, color .4s ease, transform .12s ease, opacity .12s ease' } : {},
			),
			onMouseEnter: () => { if (node.entry !== undefined) publishPanelFocus(node.key) },
			onClick: go,
			onDoubleClick: node.root === true ? rootDoubleNow : undefined,
			onMouseDown: (event) => { if (event.button === 1) event.preventDefault() },
			onAuxClick: (event) => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); openLocal(node) } },
		}, dotInside(shape, drawn, skin, (1.5 * drawn) / dotBase, line === 'dashed', undefined, iconSizeFor(iconState))))
		// 根节点的两行徽章（T18）：容器里的绝对定位浮层。
		// ⚠️ 它不参与 spanFor / rowSlots / shrinkToLane / widestOf，也不走 glyphFit ——
		//    一旦交给节点那条路，17px 的列宽就会把 41px 的框截成「…」（用户装机看到的那个 bug）。
		// ⚠️ 它**不是可点区域**：整块 `pointer-events: none` 穿透，谁在底下就点谁。
		//    点**根节点那个点**才打开这棵树（点击语义不变）。
		const badge = node.root === true ? rootBadgeOf(rootIconOfNode(node), rootLabelFontOf()) : undefined
		if (badge !== undefined) {
			const hit = rootBadgeHit(badge)
			const pad = hit.pad
			const rowGap = Math.max(0, rowH - dotSize)
			const badgeText = badge.lines.join('\n')
			// ⚠️ 这是一块**浮层**，不是节点：`pointerEvents: 'none'` 让它整块可穿透。
			//    它画在根节点上方（底边贴行上沿），既不改行高 / 列距，也不该替下面的东西
			//    接鼠标 —— 否则盖住的邻居点不到，还会抢走根节点自己的悬停（提示卡 /
			//    分支动作）。点击语义不变：点**根节点那个点**照样打开这棵树。
			//    宽度由 `rootBadgeOf` 按**最宽那行**定死（px），两行永远不逐字折行。
			parts.push(h('span', {
				key: `badge${node.key}`,
				'data-root-badge': '1',
				// `title` 在没有 pointer-events 的元素上根本弹不出来（浮层整块穿透），
				// 留着只会让人以为还有悬停提示。读屏走 aria-label。
				'aria-label': badge.lines.join(' '),
				style: Object.assign({
					position: 'absolute',
					left: `${x - badge.width / 2 - pad}px`,
					// 底边 = 行上沿；pad 是那圈 2px 容差（保持视觉位置不变）
					top: `${rootBadgeTopOf(y, rowH, badge.height) - pad}px`,
					zIndex: 4,
				}, rootBadgeStyleOf(badge, hit, theme)),
			}, badgeText))
		}
		// 透明加宽命中区：点很小，直接点很难中
		parts.push(h('span', {
			key: `hit${node.key}`,
			style: Object.assign({ position: 'absolute', left: `${x - hitW / 2}px`, top: `${y - rowH / 2}px`, width: `${hitW}px`, height: `${rowH}px`, cursor: 'pointer' }, TAPPABLE),
			onMouseEnter: () => {
				if (node.entry !== undefined) publishPanelFocus(node.key)
				else if (node.root === true && spineTitle !== '') openActionSoon(spineTitle, x, y)
			},
			onMouseLeave: node.root === true ? closeAction : undefined,
			title: node.root === true
				? (allMode === 'nodes' ? '收起全部节点' : allMode === 'expand' ? '收起所有分支' : '展开所有分支；双击展开全部节点') + (spineTitle === '' ? '' : `；当前分支：${spineTitle}`)
				: undefined,
			onClick: go,
			onDoubleClick: node.root === true ? rootDoubleNow : undefined,
			onMouseDown: (event) => { if (event.button === 1) event.preventDefault() },
			onAuxClick: (event) => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); openLocal(node) } },
		}))
		// 父节点在窗口外：`┌` / `┬` 根本没画出来，就在分支头自己的点上挂折回。
		// 这是二级 / 更深分支最常见的失效场景：分支头进窗口了，分叉点还在窗口上方。
		const openEntry = openOfRoot.get(node)
		if (openEntry !== undefined && !view.shown.has(openEntry.owner)) {
			parts.push(h('span', {
				key: `foldnode${node.key}`,
				style: { position: 'absolute', left: (x - 8) + 'px', top: (y - 8) + 'px', width: '16px', height: '16px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 3 },
				TAPPABLE,
				'data-action-tip': '1',
				'aria-label': branchTitleOf(openEntry.open.root, tuned.summarySource),
				onMouseEnter: () => openActionSoon(branchTitleOf(openEntry.open.root, tuned.summarySource), x, y),
				onMouseLeave: closeAction,
				onClick: foldOpen(openEntry.open),
			}))
		}
		// 被折的分支统一画在分叉节点下方的右侧竖线上：`├N`。
		// 展开中的分支不再额外加 −；折回直接点分支头 `┌` / `┬`（见下面的热区）。
		const hiddenBranches = node.branchRoots || []
		if (hiddenBranches.length > 0) {
			const branchInk = lineInk(node.active === true)
			const branchLine = Math.max(1, Math.round(markerPx * 1.25))
			const markerH = Math.max(10, Math.min(branchLine, rowH))
			// 短横只作为“从这里岔出”的起笔；N 紧贴它，落在相邻节点列之间的空处，
			// 不伸到下一列节点上。
			const lineW = Math.max(3, Math.round(markerPx * 0.35))
			// 横线跟展开分支一样靠近连接线顶端；N 本身仍留在半行处不动。
			const labelY = y + rowH / 2
			const lineY = branchTop(y, dotSize / 2, rowH, 2)
			const text = branchMarkText(hiddenBranches.length)
			const textW = Math.max(7, Math.round(markerPx * (text === 'N' ? 0.9 : 0.62)))
			const textLeft = x + lineW + 1
			const hitTop = labelY - markerH / 2
			// 竖短杈：节点下沿到高位横线，只留顶端一小截。
			parts.push(h('span', {
				key: 'brstem' + node.key,
				style: { position: 'absolute', left: (x - 0.5) + 'px', top: (y + dotSize / 2) + 'px', width: '1px', height: Math.max(1, lineY - y - dotSize / 2) + 'px', background: branchInk, pointerEvents: 'none', zIndex: 1 },
			}))
			// 横短杈：从列心向右伸；N 仍在半行处，不跟着横线上移。
			parts.push(h('span', {
				key: 'brline' + node.key,
				style: { position: 'absolute', left: x + 'px', top: (lineY - 0.5) + 'px', width: lineW + 'px', height: '1px', background: branchInk, pointerEvents: 'none', zIndex: 1 },
			}))
			const pseudo = branchFoldNode(node, hiddenBranches)
			summaryMarker({
				key: pseudo.key, label: text, x: textLeft, y: labelY, ink: branchInk, node: pseudo, anchor: node, dx: textLeft - x, dy: rowH / 2,
				height: markerH, top: hitTop, ariaLabel: '还有 ' + hiddenBranches.length + ' 条分支；单击固定分支摘要列表，双击展开全部节点',
				font: '700 ' + markerPx + 'px/' + markerH + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif',
				style: { left: textLeft + 'px', width: textW + 'px', textAlign: 'left', zIndex: 1 },
				hitStyle: { left: (textLeft - 2) + 'px', top: hitTop + 'px', width: (textW + 4) + 'px', height: markerH + 'px', zIndex: 1 },
			})
		}
		// 展开中的分支：折回热区跟着支线放在靠近连接线顶端的 `┤` / `├` 接缝上，
		// 不加额外符号。子列那头和分叉点这头都挂，点哪个都算数。
		const openBranches = node.openBranches || []
		if (openBranches.length > 0) {
			const busY = branchTop(y, dotSize / 2, rowH, 2)
			const foldOne = foldOpen
			for (const open of openBranches) {
				if (!view.shown.has(open.root)) continue
				// 同列延续没有可见的 ┌，热区会正好盖住父节点自己，跳过。
				if (open.root.column === node.column) continue
				const headX = xOf(open.root.column)
				// 子列那头：支线拐下去的位置
				parts.push(h('span', {
					key: `foldhead${node.key}:${open.root.key}`,
					style: { position: 'absolute', left: (headX - 6) + 'px', top: (busY - 6) + 'px', width: '12px', height: '12px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 1 },
					TAPPABLE,
					'data-action-tip': '1',
					'aria-label': branchTitleOf(open.root, tuned.summarySource),
					onMouseEnter: () => openActionSoon(branchTitleOf(open.root, tuned.summarySource), headX, busY),
					onMouseLeave: closeAction,
					onClick: foldOne(open),
				}))
			}
			// 分叉节点下方竖线与支线的接缝。即使这一叉展开着多条，也只折当前这一条；
			// 用户要全折就一条条点，下一帧 `first` 会换成下一条展开分支。
			const first = openBranches.find((open) => view.shown.has(open.root) && open.root.column !== node.column)
			if (first !== undefined) {
				parts.push(h('span', {
					key: 'foldfork' + node.key,
					style: { position: 'absolute', left: (x - 5) + 'px', top: (busY - 5) + 'px', width: '10px', height: '10px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 1 },
					TAPPABLE,
					'data-action-tip': '1',
					'aria-label': branchTitleOf(first.root, tuned.summarySource),
					onMouseEnter: () => openActionSoon(branchTitleOf(first.root, tuned.summarySource), x, busY),
					onMouseLeave: closeAction,
					onClick: foldOne(first),
				}))
			}
		}
		// 导航关键节点：淡绿实心方 = 最后一次提问；细蓝框 = 本次足迹；粗蓝框 = 最后点开。
		// 三类都用绕节点一圈的方块表达，不再在节点旁边加 A / 圆圈。
		if (node.keyNode === true && Array.isArray(node.keyReasons) && node.keyReasons.includes('question')) {
			parts.push(h('span', {
				key: `mark${node.key}a`,
				title: '最后一次提问',
				style: { position: 'absolute', left: `${x - drawn / 2 - 2}px`, top: `${y - drawn / 2 - 2}px`, width: `${drawn + 4}px`, height: `${drawn + 4}px`, boxSizing: 'border-box', borderRadius: '2px', background: 'rgba(63,185,80,.18)', pointerEvents: 'none' },
			}))
		}
		if (visitedKeys.includes(node.key)) {
			const last = node.key === lastVisited
			parts.push(h('span', {
				key: `mark${node.key}frame`,
				title: last ? '最后一次点开' : '本次导航点过',
				style: { position: 'absolute', left: `${x - drawn / 2 - 3}px`, top: `${y - drawn / 2 - 3}px`, width: `${drawn + 6}px`, height: `${drawn + 6}px`, boxSizing: 'border-box', border: last ? '2px solid #58a6ff' : '1px solid rgba(88,166,255,.75)', borderRadius: '2px', background: 'transparent', pointerEvents: 'none' },
			}))
		}
	}
	// 折叠 / 展开热区的说明 tip：贴在该热区左侧，和详情卡、折叠列表共用热座。
	if (actionTip !== null) {
		parts.push(h('span', {
			key: 'actiontip',
			style: { position: 'absolute', right: Math.max(0, railWidth - actionTip.x + 10) + 'px', top: (actionTip.y - 10) + 'px', maxWidth: '220px', padding: '4px 8px', border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground, color: C.text, font: tipPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'normal', wordBreak: 'break-word', pointerEvents: 'none', zIndex: 6, boxShadow: 'none' },
		}, actionTip.text))
	}

	// 能合并进来的 / 已经合进来的别的对话。整棵树对整棵树，所以这里按树列。
	const all = allSessions
	const targets = mergeTargets(all, current, shape.groupOf)
	const here = treeOfSession(all, shape.groupOf, current)

	// 鼠标能落在哪些点上 —— 交给容器的 mousemove 做命中测试（见下面 hover intent）。
	// 被裁到左缘外面的列（x + 半个命中区都够不着裁剪线）不算座位：它们画都画不出来，
	// 留着的话鼠标贴着左缘一站，会浮出一张指着看不见的节点的卡片。
	const seats = graph.nodes
		.filter((node) => view.shown.has(node) && node.synthetic === undefined && xOf(node.column) + hitW / 2 > clipLeft)
		.map((node) => ({ x: xOf(node.column), y: yOf(rowOfNode(node)), node }))
	const top = box.top + Z.pad
	// 贴着聊天区右缘，不挪位置。空间不够是把左边的列裁掉（`room` = 宽度上限），不是压列距。
	const right = railRight(box, railWidth, window.innerWidth)
	const height = available
	const forestHeader = FOREST_ICON + 8 + Math.ceil(quickTrees.length / TREE_RAIL_COLUMNS) * (TREE_RAIL_SIZE + TREE_RAIL_GAP)
	// 根部方块比一个点高（四字两行 ≈2.7em）：它向上溢出的那半截要先在顶部让出来（T15）。
	// 行中心 / 行高公式一个字都不动 —— 让位只加在顶部内边距上，方块自己向上溢出。
	const rootNodeOfTree = graph.nodes.find((node) => node.root === true)
	const rootIconOfTree = rootNodeOfTree === undefined ? '' : rootIconOfNode(rootNodeOfTree)
	const rootLetUpNeeded = rootLetUpOf(rootIconOfTree, dotSize, { font: rootLabelFontOf() })
	const treeTop = railTopOf(forestHeader, height, treeHeight, rootLetUpNeeded).top

	// 森林图标固定在带子顶部；树本身从常驻图标区下面开始，不被压住。
	// 图标是 docs/icon.png（绿底版）缩到 64px 的内联副本：浏览器半必须是一个文件，
	// 不能像普通网页那样另发一张资源图。
	const forestButton = h('button', {
		key: 'forest-button',
		ref: forestButtonRef,
		type: 'button',
		'aria-label': '会话森林',
		'aria-expanded': forestOpen ? 'true' : 'false',
		title: '会话森林：常用树固定在下面；悬停预览其余，单击固定，双击展开 / 收起全部',
		onMouseEnter: openForestSoon,
		onMouseLeave: closeForestSoon,
		onClick: (event) => {
			if (event !== undefined && typeof event.detail === 'number' && event.detail > 1) return
			keepForest()
			setForestOpen(true)
			setForestPinned((now) => !now)
		},
		onDoubleClick: (event) => {
			if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
			keepForest()
			setForestOpen(true)
			setForestPinned(true)
			setForestAll((now) => !now)
		},
		style: {
			position: 'absolute', right: ((railWidth - FOREST_ICON) / 2) + 'px', top: 0, width: FOREST_ICON + 'px', height: FOREST_ICON + 'px', padding: 0,
			border: 0, borderRadius: '5px', background: forestPinned ? C.hover : 'transparent',
			color: forestPinned ? theme.favoriteColor : C.muted, font: '13px/' + FOREST_ICON + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif',
			textAlign: 'center', cursor: 'pointer', pointerEvents: 'auto', zIndex: 2,
		},
	}, h('img', {
		key: 'icon',
		src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAAsTAAALEwEAmpwYAAAIqElEQVR4nO1bfYxcVRV/BaVqECWKCCig+IHiF2L8KMhC2b57Z7YFoQ62GqwIVqFsu/vOebstYgfFqPxDjBI/iARBorFRgxpNQ0hIELv7zr1DK9aYNPqPErUIfkBIiUDX/O57Mzv7Oh9vPt8Q9iQ3mX1z7513zr3nnN/53buetyzLsix5ytrAvlqF9sM+24+rQLYpki9rlm8qNt9F0yTfUSxf02y+gu91aEsFNueu3jp3ovd8k1Jp19GKzAWaZKdmuVeTeUyzWeih/QPzKDI3Ko4+hPm9URR/ev7dbiVJHu1R4Xbtcewe/J43CuIH9kzNsnvASjduJL8sBNFb8lOe5EpN5lAuyidNsTytArNx6MoXAvsRRfJcnsrXjID3CE1xqAbQbH6ft+Kptm+4BqB8t36DXfDUcA3Acm/eSi9tsnuoBhiftadqloMjovzBIlVO84Ytemb+dYrkwVyVJ6msofk3eHnJWPn+F7l0yPLHIfv8nzTJ5pFBhuXywlFIRYrMbYrM3wez2uYxTeYORXYCv5ebsqXy/mNUYJVmuz0uZMyPNJsfx1DY3ACMoEMZK3D0GUXyLcUyp8g80amycC/F8j1Ncq3myrtyX+2J7Q8fr0i+oUn+kwmhkdxZH5wUm0ea9Yex/EBWwZ9L03te6o2SjIeVkxWboMuo/3hxpvK28Vn7Cs1yuLGxzB+8URQ/kFWuRie5IqnXu01TP0R93yKS72z0+2vL9mXY+v6Meb9PlXPQ8PfYtfuPHajipdKuo+N63vo1Y4T2wmYr2Eb5w5rlJsXmvqbuEspb3W9MV96kSHagbyt3ibOA+asm8xMV2Kvhmn01gGIzg22ffu6ifJsXSyl/ECnSjSVzaxNF9qrZudMVmZ91X1zJk5rkZj15YGXvyk/Zk7DlW2UAP4zWJtE5Umz+Wxe5D2kyz1Sj+CXb9r6yZjySB5oY4La+kSgkD+D9emd2guiibsePh3Nv1mx+6pQLZFv8dGGFYvl3Q/cguacvytcMaid6MkCpvP8YzebzPfMFLujJbsDluG5ouGKRZpnqnwHkcJGj9/T67h7Slgrk+n74lN7x0AlwmYarxSZISNQf9EH5/wEwef2S1VvnTgSq0yQbuvUrwFUXL8jsPXKrynPYHdW+Pke6qxKbzCEYcA3JO/qieLm8cBTSShV2wqd9soTMoDj6FP6GTzcaqyfnjyuE0fvA/2sWViShCu17NcmuI1dffpMeD+o71W+fZrEofBSbP6PgUmzEzUfyJWQlYIWeFB4PKycXQvkYDiMURZcj9yuWcU2yDqvvDjMAhGais4ocvVazlNN+pki+CoUBZ4sUnY9tv8QwDSpFn8x1qT5c5xqP4H28QUuBzbkoapqtaL3gUML5MgqTutigAznbD8yaZuPGyve/RLF5NuX7z8KYtTmqgZDMM4rllovDB1/uDUMURZd31D8wGxG4ljxjE4ATaDoGLnBk8Luv+r1mM5kgzN8O/bBjfNaeqth8tgpFW53tabKbsNpLDbCwAn5emw/xAsEstCW4Eio7Ny5lALgK+mM3KZZ/ajJXZdmFA5KFFUWyH9BB9AnsCJ9lvVOAZENh2r4TpSmCE1bZkR4sU9WRrkgJ7YUFNp9EkETcQDSemJI3wqiYQ5H8Lp2uLtoevQpsDlAgPnujKkUYhuwmRXbrOZvtizXbM0B2LA1c9hoo3GyONGeo2PwahtPT9oPe80HKWHWSDYDHjulhe0b1Oba/JjPbip46gh4juylXOqsX0WSmqy+vA3sesogrYVluqY/qtf47HjohlfufBjHSkGJzeAHxQqYUy5bERT7n4kQg25Bp+l72dioARNXP8HnEj3gnmBtxAQLwGc8XgZN8P4X976mfD0gQO8hdmsDZfxPEifgDeJ5wjCFcyMvTACWH3+Poj9V3pTFHl6YjeT24iavDxVNccIXIKIgtnb6HCuRiNG+YMuYAjWzB5wLZ1S6QAT2ybGmmhGZzVx32f6qeykLmQHrt9n3ASHc7tisBBqjyBNi2WO12ODzG8rXtv6v+O6A94Pm4tujgPSbnj4PyfSl7OxGs2Bra95o4HQq3649+CHo17M+yHs8RyKoEJ5RP0OUMgh8CXT3Mxhx+IK8HOQvuD+kYwXHgpGgr/3dIL5CzvTYCQLS4/c0TjlQNbQnjHWuEAAjGl2U9jBsXWubrcDWMh7LuxhhHlzoDzM6dnoviaQNk9b24JK6Bn7uxcs3gLiB5gaRQnRvKIuLDMHA31AvJ56uSa3ZhXMQNUTQi+uSBleliqJnEJXLN/9clp0pXKDaXYFVRgjuYjZwf2PPioimm4VFyK7ZfaMRM194nlDFFcpk3DJnY/vDxOpRPu/QzE52VZYwi+VUS/f/VKL87Yzq/Nje4v1kY+R7gKt4NUm5VICEAL5KuA5YiRecj7eHQIusYzeYvif/f3m5uB6YSYIVDFDceZAzJlYgN9fQ6gmK1+Boab6DZXhPD2sVKsO2OqQGgxdOlZgIUGZMzZiN2mPvMMg92GjQcdh8YpCQLbEgzTgMXFRc9H82as+GfyfZ/tBVZUpufzQwiPBQG1gA+aMdRDFWUi7pyfdb+WK2k9v92thsmllBoAWdkMdiQZWGFYvNFpKKsI0B0JP5/Qdu+uGhBsi5Nko6MFKlymmbzc+TmrGNi/5W/ZbnR4apGXJ/vx8HmIMR3B6Hm7qz9E9rsSaC6dn1jWG3uqsLkkRSF83qyW7P2B0HisH8gq9rPbSewu3IkRNsLVn9ies8pmfuTXAYMkOmsgeTOLIbKVTSZWzvp7463SG5uO+/kgZWdzp3XdbirOxmDays4H2zbj62PIsgbZZmY3nNKp7w9aO/qZ0BYoMJGDZR7s++aNXeQM2VP6s+/uZCZzdRQBZJsrjYHcpr2l52KzS9azRejysX5WjV3BReHNHUNtYM3quK7f5yaf7v3QhU/sGd6L2Qp5X2Xd1mWZVm8BvJ/shm0nXcWkIEAAAAASUVORK5CYII=',
		alt: '',
		draggable: false,
		'aria-hidden': 'true',
		style: { width: FOREST_ICON + 'px', height: FOREST_ICON + 'px', display: 'block', margin: '0 auto', pointerEvents: 'none' },
	}))
	const forestRail = h('div', {
		key: 'forest-rail',
		'data-forest-rail': '1',
		style: {
			position: 'absolute', right: ((railWidth - TREE_RAIL_WIDTH) / 2) + 'px', top: (FOREST_ICON + 5) + 'px',
			display: 'grid', gridTemplateColumns: 'repeat(' + TREE_RAIL_COLUMNS + ', ' + TREE_RAIL_SIZE + 'px)',
			justifyItems: 'center', gap: TREE_RAIL_GAP + 'px', pointerEvents: 'auto', zIndex: 2,
		},
	}, quickTrees.map((tree, index) => forestRailCell(tree, index, quickTrees.length, dotBase)))
	const forestRestRow = (tree) => h('button', {
		key: 'rest-' + tree.key,
		type: 'button',
		title: tree.title,
		onClick: () => switchTree(tree),
		style: {
			display: 'flex', alignItems: 'center', gap: '6px', width: '100%', padding: '3px 5px',
			border: 0, borderTop: '1px solid ' + C.line, background: 'transparent', color: C.text,
			textAlign: 'left', font: listPx + 'px/1.35 -apple-system,"Segoe UI","PingFang SC",sans-serif',
			cursor: 'pointer', pointerEvents: 'auto', overflow: 'hidden',
		},
	}, [
		forestDotOf(tree, 12),
		h('span', { key: 'name', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, tree.title),
	])
	const forestPanel = !forestOpen ? null : h('div', {
		key: 'forest-panel',
		ref: forestRef,
		'data-forest-panel': '1',
		'aria-label': '会话森林树根列表',
		onMouseEnter: keepForest,
		onMouseLeave: closeForestSoon,
		style: {
			position: 'fixed', right: (right + railWidth + 8 + Math.max(0, (TREE_RAIL_WIDTH - railWidth) / 2)) + 'px', top: (box.top + Z.pad) + 'px',
			width: '184px', maxHeight: Math.max(160, Math.min(440, window.innerHeight - box.top - 16)) + 'px',
			overflowY: 'auto', zIndex: 6, pointerEvents: 'auto',
			border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground,
			boxShadow: '0 4px 14px rgba(0,0,0,0.10)',
		},
	}, [
		h('div', {
			key: 'head',
			style: { padding: '4px 7px 3px', font: listPx + 'px/1.4 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
		}, forestAll ? '会话森林 · 双击收起全部' : '会话森林 · 双击展开全部'),
		restTrees.length === 0 ? h('div', {
			key: 'empty',
			style: { padding: '6px 8px 8px', font: listPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
		}, forestAll ? '没有其它树' : '常用树已显示在上方') : h('div', {
			key: 'rest-head',
			style: { padding: '3px 7px', borderTop: '1px solid ' + C.line, font: listPx + 'px/1.4 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
		}, (forestAll ? '全部' : '其余') + '（' + restTrees.length + '）'),
		restTrees.length === 0 ? null : h('div', { key: 'rest', style: { paddingBottom: '2px' } }, restTrees.map(forestRestRow)),
	])

	/** 分支列表行首：复用宿主「在新对话中分支」的分叉符号。 */
	const branchListIcon = (size = 14) => h('span', {
		key: 'branch-icon',
		'aria-hidden': 'true',
		style: { display: 'inline-flex', flex: '0 0 auto', width: size + 'px', height: size + 'px', color: C.muted },
	}, h('svg', {
		width: size, height: size, viewBox: '0 0 16 16', fill: 'none', strokeWidth: 1,
		style: { display: 'block' },
	}, [
		h('path', { key: 'up', d: 'M1.01503 8.0001L5.6964 8.0001C6.41913 8.0001 6.78049 8.0001 7.12115 7.91951C7.4232 7.84804 7.71233 7.73014 7.97821 7.57C8.27809 7.38939 8.5364 7.13669 9.05303 6.63129L11.3281 4.40564', stroke: 'currentColor' }),
		h('path', { key: 'down', d: 'M1.01221 7.9999L5.6964 7.9999C6.41913 7.9999 6.78049 7.9999 7.12115 8.08049C7.4232 8.15196 7.71233 8.26986 7.97821 8.43C8.27809 8.61061 8.5364 8.86331 9.05303 9.36871L11.3281 11.5944', stroke: 'currentColor' }),
		h('circle', { key: 'top', cx: 12.4502, cy: 3.3079, r: 1.56962, stroke: 'currentColor' }),
		h('circle', { key: 'bottom', cx: 12.4502, cy: 12.6921, r: 1.56962, stroke: 'currentColor' }),
	]))
	const foldCard = foldList === null ? null : (() => {
		const node = foldList.node
		const targets = node.synthetic === 'branches' ? (node.hiddenBranches || []) : (node.hiddenNodes || [])
		const openTarget = (one) => {
			setFoldList(null)
			setFoldPinned(false)
			// 分支摘要里的分支：只在 rail 里展开，不切会话、不跳到分支最后一个节点。
			// 跳过分支 / 省略段才是"打开这一项"。
			if (node.synthetic === 'branches') {
				setAllMode(null)
				setExpandedBranches((now) => new Set(now).add(one.key))
				setCollapsedBranches((now) => {
					const next = new Set(now)
					next.delete(one.key)
					return next
				})
				return
			}
			markVisited(one.key)
			if (one.entry === undefined) { api.open(one.session.id); return }
			setBrowse(true)
			setClickFocus(true)
			setBrowseKey(one.key)
			setBrowseSession(one.session.id)
			if (one.session.id !== current) browsePending.current = one.session.id
			setScrollRow(0)
			api.jump(jumpTarget(one, current), one.entry.turn, one.entry.seq)
		}
		const item = (one, index) => {
			const entry = one.entry
			// 列表只留「图标 + 名称 / 摘要」；L1 / L2 / 压缩 / 话题这些状态牌
			// 在导轨形状和详情卡里已经表达过，列表里再塞一遍只会挤掉摘要。
			// 分支列表显示会话名（也就是分支摘要）；省略段仍显示「#编号 + 轮摘要」。
			// 图标走和导轨同一个 lookOf / dotStyle，所以展开前后形状、颜色、线型一致。
			const text = node.synthetic === 'branches'
				? branchTitleOf(one, tuned.summarySource)
				: (entry === undefined ? (one.session.title || one.session.id) : foldItemText(entry, one.no, tuned.summarySource))
			const openOne = () => openTarget(one)
			// 分支行只表示"这里能展开一条分叉"，不再画成某个节点的形状（那会被误读成轮次）。
			// 省略段仍画它对应的轮次图标。
			let icon
			if (node.synthetic === 'branches') icon = branchListIcon(14)
			else {
				const size = dotSizeOf(compressionStateOf(one), dotBase)
				const look = lookOf(one, spanAt(size), focusKey === undefined ? undefined : one.key === focusKey)
				icon = foldItemIcon(one, look, size, (1.5 * size) / dotBase, iconSizeFor(look.iconState), hotspot !== null && hotspot === one.key)
			}
			return h('button', {
				key: 'f' + index, type: 'button',
				style: { display: 'flex', alignItems: 'center', gap: '6px', width: '100%', padding: '4px 6px', border: 0, borderTop: index === 0 ? 0 : '1px solid ' + C.line, background: 'transparent', color: C.text, textAlign: 'left', font: listPx + 'px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', cursor: 'pointer', overflow: 'hidden' },
				onClick: openOne,
				title: text + (node.synthetic === 'branches' ? '（单击在 rail 中展开）' : '（单击打开）'),
			}, [icon, h('span', { key: 'text', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, text)])
		}
		// fixed 坐标：列表锚在标记旁边，而不是跟着 shell 的局部原点跑到左上角。
		// 列表贴着标记打开：横向用 foldAnchor 锚在标记边缘，纵向只下移几像素。
		// 不能再用 `right + railWidth + 8` —— 那会把列表甩到整条导轨左边，
		// 标记在第 0 列时要横穿整棵树，路上每压到一个节点都可能把列表换掉。
		const anchorTop = (Number.isFinite(box.top) ? box.top : 0) + treeTop + foldList.y + 4
		const popTop = Math.max(8, Math.min(window.innerHeight - 190, anchorTop))
		const maxHeight = Math.max(120, Math.min(420, window.innerHeight - popTop - 8))
		return h('div', {
			'data-fold-pinned': '1',
			'aria-label': '摘要列表',
			title: '单击打开这一项',
			style: { position: 'fixed', left: 'auto', right: foldAnchor(right, railWidth, foldList.x, dotSize / 2) + 'px', top: popTop + 'px', width: '280px', maxHeight: maxHeight + 'px', overflowY: 'auto', zIndex: 5, pointerEvents: 'auto', border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground, boxShadow: 'none' },
			onClick: (event) => event.stopPropagation(),
			// 进入列表 = 停在这个提示上，节点那边的切换表也要撤。
			onMouseEnter: () => { keepFold(); clearTimeout(restTimer.current) },
			onMouseLeave: closeFoldSoon,
		}, targets.map(item))
	})()
	const foldBackdrop = foldList === null || canHover ? null : h('div', {
		style: { position: 'fixed', inset: 0, zIndex: 2, pointerEvents: 'auto' },
		onClick: () => { setFoldList(null); setFoldPinned(false) },
	})
	const localPanel = local === null ? null : h(LocalPanel, {
		api,
		cards: panelCards,
		activeKey: local.key,
		title: local.session.title,
		onJump: (card) => { setLocal(null); api.jump(card.sessionId, card.turn, card.seq) },
		onClose: () => setLocal(null),
	})
	const back = browse
		? h('button', {
			type: 'button', 'aria-label': '回到整棵树最新一轮',
			onClick: exitBrowse,
			style: { position: 'absolute', right: 0, bottom: 0, width: '18px', height: '18px', padding: 0, borderRadius: '50%', border: `1px solid ${C.line}`, background: C.card, color: C.text, font: '11px/16px -apple-system,"Segoe UI",sans-serif', cursor: 'pointer', pointerEvents: 'auto', zIndex: 2 },
		}, '︾')
		: null
	// 分隔线：带子的左缘，一条细线，按住左右拖。松手把宽度写进设置（railBand）。
	// 平时就画一根淡线（不然找不到 —— 用户 找了半天）；压上去变实，拖的时候变强调色。
	// ⚠️ zIndex 要压在树内容（1~3）上面：树宽到带子左缘时，树那一层 pointerEvents:auto 会把它整个盖住；
	//    但要压在详情卡 / 编号 tip（5）下面，否则提示会被这条线切掉。
	const handleLine = (color, alpha) => `linear-gradient(to right, transparent 3px, ${color} 3px, ${color} 4px, transparent 4px)`
	const handle = band <= 0 && bandDrag === null ? null : h('div', {
		key: 'band-handle',
		title: `会话森林占位 ${Math.round(band)}px，拖动调整`,
		style: Object.assign({
			position: 'fixed', top: `${box.top}px`, height: `${box.height}px`, left: `${box.right - band - 3}px`, width: '7px',
			zIndex: 4, cursor: 'col-resize', pointerEvents: 'auto',
			background: handleLine(bandDrag !== null ? C.accent : C.line), opacity: bandDrag !== null ? 1 : 0.45,
			transition: 'opacity .12s ease',
		}, TAPPABLE),
		onPointerEnter: (event) => { event.currentTarget.style.opacity = '1' },
		onPointerLeave: (event) => { if (bandDrag === null) event.currentTarget.style.opacity = '0.45' },
		onPointerDown: (event) => {
			event.preventDefault()
			const right = box.right
			const width = box.width
			const move = (ev) => setBandDrag(bandWidth(right - ev.clientX, width))
			const up = (ev) => {
				document.removeEventListener('pointermove', move)
				document.removeEventListener('pointerup', up)
				const final = Math.round(bandWidth(right - ev.clientX, width))
				setBandDrag(final)
				setBandPending(final)
				if (api.settings && typeof api.settings.set === 'function') {
					Promise.resolve(api.settings.set('railBand', final)).catch((error) => warn('占位宽度没存进设置', error))
				}
			}
			document.addEventListener('pointermove', move)
			document.addEventListener('pointerup', up)
		},
	})
	const shell = h(
		'div',
		{
			// 这个记号只有一个用处：`isCovered` 打探针时认出"压在上面的是我自己"，
			// 否则导轨一压到探针上就会把自己判成被遮挡，然后来回闪。
			// ⚠️ 这个 ref **一定要挂上**。触摸设备上「戳到导轨外面去才关卡片」那条靠它认边界，
			//    ref 为 null 时那个判断整条落空，等于戳哪儿都算外面 —— 卡片上的 ＋ 永远按不出结果。
			ref: shellRef,
			[RAIL_MARK]: '1',
			style: { position: 'fixed', top: `${top}px`, height: `${height}px`, right: `${right}px`, width: `${railWidth}px`, zIndex: 40, pointerEvents: 'none' },
			onMouseLeave: release,
		},
		foldBackdrop,
		foldCard,
		localPanel,
		forestPanel,
		forestRail,
		forestButton,
		// 会话跑着时撤回记录读不了（见 src/host/rewind.js），树先按上一次读到的画，
		// 跑完自动重拉更正（hooks.js 的 rewindRetryDelay）。以前这里挂一个 ⏳ 提示，已去掉。
		h(
			'div',
			{
				// ⚠️ `overflow` 只在**被裁短**时开。常开会把"最左那列的字框往空当里借一点"（clipLeft < 0
				// 那条，见 rowSlots 的 lo）一起切掉；被裁短时 clipLeft 恒为 0，那会儿本来就不借，
				// 裁掉的正好是落在负坐标的列 —— 保证多出来的树不会画到聊天正文上。
				style: { position: 'absolute', right: 0, top: `${treeTop}px`, width: `${railWidth}px`, height: `${treeHeight}px`, pointerEvents: 'auto', overflow: capped ? 'hidden' : 'visible' },
				// hover intent：整条导轨只有这一个 mousemove 在做命中。
				//   · 还没开卡片 → 碰到点就立刻开（要跟手）
				//   · 已经开着  → 每次移动都把计时器清掉；只有**停住** restMs 才换目标
				// 所以从点走到卡片上的 ＋ 全程不会被抢：只要手还在动，谁都抢不走。
				onMouseMove: (event) => {
					// ⚠️ 触摸设备上这个 handler 必须整个歇着。iOS 为了兼容老页面，会在每次
					//    点击**之前合成一个 mousemove**；它会当场把卡片开在被戳的那个点上，
					//    紧接着的 click 一看"卡片已经停在我身上"就直接跳走了 ——
					//    两下点的规矩当场作废，等于什么都没改。
					if (!canHover) return
					// 指针在 n / 省略段标识上时，交给同一套折叠列表 hover intent；
					// 不许底下的节点详情 tip 同时起来抢热座。
					const target = event.target
					if (target && typeof target.closest === 'function' && (target.closest('[data-fold-tip]') !== null || target.closest('[data-action-tip]') !== null)) return
					// 固定住的折叠列表是热座：别的 tip 都不许起来。
					if (foldPinned) return
					// 指针离开说明热区，这个说明 tip 就收；它不参与详情卡的悬停计时。
					if (actionTip !== null) closeAction()
					// 卡片锁住时谁都别想换点，但计时器还是要按住（不然它自己会关）
					if (locked.current) return hold()
					const rect = event.currentTarget.getBoundingClientRect()
					const at = nodeAt(seats, event.clientX - rect.left, event.clientY - rect.top, hitW, rowH)
					hold()   // 连"换目标"的表一起撤（见上面 hold 的注释）
					// 热座：省略段列表开着时，路过的节点不许立刻抢走它。
					// 指针停在节点上 restMs 才换；一路走到列表里就由列表的 onMouseEnter 接管。
					if (foldList !== null && at === undefined) return
					const want = foldList !== null ? 'rest' : hoverNext(hover === null ? null : hover.node, at)
					if (want === 'keep') return
					// ⚠️ x 也要记：详情卡锚在**这个点**上，不是锚在整条导轨的左缘（见 cardAnchor）
					const seat = (node) => {
						closeAction()
						setFoldList(null)
						setFoldPinned(false)
						setHover({ node, x: xOf(node.column), y: yOf(rowOfNode(node)) })
					}
					if (want === 'now') seat(at)
					else restTimer.current = setTimeout(() => seat(at), tipDelay)
				},
			},
			parts,
			h(Detail, {
				tipBackground,
				summarySource: tuned.summarySource,
				node: hover ? hover.node : null,
				y: hover ? hover.y : 0,
				detachable: hover !== null && hover.node.canDetach === true,
				targets,
				// 合并：只要知道是哪两棵树就够了，不用指定接到哪个节点。
				// `group` 记在**被合并那棵树的树根会话**上，host 会顺带把指着它的人一起改指过来。
				onMerge: (target) => reshape(target.joined ? shapeOps.unmerge(target.root) : shapeOps.merge(target.root, here)),
				// 接回去：撤销一次分离。剪点本身就是被剪的那个节点，原样发回去即可。
				onJoin: (node) => reshape(shapeOps.heal(node.key)),
				onDetach: (node) => {
					const at = cutPointOf(node)
					if (at !== undefined) reshape(shapeOps.cut(at.key))
				},
				// 删除 = 归档整条支线（tree.js 的 deletePlan）。宿主没有归档服务就不给按钮。
				canDelete: api.canArchive === true,
				// 名单里有正在看的这条时**先切走**：宿主的当前会话一归档主视图就空了（escapeFrom 挑去处）。
				// 然后一条条归档（失败只告警），最后清掉悬停、催一次重拉。树上消失靠的是归档集
				// （archivedSessionIds）跟着宿主变，不用自己回显。
				onDelete: async (node, plan) => {
					if (!plan || plan.blocked !== undefined || !Array.isArray(plan.sessions)) return undefined
					if (plan.sessions.includes(current)) {
						const to = escapeFrom(node, plan, (listState.ids || []).filter((id) => !archived.has(id)))
						if (to !== undefined) await api.open(to)
					}
					await api.archive(plan.sessions, { stopActivity: plan.running === true })
					clearTimeout(closeTimer.current)
					setHover(null)
					setNonce((value) => value + 1)
					return undefined
				},
				// 卡片贴着那个点放，不贴整棵树的左边 —— 岔路一多，主干那列的卡片会被甩出去老远
				anchor: hover ? cardAnchor(railWidth, hover.x, dotSize / 2) : railWidth + CARD_GAP,
				railWidth, labels, hold, release, onLock, onDismiss: dismiss,
				favorites, favIcons, favColors, favoriteDefault, favoriteIconPx: dotSize, favoriteChars: readRecentChars('favoriteChar').slice(0, 5), favoriteImage: tuned.favoriteImage || '',
				treeIcons, autoRootIcon: autoRootOn,
				// 树图标独立于收藏：取消标记后仍保留，所以写的是 treeIcons 而不是 favIcons。
				onTreeIcon: (key, value) => { writeTreeIcon(key, value); setTick((value2) => value2 + 1) },
				// 卡片上那颗 ☆ 用**这个点自己的**颜色，不是全局那个黄 ——
				// 不然改完颜色，树上变了、卡片上没变，看着像没生效。
				starInk: starSkin(false, undefined, hover === null ? undefined : (favColors[hover.node.key] || (hover.node.root === true ? TREE_ROOT_FAVORITE : undefined)), theme).ink,
				// 色板里「恢复默认」那一格画的就是它 —— 不给的话那一格是个看不出颜色的空圈
				defaultInk: starSkin(false, undefined, undefined, theme).ink,
				onRename: (key, value) => { writeLabel(key, value); setTick((value2) => value2 + 1) },
				onFavorite: (key, on, style) => {
					writeFavorite(key, on)
					if (on) writeFavIcon(key, style || '')
					setFlash({ key, on })
					setTick((value2) => value2 + 1)
				},
				onFavIcon: (key, want) => {
					writeFavIcon(key, want)
					setTick((value2) => value2 + 1)
				},
				onFavColor: (key, want) => {
					writeFavColor(key, want)
					setTick((value2) => value2 + 1)
				},
				onFork: (node) => {
					const action = branchAction(node)
					if (action === 'none') return undefined
					// 按钮那边已经灰掉了，这里再挡一次：键盘、脚本、以后加的别的入口都走这条路
					if (forkBlockedWhy(node) !== '') return undefined
					// 站在拆出去的树上、点的又是**前缀**上的节点（它仍属旧会话）：新会话按血缘会
					// 掉回旧树，得认领到这棵（issue #4，见 graph.js 的【认领】）。
					// 点的是子树里的节点就不用：它的父亲本来就在这棵树里。
					const claim = !isRootKey(graph.owner) && node.tree !== graph.owner ? shapeOps.adopt : undefined
					if (action === 'fresh') {
						// 新对话没有血缘，得登记进当前这棵树（merge）；站在拆出去的树上还要认领（adopt）
						return api.fresh(workspaceOf(workspaceState, node.session.id), node.session.cwd, (id) => {
							const patch = Object.assign({}, here ? shapeOps.merge(id, here) : {}, claim ? claim(id, graph.owner) : {})
							return patch.session === undefined ? undefined : reshape(patch)
						})
					}
					// ⚠️ 切点传这一轮的 turn/end，不是 turn/start（forkCutSeq 的说明）：0.2 宿主按精确切点抄，
					//    传 turn/start 新分支就只剩一个空壳轮，模型从上一轮接着记。
					return api.fork(node.session.id, forkCutSeq(node.entry), claim ? (id) => reshape(claim(id, graph.owner)) : undefined)
				},
			}),
		),
		back,
		handle,
	)
	return typeof document === 'undefined' ? null : portal(h('div', { key: 'dsh-session-forest-root' }, shell), document.body)
}
