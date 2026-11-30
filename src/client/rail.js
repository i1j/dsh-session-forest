/**
 * 树本体：把 graph + window 的结果画成一条贴着聊天区右缘的导轨。
 */
import { h, portal, react } from './runtime.js'
import { BAND, C, Z } from './const.js'
import { warn } from './net.js'
import { readFavColors, readFavIcons, readFavorites, readLabels, readRecentChars, writeFavColor, writeFavIcon, writeFavorite, writeLabel } from './labels.js'
import { branchAction, breaksTopic, compressionStateOf, conversationOf, currentOf, cutPointOf, cutSet, escapeFrom, forkBlockedWhy, forkCutSeq, indexOf, isFocusedNode, isRootKey, jumpTarget, keyOf, mergeTargets, shapeOps, treeOf, treeOfSession, visibleTree, withStatus, workspaceOf } from './tree.js'
import { branchSpanOf, buildGraph } from './graph.js'
import { installDiagnostics } from './diagnose.js'
import { anchorNode } from './elide.js'
import { rowCapacity, windowView } from './window.js'
import { GLYPH_RADIUS, compressionShapeOf, dotInside, dotSizeOf, dotStyle, drawnWidth, fade, favShape, glyphSpanFor, inkFor, lineOf, shapeHeight, specialShapeOf, starSkin } from './shapes.js'
import { CARD_GAP, bandWidth, branchBus, branchTop, cardAnchor, edgeOrder, fitBand, foldAnchor, glyphShift, hoverNext, nodeAt, railLayout, railRight, railRoom, reachFor, rowSlots, segments, shrinkToLane, trimRuns } from './geometry.js'
import { indexView } from './window.js'
import { RAIL_MARK, STAR_ANIM_MS, hideNativeRail, installStarAnimation, nextReadBoundary, readAnimation, readPhase, starAnimation, unpinActiveTurn, useActiveTurn, useChatBox, useObservable, useOutlines } from './hooks.js'
import { useColorScheme } from './theme.js'
import { foldReport, useSidebarFold } from './sidebar.js'
import { TAPPABLE, overRail, tapNext, useHover } from './pointer.js'
import { branchMarkText, dotPxOf, iconSizeOf, laneSpacingOf, rowPitchOf, rowSpacingOf, summaryFontOf, themeFrom, tipBackgroundOf, tipDelayOf, topicBoundaryOn, visibleRows } from './settings-model.js'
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

