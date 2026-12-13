/**
 * 设置项总表 + 设置 store。
 *
 * **加一项设置只动三个地方**：host 的 SETTINGS_SCHEMA、这里的 FIELDS、以及（外观类的）SHAPE_ROWS / INK_ROWS。
 * 标量项还要在 `SETTING_SECTIONS` 里归组；卡片和 store 都按表渲染，不用改渲染代码。
 */
import { BAND, BRANCH, DOT, ICON, LANE, ROW, ROWS, SETTINGS_NS, TIP, TIP_FONT, TIP_FONT_STEPS, WHEEL } from './const.js'
import { warn } from './net.js'
import { CUSTOM, GLYPH_STORE_MAX, PICTURE, SHAPES, THEME, favShape, isLine, paletteOf, shapeSpec } from './shapes.js'
import { SUMMARY_SOURCE_DEFAULT } from './summary.js'

/** 占位带子的档位：0..600px，每档 20。 */
export const BANDS = Array.from({ length: (BAND.max - BAND.min) / BAND.step + 1 }, (_, i) => BAND.min + i * BAND.step)

/**
 * 占位宽度一档的人话。
 * @param step - 像素
 */
export function bandText(step) {
	return step === 0 ? '不占位' : `${step}px`
}

/** 行高读数。 */
export function rowText(step) {
	return `${step}px`
}

/** 显示行数读数。 */
export function rowsText(step) {
	return step === ROWS.off ? '不限制' : `${step} 行`
}

/** 固定行高的档位：8..48，每档 4。 */
export const ROW_STEPS = [...new Set([...Array.from({ length: (ROW.max - ROW.min) / 2 + 1 }, (_, i) => ROW.min + i * 2), ROW.fallback])].sort((left, right) => left - right)

/** 显示行数的档位：6..80，最后一格是"不限制"。 */
export const ROW_COUNTS = Array.from({ length: ROWS.max - ROWS.min + 1 }, (_, i) => ROWS.min + i).concat([ROWS.off])

/** 分叉年龄窗口的档位：0（全部）..200。 */

/** 最大展开分支数的档位：0（不限）..10。 */
export const BRANCH_COLUMNS = Array.from({ length: 11 }, (_, i) => i)

/** 滚轮步长档位：1..20。 */
export const WHEEL_STEPS = Array.from({ length: WHEEL.max - WHEEL.min + 1 }, (_, i) => WHEEL.min + i)

/** 提示触发延时档位：50..1000ms，每档 50；默认 250 在档位里。 */
export const TIP_DELAY_STEPS = Array.from({ length: (TIP.delayMax - TIP.delayMin) / 50 + 1 }, (_, i) => TIP.delayMin + i * 50)

/** 提示底色不透明度档位：20..100%，每档 10，另留默认 66%。 */
export const TIP_OPACITY_STEPS = [...new Set([66, ...Array.from({ length: 9 }, (_, i) => 20 + i * 10)])].sort((a, b) => a - b)

/** 圆点直径的档位：6..20px，每档 1。 */
export const DOT_STEPS = Array.from({ length: DOT.max - DOT.min + 1 }, (_, i) => DOT.min + i)

/** 列间距的档位：2..40px，每档 2；默认值 6 已经在档位里。 */
export const LANE_STEPS = [...new Set([...Array.from({ length: (LANE.max - LANE.min) / 2 + 1 }, (_, i) => LANE.min + i * 2), LANE.fallback])].sort((a, b) => a - b)

/** 图标字号的档位：8..32px。 */
export const ICON_STEPS = [8, 10, 12, 13, 14, 16, 18, 20, 24, 28, 32]

/**
 * 可以单独覆盖图标字号的状态。顺序就是设置卡里的顺序。
 * `0` = 跟随全局 `iconSize`；没有这个状态时也跟随全局。
 */
export const ICON_OVERRIDES = [
	{ key: 'normal', field: 'plainIconSize', label: '普通轮', shape: 'plainShape' },
	{ key: 'l2', field: 'l2IconSize', label: 'L2 摘要', shape: 'l2Shape' },
	{ key: 'l1', field: 'l1IconSize', label: 'L1 操作', shape: 'l1Shape' },
	{ key: 'compact', field: 'nativeIconSize', label: '原生压缩', shape: 'nativeShape' },
	{ key: 'empty', field: 'emptyIconSize', label: '空节点', shape: 'emptyShape' },
	{ key: 'treeRoot', field: 'treeRootIconSize', label: '根节点', shape: 'treeRootShape' },
	{ key: 'favorite', field: 'favoriteIconSize', label: '收藏', shape: 'favoriteShape' },
]

/** 圆点直径：缺省 / 脏值都回到 11px。 */
export function dotPxOf(values) {
	const raw = values === undefined || values === null ? undefined : values.dotSize
	return Math.max(DOT.min, Math.min(DOT.max, Number.isFinite(raw) ? raw : DOT.fallback))
}

/** 列间距：缺省 / 脏值都回到 6px。实际列距 = 列间距 + 最宽形状的宽度。 */
export function laneSpacingOf(values) {
	const raw = values === undefined || values === null ? undefined : values.laneSpacing
	return Math.max(LANE.min, Math.min(LANE.max, Number.isFinite(raw) ? raw : LANE.fallback))
}

