/**
 * 离线测试的出口。
 *
 * 浏览器半是个 `__ModuleLoader__` bundle，node 里没法直接 import，所以测试是这么干的：
 * 塞一个假的 loader 和假的 react 骗 factory 跑完，再从 `exports.__pure` 把函数拿出来
 * （见 test-kit.mjs）—— **测的是真代码，不是复制品**。
 *
 * 【加了新纯函数怎么办】往这张表里加一行。不加也能跑，只是测不到；
 * 而测不到的代码，改坏了没有任何一条断言会响。
 *
 * 【组件也在这张表里】Detail / SettingsCard / Rail 这些画界面的也挂出去了 —— 测试用
 * tests/kit/react-lite.mjs 那份极简 react 把它们真的挂起来、派事件、看结果
 * （test-kit.mjs 的 `mount`）。所以"碰 react"不再是进不了这张表的理由；
 * 真进不来的只剩直接 fetch 的那几处（net.js 会在 node 里没有 fetch 时抛）。
 */
import { BAND, BRANCH, C, DOT, ICON, LANE, ROW, ROWS, SETTINGS_NS, WHEEL, Z, scaleZ } from './const.js'
import {
	branchAction,
	blockedWhy,
	breaksTopic,
	compressionStateOf,
	conversationOf,
	currentOf,
	currentFromSelection,
	cutPointOf,
	deletePlan,
	deleteBlockedWhy,
	escapeFrom,
	cutSet,
	forkBlockedWhy,
	forkCutSeq,
	isBranchHead,
	indexOf,
	isFocusedNode,
	isRootKey,
	jumpTarget,
	keyOf,
	mergeTargets,
	shapeOps,
	treeOf,
	treeOfSession,
	visibleTree,
	withStatus,
	workspaceOf,
	workspacePathOf,
	ROOT_KEY,
	rootKeyOf,
	treeKeyOf,
} from './tree.js'
import { branchSpanOf, buildGraph, forestTrees, orderForestQuick } from './graph.js'
import { OPEN_KEY, foldHeads, foldRows, nextOpen, readOpenTrees, writeOpenTrees } from './fold.js'
import { FOLD_ATTR, FOLD_BUTTON, applyFold, clearFold, foldReport, sessionIdOf, unitOf } from './sidebar.js'
import { FADE, anchorNode, elide, fisheye, layersAway, stepsAway } from './elide.js'
import { indexView, rowCapacity, windowPlan, windowView } from './window.js'
import {
	CUSTOM,
	ICON_EDGE,
	PICTURE,
	PALETTE,
	LINES,
	SHAPE_FIELDS,
	INK_FIELDS,
	LINE_FIELDS,
	compressionShapeOf,
	specialShapeOf,
	subagentShapeOf,
	SUBAGENT_GLYPH,
	inkFor,
	lineOf,
	isLine,
	ROLES,
	paletteOf,
	SHAPES,
	THEME,
	dashedOf,
	dotSizeOf,
	dotStyle,
	fade,
	inkOf,
	paint,
	FILL_ALPHA,
	readable,
	onAccent,
	polyPoints,
	polyProps,
	roleOf,
	shapeBox,
	shapeOf,
	shapeSpec,
	preview,
	drawnWidth,
	shapeHeight,
	glyphGrow,
	glyphFont,
	GLYPH_PAD_X,
	GLYPH_PAD_Y,
	GLYPH_BOX,
	GLYPH_BOX2,
	ROOT_FONT_SCALE,
	ROOT_LABEL_FONT,
	ROOT_LINE_HEIGHT,
	rootBadgeHit,
	ROOT_PAD_Y,
	rootBadgeOf,
	stackedFontOf,
	GLYPH_LINE_MAX,
	TWO_LINE,
	GLYPH_RADIUS,
	emWidth,
	glyphEm,
	glyphBoxStyle,
	glyphIconStyle,
	isIconGlyph,
	GLYPH_STORE_MAX,
	GLYPH_MIN_SCALE,
	GLYPH_FIT_EM,
	glyphFit,
	glyphSpanFor,
	spanOf,
	RARE_SHAPES,
	PICK_SHAPES,
	GLYPH_SPAN,
	STAR,
	STAR_COLOR,
	FOLD2,
	foldLineProps,
	BACKDROP,
	CONTRAST_MIN,
	relLuminance,
	contrastRatio,
	hexToHsl,
	hslToHex,
	fitContrast,
	crossPoly,
	favShape,
	growOf,
	polyArea,
	regularPoly,
	starPoly,
	starSkin,
} from './shapes.js'
import { CARD_GAP, MIN_RUN, bandWidth, boxShift, branchBus, branchTop, cardAnchor, edgeOrder, fitBand, foldAnchor, glyphShift, hoverNext, nodeAt, railLayout, railRight, railRoom, reachFor, rowSlots, segments, shrinkToLane, trimRuns } from './geometry.js'
import { ACTIVE_TURN_POLL_MS, CHAT_BOX_POLL_MS, frameCoalescer, viewportKeyOf, subscribePin, PIN_SETTLE_MS, PIN_SLACK, RAIL_MARK, READ_ANIM, READ_FADE_MS, READ_HOLD_MS, READ_MELT_MS, STAR_ANIM, installBand, STAR_ANIM_MS, contentRightOf, hideNativeRail, isCovered, isRewindPending, listStamp, nativeRailCssOf, otherViewShown, nextReadBoundary, nudgePin, pickActiveTurn, pinActiveTurn, pinnedTurn, readAnimation, readPhase, rewindRetryDelay, runningCount, settleDelay, settlePin, starAnimation, tagOutlines, unpinActiveTurn, watchViewport, OUTLINES_CACHE_LIMIT, cachedOutlines, cachedOutlinesCwds, rememberOutlines, clearOutlinesCache, backfillRecentWorkspaces } from './hooks.js'
import { isColor, nextFavColors, nextFavIcons, nextFavorites, nextRecentChars, nextRecentTrees, nextRecentWorkspaces, nextTreeIcons, readFavColors, readFavIcons, readFavorites, readLabels, readRecentChars, readRecentTrees, readRecentWorkspaces, readTreeIcons, readTreeSessions, recentCharsKey, rememberChar, RECENT_CHARS_KEY, RECENT_CHARS_MAX, TREE_RECENTS_KEY, TREE_RECENTS_MAX, TREEICONS_KEY, TREE_SESSIONS_KEY, WORKSPACE_RECENTS_KEY, writeFavColor, writeFavIcon, writeFavorite, writeLabel, writeRecentTree, writeRecentWorkspace, writeTreeIcon, writeTreeSession } from './labels.js'
import { CARD_MARK, Detail, FAV_COLORS, FAV_DROP, FAV_SHAPES, FavIconRow, GAP, HexField, LEAVE_MS, MergeList, NameField, PICK, TreeIconField, clampGlyph, favSwatch, isComposingKey, isDirty, keepsCard, shouldRefocus } from './ui-detail.js'
import { SettingsCard } from './ui-settings.js'
import { CARD_FONT_MAX, CARD_FONT_MIN, CARD_TEXT_MAX, LocalPanel, SidebarLocalView, cardHeaderText, fitCardText, sortPanelCards } from './local-panel.js'
import { panelFocus, panelHover, panelHoverLabel, panelState, publishPanelFocus, publishPanelHover, publishPanelState, subscribePanel, subscribePanelFocus, subscribePanelHover } from './panel-bridge.js'
import { Rail, branchTitleOf, firstGlyphOf, foldItemIcon, foldItemText, countsForLane, forestCellIcon, forestCardsOf, forestCacheStats, forestKeyOf, mainTitleOfTree, resetForestCache, sessionFieldsOf, statusOfTree, titleOfTree, rootBadgeStyleOf, rootBadgeTopOf, rootLookGlyphOf, rootNodeGlyphOf, railTopOf, rootIconOf, rootLetUpOf } from './rail.js'
import { GLUE_WORDS, LABEL_BREAK, NOUN_SKIP_WORDS, ROOT_VERBS, cleanTitleOf, graphemesOf, rootLabelOf, rootLabelsOf } from './autolabel.js'
import { SUMMARY_SOURCE_DEFAULT, SUMMARY_SOURCE_HDL, turnSummaryOf } from './summary.js'
import { BANDS, BRANCH_COLUMNS, WHEEL_STEPS, TIP, TIP_DELAY_STEPS, TIP_OPACITY_STEPS, TIP_FONT_STEPS, tipFontOf, listFontOf, tipFontText, DOT_STEPS, FAVORITE_CSS_BY_TYPE, FIELDS, ICON_OVERRIDES, ICON_STEPS, INK_ROWS, LANE_STEPS, ROW_COUNTS, ROW_STEPS, SETTING_SECTIONS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, bandText, branchMarkText, dotPxOf, favoriteCssCandidates, favoriteStyleOf, hexOf, iconSizeOf, iconSizeText, isCharValue, isHex, isImageValue, laneSpacingOf, lanePitchOf, rowSpacingOf, rowPitchOf, rowText, rowsText, settingsStore, shapeLayersOf, summaryFontOf, themeFrom, tipBackgroundOf, tipDelayOf, tipOpacityOf, topicBoundaryOn, visibleRows } from './settings-model.js'
import { isDark } from './theme.js'
import { JUMP_RESERVE, measureJumpReserve, withBottomReserve } from './rail-bottom.js'
import { NO_ZOOM, TAPPABLE, hasHover, overRail, tapNext } from './pointer.js'