/** 树本体。 */
export function Rail(props) {
	const api = (props && props.api) || {}
	const rawList = useObservable(api.list)
	// 0.2 宿主把"在跑 / 跑完未读"挪到了一张单独的状态表；并回列表项，下面全按老形状读（tree.js 的 withStatus）
	const statuses = useObservable(api.status)
	const listState = react.useMemo(() => withStatus(rawList, statuses), [rawList, statuses])
	const workspaceState = useObservable(api.workspaces)
	const box = useChatBox()
	const activeTurn = useActiveTurn()
	const settings = useObservable(api.settings) || {}
	const dark = useColorScheme()
	// 这块屏能不能悬停。能 → 原样走 hover intent；不能（iPad / iPhone / 触摸屏本）
	// → 换成"点一下开卡片，再点一下才跳"。判据和切换时机见 pointer.js。
	const canHover = useHover()
	const tuned = settings.values || {}
	const tipDelay = tipDelayOf(tuned)
	const tipBackground = tipBackgroundOf(tuned)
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
	// 0.1.5 直接给 current，0.2 要从列表项的 retainedBy 里找（tree.js 的 currentOf）
	const current = currentOf(listState)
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
	// 根节点的整树开关：expand = 完全展开所有分支，collapse = 完全收起所有侧分支。
	// 用户随后手动点任一分支时清空，回到逐分支记忆。
	const [allMode, setAllMode] = react.useState(null)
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
	const openFold = (node, x, y, pin) => {
		keepFoldOpen()
		keepFold()
		closeAction()
		dismiss()
		setFoldPinned(pin === true)
		setFoldList({ node, x, y })
	}
	const openFoldSoon = (node, x, y) => {
		// 已经开在同一个标识上就保持；换一个标识同样要停够 restMs 才切，
		// 和节点详情卡共用 restMs / tipLeaveMs。
		if (foldPinned) return
		if (foldList !== null && foldList.node === node) return
		keepFold()
		keepFoldOpen()
		closeAction()
		dismiss()
		foldOpenTimer.current = setTimeout(() => { foldOpenTimer.current = null; setFoldPinned(false); setFoldList({ node, x, y }) }, tipDelay)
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
	const cwd = current && listState.byId[current] ? listState.byId[current].cwd : undefined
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
	useSidebarFold(listState, echo || (outlines && outlines.shape) || undefined, tuned.sidebarFold !== false, (workspaceState && workspaceState.archivedSessionIds) || [])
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
			const node = byKey.get(foldList.node.key)
			if (node === undefined || !view.shown.has(node)) {
				setFoldList(null)
				setFoldPinned(false)
			} else {
				const x = tipXOf.current(node.column)
				const y = tipYOf.current(tipRowOf.current(node))
				if (x !== foldList.x || y !== foldList.y) setFoldList({ node, x, y })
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
	const picked = fresh ? conversationOf(visibleTree(outlines.sessions || [], visible), current, shape.groupOf) : []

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
	const marked = picked.map((item) => Object.assign({}, item, {
		completed: (listState.byId[item.id] || {}).completed === true,
		running: item.running === true || (listState.byId[item.id] || {}).running === true,
	}))
	const keyNodes = new Set([...visitedKeys, lastVisited].filter((key) => typeof key === 'string'))
	// 足迹按分支会话记账：同一轮里点过多个分支时，这些分支不能被列预算折掉。
	const visitedSessions = new Set(visitedKeys.map((key) => (key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key)))
	const graphFocus = browse && browseKey !== null ? browseKey : Number.isFinite(activeTurn) ? keyOf(current, activeTurn) : undefined
	let graph
	try {
		graph = picked.length > 0 ? buildGraph(marked, current, cutSet(shape.detached, picked), shape.adopted, treeOfSession(picked, shape.groupOf, current), graphFocus, {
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
			collapseAll: allMode === 'collapse',
			pinCurrentPath: tuned.pinCurrentPath !== false,
		}) : undefined
	} catch (error) {
		warn('建图失败，先拿上一棵顶着', error)
	}

	const failed = outlines !== undefined && outlines.error !== undefined
	if (graph !== undefined) lastGraph.current = { cwd, graph }
	else if (!failed && lastGraph.current !== undefined && lastGraph.current.cwd === cwd) graph = lastGraph.current.graph
	// 一棵树都没有、而且宿主那边报了错 → 说一声，别整条导轨静悄悄消失
	if (graph === undefined) {
		panelCardsRef.current = []
		panelLive.current = { sessionId: current, graph: undefined, cards: [], focusKey: graphFocus }
		if (!failed) return null
		return h('div', {
			style: { position: 'fixed', right: '14px', top: `${box.top + Z.pad}px`, zIndex: 40, maxWidth: '220px', pointerEvents: 'none',
				font: '11px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted, whiteSpace: 'pre-wrap' },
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
		if (favorites.has(node.key)) {
			const icon = favIcons[node.key]
			return favShape(icon === undefined || icon === null || icon === '' ? theme.favoriteShape : icon, span)
		}
		if (node.root === true) return specialShapeOf('treeRoot', theme, span)
		if (node.kind === 'empty') return specialShapeOf('empty', theme, span)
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
		const star = favorites.has(node.key)
			? Object.assign(starSkin(isFocused, favStyleOf(node.key), favColors[node.key], theme, span), { keepShape: favoriteTintOnly })
			: undefined
		const iconState = star === undefined ? (node.root === true ? 'treeRoot' : compression) : 'favorite'
		const shape = star === undefined ? shapeAt(node, span) : star.shape
		const skin = star === undefined ? inkFor(state, isFocused, theme) : star
		return { theme, state, focused: isFocused, compression, star, iconState, shape, skin, line: lineOf(state, theme) }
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
	const indexMode = wheelMode && browse
	const view = indexMode
		? indexView(graph.nodes, focusNode, { rows: windowRows, capacity, start: scrollRow })
		: windowView(graph.nodes, focusNode, { visibleRows: windowRows, capacity, scrollRow })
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
		const star = isFav ? starSkin(isFocused, favStyleOf(node.key), favColors[node.key], theme, 1) : undefined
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
		browse, browseKey, scrollRow,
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
	const natural = railLayout(box, 100, Math.max(1, view.rows), graph.maxColumn, widestOf, undefined, rowHeight, sizes)
	const wantedBand = bandDrag !== null
		? bandWidth(bandDrag, box.width)
		: fitBand(bandMax, natural.railWidth, Z.gap)
	bandFit.current = wantedBand
	const band = wantedBand
	// 留了带子就只许在带子里长（用户：树不在分隔线右边 = 没意义）；没留才用正文旁边的空当
	const room = band > 0 ? Math.max(0, band - 2 * Z.gap) : railRoom(box)
	const { z, available, rowH, treeHeight, railWidth, lane, dotSize, xOf, yOf } = railLayout(box, 100, view.rows, graph.maxColumn, widestOf, room, rowHeight, sizes)
	// 列距被压过之后（横向放不下，见 railLayout 的 `room`），带框的字**按压完的列距重截**：
	// 框不许比列距宽，字装不下就少画几个加省略号。不这么做的话相邻两列的字框会叠在一起
	// （youli42 报的 issue #1）。布局那边（widestOf）仍按全宽算，空间够了列距自然会撑回去。
	// ⚠️ 这只是**不在这一屏上的字框**的退路；画出来的字框按下面 slotOf 给的那一行的空位截（T2）。
	const spanAt = (size) => glyphSpanFor(lane, z.laneGap, size)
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
	// 极端压缩：列距压到比最窄的框 / 星星还窄时（railLayout 的下限只管圆点分得开），把整个
	// 形状**等比缩小**到塞得进列距，最小缩到一个普通圆点那么大 —— 这时它和圆点一样只剩
	// 两像素缝，但不再叠上隔壁列（issue #1 的极端情形）。没压时恒为 1，见 shrinkToLane。
	/** 这一帧画多大。行窗口只决定画哪几行，不再缩小 / 淡化节点。 */
	const sizeOf = (node) => dotSizeOf(compressionStateOf(node), dotSize)

	// ===== 自定义字按"这一行"的空位摊开（BACKLOG T2，规则见 geometry.js 的 rowSlots）=====
	// 老规则按列距一刀切：列距一压，每个字框都只剩"列距 − 间隙"，2~4 个字全成「…」。
	// 这里把每一行当一条线段分给这一行上的节点：字框能向空着的格子借地方，
	// 但不压到同一行的邻居（圆点 / 星星原样留住自己那块）、不压到别人的岔路拐角。
	// 左边最远借到 railRoom 的边上（树没占满那条空当时，最左那列能往导轨外面借一点）。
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
		const lo = Math.min(0, railWidth - room)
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

	// 再画点
	for (const node of graph.nodes) {
		if (!view.shown.has(node)) continue
		const x = xOf(node.column)
		const y = yOf(rowOfNode(node))
		const isFocused = focusKey !== undefined ? node.key === focusKey : isFocusedNode(node, activeTurn)
		const isHover = hover !== null && hover.node === node
		// 折叠摘要 / 省略段：不是真实轮次，不画点、不能跳转，点开列隐藏内容。
		if (node.synthetic !== undefined) {
			const open = (event) => { if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation(); openFold(node, x, y, true) }
			const openSoon = () => openFoldSoon(node, x, y)
			const gap = node.synthetic === 'gap'
			// 标识坐在哪条线上，就用哪条线的颜色：父节点在路径上，或它下面还有路径上的孩子。
			const syntheticInk = gap
				? lineInk((node.parent !== undefined && node.parent.active === true) || (node.children || []).some((child) => child.active === true))
				: lineInk(node.active)
			const label = node.synthetic === 'branches' && Number(node.count) > 9 ? 'N' : node.label
			const markLine = Math.max(1, Math.round(markerPx * 1.25))
			const markTop = y - markLine / 2
			parts.push(h('span', {
				key: `sum${node.key}`,
				style: gap
					? { position: 'absolute', left: `${x}px`, top: `${markTop}px`, transform: 'translateX(-50%)', minWidth: '10px', height: `${markLine}px`, boxSizing: 'border-box', padding: '0 1px', color: syntheticInk, font: `${markerPx}px/${markLine}px -apple-system,"Segoe UI","PingFang SC",sans-serif`, textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', pointerEvents: 'auto' }
					: { position: 'absolute', left: `${x - 13}px`, top: `${markTop}px`, minWidth: '26px', height: `${markLine}px`, boxSizing: 'border-box', padding: '0 2px', borderRadius: '4px', border: `1px solid ${syntheticInk}`, background: C.card, color: syntheticInk, font: `${markerPx}px/${markLine}px -apple-system,"Segoe UI","PingFang SC",sans-serif`, textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', pointerEvents: 'auto' },
				TAPPABLE,
				'data-fold-tip': '1',
				onMouseEnter: openSoon,
				onMouseLeave: closeFoldSoon,
				onClick: open,
			}, label))
			parts.push(h('span', {
				key: `hit${node.key}`,
				style: { position: 'absolute', left: `${x - hitW / 2}px`, top: `${y - rowH / 2}px`, width: `${hitW}px`, height: `${rowH}px`, cursor: 'pointer' },
				TAPPABLE,
				'data-fold-tip': '1',
				onMouseEnter: openSoon,
				onMouseLeave: closeFoldSoon,
				onClick: open,
			}))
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
				setFoldList(null)
				setFoldPinned(false)
				// 展开 = 把每个分叉的分支头一次性加进 expanded，之后走和手动逐条展开
				// 完全相同的折叠 / 列布局路径；这样再点任何一个分支折回，不会把其它
				// 分支一起丢掉。收起才使用 collapseAll。
				if (allMode === 'expand') {
					setAllMode('collapse')
					setExpandedBranches(new Set())
					setCollapsedBranches(new Set())
				} else {
					setAllMode('expand')
					setExpandedBranches(new Set(graph && Array.isArray(graph.allBranchKeys) ? graph.allBranchKeys : []))
					setCollapsedBranches(new Set())
				}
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
					style: { position: 'absolute', right: `${railWidth - x + 9}px`, top: `${y - 7}px`, padding: '2px 5px', border: '1px solid ' + C.line, borderRadius: '4px', background: C.card, color: C.text, font: '10px/1.3 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 5 },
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
			onMouseDown: (event) => { if (event.button === 1) event.preventDefault() },
			onAuxClick: (event) => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); openLocal(node) } },
		}, dotInside(shape, drawn, skin, (1.5 * drawn) / dotBase, line === 'dashed', undefined, iconSizeFor(iconState))))
		// 透明加宽命中区：点很小，直接点很难中
		parts.push(h('span', {
			key: `hit${node.key}`,
			style: Object.assign({ position: 'absolute', left: `${x - hitW / 2}px`, top: `${y - rowH / 2}px`, width: `${hitW}px`, height: `${rowH}px`, cursor: 'pointer' }, TAPPABLE),
			onMouseEnter: () => { if (node.entry !== undefined) publishPanelFocus(node.key) },
			title: node.root === true ? (allMode === 'expand' ? '收起所有分支' : '展开所有分支') : undefined,
			onClick: go,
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
				'aria-label': '折叠分支',
				onMouseEnter: () => openActionSoon('折叠分支', x, y),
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
			const font = '700 ' + markerPx + 'px/' + markerH + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif'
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
			parts.push(h('span', {
				key: 'brcount' + node.key,
				style: { position: 'absolute', left: textLeft + 'px', top: hitTop + 'px', width: textW + 'px', height: markerH + 'px', color: branchInk, font, textAlign: 'left', whiteSpace: 'nowrap', cursor: 'pointer', pointerEvents: 'auto', zIndex: 1 },
				TAPPABLE,
				'data-action-tip': '1',
				'aria-label': '还有 ' + hiddenBranches.length + ' 条分支，点击展开',
				onMouseEnter: () => openActionSoon('还有 ' + hiddenBranches.length + ' 条分支，点击展开', textLeft + textW, labelY),
				onMouseLeave: closeAction,
				onClick: (event) => {
					event.stopPropagation()
					closeAction()
					setAllMode(null)
					setExpandedBranches((now) => { const expand = new Set(now); for (const one of hiddenBranches) expand.add(one.key); return expand })
					setCollapsedBranches((now) => { const next = new Set(now); for (const one of hiddenBranches) next.delete(one.key); return next })
				},
			}, text))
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
					'aria-label': '折叠分支',
					onMouseEnter: () => openActionSoon('折叠分支', headX, busY),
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
					'aria-label': '折叠这一条展开分支',
					onMouseEnter: () => openActionSoon('折叠这一条展开分支', x, busY),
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
			style: { position: 'absolute', right: Math.max(0, railWidth - actionTip.x + 10) + 'px', top: (actionTip.y - 10) + 'px', maxWidth: '260px', padding: '3px 7px', border: '1px solid ' + C.line, borderRadius: '5px', background: tipBackground, color: C.text, font: '11px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 6, boxShadow: 'none' },
		}, actionTip.text))
	}

	// 能合并进来的 / 已经合进来的别的对话。整棵树对整棵树，所以这里按树列。
	const all = visibleTree((outlines && outlines.sessions) || [], visible)
	const targets = mergeTargets(all, current, shape.groupOf)
	const here = treeOfSession(all, shape.groupOf, current)

	// 鼠标能落在哪些点上 —— 交给容器的 mousemove 做命中测试（见下面 hover intent）。
	const seats = graph.nodes
		.filter((node) => view.shown.has(node) && node.synthetic === undefined)
		.map((node) => ({ x: xOf(node.column), y: yOf(rowOfNode(node)), node }))
	const top = box.top + Z.pad
	// 贴着聊天区右缘。空间不够是靠上面压列距解决的（railRoom），不是靠挪位置。
	const right = railRight(box, railWidth, window.innerWidth)
	const height = available
	const treeTop = Math.max(0, (height - treeHeight) / 2)

	const foldCard = foldList === null ? null : (() => {
		const node = foldList.node
		const targets = node.synthetic === 'branches' ? (node.hiddenBranches || []) : (node.hiddenNodes || [])
		const openTarget = (one) => {
			setFoldList(null)
			setFoldPinned(false)
			markVisited(one.key)
			if (one.session !== undefined) setCollapsedBranches((now) => { const next = new Set(now); for (const key of next) if (key.startsWith(one.session.id + ':')) next.delete(key); return next })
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
			// 列表只留「图标 + 编号 + 摘要」；L1 / L2 / 压缩 / 话题这些状态牌
			// 在导轨形状和详情卡里已经表达过，列表里再塞一遍只会挤掉摘要。
			// 图标走和导轨同一个 lookOf / dotStyle，所以展开前后形状、颜色、线型一致。
			const text = entry === undefined ? (one.session.title || one.session.id) : foldItemText(entry, one.no, tuned.summarySource)
			const size = dotSizeOf(compressionStateOf(one), dotBase)
			const look = lookOf(one, spanAt(size), focusKey === undefined ? undefined : one.key === focusKey)
			const icon = foldItemIcon(one, look, size, (1.5 * size) / dotBase, iconSizeFor(look.iconState), hotspot !== null && hotspot === one.key)
			return h('button', {
				key: 'f' + index, type: 'button',
				style: { display: 'flex', alignItems: 'center', gap: '6px', width: '100%', padding: '4px 6px', border: 0, borderTop: index === 0 ? 0 : '1px solid ' + C.line, background: 'transparent', color: C.text, textAlign: 'left', font: '11px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', cursor: 'pointer', overflow: 'hidden' },
				onClick: () => openTarget(one),
				title: text,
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
		// 会话跑着时撤回记录读不了（见 src/host/rewind.js），树先按上一次读到的画，
		// 跑完自动重拉更正（hooks.js 的 rewindRetryDelay）。以前这里挂一个 ⏳ 提示，已去掉。
		h(
			'div',
			{
				style: { position: 'absolute', right: 0, top: `${treeTop}px`, width: `${railWidth}px`, height: `${treeHeight}px`, pointerEvents: 'auto' },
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
				// 卡片上那颗 ☆ 用**这个点自己的**颜色，不是全局那个黄 ——
				// 不然改完颜色，树上变了、卡片上没变，看着像没生效。
				starInk: starSkin(false, undefined, hover === null ? undefined : favColors[hover.node.key], theme).ink,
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