/**
 * 实际列距：列间距 + 最宽形状的宽度。
 * 和 `rowPitchOf` 对称；不传 `widest` 时按节点直径算（全是圆点的树）。
 * @param values - 设置里存的值
 * @param widest - 这棵树上画得最宽的形状占多少像素
 * @returns 相邻两列圆心的距离（像素）
 */
export function lanePitchOf(values, widest) {
	const wide = Number.isFinite(widest) && widest > 0 ? widest : dotPxOf(values)
	return laneSpacingOf(values) + wide
}

/**
 * 单个 Unicode / emoji 图标的绝对字号（像素）。0 / 脏值都回落到全局 13px。
 * 只影响图标本身，不影响多字标签和几何形状。
 * @param values - 设置里存的值
 * @param state - 节点状态；给了就查这个状态的覆盖项
 * @returns 8..32 的像素值
 */
export function iconSizeOf(values, state) {
	const raw = values === undefined || values === null ? undefined : values.iconSize
	const base = Math.max(ICON.min, Math.min(ICON.max, Number.isFinite(raw) ? raw : ICON.fallback))
	if (state === undefined || state === null) return base
	const one = ICON_OVERRIDES.find((row) => row.key === state)
	if (one === undefined) return base
	const override = values[one.field]
	return Number.isFinite(override) && override > 0 ? Math.max(ICON.min, Math.min(ICON.max, override)) : base
}

/** 图标字号读数：0 不是"0px"，是"跟随全局"。 */
export function iconSizeText(step) {
	return step === 0 ? '跟随全局' : `${step}px`
}

/** 固定行高：缺省 / 脏值都回到 24px。 */
export function rowSpacingOf(values) {
	const raw = values === undefined || values === null ? undefined : values.rowSpacing
	return Math.max(ROW.min, Math.min(ROW.max, Number.isFinite(raw) ? raw : ROW.fallback))
}

/** 实际行高：行间距 + 节点直径。 */
export function rowPitchOf(values) {
	return rowSpacingOf(values) + dotPxOf(values)
}

/** 提示触发延时：缺省 / 脏值都回到 250ms，夹在 50..1000。 */
export function tipDelayOf(values) {
	const raw = values === undefined || values === null ? undefined : values.tipDelay
	return Math.max(TIP.delayMin, Math.min(TIP.delayMax, Number.isFinite(raw) ? Math.trunc(raw) : TIP.delayFallback))
}

/** 提示底色不透明度：缺省 / 脏值都回到 66%，夹在 20..100。 */
export function tipOpacityOf(values) {
	const raw = values === undefined || values === null ? undefined : values.tipOpacity
	return Math.max(TIP.opacityMin, Math.min(TIP.opacityMax, Number.isFinite(raw) ? Math.trunc(raw) : TIP.opacityFallback))
}

/** 提示底色：不透明度由设置决定，仍走主题变量。 */
export function tipBackgroundOf(values) {
	return `color-mix(in srgb, var(--dsw-alias-bg-layer-2) ${tipOpacityOf(values)}%, transparent)`
}

/**
 * 字号解析：显式档位优先，0 / 缺省 / 脏值一律落到「对话正文小一号」。
 * 提示和列表两个设置项算法相同，只是读的字段不同，所以合成一个。
 * @param values - 设置值对象
 * @param field - `'tipFontSize'` 或 `'listFontSize'`
 * @param chatPx - 对话正文字号（像素）；量不到时调用方传 undefined
 * @returns 整数像素字号，最小 10
 */
function fontSizeOf(values, field, chatPx) {
	const raw = values === undefined || values === null ? undefined : values[field]
	if (Number.isFinite(raw) && raw >= TIP_FONT.min && raw <= TIP_FONT.max) return Math.round(raw)
	// 自动：正文量不到（宿主改版 / 测试环境）时按 13px 算，落到 12px。
	const body = Number.isFinite(chatPx) ? chatPx : 13
	return Math.max(TIP_FONT.min, Math.round(body) - 1)
}

/** 编号提示 / 动作提示的字号（像素）。 */
export function tipFontOf(values, chatPx) {
	return fontSizeOf(values, 'tipFontSize', chatPx)
}

/** 折叠列表 / 森林面板的字号（像素）。 */
export function listFontOf(values, chatPx) {
	return fontSizeOf(values, 'listFontSize', chatPx)
}

/** 字号档位读数：0 = 自动，其余显示像素。 */
export function tipFontText(step) {
	return step === TIP_FONT.auto ? '自动' : `${step}px`
}

/** 窗口行数：缺省 / 脏值都回到 18 行；0 = 不限制。 */
export function visibleRows(values) {
	const raw = values === undefined || values === null ? undefined : values.visibleDepth
	const value = Number.isFinite(raw) ? Math.trunc(raw) : ROWS.fallback
	return value <= 0 ? 0 : Math.min(ROWS.max, value)
}

export const isHex = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)

