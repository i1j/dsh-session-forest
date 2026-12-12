/**
 * 全局常量：设置命名空间、滑杆档位、基准尺寸、配色。
 *
 * 这些东西**不属于任何一个功能**，谁都要用，所以单独一份。
 * 改 `Z` 之前先看它自己的注释（那张表是 1.2 倍老基准取整出来的）。
 */

/** 设置命名空间。host 半用同名 namespace 注册 schema，两边必须一致。 */
export const SETTINGS_NS = 'dsh-session-forest'

/**
 * 最近访问过的工作区上限。
 * 浏览器半的大纲 LRU 和设置卡里的「重构最近工作区」共用这个数，改一处两边一起变。
 */
export const WORKSPACE_RECENT_MAX = 15

/** 设置卡补完工作区后通知 Rail 重拉一次的自定义事件。 */
export const OUTLINES_REFRESH_EVENT = 'dsh-session-forest:refresh'

/**
 * 给树留的带子（聊天区右侧垫出来的那一条）宽度，像素。0 = 不垫，树只用宿主本来留的空当。
 * 和 host schema 的 railBand 一致（test-contract.mjs 核对）。
 */
export const BAND = { min: 0, max: 600, step: 20, fallback: 80 }

/** 固定行高（像素）。8 = 很挤，48 = 很松。 */
export const ROW = { min: 2, max: 40, fallback: 13 }

/** 窗口最多显示几行；0 = 不限制。 */
export const ROWS = { min: 6, max: 80, fallback: 0, off: 0 }

/** 普通圆点直径（像素）。 */
export const DOT = { min: 6, max: 20, fallback: 11 }

/** 列间距（像素）。实际列距 = 列间距 + 最宽形状的宽度。 */
export const LANE = { min: 2, max: 40, fallback: 6 }

/** 单字符 / emoji 图标的绝对字号（像素）。 */
export const ICON = { min: 8, max: 32, fallback: 13 }

/** 横向折叠：最多展开几条侧分支。 */
export const BRANCH = { colsMin: 0, colsMax: 20, colsFallback: 5 }

/** 滚轮一次移动的行数。 */
export const WHEEL = { min: 1, max: 20, fallback: 3 }

/** 悬停提示：触发延时（毫秒）与底色不透明度（百分比）。 */
export const TIP = { delayMin: 50, delayMax: 1000, delayFallback: 250, opacityMin: 20, opacityMax: 100, opacityFallback: 66 }

/** 提示 / 列表字号：0 = 自动（对话正文小一号），其余是显式像素数。 */
export const TIP_FONT = { min: 10, max: 24, auto: 0 }

/** 字号档位：0 = 自动，后面是 10..24 里常用的几档。 */
export const TIP_FONT_STEPS = [0, 10, 11, 12, 13, 14, 16, 18, 20, 24]

// hit = 命中区宽度，同时也是导轨右侧留给第 0 列的**下限**（圆心在这条宽度的一半处）。
// 以前 18 和 9 是散在渲染里的魔数，收进来才能跟着缩放一起动。
//
// laneGap = 同一行里相邻两样东西之间至少要留多少空白（列距、字框地盘、形状缩小时都用它）。
// ⚠️ `lane` 现在是**列间距**，不是列距本身。实际列距由「列间距 + 这棵树上画得最宽的那个
//    形状」算出来（见 geometry.js 的 railLayout）：收藏的五角星是 1.67 倍，11px 的点画出来
//    18.4px，列间距 6px 时两列相距 24.4px —— 和行间距 + 节点直径是同一种算法。
/**
 * 基准尺寸。滑杆上的 100% 指的就是这张表。
 *
 * 前八项（`scaleZ` 会缩的那些）是**老基准的 1.2 倍再取整** —— 原来要调到 120%
 * 才顺眼，那就把 120% 挪成默认的 100%。取整是为了 1px 描边落在整像素上不发虚，
 * 代价是各项相对老基准差 ±2% 以内。
 * 老基准：row 20 / rowMin 7 / dot 9 / dotMin 6 / dotPad 5 / lane 14 / hit 18
 */
export const Z = { row: 24, rowMin: 8, dot: 11, dotMin: 7, dotPad: 6, lane: 6, hit: 22, laneGap: 5, pad: 16, card: 270, cardOpen: 340, gap: 20, restMs: 250, tipLeaveMs: 500, graceMs: 600, rewindMs: 2000, settleMs: 1500 }

/**
 * 按百分比缩放尺寸。**只缩几何量** —— `restMs` / `tipLeaveMs` 是时间、`card` 是文字卡片宽度，
 * 跟着点一起放大只会挡住聊天区，所以都不动。
 *
 * 小例子（percent=150）：dot 11→16.5、lane 6→9、hit 22→33，
 * 于是点变大、列间距变大、命中区同比变宽，图整体等比例放大。
 *
 * @param percent - 百分比，100 = 原样
 * @returns 新的尺寸表；`scaleZ(100)` 必须与 Z 逐字段相等
 */
export function scaleZ(percent) {
	const k = Number.isFinite(percent) && percent > 0 ? percent / 100 : 1
	const out = Object.assign({}, Z)
	for (const key of ['row', 'rowMin', 'dot', 'dotMin', 'dotPad', 'lane', 'hit', 'laneGap']) out[key] = Z[key] * k
	return out
}

// ===== 中性色：一律用宿主的主题变量，别写死 =====
//
// ⚠️ 这里曾经全是写死的深色（`bg: '#161b22'` 之类）。暗色模式下正好和页面同色，
//    普通节点看着就是个"空心圈"；**换到亮色模式就露馅了** —— 同一个深色填充糊在
//    白底上，成了一个深色实心点，而那圈灰描边反倒看不见了（用户 报的就是这条）。
//
// 宿主用 `body[data-ds-dark-theme]` 切换一整套 `--dsw-alias-*` 变量（见
// dsh-client-ui-theme）。直接引用这些变量，**明暗切换不需要我们写一行 JS**，
// 用户改宿主主题的那一刻就跟着变了。
//
// 只有"角色色"（普通/当前/压缩/空节点）还是真实色值 —— 它们要参与 `rgba()` 运算
// （垫色、外发光），而 CSS 变量算不了。那几个在 shapes.js 的 PALETTE 里，分明暗两版。
export const C = {
	/** 连线、卡片描边 */
	line: 'var(--dsw-alias-border-l3)',
	/** 次要文字：轮次号、⏳、清单里的「N 轮」 */
	muted: 'var(--dsw-alias-label-tertiary)',
	/** 正文 */
	text: 'var(--dsw-alias-label-primary)',
	/** 卡片底色 */
	card: 'var(--dsw-alias-bg-layer-2)',
	/** tip / 浮层底色的兜底值；运行时由设置 `tipOpacity` 通过 tipBackgroundOf 覆盖 */
	cardTranslucent: 'color-mix(in srgb, var(--dsw-alias-bg-layer-2) 66%, transparent)',
	/** 输入框底色 */
	input: 'var(--dsw-alias-bg-base)',
	/** 清单里一行被鼠标压住时的底色 */
	hover: 'var(--dsw-alias-interactive-bg-hover)',
	/** 强调色（改名输入框的边框） */
	accent: 'var(--dsw-alias-link)',
	/**
	 * 节点"不垫色"时的填充 —— 就是页面底色。
	 * 不能用 `transparent`：那样连线会从半透明的点中间穿过去。
	 */
	bg: 'var(--dsw-alias-bg-layer-1)',
}