export const __pure = {
	// 选树、归组、节点上能做什么
	visibleTree, conversationOf, treeOf, treeOfSession, indexOf, keyOf, ROOT_KEY, rootKeyOf, treeKeyOf, isRootKey, shapeOps,
	// 两代宿主的会话列表差异：当前会话在哪、跑完未读在哪
	currentOf, withStatus,
	cutPointOf, cutSet, branchAction, forkBlockedWhy, forkCutSeq, isBranchHead, mergeTargets, blockedWhy, jumpTarget, isFocusedNode, breaksTopic, compressionStateOf, workspaceOf,
	// 删除 = 归档整条支线：删哪些、为什么删不了、删之前先切到哪
	deletePlan, deleteBlockedWhy, escapeFrom,
	// 图
	buildGraph, branchSpanOf, forestTrees, orderForestQuick, elide, fisheye, FADE, anchorNode,
	// 纵向行窗口：固定行高后算容量、焦点窗口和窗口内滚动
	rowCapacity, windowPlan, windowView, indexView,
	// 导轨下缘给「回到底部」按钮让出的高度
	JUMP_RESERVE, measureJumpReserve, withBottomReserve,
	// 左侧会话列表怎么折：算座位的纯函数，以及往宿主行上贴记号的那半（测试用假 DOM 喂它）
	foldHeads, foldRows, nextOpen, readOpenTrees, writeOpenTrees, OPEN_KEY,
	applyFold, clearFold, foldReport, sessionIdOf, unitOf, FOLD_ATTR, FOLD_BUTTON,
	// 画
	dotStyle, inkOf, inkFor, lineOf, fade, shapeSpec, preview, shapeOf, shapeBox, drawnWidth, shapeHeight, polyPoints, polyProps, roleOf, dashedOf, dotSizeOf, compressionShapeOf, specialShapeOf, subagentShapeOf, SUBAGENT_GLYPH, SHAPE_FIELDS, INK_FIELDS, LINE_FIELDS, LINES, isLine,
	// 形状怎么算出来的：面积、按面积配齐的放大倍数、正 n 边形、十字
	polyArea, growOf, regularPoly, crossPoly,
	SHAPES, THEME, ROLES, CUSTOM, PICTURE, ICON_EDGE,
	// 自定义字：上限、占几倍宽、该用多大字号
	GLYPH_STORE_MAX, GLYPH_MIN_SCALE, GLYPH_FIT_EM, glyphFit, glyphSpanFor, glyphIconStyle, isIconGlyph, spanOf, RARE_SHAPES, PICK_SHAPES, GLYPH_SPAN, GLYPH_PAD_X, GLYPH_PAD_Y, GLYPH_BOX, GLYPH_RADIUS, glyphGrow, glyphFont, emWidth, glyphEm, glyphBoxStyle,
	// 收藏：五角星的形状、配色、以及点下去那一下的动画
	STAR, STAR_COLOR, starPoly, starSkin, starAnimation, STAR_ANIM, STAR_ANIM_MS, favShape,
	// 形状：大方形 / 菱形 / 折两角，以及折痕画法
	FOLD2, foldLineProps,
	// 一个色值，按底色自己调明度 —— 明暗两边不再各写一版
	BACKDROP, CONTRAST_MIN, FILL_ALPHA, readable, onAccent, paint, relLuminance, contrastRatio, hexToHsl, hslToHex, fitContrast,
	// 节点上的用户标注（改名 / 收藏）
	readLabels, writeLabel, readFavorites, writeFavorite, nextFavorites,
	readFavIcons, writeFavIcon, nextFavIcons,
	readFavColors, writeFavColor, nextFavColors, isColor,
	// Unicode 覆盖的最近记录：新的在前、去重、最多 15 个
	nextRecentChars, readRecentChars, recentCharsKey, rememberChar, RECENT_CHARS_KEY, RECENT_CHARS_MAX,
	// 树级标注：树图标 / 最近树 / 每树最后会话
	readTreeIcons, writeTreeIcon, nextTreeIcons, TREEICONS_KEY,
	readRecentTrees, writeRecentTree, nextRecentTrees, TREE_RECENTS_KEY, TREE_RECENTS_MAX,
	// 最近访问工作区：设置卡补全范围和 LRU 共用 15 个
	WORKSPACE_RECENTS_KEY, nextRecentWorkspaces, readRecentWorkspaces, writeRecentWorkspace,
	// 大纲缓存：LRU 顺序与命中；设置卡的最近工作区补全
	cachedOutlinesCwds, backfillRecentWorkspaces,
	readTreeSessions, writeTreeSession, TREE_SESSIONS_KEY,
	// 详情卡里能离线测的那两件事：改没改过、这一下是不是输入法在拼字
	isDirty, isComposingKey, keepsCard, clampGlyph,
	// 焦点被宿主抢走时抢不抢回来
	shouldRefocus, LEAVE_MS, CARD_MARK, FAV_COLORS, FAV_SHAPES, FAV_DROP, PICK, GAP, favSwatch,
	// 配色与明暗
	PALETTE, paletteOf, themeFrom, isDark, isHex, hexOf,
	// 几何
	reachFor, segments, branchBus, branchTop, edgeOrder, nodeAt, hoverNext, railLayout, railRight, railRoom, fitBand, shrinkToLane, trimRuns, MIN_RUN, cardAnchor, foldAnchor, CARD_GAP, rowSlots, boxShift, glyphShift,
	// 版式上的共处：正文栏右缘在哪、聊天是不是被别的插件盖住了、容器里挂的是不是别的页签
	contentRightOf, isCovered, otherViewShown, RAIL_MARK,
	// 宿主自带轮次导轨的样式识别与隐藏（0.3 起样式标签改挂 data-path）
	nativeRailCssOf, hideNativeRail,
	// 指针：能不能悬停、手指戳一下算什么、WebKit 上必须补的那几条样式
	tapNext, hasHover, overRail, watchViewport, TAPPABLE, NO_ZOOM,
	// 撤回的重拉节奏；会话列表的指纹（0.2 宿主上 updatedAt 不跟回答走，得把 running 算进去）；跑完之后的补拉
	isRewindPending, rewindRetryDelay, listStamp, runningCount, settleDelay, tagOutlines,
	// 工作区大纲缓存：切回来先画上次的，再后台重拉
	OUTLINES_CACHE_LIMIT, cachedOutlines, rememberOutlines, clearOutlinesCache,
	// 现在看到的是第几轮：按位置挑，以及点击之后的钉住
	pickActiveTurn, pinActiveTurn, unpinActiveTurn, pinnedTurn, settlePin, nudgePin, PIN_SLACK, PIN_SETTLE_MS,
	// 当前会话：宿主主视图选择优先，列表推断兜底；列表滞后时从工作区成员表拿 cwd
	currentFromSelection, workspacePathOf,
	// 滚动的热路径：视口指纹（同样内容不许再 setState）、兜底轮询间隔
	viewportKeyOf, ACTIVE_TURN_POLL_MS, CHAT_BOX_POLL_MS, frameCoalescer, subscribePin, pinActiveTurn, unpinActiveTurn,
	// 森林层的树卡片：按输入指纹缓存，指纹一样就返回同一个对象引用
	forestCardsOf, forestKeyOf, forestCacheStats, resetForestCache, sessionFieldsOf, mainTitleOfTree, titleOfTree, statusOfTree,
	// 未读节点读过之后的三段式节奏
	readPhase, readAnimation, nextReadBoundary, READ_ANIM, READ_HOLD_MS, READ_FADE_MS, READ_MELT_MS,
	// 设置（SETTINGS_NS 同时是 0.2 宿主眼里的 entry id，测试要核它）
	SETTINGS_NS, settingsStore, scaleZ, DOT_STEPS, LANE_STEPS, ICON_STEPS, ICON_OVERRIDES, dotPxOf, laneSpacingOf, lanePitchOf, iconSizeOf, iconSizeText, FIELDS, SETTING_SECTIONS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, FAVORITE_CSS_BY_TYPE, favoriteCssCandidates, favoriteStyleOf, INK_ROWS, shapeLayersOf, isCharValue, isImageValue, branchMarkText, summaryFontOf, topicBoundaryOn, Z, C,
	ROW, ROWS, DOT, LANE, ICON, BRANCH, BRANCH_COLUMNS, WHEEL, WHEEL_STEPS, TIP, TIP_DELAY_STEPS, TIP_OPACITY_STEPS, TIP_FONT_STEPS, tipFontOf, listFontOf, tipFontText, ROW_STEPS, ROW_COUNTS, rowText, rowsText, rowSpacingOf, rowPitchOf, visibleRows, tipDelayOf, tipOpacityOf, tipBackgroundOf,
	// 给树留的带子：档位、读数、实际宽度的夹法、往宿主 DOM 上垫 padding 的那段样式
	BAND, BANDS, bandText, bandWidth, installBand,
	stepsAway, layersAway,
	// 组件：离线测试用 react-lite 挂起来测交互（tests/test-card.mjs 是例子）
	Detail, NameField, FavIconRow, TreeIconField, HexField, MergeList, SettingsCard, LocalPanel, SidebarLocalView, Rail, branchTitleOf, foldItemText, foldItemIcon,
	// 根节点图标：四字两行选词 / 按树去重 / 单树手填 / 全局图标的优先级；以及根部向上让位
	TWO_LINE, GLYPH_BOX2, GLYPH_LINE_MAX, ROOT_FONT_SCALE, ROOT_LABEL_FONT, ROOT_LINE_HEIGHT, ROOT_PAD_Y, rootBadgeHit, rootBadgeOf, stackedFontOf,
	firstGlyphOf, countsForLane, rootBadgeStyleOf, rootBadgeTopOf, rootLookGlyphOf, rootNodeGlyphOf, rootIconOf, rootLabelOf, rootLabelsOf, cleanTitleOf, graphemesOf, forestCellIcon,
	ROOT_VERBS, NOUN_SKIP_WORDS, GLUE_WORDS, LABEL_BREAK, rootLetUpOf, railTopOf,
	SUMMARY_SOURCE_DEFAULT, SUMMARY_SOURCE_HDL, turnSummaryOf,
	CARD_TEXT_MAX, CARD_FONT_MAX, CARD_FONT_MIN, fitCardText, cardHeaderText, sortPanelCards,
	panelState, publishPanelState, subscribePanel,
	panelHover, panelHoverLabel, publishPanelHover, subscribePanelHover,
	panelFocus, publishPanelFocus, subscribePanelFocus,
}