/**
 * 把人手敲的色值归一成 `#rrggbb`，敲不成样子就 `undefined`。
 *
 * 比 `isHex` 宽的地方只有三处，全是"人会那么打"：前面的 `#` 可有可无、
 * 大小写不论、两头允许有空格（从别处复制过来几乎必带）。
 * 位数**不放宽** —— 三位缩写（#fd3）不收：收了就得替用户猜 `#ffdd33`，
 * 而他可能是打到一半。宁可不动，也不要自作主张填一个他没打的颜色。
 *
 * @param text - 输入框里的原文
 * @returns `#rrggbb`（小写），认不得就 undefined
 */
export const hexOf = (text) => {
	const raw = String(text === undefined || text === null ? '' : text).trim().replace(/^#/, '')
	return /^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw.toLowerCase()}` : undefined
}

export const isShape = (value) => typeof value === 'string' && shapeSpec(value).value === value

/**
 * 收藏图标认的值比节点形状多一个 `'star'`。
 *
 * ⚠️ 别图省事用 `isShape`：`shapeSpec('star')` 认不得五角星（它**故意**不在 SHAPES 里，
 *    免得五角星出现在所有形状选择器里，"哪个是收藏"当场失效），会退回圆 ——
 *    于是"收藏默认形状"存成 star 之后读出来不合法，设置里改了跟没改一样。
 */
export const isFavShape = (value) => typeof value === 'string' && favShape(value).value === value

/** 默认收藏图标：图片 > Unicode > CSS 形状。空 / 认不得就退回五角星。 */
export function favoriteStyleOf(values) {
	const raw = values === undefined || values === null ? {} : values
	const image = raw.favoriteImage
	if (isImageValue(image) && image !== '') return image
	const char = raw.favoriteChar
	if (isCharValue(char)) return CUSTOM + char
	const shape = raw.favoriteShape
	if (typeof shape === 'string') {
		if (shape.startsWith(CUSTOM) && isCharValue(shape.slice(CUSTOM.length))) return shape
		if (shape.startsWith(PICTURE) && isImageValue(shape)) return shape
		if (isFavShape(shape)) return shape
	}
	return 'star'
}

/**
 * 每种节点类型给 5 个符合语境的收藏 CSS 候选。
 *
 * 只列 CSS 形状；Unicode / 图片候选在卡片里另算（最多 5 个 Unicode，图片有才列）。
 * “favorite” 是已经收藏的节点，候选围绕收藏联想（星、闪光）。
 */
export const FAVORITE_CSS_BY_TYPE = {
	normal: ['circle', 'rounded', 'square', 'diamond', 'sparkle'],
	l2: ['rounded', 'hexagon', 'diamond', 'sparkle', 'bowtie'],
	l1: ['square', 'cross', 'bowtie', 'triangle', 'triangle-down'],
	compact: ['triangle', 'triangle-down', 'chevron', 'diamond', 'hexagon'],
	empty: ['circle', 'rounded', 'square', 'diamond', 'hexagon'],
	treeRoot: ['hexagon', 'pentagon', 'diamond', 'triangle', 'sparkle'],
	favorite: ['star', 'sparkle', 'diamond', 'circle', 'hexagon'],
}

/** 某类节点的 5 个 CSS 收藏候选；认不得的类型退回普通轮。 */
export function favoriteCssCandidates(type) {
	return (FAVORITE_CSS_BY_TYPE[type] || FAVORITE_CSS_BY_TYPE.normal).slice(0, 5)
}

/** 一个值是不是"底座"的 CSS 形状：排除旧的 `char:` / `img:` 覆盖值。 */
const isBaseShape = (row, value) => {
if (typeof value !== 'string' || value.startsWith(CUSTOM) || value.startsWith(PICTURE)) return false
return row.key === 'favorite' ? value === 'star' || isShape(value) : isShape(value)
}

export const isCharValue = (value) => typeof value === 'string' && value.trim() !== '' && [...value].length <= GLYPH_STORE_MAX

export const isImageValue = (value) => typeof value === 'string' && (value === '' || /^img:[0-9a-f]{32}$/.test(value))

/** 话题边界默认显示；只有用户明确关掉才不画。 */
export const topicBoundaryOn = (values) => (values || {}).showTopicBoundary !== false

/**
 * 省略段 / 分支标识的字号。它们不是真实轮次，没有状态覆盖，跟全局图标字号走。
 *
 * 以前写死 10/11/12px —— 用户把图标字号调到 8 之后，数字仍比节点大一截。
 * 数值比图标字号再大一档（沿用设置里的字号档位）：同高时数字笔画少，看着会比节点小。
 * 20px 是上限：合成标识的横向地盘只有 20–26px，再大就会压到隔壁列。
 * @param values - 设置值
 * @returns 8..20 的像素值
 */
export function summaryFontOf(values) {
	const raw = iconSizeOf(values)
	const base = Math.max(8, Math.min(20, Number.isFinite(raw) ? raw : 13))
	return ICON_STEPS.find((step) => step > base && step <= 20) || base
}

/**
 * 分支标识的数字：超过 9 条写大写 `N`。横线由 rail.js 单独画，不再拼进文字。
 * 省略段的 `n` 是小写，两者用大小写区分"轮次"和"分支"。
 * @param count - 被折掉的分支条数
 * @returns 例如 `1`、`9`、`N`
 */
export function branchMarkText(count) {
	const n = Number.isFinite(count) ? Math.trunc(count) : 0
	return n > 9 ? 'N' : String(n)
}

/**
 * 一行形状的三个层：底座 CSS 形状、Unicode 覆盖、图片覆盖，以及最终生效值。
 *
 * 优先级固定 `图片 > Unicode > CSS`。旧版本把 `char:` / `img:` 直接存在
 * shape 字段里，这里把它们当作对应层的覆盖读出来，**不静默丢掉**；用户清空覆盖
 * 之后回到 shape 字段里的 CSS 形状。
 *
 * @param row - SHAPE_ROWS / SPECIAL_SHAPE_ROWS 的一行
 * @param values - 设置值
 * @param user - 哪些字段被用户亲手改过
 * @param draft - 本地回显（UI 用）；有键就算改过
 * @returns `{shape, char, image, effective}`
 */
export function shapeLayersOf(row, values, user, draft) {
	const own = (source, field) => source !== null && typeof source === 'object' && Object.prototype.hasOwnProperty.call(source, field)
	const read = (field) => (own(draft, field) ? draft[field] : (values || {})[field])
	const touched = (field) => own(draft, field) || (user || {})[field] === true
	const defaults = paletteOf()
	const rawShape = read(row.shape)
	const base = touched(row.shape) && isBaseShape(row, rawShape) ? rawShape : defaults[row.shape]
	const legacy = typeof rawShape === 'string' && (rawShape.startsWith(CUSTOM) || rawShape.startsWith(PICTURE)) ? rawShape : ''
	const charTouched = touched(row.char)
	const imageTouched = touched(row.image)
	const rawChar = read(row.char)
	const rawImage = read(row.image)
	const legacyChar = legacy.startsWith(CUSTOM) ? legacy.slice(CUSTOM.length) : ''
	const legacyImage = legacy.startsWith(PICTURE) ? legacy : ''
	const char = charTouched ? (isCharValue(rawChar) ? rawChar : '') : legacyChar
	const image = imageTouched ? (isImageValue(rawImage) ? rawImage : '') : legacyImage
	let effective = image !== '' ? image : char !== '' ? CUSTOM + char : base
	if (legacy !== '' && !charTouched && !imageTouched) effective = legacy
	return { shape: base, char, image, effective }
}

/**
 * 压缩 / 摘要状态：**只由形状区分**。一行一档，设置卡上每行只有一个形状选择器。
 */
export const SHAPE_ROWS = [
	{ key: 'normal', label: '普通轮', shape: 'plainShape', char: 'plainChar', image: 'plainImage', hint: '没有被压缩或摘要的轮。' },
	{ key: 'l2', label: 'L2 轮摘要', shape: 'l2Shape', char: 'l2Char', image: 'l2Image', hint: 'CA-slim 把整轮替换成轮摘要；只换形状，不换颜色。' },
	{ key: 'l1', label: 'L1 操作摘要', shape: 'l1Shape', char: 'l1Char', image: 'l1Image', hint: 'CA-slim 只折叠一轮里的操作块；默认用方形折两角。' },
	{ key: 'compact', label: '原生压缩', shape: 'nativeShape', char: 'nativeChar', image: 'nativeImage', hint: '宿主 /compact 压缩掉的那一轮。' },
]

/** 不是压缩状态，但同样有形状的两个特殊节点。 */
export const SPECIAL_SHAPE_ROWS = [
	{ key: 'empty', label: '空节点', shape: 'emptyShape', char: 'emptyChar', image: 'emptyImage', hint: '空节点占位。' },
	{ key: 'treeRoot', label: '根节点', shape: 'treeRootShape', char: 'treeRootChar', image: 'treeRootImage', hint: '一棵树的起点；和空节点分开配置。' },
	{ key: 'favorite', label: '默认收藏图标', shape: 'favoriteShape', char: 'favoriteChar', image: 'favoriteImage', extra: ['star'], hint: '点 ☆ 时使用的图标；CSS / Unicode / 图片三层，图片优先。' },
]

/**
 * 已阅状态：**只由颜色 + 线型区分**。形状仍由它自己的压缩 / 摘要状态决定。
 *
 * 当前路径不是"已阅 / 未阅"的第三档，它只是位置；空节点也不是阅读状态，
 * 但这两个都得能单独配色，所以留在这里，排成一行让用户自己决定。
 */
export const INK_ROWS = [
	{ key: 'normal', label: '普通节点', color: 'normalColor', line: 'normalLine', hint: '不在当前路径上、也不是未读的轮。' },
	{ key: 'current', label: '当前路径', color: 'currentColor', line: 'currentLine', hint: '当前分支上的节点与连线；颜色和线型仍由这一行决定。' },
	{ key: 'compact', label: '压缩节点', color: 'compactColor', line: 'compactLine', hint: '原生 /compact 压缩掉的那一轮。' },
	{ key: 'unread', label: '未读节点', color: 'unreadColor', line: 'unreadLine', hint: '别的分支跑完了、你还没去看的那一轮。' },
	{ key: 'empty', label: '空节点', color: 'emptyColor', line: 'emptyLine', hint: '根节点的"新对话"占位节点。' },
	{ key: 'favorite', label: '收藏', color: 'favoriteColor', line: 'favoriteLine', hint: '收藏节点的默认颜色与描边线型。' },
]



/**
 * 设置项总表。卡片按表渲染、store 按表取值 —— 加一项只改这张表和 host 的 schema。
 * `kind` 决定用哪种控件；`accept` 决定什么样的值算数（host 那边存的是任意 JSON）。
 */
export const FIELDS = [
	// 固定行高和窗口行数是两个独立的纵向参数：行高管密度，行数管一次看多远。
	{ field: 'rowSpacing', kind: 'range', label: '行间距', steps: ROW_STEPS, text: rowText, fallback: ROW.fallback,
		accept: (value) => Number.isFinite(value) && value >= ROW.min && value <= ROW.max,
		hint: '相邻节点之间的距离；实际行高 = 行间距 + 节点直径。' },
	{ field: 'visibleDepth', kind: 'range', label: '显示行数', steps: ROW_COUNTS, text: rowsText, fallback: ROWS.fallback,
		accept: (value) => Number.isFinite(value) && value >= 0 && value <= ROWS.max,
		hint: '窗口最多显示几行；屏幕放不下时在窗口内用滚轮移动，0 = 不限制。' },
	{ field: 'maxBranchColumns', kind: 'range', label: '最多展开列数', steps: BRANCH_COLUMNS, text: (step) => (step === 0 ? '不限制' : `${step} 列`), fallback: BRANCH.colsFallback,
		accept: (value) => Number.isFinite(value) && value >= BRANCH.colsMin && value <= BRANCH.colsMax,
		hint: '按真实列数收口；超预算的自动展开分支折成连接线标识，手动展开的允许超出；0 = 不限制。' },
	{ field: 'dotSize', kind: 'range', label: '节点直径', steps: DOT_STEPS, text: rowText, fallback: DOT.fallback,
		accept: (value) => Number.isFinite(value) && value >= DOT.min && value <= DOT.max,
		hint: '普通圆点的像素直径；压缩 / 收藏形状按比例画。' },
	{ field: 'laneSpacing', kind: 'range', label: '列间距', steps: LANE_STEPS, text: rowText, fallback: LANE.fallback,
		accept: (value) => Number.isFinite(value) && value >= LANE.min && value <= LANE.max,
		hint: '相邻列的图形之间留多少；实际列距 = 列间距 + 最宽形状的宽度。' },
	{ field: 'iconSize', kind: 'range', label: '图标字号', steps: ICON_STEPS, text: rowText, fallback: ICON.fallback,
		accept: (value) => Number.isFinite(value) && value >= ICON.min && value <= ICON.max,
		hint: '单个 Unicode / emoji 图标的绝对字号；多字标签和几何形状不受影响。' },
	// 覆盖项不排在上面：它们只在对应状态的形状是单字符图标时才有意义，设置卡里单独一组。
	...ICON_OVERRIDES.map((one) => ({
		field: one.field, kind: 'range', group: 'iconSize', label: `${one.label}图标字号`,
		steps: [0, ...ICON_STEPS], text: iconSizeText, fallback: 0,
		accept: (value) => value === 0 || (Number.isFinite(value) && value >= ICON.min && value <= ICON.max), hint: '',
	})),
	// 聊天区右侧给树垫出来的带子。拖树左边那条分隔线也能改，存的是任意像素，滑杆只给整档。
	{ field: 'wheelStep', kind: 'range', label: '滚轮步长', steps: WHEEL_STEPS, text: (step) => `${step} 行`, fallback: WHEEL.fallback,
		accept: (value) => Number.isFinite(value) && value >= WHEEL.min && value <= WHEEL.max,
		hint: '导轨有溢出时，滚轮一次移动的行数。' },
	{ field: 'railBand', kind: 'range', label: '会话森林占位宽度', steps: BANDS, text: bandText, fallback: BAND.fallback, accept: Number.isFinite,
		hint: '在聊天区右侧给树留一条带子，正文栏在剩下的宽度里居中。也可以直接拖树左边那条分隔线。0 = 不留，树只用正文旁边本来的空当。' },
	{ field: 'tipDelay', kind: 'range', label: '提示触发延时', steps: TIP_DELAY_STEPS, text: (step) => `${step}ms`, fallback: TIP.delayFallback,
		accept: (value) => Number.isFinite(value) && value >= TIP.delayMin && value <= TIP.delayMax,
		hint: '鼠标在节点或 n 上停多久才弹出详情卡 / 折叠列表；调大更不容易误触。' },
	{ field: 'tipFontSize', kind: 'range', label: '提示字号', steps: TIP_FONT_STEPS, text: tipFontText, fallback: TIP_FONT.auto,
		accept: (value) => Number.isFinite(value) && (value === TIP_FONT.auto || (value >= TIP_FONT.min && value <= TIP_FONT.max)),
		hint: '编号提示与动作提示的字号；自动 = 比对话正文小一号。' },
	{ field: 'listFontSize', kind: 'range', label: '列表字号', steps: TIP_FONT_STEPS, text: tipFontText, fallback: TIP_FONT.auto,
		accept: (value) => Number.isFinite(value) && (value === TIP_FONT.auto || (value >= TIP_FONT.min && value <= TIP_FONT.max)),
		hint: '折叠列表与森林面板的字号；自动 = 比对话正文小一号。' },
	{ field: 'tipOpacity', kind: 'range', label: '提示不透明度', steps: TIP_OPACITY_STEPS, text: (step) => `${step}%`, fallback: TIP.opacityFallback,
		accept: (value) => Number.isFinite(value) && value >= TIP.opacityMin && value <= TIP.opacityMax,
		hint: '详情卡和 n 列表的底色不透明度；越低越透明，下面的树看得越清楚。' },
	// 左侧会话列表按会话森林折叠（sidebar.js）。开关项，默认开。
	{ field: 'sidebarFold', kind: 'switch', label: '侧栏按对话折叠', fallback: true, accept: (value) => typeof value === 'boolean',
		hint: '左侧会话列表里，一棵树只占一行，分支收在树头底下，点箭头摊开。关掉就回到宿主原样，每条分支各占一行。' },
	{ field: 'pinCurrentPath', kind: 'switch', label: '当前路径固定在右列', fallback: true, accept: (value) => typeof value === 'boolean',
		hint: '开启时从根到本树最后一次提问固定占最右列；关闭后按焦点链 / 同会话延续选主干，点侧枝时右缘会跟着变。' },
	{ field: 'showTopicBoundary', kind: 'switch', label: '显示话题边界', fallback: true, accept: (value) => typeof value === 'boolean',
		hint: '画话题切换处的折痕和断边；关掉后整棵树按一条连续对话链画。' },
	{ field: 'autoRootIcon', kind: 'switch', label: '自动采用主对话首字', fallback: true, accept: (value) => typeof value === 'boolean',
		hint: '没有单独设置图标的树，自动用主对话标题的第一个字当根节点图标；单树手填的图标、全局根节点的 Unicode / 图片优先。' },
	// 自动标签几个字（T15）：2 = 两字关键词（默认），1 = 首字（0.1.6 的老观感）。
	{ field: 'rootLabelSize', kind: 'range', label: '两行字框字号', fallback: 0, steps: [0, 12, 14, 16, 18, 20],
		text: (step) => (step === 0 ? '自动' : step + 'px'),
		accept: (value) => Number.isFinite(value) && value >= 0 && value <= 20,
		hint: '只管根节点两行字框（动词 + 名词）的字号：0 = 自动（点径 × 1.25，点径 11 → 14px）。单字 / emoji 根图标的字号在「特殊形状 → 根节点」的图标尺寸里，两者互不顶替。' },
	{ field: 'autoRootIconChars', kind: 'range', label: '根节点自动图标字数', fallback: 4, steps: [1, 2, 4],
		text: (step) => (step === 4 ? '4 个字（两行）' : step + ' 个字'),
		accept: (value) => value === 1 || value === 2 || value === 4,
		hint: '自动图标取主对话标题里的「动词 + 名词」：4 个字分两行（默认），1 / 2 个字退回单行老观感。' },
	// 摘要文字的来源：默认 prompt（用户提问首句）；hdl 是 CA-slim 的 turn_hdl；
	// 其它字符串是第三方插件用 sessionForestSummaries 注册的 provider id。
	{ field: 'summarySource', kind: 'text', label: '轮摘要来源', fallback: SUMMARY_SOURCE_DEFAULT,
		accept: (value) => typeof value === 'string' && value.trim() !== '',
		placeholder: 'prompt / hdl / provider id',
		hint: 'prompt = 用户提问首句（默认）；hdl = CA 轮要旨；其它值 = 摘要插件注册的 provider id。' },
	// 点树根时重生成森林摘要和原生标题。空 = 沿用宿主给这条会话命名时的模型；
	// 也可以指定本地模型（provider/model）。候选项来自 host 的 /models。
	{ field: 'branchSummaryModel', kind: 'model', label: '分支摘要模型', fallback: '',
		accept: (value) => typeof value === 'string',
		placeholder: '留空 = 会话命名模型；例如 ollama/qwen2.5',
		hint: '点根节点时，为有变动的分支重生成会话名。留空 = 沿用会话命名模型；也可以填本地模型的 provider/model。' },
	// 旧字段只占 schema 位置，不参与 UI；避免旧 profile 让宿主因未知字段拒绝加载。
	{ field: 'rowHeight', kind: 'legacy', fallback: 13, accept: (value) => Number.isFinite(value), hint: '' },
	{ field: 'laneWidth', kind: 'legacy', fallback: 17, accept: (value) => Number.isFinite(value), hint: '' },
	{ field: 'favoriteDefault', kind: 'legacy', fallback: 'star', accept: (value) => typeof value === 'string', hint: '' },
	{ field: 'favoriteTintOnly', kind: 'switch', label: '收藏只改颜色', fallback: false, accept: (value) => typeof value === 'boolean', hint: '沿用节点原形状，只套收藏色；关掉才用收藏标记形状。' },
	{ field: 'favoriteStyles', kind: 'legacy', fallback: {}, accept: (value) => value !== null && typeof value === 'object', hint: '' },
	// 形状：每行三层，CSS 基准 + Unicode 覆盖 + 图片覆盖。形状选择器只写 CSS 那一层；
	// char / image 字段留着给设置卡和 themeFrom 读，不混进 range / switch 的通用循环。
	...SHAPE_ROWS.flatMap((row) => [
		{ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: isShape, hint: '' },
		{ field: row.char, kind: 'char', label: `${row.label}字符`, fallback: '', accept: (value) => value === '' || isCharValue(value), hint: '' },
		{ field: row.image, kind: 'image', label: `${row.label}图片`, fallback: '', accept: isImageValue, hint: '' },
	]),
	// 空节点 / 收藏不是压缩状态，但形状仍要能挑；它们单独一组，不混进压缩状态。
	...SPECIAL_SHAPE_ROWS.flatMap((row) => [
		{ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: row.key === 'favorite' ? isFavShape : isShape, hint: '' },
		{ field: row.char, kind: 'char', label: `${row.label}字符`, fallback: '', accept: (value) => value === '' || isCharValue(value), hint: '' },
		{ field: row.image, kind: 'image', label: `${row.label}图片`, fallback: '', accept: isImageValue, hint: '' },
	]),
	// 颜色 + 线型：原插件那几行原样保留，只回答"这是哪一种节点 / 已阅状态"。
	...INK_ROWS.flatMap((row) => [
		{ field: row.color, kind: 'color', label: `${row.label}颜色`, fallback: THEME[row.color], accept: isHex, hint: '' },
		{ field: row.line, kind: 'line', label: `${row.label}线型`, fallback: THEME[row.line], accept: isLine, hint: '' },
	]),
]

/**
 * 设置卡的分类。顺序就是卡片里的顺序：
 * · `fields` 里的标量项按顺序排进两列网格（`min` 是每格的最小宽度）；
 * · `layout: 'shape' / 'special' / 'ink'` 的组由各自的整行控件画，不吃 `fields`。
 *
 * 分类用分割线隔开，同一组里的参数尽量并排 —— 调密度时行间距、列间距、
 * 节点直径、图标字号就在同一屏，不用在十几行里上下找。
 */
export const SETTING_SECTIONS = [
	{
		key: 'scale', title: '尺度与间距', min: 260,
		hint: '行 / 列间距与节点、图标尺寸放在同一组；实际行高 = 行间距 + 节点直径，实际列距 = 列间距 + 最宽形状的宽度。',
		fields: ['rowSpacing', 'laneSpacing', 'dotSize', 'iconSize'],
	},
	{
		key: 'window', title: '窗口与滚动', min: 260,
		hint: '一次显示多少行、最多展开多少列、滚轮一次走多远，以及给树留多宽的带子。',
		fields: ['visibleDepth', 'maxBranchColumns', 'wheelStep', 'railBand'],
	},
	{
		key: 'interaction', title: '提示与交互', min: 260,
		hint: '悬停提示的节奏，以及侧栏折叠、右缘固定、话题边界、根节点自动图标这几个开关（图标取几个字也在这组）。',
		fields: ['tipDelay', 'tipOpacity', 'tipFontSize', 'listFontSize', 'sidebarFold', 'pinCurrentPath', 'showTopicBoundary', 'autoRootIcon', 'autoRootIconChars', 'rootLabelSize'],
	},
	{
		key: 'summary', title: '摘要与命名', min: 280,
		hint: '树上摘要取哪一层文字，以及点根节点重命名时用哪个模型；最近工作区在下面单独重建。',
		fields: ['summarySource', 'branchSummaryModel'],
	},
	{ key: 'shape', title: '压缩与摘要形状', layout: 'shape', hint: '每行三层：CSS 形状打底，Unicode 覆盖优先级更高，图片再盖住前两者；清空覆盖就退回下一层。' },
	{ key: 'special', title: '特殊形状', layout: 'special', fields: ['favoriteTintOnly'], hint: '空节点、根节点和默认收藏图标不是压缩状态，但同样可以挑形状 / Unicode / 图片。' },
	{ key: 'ink', title: '颜色与线型', layout: 'ink', min: 280, hint: '颜色和线型画在节点形状的轮廓上；图片形状没有轮廓，线型对它不生效。' },
]

/**
 * 这一帧该用哪套颜色和形状。
 *
 * 规矩只有一条：**没被用户亲手改过的，用出厂默认；改过的就钉死。**
 * 用户自己挑的那个色不会被悄悄改掉 —— 不换算、不按主题调、一个像素不动。
 * （卡片上按「重置」清掉 user 标记，那一项就退回默认。）
 *
 * ⚠️ 默认色**不再分明暗**（见 `paletteOf`），所以这里也不再需要知道明暗。
 *
 * @param values - 设置里存的值
 * @param user - 哪些字段是用户亲手改过的（宿主快照里的 `user`）
 * @returns 颜色、形状与线型
 */
export function themeFrom(values, user) {
	const base = paletteOf()
	const theme = Object.assign({}, base)
	// 颜色 / 线型：一行一个值，改过的钉死，没改过的跟着明暗方案。
	for (const spec of FIELDS) {
		if (spec.kind !== 'color' && spec.kind !== 'line') continue
		const touched = (user || {})[spec.field] === true
		if (touched && spec.accept((values || {})[spec.field])) theme[spec.field] = values[spec.field]
	}
	// 形状：每行的 CSS / Unicode / 图片三层合成一个最终值。Rail 只认这个最终值，
	// 不需要知道它来自哪一层。
	for (const row of [...SHAPE_ROWS, ...SPECIAL_SHAPE_ROWS]) {
		theme[row.shape] = shapeLayersOf(row, values, user).effective
	}
	return theme
}

/**
 * 半径的唯一来源。host 注册了 namespace 就跟着设置走，没有就用默认值。
 * 快照形状和宿主的 ObservableSnapshot 一样，好直接喂给 useObservable。
 *
 * ⚠️ 别在 `writable === false` 时把 `set` 删掉：第一帧几乎必然是
 *    `status:'loading'` + `writable:false`，删了就再也加不回来，滑杆永远是灰的。
 *    可写与否交给快照逐帧说了算，别做成一次性的。
 *
 * 两代宿主给的是**同一个形状**的东西（`getSnapshot / subscribe / set / unset`，
 * 快照里 `value / user / writable / status / mode`），只是拿法不同：
 *   · 0.1.5：`settingsScope.bind({namespace})`
 *   · 0.2（桌面版起）：`configForms.get(entryId)`，entryId 就是 SETTINGS_NS
 * 两条 `ctx.inject` 都挂上，宿主有哪个服务哪条就跑；先到的算数。
 * @param ctx - 浏览器根 context
 */
export function settingsStore(ctx) {
	let scope
	const blank = () => {
		const values = {}
		const user = {}
		for (const spec of FIELDS) {
			values[spec.field] = spec.fallback
			user[spec.field] = false
		}
		return { values, user, writable: false, status: undefined, mode: undefined }
	}
	let state = blank()
	const listeners = new Set()
	const need = () => (scope === undefined ? Promise.reject(new Error('设置服务还没就绪')) : undefined)
	const store = {
		getSnapshot: () => state,
		subscribe: (fn) => {
			listeners.add(fn)
			return () => listeners.delete(fn)
		},
		set: (field, next) => need() || scope.set(field, next),
		reset: (field) => need() || scope.unset(field),
	}
	const same = (a, b) =>
		a.writable === b.writable && a.status === b.status && a.mode === b.mode &&
		FIELDS.every((spec) => a.values[spec.field] === b.values[spec.field] && a.user[spec.field] === b.user[spec.field])
	/**
	 * 接上一个宿主给的 scope，从此快照跟着它走。
	 * @param scoped - 带 effect 的 context
	 * @param found - 宿主的 scope（两代形状一样）
	 */
	const attach = (scoped, found) => {
		if (scope !== undefined || found === undefined || found === null) return
		scope = found
		const pull = () => {
			const snapshot = scope.getSnapshot() || {}
			const from = snapshot.value !== null && typeof snapshot.value === 'object' ? snapshot.value : {}
			const raw = snapshot.user !== null && typeof snapshot.user === 'object' ? snapshot.user : {}
			// 继承层（0.2 的 `base`：默认值那一层，宿主每次都现算，不会过期）。
			// 用户层里没有的字段先看它再看 `value`：重置一项之后 `value` 可能还停在重启前的旧值。
			const under = snapshot.base !== null && typeof snapshot.base === 'object' ? snapshot.base : {}
			const next = blank()
			next.writable = snapshot.writable === true
			next.status = snapshot.status
			next.mode = snapshot.mode
			for (const spec of FIELDS) {
				// ⚠️ 用户层（`user`）压在生效值（`value`）上面，不能只读 `value`。
				//    0.2 的宿主写完设置只刷新用户层：`value` 是从插件 fiber 的 config 投影的，
				//    而 volatile 改动不重挂插件、fiber 的 config 也不重算（我们的 schema 没有
				//    volatile 引用可供它原地更新），于是 `value` 要到下次重启才追上 ——
				//    用户 报的"设置里调了没反应"就是它：卡片标着"已修改"，树却纹丝不动。
				//    用户亲手写的值本来就该赢过任何一层，所以先看它；`accept` 照样把关。
				if (spec.accept(raw[spec.field])) next.values[spec.field] = raw[spec.field]
				else if (spec.accept(under[spec.field])) next.values[spec.field] = under[spec.field]
				else if (spec.accept(from[spec.field])) next.values[spec.field] = from[spec.field]
				next.user[spec.field] = spec.field in raw
			}
			if (same(next, state)) return
			state = next
			for (const fn of listeners) fn()
		}
		pull()
		// 订阅要挂在 fiber 的 effect 上 —— ctx.inject 的回调返回值不当 disposer 用
		scoped.effect(() => scope.subscribe(pull), 'dsh-session-forest: 设置订阅')
	}
	try {
		ctx.inject(['settingsScope'], (scoped) => attach(scoped, scoped.settingsScope.bind({ namespace: SETTINGS_NS })))
		ctx.inject(['configForms'], (scoped) => attach(scoped, scoped.configForms.get(SETTINGS_NS)))
	} catch (error) {
		warn('设置服务不可用，按默认值画', error)
	}
	return store
}
