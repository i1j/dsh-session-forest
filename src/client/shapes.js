/**
 * 节点长什么样：形状、颜色、描边、填充。
 *
 * 形状归压缩 / 摘要状态，颜色和线型归原插件那几行（普通 / 当前 / 压缩 / 未读 / 空 / 收藏）。
 * 两维**正交** —— 别把颜色塞进形状，也别把形状塞回 kind 里。
 */
import { h } from './runtime.js'
import { C, Z } from './const.js'
import { API, apiPrefix } from './net.js'
// 只有一个符号的判定用得上它（`subagentShapeOf`）。tree.js 自己不 import 任何东西，
// 所以这条依赖不会绕回来成环。
import { isBranchHead } from './tree.js'

/** 自定义形状的两个前缀：`char:★` = 画那个字；`img:<id>` = 画上传的那张图。 */
export const CUSTOM = 'char:'
export const PICTURE = 'img:'

/**
 * 两行字框的值前缀：`char2:动词|名词`，`|` 分行，每行最多 `GLYPH_LINE_MAX` 个字。
 *
 * 只给**树根**用（T15）：普通节点仍是单行 `char:`，行为一个字都不改。
 * 渲染上和 `char:` 平行：同一个圆角框，只是框里排两行字。
 */
export const TWO_LINE = 'char2:'

/** 两行字框每行最多几个字。 */
export const GLYPH_LINE_MAX = 2

/** 上传的图落在 host 半，这是取它的路径（前缀另算，见 `iconUrl`）。 */
export const ICON_URL = `${API}/icon`

/**
 * 上传的图统一缩成 96×96 再存。
 *
 * 为什么是 96：点最大 `Z.dot(11) × 缩放 250% = 27.5px`，悬停再放大 1.4 倍 ≈ 38.5px，
 * 二倍屏上 77 个物理像素 —— 96 够用且有余，再大纯属白存。
 * （基准尺寸上调前这里是 64。改 Z.dot 时记得回来看一眼。）
 */
export const ICON_EDGE = 96

/**
 * 自定义字**存**多少个字符封顶（按码点数，emoji 算一个）。
 *
 * ⚠️ 这不是给用户看的限制，是条**存储护栏** —— 设置值要进 JSON、进 URL、
 *    每帧参与排版，不设上界等于允许往里粘一整篇文章。64 个码点谁也够不着。
 *    真正决定"画出来几个字"的是 `glyphFit`（画不下就截断加省略号），
 *    和这个数没关系：**能打多少和能画多少是两件事**，别再合成一件。
 *    （以前合成一件，上限 5 个 —— 用户 要求去掉，就是去掉这条。）
 */
export const GLYPH_STORE_MAX = 64

/**
 * 字最多摊到点的几倍宽（**只算字，不含外面那圈框**）。
 *
 * 以前封在 3 em，因为列距按画出来最宽的形状留（geometry.js 的 railLayout），不封的话一个
 * 5 字标签会把整棵树的列距撑开。2026-10-05 起列距**不再**按字框全宽留（rail.js 的 widestOf
 * 只算字框缩成方块的宽），字框的宽度由它那一行的空位决定（rowSlots），这个封顶就只剩
 * "再长也别离谱"的兜底，放到 10 em。
 */
export const GLYPH_SPAN = 10

/**
 * 字最多缩到基准字号的多少倍。
 *
 * 只有 `GLYPH_SPAN` 封顶、没有这条下限的话，字数一多就是"框不变、字越缩越小"，
 * 二十个字挤进三个汉字宽 —— 画得出来，但没人认得出那是什么。所以缩到这儿为止，
 * 剩下的交给 `glyphFit` 截断。
 */
export const GLYPH_MIN_SCALE = 0.6

/**
 * 在那个字号下限上，一个框最多装得下几个全角宽。超出的由 `glyphFit` 截掉。
 */
export const GLYPH_FIT_EM = GLYPH_SPAN / GLYPH_MIN_SCALE

/**
 * 字左右两边各留多少空，单位是点直径的倍数（也就是一个方块字的宽）。
 *
 * ⚠️ 这是个**定值**，不是比例 —— 这正是"框看起来统一"的全部来源：
 *    不管框里是一个汉字、一个字母还是三个字，边上那圈空白一样宽。
 *
 * 两边加起来正好一个字符宽。**没做成"每边整整一个字符"**：高度这边被行高卡死
 * （见 `GLYPH_PAD_Y`），横向再翻一倍的话，单字节点就成了一颗三倍宽的扁药丸，
 * 横竖比例很难看。嫌窄就把这个数调大，别的全自动跟着走。
 */
export const GLYPH_PAD_X = 0.5

/**
 * 字上下两边各留多少空。
 *
 * ⚠️ 比左右小，是因为竖向**被行高卡死**：一行只有 `Z.row`（24）那么高，
 *    节点和连到下一行的那截线在里面分。给到这个数，节点连框一共 1.7 倍点直径 ——
 *    正好和五角星（`grow` ≈ 1.67）一样高，也就是说树上早就有这么大的节点了，
 *    行距不会被它撑到一个新的量级，只是线短了一截。
 */
export const GLYPH_PAD_Y = 0.35

/** 带框的字竖向占点直径的几倍。所有带框的字**高度一律相同**，一排看过去才齐。 */
export const GLYPH_BOX = 1 + 2 * GLYPH_PAD_Y

/**
 * 两行字框的高（点径的倍数）＝ `GLYPH_LINE_MAX` 行字 + 上下各一圈 `GLYPH_PAD_Y`。
 *
 * 和单行 `GLYPH_BOX = 1 + 2·PAD_Y` 是同一个算法，只是字从 1 行变 2 行 —— 所以是 2.7em。
 */
export const GLYPH_BOX2 = GLYPH_LINE_MAX + 2 * GLYPH_PAD_Y

/**
 * 两行字框的字号放大倍数（T17）：点径 11 → 14px。
 *
 * 11px 下两行字挤成一团（用户 2026-12-13 装机反馈「字偏小 / 挤」），所以两行框单独抬一档；
 * **单行 `char:` 的字号算法一个字都不动**（它一直就是点径那么大）。
 * 用户显式设了 `treeRootIconSize` 时调用方把 `scale` 传 1：显式值优先，不再抬。
 */
export const ROOT_FONT_SCALE = 1.25

/** 两行徽章的行高倍数（T18）：1.15 —— 1 会把两行贴在一起。 */
export const ROOT_LINE_HEIGHT = 1.15

/** 两行徽章的上下内边距（em）：和单行字框同一个比例。 */
export const ROOT_PAD_Y = 0.35

/** 两行徽章默认字号（像素）：设置里 `rootLabelSize` 的默认值，档位 8 / 10 / 12（settings-model.js 的 steps）。 */
export const ROOT_LABEL_FONT = 10

/** 两行徽章的换行分隔符（和 `char2:` 值里的一致）。 */
export const ROOT_LINE_BREAK = '|'

/**
 * 浮层的**像素外框**：字框四周各留 2px 呼吸位（`pad`）。
 *
 * ⚠️ 这**不是可点区域**。T18 时徽章还接鼠标，那圈 2px 是可点容差；T21 起浮层整块
 *    `pointer-events: none`（见 `rootBadgeStyleOf`），它底下的东西照常接鼠标 ——
 *    所以这个外框只剩两个用途：给 `rootBadgeStyleOf` 定像素宽高 + padding，
 *    以及给渲染算左上角（`left/top` 都要减去 `pad`，视觉位置才和 T18 一致）。
 *    要判断"点中了没有"，看根节点那个点自己的命中区，**不要**看这里。
 * @param badge - `rootBadgeOf` 的结果
 * @returns `{pad, width, height}`：外框尺寸；没有徽章时是 4×4
 */
export function rootBadgeHit(badge) {
	const pad = 2
	const width = (badge === undefined ? 0 : badge.width) + 2 * pad
	const height = (badge === undefined ? 0 : badge.height) + 2 * pad
	return { pad, width, height }
}

/**
 * 根节点的两行徽章（T18）：**不再当节点画**，而是一块浮层。
 *
 * 与 `shapeSpec('char2:…')` 的区别只有一个，但要紧：**这里绝不截断**。
 * 节点那条路会按列宽做 `glyphFit`，17px 的列宽装不下 41px 的框，于是变成「…」——
 * 用户 2026-12-13 装机看到的就是这个。徽章自己不参与列预算，所以每行原样给，
 * 太长就按每行 2 个字硬切（不加省略号，`任何位置出现「…」都算 bug`）。
 * @param icon - 根节点图标值（只认 `char2:动词|名词`，其它给 undefined）
 * @param font - 字号（像素），rail 传设置里的 `rootLabelSize`
 * @returns `{lines, font, width, height, lineGap}`；不是两行图标给 undefined
 */
export function rootBadgeOf(icon, font) {
	const text = typeof icon === 'string' && icon.startsWith(TWO_LINE) ? icon.slice(TWO_LINE.length).trim() : ''
	if (text === '') return undefined
	const px = Number.isFinite(font) && font > 0 ? font : ROOT_LABEL_FONT
	const lines = text.split(ROOT_LINE_BREAK).map((one) => clustersOf(one).slice(0, GLYPH_LINE_MAX).join(''))
	const em = Math.max(1, ...lines.map((one) => clustersOf(one).length))
	return {
		value: icon,
		lines,
		font: px,
		width: em * px + 2 * ROOT_PAD_Y * px,
		height: (2 * ROOT_LINE_HEIGHT + 2 * ROOT_PAD_Y) * px,
		lineGap: ROOT_LINE_HEIGHT * px,
	}
}

/**
 * 两行字框最终的**像素字号**：`round(尺寸 × scale)`。
 *
 * 尺寸是点径（或用户显式设的根节点图标字号）；scale 缺省就是 `ROOT_FONT_SCALE`。
 * 点径 11 → round(13.75) = 14px，框高 2.7 × 14 ≈ 37.8px。
 * @param shape - shapeSpec 的结果（读 `shape.scale`）
 * @param size - 点径（像素）
 * @returns 字号（像素）
 */
export function stackedFontOf(shape, size) {
	// 显式字号（徽章那条路）优先；否则按 scale（节点预览那条路）
	const explicit = Number.isFinite(shape === undefined || shape === null ? undefined : shape.font) ? shape.font : undefined
	if (explicit !== undefined && explicit > 0) return Math.round(explicit)
	const scale = Number.isFinite(shape === undefined || shape === null ? undefined : shape.scale) ? shape.scale : ROOT_FONT_SCALE
	return Math.max(1, Math.round((Number.isFinite(size) ? size : 0) * scale))
}

/**
 * 框的圆角占框高的几分之几。
 *
 * ⚠️ 别跟着描边宽度走。那样算出来的圆角在默认尺寸下只有 3px，放在一个十几像素
 *    的框上几乎看不出是圆的 —— 远看就是个方框。跟着框高走才能一直圆得明显。
 */
export const GLYPH_RADIUS = 0.3

/**
 * 一个码点横向占几个 em。
 *
 * 【为什么要分宽窄】以前一律按汉字算（一个码点 = 一个 em）。没有框的时候看不出来，
 * 加了框之后立刻露馅：`A` 实际只有半个 em 宽，框却按一个 em 画，于是字两边空出一大片，
 * 整个框又窄又长；而汉字的框就是贴着的。**同样是一个字，框的松紧差一倍** —— 用户
 * 报的"有的空白特别多、不统一"就是这条。
 *
 * 判据只分两档，够用了：CJK / 全角 / emoji 这些是**方块字**，一个 em；
 * 拉丁字母、数字、半角标点是**窄字**，按 0.6 em 算（常见无衬线字体里大写字母约
 * 0.67、小写约 0.55、数字 0.56，取中间偏上，宁可框略松也不要字糊出去）。
 * @param code - 码点
 * @returns em 数
 */
export function emWidth(code) {
	if (code === undefined) return 0
	// ASCII 可打印字符 + 拉丁扩展 + 音标：窄
	if (code >= 0x20 && code <= 0x2ff) return 0.6
	// 希腊 / 西里尔：也是窄字
	if (code >= 0x370 && code <= 0x4ff) return 0.6
	// 半角片假名 / 半角符号
	if (code >= 0xff61 && code <= 0xffdc) return 0.6
	// 其余（CJK、假名、全角、emoji、各种符号）一律按方块字算
	return 1
}

/**
 * 一串字横向一共占几个 em。
 * @param glyph - 那几个字
 * @returns em 数；空串按 1 算（别把除法炸掉）
 *
 * ⚠️ 别写成 `Math.max(sum, 1)`。那样一个 `A` 会被当成一个汉字那么宽，
 *    这个函数存在的唯一理由当场作废。兜底只该兜**空串**。
 */
export function glyphEm(glyph) {
	// 两行字框（`char2:`）的 `glyph` 是 '\n' 连起来的两行：横向只看**最宽那一行**，
	// 竖直方向由 `shapeHeight` 按行数算 —— 混在一起算会得到一个谁都对不上的数。
	let widest = 0
	for (const line of String(glyph).split('\n')) {
		let sum = 0
		for (const ch of line) sum += emWidth(ch.codePointAt(0))
		if (sum > widest) widest = sum
	}
	return widest > 0 ? widest : 1
}

/**
 * 这几个字该用多大的字号。
 *
 * 先按点的直径给满，**只有摊不下的时候才缩** —— 缩的判据是 `GLYPH_SPAN` 那个封顶，
 * 所以一个字母和一个汉字用的是同一个字号（它俩只是占宽不同），不会出现"字母显得小一号"。
 *
 * 小例子（点直径 10，封顶 3 倍）：
 *   `甲` → em 1，字号 10；`甲乙丙` → em 3，字号 10（正好顶到封顶）；
 *   `一二三四五` → em 5，字号 10×3/5 = 6；
 *   `Hello` → em 3，字号 10（五个字母才占三个汉字宽，不用缩）。
 * @param glyph - 那几个字
 * @param size - 点的直径
 * @param span - 字最多摊到点的几倍宽；缺省 `GLYPH_SPAN`，给它的缝比字窄时给小一点（见 `glyphSpanFor`）
 * @returns 字号（像素）
 */
export function glyphFont(glyph, size, span) {
	return size * Math.min(1, spanOf(span) / glyphEm(glyph))
}

/**
 * 把 `span` 收拾成一个能用的数：没给 / 不是数 → `GLYPH_SPAN`；给了就夹在
 * `[GLYPH_BOX - 2·GLYPH_PAD_X, GLYPH_SPAN]` 之间 —— 下限是"框缩成一个正方块"时
 * 字还剩多少地方（0.7 em），再小框也不会更窄了，压了也白压。
 * @param span - 想要的倍数
 * @returns 夹好的倍数
 */
export function spanOf(span) {
	if (!Number.isFinite(span)) return GLYPH_SPAN
	return Math.max(GLYPH_BOX - 2 * GLYPH_PAD_X, Math.min(GLYPH_SPAN, span))
}

/**
 * 给一条缝，带框的字最多还能摊多宽（点直径的倍数）。
 *
 * 【为什么要有这个】字框宽度按"给它那条缝"截：框宽 ≤ 缝 − 间隙，字装不下就少画几个加
 * 省略号 —— 和"字太多"是同一条处理。
 *
 * 【现在是哪条路在用】列距从 2026-12-13 起**不再被压**（`railLayout` 的 `lane` 恒为
 * 「列间距 + 最宽形状」，超宽只裁宽度），所以按列距算这一档恒为"够用"。真正在用的：
 *   · `rowSlots` 分给字框的那块**行内地盘**（`spanFor` 走 `glyphSpanFor(slot.left+right, 0, size)`）；
 *   · 不在 `slotOf` 里的节点（合成节点 / 极端兜底）退回按列距算。
 * 以前它是 issue #1 的修法（youli42：「内容2」压在旁边的「1」上），那段历史见 DESIGN「横向落位」。
 *
 * 小例子（点 11px、间隙 5px）：
 *   缝 44.6 → (44.6−5)/11 − 1 = 2.6 → 夹到 [0.7, 3] 还是 2.6，`甲乙丙` 3 em 略缩；
 *   缝 25   → (25−5)/11 − 1 ≈ 0.82 → 只剩不到一个字的地方，`内容2` 画成 `…`
 *             再缩到 0.6 倍字号，框 = 20px ≤ 缝 25，不叠上隔壁。
 * @param lane - 给字框的缝（像素；导轨上是列距，行内是那块地盘）
 * @param gap - 两边各让多少（像素，通常 `Z.laneGap`）
 * @param size - 点的直径（像素）
 * @returns 倍数，已夹好
 */
export function glyphSpanFor(lane, gap, size) {
	if (!Number.isFinite(lane) || !(size > 0)) return GLYPH_SPAN
	return spanOf((lane - (Number.isFinite(gap) ? gap : 0)) / size - 2 * GLYPH_PAD_X)
}

/**
 * 带框的字横向占点直径的几倍（`shapeSpec` 把它塞进 `grow`，列距和连线让位自动跟着走）。
 *
 * = 字本身的宽 + 左右各一圈 `GLYPH_PAD_X`，**并且不许比高还窄**：
 * 一个 `i` 只有 0.3 em，不兜底的话会画成一个瘦条；兜住之后它就是个圆角方块，
 * 和预设里的"圆角方"一模一样 —— 这也是统一。
 * @param glyph - 那几个字
 * @returns 倍数
 */
/**
 * 截到画得下为止，截了就加省略号。
 *
 * 【为什么是截断而不是"避免碰撞"】
 * 横向正常不会碰撞 —— `glyphGrow` 的宽度被 `GLYPH_SPAN` 焊死在 3 em 以内，
 * 而列距按"这棵树上画得最宽的那个形状"留（geometry.js 的 railLayout），
 * 所以框再多字也只有那么宽，列距自动让开。纵向同理：框高恒为 `GLYPH_BOX`
 * 倍点直径，而点直径本来就卡在 `rowH - dotPad` 以内。
 * 唯一会叠的是**给字框的缝比框还窄**的时候（行内地盘被邻居分薄、或者极端兜底），
 * 那也走同一条路：按那条缝给一个更小的 `fitEm`（见 `glyphSpanFor`），多截几个字，框就窄回去了。
 * 所以真正的问题从来不是"要避让"，而是"缩到看不清"。
 *
 * 业界对"格子里塞不下的文本"就这一条成熟做法：**截断 + 省略号，全文放在
 * 悬停出来的那张卡片里**（IDE 的面包屑、git 客户端的提交行、文件管理器的
 * 长文件名，全是这么干的）。标签避让那一套是给地图用的 —— 那里标签可以挪，
 * 这里标签就是节点本身，挪不了。
 *
 * 小例子（FIT_EM = 5）：
 *   `甲乙丙` → 3 em，原样；
 *   `甲乙丙丁戊己` → 6 em 放不下，留出省略号那 1 em → `甲乙丙丁…`；
 *   `abcdefghij` → 6 em（字母各 0.6）→ `abcdefg…`。
 * @param glyph - 原文
 * @param fitEm - 最多装几个全角宽；缺省 `GLYPH_FIT_EM`（= 全宽下限字号能装的数）
 * @returns 画出来的那几个字
 */
export function glyphFit(glyph, fitEm) {
	const limit = Number.isFinite(fitEm) && fitEm > 0 ? fitEm : GLYPH_FIT_EM
	const text = String(glyph === undefined || glyph === null ? '' : glyph)
	// 两行字框**按行**截断（T15 坑②）：一行截成「森…」不该牵连另一行
	if (text.includes('\n')) return text.split('\n').map((line) => fitOneLine(line, limit)).join('\n')
	return fitOneLine(text, limit)
}

/**
 * 一行的截断逻辑（原来 `glyphFit` 的实现原样搬进来，单行行为不变）。
 * @param text - 一行字
 * @param limit - 最多装几个全角宽
 * @returns 画出来的那几个字
 */
function fitOneLine(text, limit) {
	const chars = [...text]
	const wide = (ch) => emWidth(ch.codePointAt(0))
	let sum = 0
	for (let at = 0; at < chars.length; at += 1) {
		if (sum + wide(chars[at]) <= limit + 1e-9) {
			sum += wide(chars[at])
			continue
		}
		// 放不下了：省略号自己也要占一格，所以往回吐到腾得出位置为止
		const kept = chars.slice(0, at)
		let width = sum
		while (kept.length > 0 && width + wide('…') > limit + 1e-9) {
			width -= wide(kept[kept.length - 1])
			kept.pop()
		}
		return `${kept.join('')}…`
	}
	return chars.join('')
}

export function glyphGrow(glyph, span) {
	const em = glyphEm(glyph)
	const wide = (glyphFont(glyph, 1, span) * em) + 2 * GLYPH_PAD_X
	return Math.max(wide, GLYPH_BOX)
}

/**
 * 预设形状。三种画法：
 *   · `radius` + `spin` —— border-radius 画方/圆，`spin` 再转 45° 成菱形
 *   · `poly` —— 单位框里的顶点，交给一个 `<svg><polygon>` 画。描边和填充和别的形状
 *     **同一套**（同样的 ink / fill / 线宽），所以质感一致
 *   · 表外的 `char:<字>` / `img:<id>` —— 见 shapeSpec
 * 表里**不写中文名**：选择器上直接画出形状本身，不需要"圆形""菱形"这种字。
 *
 * ⚠️ 三角别用 `clip-path` 剪。剪出来的东西**斜边上没有描边**（border 被一起剪掉），
 *    box-shadow 也整圈剪没 —— 只能整块填实，摆在一排空心圆里一眼就看得出格格不入。
 *
 * `grow` = 画多大。三角按**面积**配齐：底 1 高 0.87 的三角占单位框 0.435，
 * 而正圆占 π/4 ≈ 0.785，所以要放大 √(0.785/0.435) ≈ 1.34 倍看着才一样大。
 */
export const SHAPES = [
	{ value: 'circle', radius: '50%', spin: false },
	{ value: 'rounded', radius: '30%', spin: false },
	{ value: 'square', radius: 'px', spin: false },
	{ value: 'diamond', radius: 'px', spin: true },
	poly('triangle', [[0, 0.1], [1, 0.1], [0.5, 0.97]]),
	// 倒三角：和三角共用一套坐标上下翻过来。至今为止"压缩"用正三角，
	// 倒三角留给用户自己指派 —— 一正一倒在 11px 上也分得清，这是小尺寸下
	// 少数几对真的看得出区别的形状。
	poly('triangle-down', [[0, 0.9], [1, 0.9], [0.5, 0.03]]),
	poly('chevron', [[0.08, 0.05], [0.95, 0.5], [0.08, 0.95], [0.32, 0.5]]),
	poly('pentagon', regularPoly(5)),
	// 六边形取**平顶**那一版（转 30°）。尖顶六边形在 11px 上和圆几乎一样，
	// 平顶那条横边才是它在小尺寸下唯一的辨识点。
	poly('hexagon', regularPoly(6, Math.PI / 6)),
	poly('cross', crossPoly(0.4)),
	// 四角星。五角星留给"收藏"那层记号，这里用四角的，免得两件事撞脸。
	poly('sparkle', starPoly(4, 0.34)),
	// 沙漏。⚠️ 别写成"左上→右下→左下→右上"那个自交四边形：画出来是对的，
	// 但鞋带公式对自交图形给的是**带符号面积的净值**，上下两个三角朝向相反、
	// 正好抵成 0，`growOf` 于是除出一个天文数字（实测 2.4 亿倍）。
	// 老老实实带个腰画成简单多边形。
	poly('bowtie', [[0, 0.02], [1, 0.02], [0.58, 0.5], [1, 0.98], [0, 0.98], [0.42, 0.5]]),
]

/**
 * 画得出来、但**不摆进选择器**的那几个。
 *
 * 它们仍然在 `SHAPES` 里 —— 存量设置、手填的值都照画，只是不占选择器的格子。
 * 选择器是一排横着的小方块，格子一多就换行，而换行之后"一种节点一行"就散了。
 * 判据是**小尺寸下认不认得出**：右箭头在 11px 上就是个歪三角，五边形和六边形
 * 跟圆几乎没区别 —— 摆上去只是让人多扫三格。
 *
 * ⚠️ 加形状时想清楚要不要进这张单子；别反过来从 `SHAPES` 里删，删了存量设置会退回圆点。
 */
export const RARE_SHAPES = ['chevron', 'pentagon', 'hexagon']

/** 选择器里真正摆出来的那些。 */
export const PICK_SHAPES = SHAPES.filter((one) => !RARE_SHAPES.includes(one.value))

/**
 * 一个多边形形状的条目。`grow` 一律**算出来**，不手抄小数。
 *
 * ⚠️ 以前 `grow` 是注释里算一遍、代码里抄一个两位小数（三角 1.34、星星 1.67）。
 *    加一个新形状就得再手算一次面积比，而算错的那个"看着小一圈"没有任何断言会响。
 * @param value - 形状 id（存进设置里的就是它）
 * @param points - 单位框（0..1）里的顶点
 * @returns SHAPES 的一条
 */
function poly(value, points) {
	return { value, radius: 'px', spin: false, grow: growOf(points), poly: points }
}

/**
 * 多边形面积（鞋带公式）。
 *
 * ⚠️ **只对简单多边形有效**。自交图形给的是带符号面积的**净值** —— 朝向相反的两块
 *    会互相抵消。沙漏画成"左上→右下→左下→右上"的自交四边形时，这里算出来是 0
 *    （浮点残渣 1.6e-17），`growOf` 除一下就是 2.4 亿倍。所以 SHAPES 里的顶点
 *    必须首尾不交叉，test-highlight 用例 24 有一条专门盯着"每个形状面积都 > 0"。
 * @param points - 单位框里的顶点
 * @returns 面积，恒非负
 */
export function polyArea(points) {
	let sum = 0
	for (let i = 0; i < points.length; i += 1) {
		const [x1, y1] = points[i]
		const [x2, y2] = points[(i + 1) % points.length]
		sum += x1 * y2 - x2 * y1
	}
	return Math.abs(sum) / 2
}

/**
 * 这个多边形要放大多少，才和同边长的正圆**看着一样大**。
 *
 * ⚠️ 配的是**面积**不是边长。底 1 高 0.87 的三角只占单位框的 0.435，
 *    正圆占 π/4 ≈ 0.785 —— 同边长画出来，三角明显小一号。
 * @param points - 单位框里的顶点
 * @returns 放大倍数，恒 >= 1（面积算不出来时退回 1）
 */
export function growOf(points) {
	const area = polyArea(points)
	// ⚠️ 判的是"小到不像话"，不是 `<= 0`。自交图形抵消之后剩的是 1.6e-17 这种
	//    浮点残渣，它**大于 0** —— 放行的话 grow 会变成两亿多，那个点会占满整块屏。
	//    单位框里任何画得出来的形状面积都远大于 1e-6。
	return area <= 1e-6 ? 1 : Math.sqrt(Math.PI / 4 / area)
}

/**
 * 正 n 边形的顶点，外接圆半径 0.5（顶格）。
 *
 * 和 `starPoly` 一个道理：算出来而不是抄一串小数，改边数只要改一个整数。
 * @param sides - 几条边，至少 3
 * @param turn - 整体再转多少弧度（六边形要转 30° 才是平顶）
 * @returns 单位框（0..1）里的顶点
 */
export function regularPoly(sides, turn) {
	const n = Math.max(3, Math.round(sides))
	const spin = turn === undefined ? 0 : turn
	const out = []
	for (let i = 0; i < n; i += 1) {
		// 从正上方开始（-90°），顺时针排
		const angle = (2 * Math.PI * i) / n - Math.PI / 2 + spin
		out.push([0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)])
	}
	return out
}

/**
 * 十字（加号）的十二个顶点。
 * @param thick - 横竖两臂占单位框的比例，0..1
 * @returns 单位框（0..1）里的顶点
 */
export function crossPoly(thick) {
	const t = Math.min(0.98, Math.max(0.02, thick === undefined ? 0.4 : thick))
	const lo = (1 - t) / 2
	const hi = 1 - lo
	return [
		[lo, 0], [hi, 0], [hi, lo], [1, lo], [1, hi], [hi, hi],
		[hi, 1], [lo, 1], [lo, hi], [0, hi], [0, lo], [lo, lo],
	]
}

/**
 * 多边形顶点换算成 SVG 的 `points`。
 *
 * ⚠️ 要往里缩 `inset`（= 半条描边）。SVG 的描边是**骑在**路径上的，顶点落在画布
 *    边缘的话外侧那半条会被切掉，三个角看着厚薄不均。
 * @param points - 单位框（0..1）里的顶点
 * @param edge - 画布边长（像素）
 * @param inset - 四周留多少
 * @returns `"x,y x,y …"`
 */
export function polyPoints(points, edge, inset) {
	const span = Math.max(0, edge - inset * 2)
	return points.map(([x, y]) => `${(inset + x * span).toFixed(2)},${(inset + y * span).toFixed(2)}`).join(' ')
}

/**
 * 一个形状画出来占多大。`grow` 是为了让不同形状的**面积**看齐，不是边长。
 * @param shape - shapeSpec 的结果
 * @param size - 点的直径
 * @returns 边长（像素）
 */
export function shapeBox(shape, size) {
	return size * (shape.grow === undefined ? 1 : shape.grow)
}

/**
 * 一个形状在**屏幕上横向实际占多宽**。列距要按它来留，不能按 `shapeBox`。
 *
 * ⚠️ 和 `shapeBox` 的差别在菱形这类 `spin` 形状上：它是个正方形转了 45°，
 *    边长还是 `shapeBox`，但**外接宽度是对角线**，多出 41%。
 *    按边长留列距的话，两列菱形的尖角会正好戳到一起。
 *    （`reachFor` 里那个 `size * 0.71` 就是这条的一半，两处是同一个事实。）
 * @param shape - shapeSpec 的结果
 * @param size - 点的直径
 * @returns 横向占宽（像素）
 */
export function drawnWidth(shape, size) {
	if (shape.glyph !== undefined && shape.icon === true) return size
	const edge = shapeBox(shape, size)
	return shape.spin ? edge * Math.SQRT2 : edge
}

/**
 * 这个字符串是不是"一个图标"：按 grapheme cluster 数，单个 Unicode 字符 / emoji
 * 直接画成图标，不套圆角字框；两个以上才是文字标签，继续走字框。
 *
 * 用 `Intl.Segmenter` 是为了把 ZWJ 组合 emoji、带变体选择符的符号都算成一个。
 * 老环境没有 Segmenter 就退回码点数，至少单字符是准的。
 * @param text - 用户填的原文
 * @returns 单个 grapheme → true
 */
export function isIconGlyph(text) {
	const raw = String(text === undefined || text === null ? '' : text)
	if (raw === '') return false
	return clustersOf(raw).length === 1
}

/**
 * 切成"用户眼里的一个字"（grapheme cluster）。
 *
 * 两行字框要按行截断、按行算宽，都得先按 grapheme 切；ZWJ 组合 emoji 按码点切会剩半个。
 * 老环境没有 `Intl.Segmenter` 就退回码点。
 * @param text - 原文
 * @returns grapheme 数组
 */
function clustersOf(text) {
	const raw = String(text === undefined || text === null ? '' : text)
	if (raw === '') return []
	try {
		if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
			// Segmenter 给的是 `{segment, index, input}`，只要字本身
			return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(raw)].map((one) => one.segment)
		}
	} catch {
		/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
	}
	return [...raw]
}

/**
 * 一个形状在**屏幕上竖向实际占多高**。连线在两端让位要按它来留。
 *
 * ⚠️ 只有自定义字和 `drawnWidth` 不对称：字是**横着摊开**的，`grow` 描述的是
 *    它横向占几倍宽，竖直方向永远只有一个字那么高。按 `shapeBox` 让位的话，
 *    挂了个 3 字标签的点上下会凭空空出两倍的缝。
 * @param shape - shapeSpec 的结果
 * @param size - 点的直径
 * @returns 竖向占高（像素）
 */
export function shapeHeight(shape, size) {
	// 单个 Unicode / emoji 直接当图标画，没有字框，竖向就是一个 size。
	if (shape.glyph !== undefined && shape.icon === true) return size
	// 多字标签是横着摊开的：`grow` 说的是横向几倍宽，竖直方向永远只有一个字那么高，
	// 再加上外面那圈框 —— 所以是 `GLYPH_PAD_X / GLYPH_PAD_Y` 算出的 `GLYPH_BOX`，不是 `grow`。
	// 两行字框：高 = 两行字 + 上下 padding（≈2.7em），宽仍由 `grow` 决定
	// 两行字框：高 = 放大后的字号 × 2.7（点径 11 → 14 × 2.7 ≈ 37.8px）
	if (shape.lines !== undefined) return stackedFontOf(shape, size) * GLYPH_BOX2
	if (shape.glyph !== undefined) return size * GLYPH_BOX
	return shapeBox(shape, size)
}

/**
 * 上传的图的地址。
 * @param id - 图片 id（内容哈希）
 * @returns URL
 */
export function iconUrl(id) {
	// ⚠️ 要带上 net.js 试出来的前缀：局域网页面走的是 /remote 通道，
	//    而这是 CSS background 里的 url()，被围栏拒了不会重试，图就那么空着了。
	return `${apiPrefix()}${ICON_URL}?id=${encodeURIComponent(id)}`
}

/**
 * 收藏的黄。**全局只有这一个色值**，明暗两边都从它算出来。
 *
 * 【为什么不再手写两版】原来是 `{dark:'#e3b341', light:'#b8860b'}`。亮色那版是把
 * 同一个黄压深到能在白底上读出来（对白底 3.25:1），代价是它**已经不像黄了** ——
 * 深金 `#b8860b` 的相对亮度只有 0.27，摆在白底上眼睛读成的是"一圈黑线"
 * （用户 报的"浅色模式下特别黑"）。
 *
 * 【为什么是这个值】这是 Open Color 的 yellow-4。挑它的判据是可以量的：
 *   · 亮度 0.69 —— 够亮，深底上 13.3:1，一眼是黄的
 *   · 色相 47°  —— 暖金，不是 58° 那种发酸的柠檬黄
 *   · 由它算出的描边 `#b88f00` 在白底上 3.01:1，对星身 2.11:1，两头都描得出边
 * （老的 `#e3b341` 亮度只有 0.49，算出来的描边对星身才 1.54:1，边几乎看不见。）
 *
 * 【它怎么落到两种底色上】不靠"星身一个色、描边另一个色"那套分工了 —— 那正是
 * "同一个色号，普通节点和收藏节点看起来不一样"的来源。现在和别的颜色走同一条路：
 * 上屏前过一遍 `readable`，暗底上它自己就够亮（13.3:1，一个像素不变），
 * 亮底上整体压深到 3:1。**描边和填充永远是这同一个颜色**，只差一个透明度。
 */
export const STAR_COLOR = '#ffd43b'

/** 树根节点的默认收藏色：普通收藏仍是黄色，树根单独用绿色。 */
export const TREE_ROOT_FAVORITE = '#3fb950'

/**
 * 算对比度用的参考底色。
 *
 * ⚠️ 真实底色是宿主的 CSS 变量（`--dsw-alias-bg-layer-1`），JS 读不到也算不了，
 *    所以拿这两个当代表。偏一点无所谓：`fitContrast` 只用它定"往亮调还是往暗调、调到哪"。
 */
export const BACKDROP = { dark: '#0d1117', light: '#ffffff' }

/** 图形类元素的对比度下限（WCAG 1.4.11 非文本对比度就是 3:1）。 */
export const CONTRAST_MIN = 3

/**
 * 普通态下填充的不透明度。
 *
 * **全局只有这一个数**。以前四个角色各写一个（普通=不填、当前=0.18、压缩=0.3、
 * 空=0.15），于是同一个色号挂到不同角色上深浅差一倍，谁都说不清"我设的颜色"
 * 到底应该长什么样 —— 用户 报的"看起来有色差"就是这条。
 */
export const FILL_ALPHA = 0.24

/**
 * 把一个颜色推到对当前底色**至少 3:1**，方向按明暗定。
 *
 * 【为什么要有这一步】用户挑的色号是个绝对值，而它要落在两种底色上。亮黄
 * `#ffd43b` 对深底 13:1（好看），对白底只有 1.4:1（基本看不见）。业界的做法是
 * **令牌随主题解析**（Material 的 tonal palette、Primer 的 functional color）：
 * 同一个语义色在亮暗两套里本来就是两个不同的明度，而不是画的时候临时补救。
 * 这里就是那一步 —— 一个颜色上屏前先过它，之后描边和填充都从结果派生。
 *
 * ⚠️ 只推明度，色相和饱和度不动（`fitContrast` 保证）。推的是"刚好够"的那一档，
 *    不是推到底 —— 调过头只会离用户挑的那个颜色越来越远。
 * @param hex - 用户挑的颜色 `#rrggbb`
 * @param dark - 是不是暗色主题；省略按暗色算（`THEME` 就是暗色版）
 * @returns `#rrggbb`
 */
export function readable(hex, dark) {
	const light = dark === false
	const page = light ? BACKDROP.light : BACKDROP.dark
	if (contrastRatio(hex, page) >= CONTRAST_MIN - 1e-9) return hex
	// 亮底上往深里推，深底上往亮里推 —— 反过来推只会撞进底色里
	return fitContrast(hex, page, CONTRAST_MIN, light ? 'darker' : 'lighter')
}

/**
 * 实心底上放什么颜色的内容（自定义的那个字）。
 *
 * 就是业界说的 on-color：底色实了之后，压在上面的字必须换成和底色对比最大的那个，
 * 不然字会糊进底色里 —— **而且恰好是"正看着的这一轮"最糊**，因为它填得最实。
 * @param hex - 底下那块实色
 * @returns `#ffffff` 或 `#0d1117`
 */
export function onAccent(hex) {
	return contrastRatio(hex, BACKDROP.light) >= contrastRatio(hex, BACKDROP.dark) ? BACKDROP.light : BACKDROP.dark
}

// ===== 配色：一套，亮色和暗色各一版 =====
//
// 为什么要分明暗两版：同一个色号在白底和深底上**观感完全不同**。亮蓝 `#58a6ff`
// 在深底上清亮，糊到白底上就发飘、和灰的区分度掉一半。所以亮色版整体压了明度、
// 提了饱和度（深一点才压得住白底），暗色版则相反。
//
// 只有这些"角色色"是真实色值，因为它们要参与 `rgba()` 运算（路径垫色、外发光）；
// 其余中性色全走宿主的 `--dsw-alias-*` 变量（见 const.js 的 C）。
//
// ⚠️ 改色值的时候**两版一起看**：亮版要压得住白底，暗版要在深底上亮得起来，
//    只改一边必然有一个模式变难看。test-highlight 的用例 16 盯着这件事。

/**
 * 唯一那套配色。
 *
 * 空节点跟当前路径同色：它本来就永远在当前路径上，不该长得像另一种东西。
 * 空节点的线型默认是虚线，但和别的角色一样可以在设置里改（emptyLine）。
 */
export const PALETTE = {
	normalColor: '#6e7681', currentColor: '#58a6ff', compactColor: '#ffa657',
	emptyColor: '#58a6ff', unreadColor: '#3fb950', favoriteColor: STAR_COLOR,
}

/**
 * 形状默认值。**形状只表达压缩 / 摘要状态**，不再和颜色、已阅状态绑在一起。
 *
 * 普通轮 = 大方形，L2 = 菱形，L1 = 折两角，原生压缩 = 三角，空节点 = 圆。
 * 用户可以在设置里给每一档换任意形状（包括自定义字 / 图片）。
 */
const SHAPE_DEFAULTS = {
	plainShape: 'square',
	l2Shape: 'diamond',
	l1Shape: 'fold2',
	nativeShape: 'triangle',
	emptyShape: 'circle',
	treeRootShape: 'hexagon',
	favoriteShape: 'star',
}

/**
 * 线型默认值。**线型只表达已阅 / 未阅状态**，和形状正交。
 *
 * 已阅 = 实线，未阅 = 虚线；当前路径和空节点各自留一份，用户能单独改。
 */
const LINE_DEFAULTS = {
	normalLine: 'solid',
	currentLine: 'solid',
	compactLine: 'solid',
	unreadLine: 'dashed',
	emptyLine: 'dashed',
	favoriteLine: 'solid',
}

/**
 * 出厂默认的颜色 + 形状。
 *
 * ⚠️ **不分明暗，只有这一套。** 以前是 `{dark, light}` 两版，切主题时整棵树换色。
 *    用户 的原话："不需要明暗不一样了，全调成一样的" —— 起因是同一个收藏，暗色下量到
 *    #ffd43b、浅色下量到 #b88f00，他要的是"一个颜色就是一个颜色"。
 *    代价写明白：浅色主题下这几个色的对比度不再有人担保（当前色 #58a6ff 对白底只有
 *    2.4:1）。这是**他明确要的取舍**，别哪天"顺手修一下"又给改回两版。
 *
 * @returns 颜色 + 形状 + 线型
 */
export function paletteOf() {
	return Object.assign({}, SHAPE_DEFAULTS, LINE_DEFAULTS, PALETTE)
}

/**
 * 默认主题。
 *
 * 留着它是因为一堆地方要一个"没有设置时也能画"的兜底（`shapeOf(kind, active)`
 * 不传 theme 时用的就是它）。
 */
export const THEME = paletteOf()


// ===== 收藏：五角星 =====
//
// 收藏和「角色」（普通/当前/压缩/空）**正交** —— 它不是第五种节点，而是盖在任何一种
// 节点上的一层记号，所以它既不进 ROLES，也不进 THEME / 设置卡。
// （进了 THEME 就得在设置里给它配颜色和形状，而"收藏"的意思本来就钉死在
//  "黄色五角星"这四个字上，可配等于可改坏。唯一的例外是树根节点：它没有
//  父路径，默认用绿色，和普通轮区分开；普通收藏仍是黄色。
//  test-highlight 用例 15 那条「THEME 的每个键都要在设置里露面」的不变式也就自然保住了。）

/**
 * 五角星的顶点。外接圆半径 0.5（顶格），内角半径按正五角星的 1/φ² ≈ 0.382 收进去。
 *
 * 算出来而不是抄一串小数：改成六角星只要把 `points` 换成 6，
 * 而一串手抄的坐标改错一个小数点是看不出来的。
 * @param points - 几个角
 * @param inner - 内角半径占外角的比例
 * @returns 单位框（0..1）里的顶点，可直接交给 polyPoints
 */
export function starPoly(points, inner) {
	const tips = points === undefined ? 5 : points
	const ratio = inner === undefined ? 0.382 : inner
	const out = []
	for (let i = 0; i < tips * 2; i += 1) {
		// 从正上方开始（-90°），外角内角交替
		const angle = (Math.PI / tips) * i - Math.PI / 2
		const r = 0.5 * (i % 2 === 0 ? 1 : ratio)
		out.push([0.5 + r * Math.cos(angle), 0.5 + r * Math.sin(angle)])
	}
	return out
}

/**
 * 收藏节点的**默认**形状。
 *
 * `grow` 和别的多边形一样交给 `growOf` 算：正五角星（R=0.5, r=0.191）占单位框
 * 约 0.281，正圆占 π/4 ≈ 0.785，所以放大 √(0.785/0.281) ≈ 1.67 倍看着才一样大。
 * 直接和圆同边长的话，星星的五个角把面积摊开，看着会小一圈。
 *
 * ⚠️ 它**不在 `SHAPES` 里**，所以 `shapeSpec('star')` 认不得它（会退回圆）。
 *    这是故意的：五角星是"收藏"这层记号的专属，进了 SHAPES 就会出现在四个角色的
 *    形状选择器里，于是"哪个是收藏"当场失效。收藏自己那条路走 `favShape`。
 */
export const STAR = poly('star', starPoly())

/**
 * 方形折两角：L1 操作折叠的记号。
 *
 * 现在是一等形状：在 SHAPES / PICK_SHAPES 里，任何压缩状态都能选它。
 *
 * 轮廓是一个被切掉右上 / 左下两个角的方形；两条短折痕给折过这件事补一点
 * 小尺寸下也能看见的证据。grow 和别的多边形一样由 poly() 按面积算。
 */
export const FOLD2 = Object.assign(
	poly('fold2', [[0, 0], [0.74, 0], [1, 0.26], [1, 1], [0.26, 1], [0, 0.74]]),
	{
		folds: [
			[[0.74, 0], [0.74, 0.26]],
			[[0.26, 1], [0, 0.74]],
		],
	},
)

// 折两角现在是一等形状：用户可以把它指派给任何压缩 / 摘要状态，也可以在详情卡里
// 当收藏图标。以前它不在 SHAPES 里，只有折纸模式内部能用 —— 那种"内部形状"正是
// 配置界面不该有的东西。
SHAPES.push(FOLD2)
PICK_SHAPES.push(FOLD2)

/**
 * 一个收藏节点该用哪个形状。
 *
 * 收藏**可以换图标**（详情卡里那一排）。颜色**默认**恒为那个黄 ——
 * 那是"一眼能扫出来"的全部依据，所以不改的话谁都是黄的；
 * 真要按点分色（比如红=待办、绿=已验证）也给得出，见 `want`。
 * @param want - 用户挑的形状值：预设 id / `char:<字>` / `img:<id>`；空 = 默认
 * @param span - 自定义字最多摊几倍宽（给它的缝比字窄时给小一点，见 `glyphSpanFor`）；缺省全宽
 * @returns 画法；空或认不得一律退回五角星
 */
export function favShape(want, span, opts) {
	const text = typeof want === 'string' ? want.trim() : ''
	if (text === '' || text === STAR.value) return STAR
	const spec = shapeSpec(text, span, opts)
	// ⚠️ `shapeSpec` 认不得的东西退回的是**圆**，而收藏的默认不是圆是星。
	//    不拦这一下的话，手改配置写错一个字，一屏收藏全变成普通圆点。
	return spec.value === text ? spec : STAR
}


/**
 * WCAG 相对亮度。
 * @param hex - `#rrggbb`
 * @returns 0..1；认不出来的返回 0
 */
export function relLuminance(hex) {
	const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
	if (matched === null) return 0
	const parts = [0, 2, 4].map((at) => {
		const channel = Number.parseInt(matched[1].slice(at, at + 2), 16) / 255
		return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
	})
	return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
}

/**
 * 两个颜色的对比度，1..21。
 * @param one - `#rrggbb`
 * @param other - `#rrggbb`
 * @returns 比值，恒 >= 1
 */
export function contrastRatio(one, other) {
	const a = relLuminance(one)
	const b = relLuminance(other)
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * `#rrggbb` → HSL（h 0..360，s/l 0..1）。
 * @param hex - `#rrggbb`
 * @returns `{h, s, l}`
 */
export function hexToHsl(hex) {
	const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
	if (matched === null) return { h: 0, s: 0, l: 0 }
	const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(matched[1].slice(at, at + 2), 16) / 255)
	const high = Math.max(r, g, b)
	const low = Math.min(r, g, b)
	const span = high - low
	const l = (high + low) / 2
	if (span === 0) return { h: 0, s: 0, l }
	const s = span / (1 - Math.abs(2 * l - 1))
	const h = high === r
		? ((g - b) / span + (g < b ? 6 : 0))
		: high === g
			? (b - r) / span + 2
			: (r - g) / span + 4
	return { h: h * 60, s, l }
}

/**
 * HSL → `#rrggbb`。
 * @param hsl - `{h, s, l}`
 * @returns `#rrggbb`
 */
export function hslToHex(hsl) {
	const h = ((hsl.h % 360) + 360) % 360
	const s = Math.min(1, Math.max(0, hsl.s))
	const l = Math.min(1, Math.max(0, hsl.l))
	const c = (1 - Math.abs(2 * l - 1)) * s
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
	const m = l - c / 2
	const slot = Math.floor(h / 60) % 6
	const rgb = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][slot]
	return `#${rgb.map((one) => Math.round((one + m) * 255).toString(16).padStart(2, '0')).join('')}`
}

/**
 * 把一个颜色**只调明度**，直到它对指定底色够 `target` 倍对比度。
 *
 * 色相和饱和度一个都不动 —— 所以调出来的还是"同一个颜色"，只是深浅换了。
 * 已经够了就原样返回（暗色模式下那个黄走的就是这条：对深底 9.7:1，一个像素不变）。
 * 那个提前返回只是**省一次二分**，不是行为保证 —— 二分本来也会收敛回原色。
 *
 * 往哪边调：缺省由底色决定（底色亮就往深里调，底色深就往亮里调）。
 * `dir` 给 `'darker'` / `'lighter'` 可以钉死方向 —— `readable` 就钉死：
 * 亮底往深里调、深底往亮里调，反过来只会撞进底色里。
 * 调到 0 或 1 还够不着就交回能拿到的最好的那个 —— 纯黑纯白都够不着的目标不存在，
 * 但传进来一个奇怪的 target 时不该死循环。
 *
 * 小例子（`#e3b341` 对白底，目标 3）：
 *   原色亮度 0.49，对白底才 1.95:1 → 往深里二分，明度从 0.57 一路压到约 0.42，
 *   得到一个更深的金色，对白底 3.0:1；色相仍是 42°、饱和度仍是 73%。
 * @param hex - `#rrggbb`
 * @param backdrop - 底色 `#rrggbb`
 * @param target - 对比度目标，缺省 `CONTRAST_MIN`
 * @param dir - `'darker'` / `'lighter'` 钉死方向；缺省看底色
 * @returns `#rrggbb`；认不出来的原样返回
 */
export function fitContrast(hex, backdrop, target, dir) {
	const want = Number.isFinite(target) && target > 1 ? target : CONTRAST_MIN
	if (!/^#[0-9a-fA-F]{6}$/.test(String(hex || ''))) return hex
	if (contrastRatio(hex, backdrop) >= want) return hex
	const hsl = hexToHsl(hex)
	// 缺省：底色亮 → 往深里调；底色深 → 往亮里调
	const down = dir === 'darker' ? true : dir === 'lighter' ? false : relLuminance(backdrop) > 0.5
	let lo = down ? 0 : hsl.l
	let hi = down ? hsl.l : 1
	let best = down ? hslToHex({ h: hsl.h, s: hsl.s, l: 0 }) : hslToHex({ h: hsl.h, s: hsl.s, l: 1 })
	// 二分 24 次，明度精度到 1e-7 —— 远超 8 位色深分得出的粒度
	for (let step = 0; step < 24; step += 1) {
		const mid = (lo + hi) / 2
		const tried = hslToHex({ h: hsl.h, s: hsl.s, l: mid })
		if (contrastRatio(tried, backdrop) >= want) {
			// 够了就往回收一点，取**刚好够**的那个（调过头只会更暗/更白，更不像原色）
			best = tried
			if (down) lo = mid
			else hi = mid
		} else if (down) hi = mid
		else lo = mid
	}
	return best
}


/**
 * 收藏节点的颜色。
 *
 * **和普通节点同一条规则** —— 这正是它存在的全部意义：收藏只换「用哪个色号」和
 * 「画成什么形状」，怎么上色一个字都不改。所以一个普通节点和一个收藏节点配同一个
 * 色号时，它俩长得一模一样（只差形状），不会再出现 用户 报的那种"同一个颜色，
 * 看起来却有色差"。
 *
 * ⚠️ 别再给收藏开小灶。以前它是"星身填亮黄 + 描边另算一个压深的同色"，于是
 *    同一个 `#ffd43b`，普通节点是"空心黄边"、收藏是"实心黄 + 暗黄边"——
 *    三个颜色，用户设的只有一个，哪个都对不上。
 * @param focused - 正看着这一轮（= 当前点）
 * @param icon - 这个点自己挑的图标；空 = 跟着默认走
 * @param want - 这个点自己挑的颜色；空 / 认不得 = 跟着默认走
 * @param theme - 当前主题；收藏的默认色和默认图标在设置里可改，从这儿取
 * @param span - 自定义字最多摊几倍宽（给它的缝比字窄时给小一点）；缺省全宽
 * @returns 和 `inkOf` 一模一样的 `{accent, ink, fill, solid}`，外加一个 `shape`
 */
export function starSkin(focused, icon, want, theme, span) {
	const skin = theme || paletteOf()
	// 用户改过这个点就用他挑的；没改过就用设置里的默认；设置也认不得就退回出厂那个黄。
	// 认得严一点：这个字符串要直接进 CSS。
	const ok = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
	const seed = (ok(want) ? want : ok(skin.favoriteColor) ? skin.favoriteColor : STAR_COLOR).toLowerCase()
	return Object.assign(paint(seed, focused), {
		shape: favShape(icon === undefined || icon === null || icon === '' ? skin.favoriteShape : icon, span),
	})
}

// ===== 角色表：一个节点长什么样，全从这里查 =====
//
// 四个角色，**不是**四种 kind：`normal` 这一种 kind 站在当前路径上时算 `current`。
// 形状归 kind/active（角色），状态归 focused（实心填充 + 外发光），两者**正交** ——
// 以前是 `kind = focused ? 'current' : node.kind`，压缩节点一滑到就变回蓝圆点，
// "一眼看出是压缩节点"恰好在最该看清的时候失效。别再把状态塞回 kind 里。
//
// 这是**兼容旧调用方**的角色表。新的绘制路径分两维：形状看 compressionShapeOf，
// 颜色 / 线型看 inkFor / lineOf。加原插件那种角色要动这张表 + THEME 的默认值 +
// settings-model.js 的 INK_ROWS + host 的 SETTINGS_SCHEMA。

/**
 * 角色表。
 *   · `color` / `shape` —— 到主题里查哪两个字段（字段名必须和 host 的 schema 对得上）
 *   · `own`  —— 自带颜色，不随"在不在当前路径上"变（靠颜色表明**自己是什么**，
 *               而不是表明**自己在哪**）
 *   · `dashed` —— 虚线边，"还没说话"的记号；不跟着配置走
 *
 * ⚠️ **这里不许再出现"描边多透明""填充多透明"这类数字。** 原来四个角色各写一份
 *    （普通=不填、当前=0.18、压缩=0.3、空=0.15，描边还有 1 和 0.9 之分），
 *    于是同一个色号挂到不同角色上深浅差一倍。深浅归 `paint`，那儿只有一个 `FILL_ALPHA`。
 */
export const ROLES = {
	normal: { color: 'normalColor', shape: 'plainShape' },
	current: { color: 'currentColor', shape: 'plainShape' },
	// 颜色 / 线型仍按原插件那几行走（普通 / 当前 / 压缩 / 未读 / 空 / 收藏）；
	// 形状另走压缩状态那一维。
	compact: { color: 'compactColor', shape: 'nativeShape', own: true },
	empty: { color: 'emptyColor', shape: 'emptyShape', own: true, dashed: true, plus: 2 },
	unread: { color: 'unreadColor', shape: 'plainShape', own: true },
}

/**
 * 压缩 / 摘要状态 → 形状字段。**形状只从这里查**。
 */
export const SHAPE_FIELDS = {
	normal: 'plainShape',
	l2: 'l2Shape',
	l1: 'l1Shape',
	compact: 'nativeShape',
}

/** 不是压缩状态、但仍然要能挑形状的两个特殊节点。 */
export const SPECIAL_SHAPE_FIELDS = {
	empty: 'emptyShape',
	treeRoot: 'treeRootShape',
	favorite: 'favoriteShape',
}

/**
 * 已阅状态 → 颜色字段。**颜色只从这里查**。
 * 当前路径算一个位置状态，空节点单独一份，收藏是可覆盖两者的记号。
 */
export const INK_FIELDS = {
	normal: 'normalColor',
	current: 'currentColor',
	compact: 'compactColor',
	unread: 'unreadColor',
	empty: 'emptyColor',
	favorite: 'favoriteColor',
}

/** 已阅状态 → 线型字段。线型和颜色同源，都是"状态"这一维。 */
export const LINE_FIELDS = {
	normal: 'normalLine',
	current: 'currentLine',
	compact: 'compactLine',
	unread: 'unreadLine',
	empty: 'emptyLine',
	favorite: 'favoriteLine',
}

/** 设置里能选的线型。目前两档就够把已阅 / 未阅分开。 */
export const LINES = [
	{ value: 'solid', label: '实线' },
	{ value: 'dashed', label: '虚线' },
]

/** 线型认的值。 */
export function isLine(value) {
	return LINES.some((one) => one.value === value)
}

/**
 * 某个压缩 / 摘要状态该用什么形状。没给 / 认不得都退回普通轮。
 * @param state - normal / l2 / l1 / compact / empty
 * @param theme - 设置算出来的主题
 * @param span - 自定义字最多摊几倍宽
 * @returns 画法
 */
export function compressionShapeOf(state, theme, span) {
	const field = SHAPE_FIELDS[state] || SHAPE_FIELDS.normal
	return shapeSpec((theme || THEME)[field], span)
}

/**
 * 空节点 / 收藏这种不是压缩状态的节点，也有自己的形状字段。
 * @param state - empty / favorite
 * @param theme - 设置算出来的主题
 * @param span - 自定义字最多摊几倍宽
 * @returns 画法
 */
export function specialShapeOf(state, theme, span) {
	const field = SPECIAL_SHAPE_FIELDS[state]
	if (field === undefined) return undefined
	const want = (theme || THEME)[field]
	return state === 'favorite' ? favShape(want, span) : shapeSpec(want, span)
}

/**
 * 子代理支线头上那个符号。改它等于改契约：前端一处画、测试一处钉。
 *
 * 挑 `Ⓢ`（U+24C8 CIRCLED LATIN CAPITAL LETTER S）的理由：圆圈里一个 S = **sub**agent，
 * 一看就是"一个被圈起来的、独立的执行体"。它是**自成一体的形状**，不借方向说话 ——
 * 箭头那种符号在导轨上会被读成"往哪儿走"，和满屏的分支连线 / 拐角抢同一个含义，
 * 小尺寸下更容易和连线混成一片。圈起来反而让它在一排点里立刻跳出来。
 */
export const SUBAGENT_GLYPH = 'Ⓢ'

/**
 * 子代理支线的记号：一个固定的 Unicode 圆圈 S。
 *
 * 【为什么要它】子代理跑出来的支线和用户自己开的 fork，在树上以前长得**一模一样**
 * —— 两者的区别只在会话日志头的 `origin` 字段里，而那个字段压根没传到前端。
 * 现在 host 把 `origin: 'subagent'` 发出来了，这里把它画成一个符号。
 *
 * 【为什么是一个字，不是一种形状】形状这一维已经归"压没压缩"（DESIGN.md §节点形态）。
 * 再往枚举里塞一个"子代理形"会把那一维搅成两件事。符号走的是**自定义字**那条
 * 早已存在的路（`char:` 前缀），不新增形状、不加设置项、不动 ROLES / INK_FIELDS /
 * LINE_FIELDS —— 颜色照旧由该节点 state 的 `inkFor` 决定，线型照旧由 `lineOf` 决定
 * （状态那一维的**输入**没动：没加角色、没改色板）。
 *
 * ⚠️ 但**线型画不出来**，别把上面那句读成"虚线还在"：`Ⓢ` 是 `icon: true` 的
 *    单字符字形，`dotStyle` 的 drawn 分支把 `borderWidth` 设成 0，`glyphIconStyle` 也不
 *    收 dashed —— 所以「未读」那圈虚线在这个字形上**画不出来**（颜色还在，绿的还是绿）。
 *    用户自填的单个 Unicode 图标一直如此，这不是本符号引入的；要连虚线一起保住就得换成
 *    带框的多字字形（`glyphBoxStyle` 收 dashed），代价是这个节点变成 1.7 倍点高的字框。
 *    **没修**：这要先把"虚线画在字形外面算不算加边框"在两维契约里定下来，见 BACKLOG T13。
 *
 * 【为什么挂在支线的头一个自有轮次上】和「无上下文」牌同一处（ui-detail.js）：
 * 支线的身份是整条支线的属性，挂在岔路口那一个节点上最贴合"从这儿起它是子代理"，
 * 每轮都挂就刷屏了。
 *
 * ⚠️ 已知边界（**本次不改判据**）：判据是 `isBranchHead`，也就是"大纲里第一个**非继承**轮次"。
 *    要是那个轮次被撤回、图上根本不建这个节点，这条支线就永远拿不到 `Ⓢ` —— 一眼看过去
 *    它和用户自己开的 fork 又混在一起了。要修得改成"第一个真正画出来的自有轮次"，
 *    那要动 tree.js 的判据（`fold.js` / 详情卡的「无上下文」牌共用它），不在这一版里做。
 *
 * @param node - 图节点（`node.session` 是整条会话对象，见 graph.js）
 * @returns 画法；不是子代理支线的头就返回 undefined（调用方照原样走压缩形状）
 *
 * ⚠️ **没有 theme 参数**（和 `compressionShapeOf` / `specialShapeOf` 不一样）：那两个要
 *    按主题查"用哪个形状字段"，而这里画的是一个**写死的**符号；配色归 `inkFor`，也不关它。
 *    硬加一个用不上的 theme 只会让人以为"改主题能改这个符号"。
 *    `span` 同理：单字符字形用不上它（`grow` 恒为 1，字号按 `iconSize` 走），所以直接不收。
 */
export function subagentShapeOf(node) {
	if (node === undefined || node === null) return undefined
	const session = node.session
	if (session === undefined || session === null || session.origin !== 'subagent') return undefined
	if (!isBranchHead(node)) return undefined
	// 单字符走 `char:` 那条路：`shapeSpec` 认出它只有一个字，按图标画（不套字框），
	// 于是 `drawnWidth` / `shapeHeight` 都是一个点那么大，列距和连线不用为它让位。
	return shapeSpec(CUSTOM + SUBAGENT_GLYPH)
}

/**
 * 某个已阅状态的皮肤（颜色 + 填充）。focused 只影响填充实不实，不换色。
 * @param state - normal / current / unread / empty
 * @param focused - 正看着这一轮
 * @param theme - 设置算出来的主题
 * @returns `{accent, ink, fill, solid}`
 */
export function inkFor(state, focused, theme) {
	const field = INK_FIELDS[state] || INK_FIELDS.normal
	return paint((theme || THEME)[field], focused)
}

/**
 * 某个已阅状态该画什么线型。空节点 / 未阅默认虚线，已阅和当前默认实线。
 * @param state - normal / current / unread / empty
 * @param theme - 设置算出来的主题
 * @returns 'solid' | 'dashed'
 */
export function lineOf(state, theme) {
	const field = LINE_FIELDS[state] || LINE_FIELDS.normal
	const value = (theme || THEME)[field]
	return value === 'dashed' ? 'dashed' : 'solid'
}

/**
 * 一个节点此刻算哪个角色。
 * @param kind - 节点形态（normal / compact / empty）
 * @param active - 在当前路径上
 * @returns ROLES 的键
 */
export function roleOf(kind, active) {
	if (ROLES[kind] !== undefined && ROLES[kind].own === true) return kind
	return active ? 'current' : 'normal'
}

/**
 * 这个角色画成虚线边吗。
 * @param kind - 节点形态
 * @returns 是否虚线
 */
export function dashedOf(kind) {
	return ROLES[kind] !== undefined && ROLES[kind].dashed === true
}

/**
 * 一个点实际画多大。
 *
 * 空节点比别人大 2px —— 它是个占位，和普通节点一样大就看不出"这儿还能开一条"。
 * ⚠️ **两拨人要用同一个答案**：真正画点的 Rail，和算连线该在哪儿停的 `reachFor`。
 *    以前各写一遍 `kind === 'empty' ? dotSize + 2 : dotSize`，改一处线就戳进点里。
 * @param kind - 节点形态
 * @param dotSize - 基准直径
 * @param grow - 额外等比缩放（列距不够时用），缺省 1
 * @returns 直径（像素）
 */
export function dotSizeOf(kind, dotSize, grow, scale) {
	const role = ROLES[kind]
	const plus = role !== undefined && role.plus !== undefined ? role.plus : 0
	const factor = scale === undefined ? 1 : scale
	return (dotSize + plus) * (grow === undefined ? 1 : grow) * factor
}


/**
 * 给颜色加透明度。主题色是 `#rrggbb`，但路径垫色 / 外发光 / 连线都要半透明，
 * 所以统一在这里转成 rgba —— 用户换了主色，这些派生色自动跟着换。
 * @param hex - `#rrggbb`
 * @param alpha - 0..1
 * @returns rgba() 字符串；认不出来就原样返回
 */
export function fade(hex, alpha) {
	const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
	if (matched === null) return hex
	const value = Number.parseInt(matched[1], 16)
	return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`
}

/**
 * 一个形状值解析成画法。认不得的一律退回圆形 —— 存进设置的是任意字符串，
 * 手改配置文件写错了不该把树画成空白。
 * @param want - 预设 id，或 `char:<字>`
 * @returns `{value, radius, spin, clip?, glyph?}`
 */
export function shapeSpec(want, span, opts) {
	const text = typeof want === 'string' ? want : ''
	if (text.startsWith(CUSTOM)) {
		const raw = text.slice(CUSTOM.length).trim()
		// ⚠️ `value` 一律是**原文**，不是截断后的那几个字 —— 它是存进设置里的那个值，
		//    截了就存不回去、`isShape` 也会当场认不得自己。截断只发生在 `glyph` 上。
		if (raw !== '' && [...raw].length <= GLYPH_STORE_MAX) {
			// `span` = 字最多摊几倍宽。不给就是全宽 `GLYPH_SPAN`；缝比字窄时 Rail 会给小一点
			// （`glyphSpanFor`），那就多截几个字 —— 框跟着窄回去，不再叠到隔壁列上。
			const fit = spanOf(span)
			const icon = isIconGlyph(raw)
			// 单字符 / emoji 直接当图标，不截断、不套框；多字标签才截断并算框宽。
			const glyph = icon ? raw : glyphFit(raw, fit / GLYPH_MIN_SCALE)
			// grow = 横向占几倍宽。图标就是一个 size；多字标签连框在内，
			// `glyphGrow` 已经把那圈 `GLYPH_PAD_X / GLYPH_PAD_Y` 算进去了。
			return { value: text, radius: 'px', spin: false, glyph, icon, grow: icon ? 1 : glyphGrow(glyph, fit), span: fit }
		}
	}
	if (text.startsWith(TWO_LINE)) {
		const raw = text.slice(TWO_LINE.length).trim()
		// 两行框单独放大（T17）：传 1 表示"用户自己设了字号，别抬"
		const scale = Number.isFinite(opts === undefined || opts === null ? undefined : opts.scale) ? opts.scale : ROOT_FONT_SCALE
		if (raw !== '' && [...raw].length <= GLYPH_STORE_MAX) {
			// 每行最多 GLYPH_LINE_MAX 个字；多出来的行忽略（值只会由自动标签生成）
			const lines = raw.split('|').map((one) => one.trim()).filter((one) => one !== '').slice(0, GLYPH_LINE_MAX)
			if (lines.length >= 1) {
				// 字号放大后，同样的缝里装得下的 em 变少：fit 先按倍数折一次
				const fit = spanOf(span) / scale
				// 按行截断：每一行各自有自己的省略号
				const drawn = lines.map((one) => glyphFit(clustersOf(one).slice(0, GLYPH_LINE_MAX).join(''), fit / GLYPH_MIN_SCALE))
				const glyph = drawn.join('\n')
				// 宽 = 最宽那行 + 左右 padding；高由 shapeHeight 按两行算
				const em = glyphEm(glyph)
				// 宽 = 放大后的那行字 + 两侧 padding（padding 按字号算，所以一起乘 scale）
				const grow = Math.max(scale * (glyphFont(glyph, 1, fit) * em + 2 * GLYPH_PAD_X), GLYPH_BOX)
				return { value: text, radius: 'px', spin: false, glyph, icon: false, lines: drawn, grow, span: fit, scale }
			}
		}
	}
	if (text.startsWith(PICTURE)) {
		// id 是内容哈希，样子固定。不肯宽松认是因为它要拼进 URL —— 认宽了等于
		// 把一个用户可控的字符串塞进 src，越界读文件就是这么来的
		const id = text.slice(PICTURE.length)
		if (/^[0-9a-f]{32}$/.test(id)) return { value: text, radius: 'px', spin: false, image: id }
	}
	return SHAPES.find((one) => one.value === text) || SHAPES[0]
}

/**
 * 设置里那颗小预览：按形状值画出形状本身。和树上的点共用 shapeSpec，
 * 所以选择器上看到的就是节点将来长的样子 —— 不需要"圆形""菱形"这些字。
 * @param want - 形状值
 * @param color - 用什么颜色画
 * @param size - 边长
 * @param dashed - 画成虚线（空节点那一行用）
 * @param override - 已经解析好的画法。收藏那排要用 `favShape` 解（`'star'` 在
 *                   `shapeSpec` 眼里是认不得的，会退回圆），所以给个口子让调用方
 *                   把解析权拿走 —— 而不是在这里再塞一个"是不是收藏"的开关。
 * @returns 一个 <span>
 */
export function preview(want, color, size, dashed, override, iconScale, iconPx) {
	const spec = override === undefined || override === null ? shapeSpec(want) : override
	// ⚠️ 选择器里看到的必须是**节点平时的样子**，所以走同一个 `paint`（非实心那一档）。
	//    以前这里写死 0.3、树上普通节点又是不填 —— 于是选择器里挑的和树上画出来的
	//    深浅对不上；收藏那排更离谱，选择器是半透明、树上是实心。
	const skin = paint(color, false)
	const drawn = spec.poly !== undefined || spec.glyph !== undefined || spec.image !== undefined
	return h('span', {
		style: {
			position: 'relative', display: 'inline-block', boxSizing: 'border-box',
			width: `${size}px`, height: `${size}px`,
			borderRadius: spec.radius === 'px' ? '2px' : spec.radius,
			borderWidth: drawn ? '0px' : '1.5px', borderStyle: dashed === true ? 'dashed' : 'solid', borderColor: color,
			background: spec.image !== undefined ? `center center / contain no-repeat url("${iconUrl(spec.image)}")` : drawn ? 'none' : skin.fill,
			color, fontSize: `${size}px`, lineHeight: `${size}px`, textAlign: 'center',
			transform: spec.spin ? 'rotate(45deg) scale(.78)' : 'none',
		},
		// ⚠️ 字要按 `size / GLYPH_BOX` 画：这里的外框是固定的 size×size 小方块，
		//    而带框的字占 `size × GLYPH_BOX`，照原尺寸画会从选择器按钮里溢出来。
		//    缩回去之后单字正好填满这颗预览，和别的形状一样齐。
	}, dotInside(spec, spec.glyph === undefined ? size : size / GLYPH_BOX, skin, 1.5, dashed, iconScale, iconPx))
}

/**
 * **兼容旧调用方**的形状查询：按角色表取形状。
 *
 * 新的绘制路径不靠它：`rail.js` 直接用 `compressionShapeOf` 选压缩形状、用
 * `inkFor` / `lineOf` 选颜色和线型。这里保留给详情卡 / 旧测试，别把新语义塞回来。
 * 传了 `shape`（已解析的画法）就原样用它，收藏那层也是这么绕开角色表的。
 * @param kind - 节点形态（normal / compact / empty）
 * @param active - 在当前路径上
 * @param theme - 主题
 * @param span - 自定义字最多摊几倍宽
 * @param shape - 已解析的形状画法；给了就不查角色表
 * @returns 画法
 */
export function shapeOf(kind, active, theme, span, shape) {
	if (shape !== undefined && shape !== null) return shape
	const role = ROLES[roleOf(kind, active)]
	return shapeSpec((theme || THEME)[role.shape], span)
}

/**
 * **全树唯一的上色规则。** 一个颜色进来，描边和填充出去。
 *
 * ```
 * 普通态：描边 = 这个色        填充 = 这个色 @ FILL_ALPHA
 * 实心态：描边 = 这个色        填充 = 这个色（不透明）
 * ```
 *
 * 描边和填充**永远是同一个颜色**，差别只有一个透明度 —— 所以"我设的那个颜色"
 * 指的就是它，不存在第二个答案。这是 Material / Primer / Ant Design 这些成熟
 * 设计系统的通行写法（一个 accent 令牌，填充是它的低透明度版，选中时填实）。
 *
 * 实心态**只有一个含义：正看着这一轮**。别再往里塞第二个含义 —— 收藏、压缩、
 * 空节点靠颜色和形状表达自己，不靠填不填实。
 * @param color - 用来画的颜色 `#rrggbb`，**原样使用**
 * @param focused - 正看着这一轮
 * @returns `{accent, ink, fill, solid}`
 */
export function paint(color, focused) {
	// ⚠️ **颜色原样用，一个像素不动。** 这里一度会先过一遍 `readable`（对底色不足
	//    3:1 就推深/推亮），结果是用户在设置里挑了 `#fff833`、树上画出来却是
	//    `#9e9800` —— 设置卡和屏幕上两个色号对不上，用户 当场就拿取色器抓到了。
	//    那违反了 `themeFrom` 早就立下的规矩：**没改过的跟着明暗走，改过的钉死。**
	//    明暗自适应属于"默认值"那一层（`PALETTE` 分两版），不属于"画"这一层。
	const ink = color
	const solid = focused === true
	// accent（外发光）就用同一个色。以前它另取"这个 kind 在当前路径上的颜色"，
	// 于是一个配成绿色的普通节点，滚到它那一轮时会发蓝光 —— 又一个对不上的颜色。
	return { accent: ink, ink, fill: solid ? ink : fade(ink, FILL_ALPHA), solid }
}

/**
 * 一个节点该用哪个颜色，然后交给 `paint` 上色。
 * @param kind - normal / compact / empty
 * @param active - 在当前路径上
 * @param focused - 正看着这一轮
 * @param theme - 颜色与形状；设置里改过的从这儿来（见 `themeFrom`）
 * @returns `{accent, ink, fill, solid}`
 */
export function inkOf(kind, active, focused, theme) {
	const skin = theme || paletteOf()
	return paint(skin[ROLES[roleOf(kind, active)].color], focused)
}

/**
 * 一个节点长什么样。
 *
 * ⚠️ 所有分支必须返回**相同的 key 集合**，边框只用 longhand，不许写 `border` 简写。
 *    React 会把"上一帧有、这一帧没有"的属性置空，简写和 longhand 混用时
 *    切回普通态会掉成白边框 —— 滑过一个点白一个（DESIGN.md §5）。
 *
 * ⚠️ 形状归 `kind`/`active`，状态归 `active`/`focused`，两者**正交**。
 *    以前是 `kind = focused ? 'current' : node.kind`，压缩节点一滑到就变回蓝圆点 ——
 *    "一眼看出是压缩节点"恰好在最该看清的时候失效。别再把状态塞回 kind 里。
 * 描边和外发光都按直径同比例走，否则点放大后边框细得看不见。
 * @param kind - normal / compact / empty
 * @param active - 在当前路径上
 * @param hover - 鼠标停在它上面
 * @param size - 直径
 * @param focused - 正看着这一轮
 * @param theme - 颜色与形状，缺省用 THEME
 * @param alpha - 额外透明度，缺省 1；乘在原有透明度上，不是覆盖
 * @param star - `starSkin()` 的结果；给了就整个换成五角星（收藏），不给就照角色画
 * @param shapeOverride - 已解析的形状画法；新绘制路径用它，不再走角色表
 * @param line - 'solid' / 'dashed'；新绘制路径从已阅状态查
 * @param ink - 已解析的皮肤；新绘制路径从已阅状态查
 * @param hotspot - 刚点过的那一个节点（最后一次点击）
 * @returns 内联样式
 */
export function dotStyle(kind, active, hover, size, focused, theme, alpha, star, shapeOverride, line, ink, hotspot) {
	const k = size / Z.dot
	// 收藏过的点整个换成五角星：形状和颜色都由 `star` 说了算，角色那一套全部让位。
	// 之所以传进来一个**算好的 skin** 而不是一个 `starred` 布尔，是因为星星的黄
	// 要分明暗两版，而 dotStyle 手里只有 theme、不知道现在是明是暗。
	// 收藏的形状由 `starSkin` 一起带过来（用户能在详情卡里换图标）；
	// 老调用方只传 `{accent, ink, fill}` 的话退回五角星。
	const shape = star === undefined ? shapeOf(kind, active, theme, undefined, shapeOverride) : star.keepShape === true ? shapeOf(kind, active, theme, undefined, shapeOverride) : star.shape || STAR
	const skin = star === undefined ? (ink || inkOf(kind, active, focused, theme)) : star
	const { accent, ink: inkColor, fill } = skin
	// 多边形 / 字 / 图片都不靠这个 <span> 的 border+background 成形：
	// 方框会在图形外面套一圈，所以这三类一律把方框关掉，由里面的内容自己画。
	// 外发光也得换 —— box-shadow 画的是**方框**的光晕，套在三角外面就是个方的光。
	const drawn = shape.poly !== undefined || shape.glyph !== undefined || shape.image !== undefined
	// 热点用当前路径色，不跟节点自己的颜色走：收藏、压缩、空节点上也能一眼认出来。
	const hotColor = theme !== undefined && theme !== null && theme.currentColor !== undefined ? theme.currentColor : accent
	return {
		width: `${size}px`, height: `${size}px`,
		borderRadius: shape.radius === 'px' ? `${1.5 * k}px` : shape.radius,
		borderWidth: drawn ? '0px' : `${1.5 * k}px`,
		// 线型归已阅状态；旧调用方没传 line 时才退回空节点的 dashedOf
		borderStyle: line === 'dashed' || (line === undefined && star === undefined && dashedOf(kind)) ? 'dashed' : 'solid',
		borderColor: inkColor,
		background: shape.image !== undefined ? `center center / contain no-repeat url("${iconUrl(shape.image)}")` : drawn ? 'none' : fill,
		color: inkColor,
		fontSize: `${size}px`,
		lineHeight: `${size}px`,
		textAlign: 'center',
		boxShadow: [
			focused && !drawn ? `0 0 0 ${3 * k}px ${fade(accent, 0.22)}` : '',
			hotspot === true && !drawn ? `0 0 0 ${2 * k}px ${fade(hotColor, 0.9)}` : '',
		].filter(Boolean).join(', ') || 'none',
		filter: [
			focused && drawn ? `drop-shadow(0 0 ${2 * k}px ${fade(accent, 0.75)})` : '',
			hotspot === true && drawn ? `drop-shadow(0 0 ${2.5 * k}px ${fade(hotColor, 0.95)})` : '',
		].filter(Boolean).join(' ') || 'none',
		boxSizing: 'border-box',
		// 额外透明度是**乘**上去的：路径外的点本来就只有 0.4，再乘一次才是"更远更淡"。
		// 直接赋值的话最外圈反而比路径外的普通点更亮，越远越显眼，正好反了。
		// 收藏过的点**不跟着路径外那一档淡**（0.4 → 0.85）：收藏的意思就是"待会儿
		// 我要回来找它"，而它多半不在当前路径上 —— 淡到看不见就白收藏了。
		opacity: (focused || active ? 1 : star === undefined ? 0.4 : 0.85) * (alpha === undefined ? 1 : alpha),
		transition: 'transform .12s ease, opacity .12s ease',
		transform: `${hover ? 'scale(1.4)' : 'scale(1)'}${shape.spin ? ' rotate(45deg)' : ''}`,
	}
}

/**
 * 方框画不出来的那部分内容：多边形交给 `<svg><polygon>`，自定义字就是那个字。
 * 圆/方/菱/图片靠 `dotStyle` 的 border+background 就够了，这里返回 null。
 *
 * ⚠️ polygon 的描边宽度、描边色、填充色和别的形状**用同一套**（`inkOf` + `1.5k`），
 *    不然一排空心圆里混一个实心三角，一眼就看得出是两拨人画的。
 * @param shape - shapeSpec 的结果
 * @param size - 点的直径
 * @param skin - `inkOf` 的结果
 * @param stroke - 描边宽度，和同尺寸下方框类形状的边框一样粗
 * @returns 子节点，或 null
 */
export function dotInside(shape, size, skin, stroke, dashed, iconScale, iconPx) {
	// 单个 Unicode / emoji：直接画图标，没有字框。
	if (shape.glyph !== undefined && shape.icon === true) return h('span', { style: glyphIconStyle(shape, size, skin, iconScale, iconPx) }, shape.glyph)
	// ⚠️ 多字标签**不能**直接当 <span> 的文本内容返回。那个 span 是 size×size 的方框，
	//    两个字以上就会从右边糊出去（不是居中溢出）—— 这就是"超过 2 个字就不对劲"的
	//    另一半。和多边形一样绝对居中，字号按字数自己缩，横向往两边等量溢出。
	if (shape.glyph !== undefined) return h('span', { style: glyphBoxStyle(shape, size, skin, stroke, dashed) }, shape.glyph)
	if (shape.poly === undefined) return null
	const edge = shapeBox(shape, size)
	const children = [h('polygon', { key: 'polygon', ...polyProps(shape, size, skin, stroke, dashed) })]
	for (const [index, line] of foldLineProps(shape, size, skin, stroke).entries()) {
		children.push(h('line', { key: `fold${index}`, ...line }))
	}
	return h(
		'svg',
		{
			width: edge, height: edge, 'aria-hidden': true,
			// 比 <span> 大一圈，所以绝对定位居中，别把自己挤进方框里
			style: { position: 'absolute', left: '50%', top: '50%', marginLeft: `${-edge / 2}px`, marginTop: `${-edge / 2}px`, overflow: 'visible', pointerEvents: 'none' },
		},
		children,
	)
}

/**
 * "折两角"那两条短折痕的 SVG 属性。
 *
 * 和多边形共用同一套坐标换算（`shapeBox` + 半条描边内缩），所以折痕不会画到轮廓外。
 * 单独抽出来是为了能测：哪天有人把折痕去掉，至少有一断言会响。
 * @param shape - 带 `folds` 的形状 spec
 * @param size - 点的直径
 * @param skin - `inkOf` 的结果
 * @param stroke - 描边宽度
 * @returns `<line>` 的属性数组
 */
export function foldLineProps(shape, size, skin, stroke) {
	const folds = Array.isArray(shape && shape.folds) ? shape.folds : []
	const edge = shapeBox(shape, size)
	const inset = stroke / 2
	const span = Math.max(0, edge - inset * 2)
	const at = (point) => [inset + point[0] * span, inset + point[1] * span]
	return folds.map(([from, to]) => {
		const [x1, y1] = at(from)
		const [x2, y2] = at(to)
		return {
			x1, y1, x2, y2,
			stroke: skin.ink,
			strokeWidth: stroke,
			strokeLinecap: 'round',
		}
	})
}

/**
 * 单个 Unicode / emoji 图标的内联样式：没有边框、没有底色、没有字框。
 *
 * 字号固定为节点直径，不按 em 宽缩 —— `👨‍👩‍👧` 这种 ZWJ 组合按码点算会很宽，
 * 缩下去反而看不清；图标就是要和点差不多大。
 * @param shape - shapeSpec 的结果，要有 `glyph` 和 `icon: true`
 * @param size - 点的直径
 * @param skin - `paint` / `inkFor` 的结果
 * @returns 内联样式
 */
export function glyphIconStyle(shape, size, skin, iconScale, iconPx) {
	const shift = Number.isFinite(shape.shift) ? shape.shift : 0
	const scale = Number.isFinite(iconScale) ? Math.max(50, Math.min(200, iconScale)) : 120
	const fontPx = Number.isFinite(iconPx) && iconPx > 0 ? iconPx : size * scale / 100
	return {
		position: 'absolute', left: shift === 0 ? '50%' : `calc(50% + ${shift}px)`, top: '50%',
		transform: 'translate(-50%, -50%)',
		width: `${drawnWidth(shape, size)}px`, height: `${shapeHeight(shape, size)}px`,
		display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
		borderWidth: 0, background: 'none', whiteSpace: 'nowrap', pointerEvents: 'none',
		fontSize: `${fontPx}px`, lineHeight: 1, textAlign: 'center',
		color: skin.ink,
	}
}

/**
 * 自定义字外面那个框的内联样式。
 *
 * 单独抽出来是为了**能测**（和 `polyProps` 同一个理由）：描边色、填充色、线宽
 * 必须和方框类形状同源，藏在渲染函数里的话，哪天有人把边去掉或者换个颜色，
 * 一条断言都不会响 —— 而一排节点里混一个"没有边、直接浮着的字"，一眼就看得出
 * 是两拨人画的。
 *
 * ⚠️ 盒子的大小必须正好是布局给它留的那块（`drawnWidth` × `shapeHeight`）。
 *    画小了框和字之间空一圈，画大了就糊到隔壁列上 —— 两边都只会在真机上才看见。
 * @param shape - shapeSpec 的结果，要有 `glyph`
 * @param size - 点的直径
 * @param skin - `inkOf` 的结果
 * @param stroke - 描边宽度，和同尺寸下方框类形状的边框一样粗
 * @param dashed - 画成虚线（空节点的记号）
 * @returns 内联样式
 */
export function glyphBoxStyle(shape, size, skin, stroke, dashed) {
	// `shift`：框在它那一行分到的地盘里不一定居中（贴着导轨右缘、或者被邻居挤了一边），
	// Rail 算好往哪边挪多少（geometry.js 的 boxShift）塞在 spec 上。没有就是居中。
	const shift = Number.isFinite(shape.shift) ? shape.shift : 0
	return {
		position: 'absolute', left: shift === 0 ? '50%' : `calc(50% + ${shift}px)`, top: '50%', transform: 'translate(-50%, -50%)',
		width: `${drawnWidth(shape, size)}px`, height: `${shapeHeight(shape, size)}px`,
		display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
		borderWidth: `${stroke}px`, borderStyle: dashed === true ? 'dashed' : 'solid', borderColor: skin.ink,
		borderRadius: `${shapeHeight(shape, size) * GLYPH_RADIUS}px`,
		// 填充和别的形状同一条规则（`paint`）：平时是主色的 18%，压不住字；
		// 实心时才填满，而那时字会换成 `onAccent` 的对比色，见下面那行。
		background: skin.fill,
		// 两行字框的 glyph 里是 '\n'：必须 pre-line，否则换行被吞成空格
		whiteSpace: shape.lines !== undefined ? 'pre-line' : 'nowrap', pointerEvents: 'none',
		// ⚠️ 两行时两行长度常常不等（`迁|宿主`、`验收|口`）：`justify-content` 只把**整个文本块**
		//    居中，行内对齐还得 `text-align` —— 少了它，短的那一行贴着框左沿。
		//    单行 `char:` 是 nowrap，flex 已经把那一行居中，这一条对它没有可见影响。
		textAlign: 'center',
		// ⚠️ 实心底上必须换对比色。不换的话字和底同色 —— 而**恰好是"正看着的这一轮"
		//    最看不清**，因为它填得最实。这就是设计系统里的 on-color。
		// 字号按这个 spec 自己的 `span` 算：缝窄时 spec 是按更小的 span 造的，字号要跟上
		fontSize: `${shape.lines !== undefined ? stackedFontOf(shape, size) : glyphFont(shape.glyph, size, shape.span)}px`,
		// T18：两行字框的行高是 1.15（1 会把两行贴在一起）；单行字框仍是 1
		lineHeight: 1,
		color: skin.solid === true ? onAccent(skin.ink) : skin.ink,
	}
}

/**
 * `<polygon>` 上挂的那堆属性。
 *
 * 单独抽出来是为了**能测**：描边色、填充色、线宽必须和方框类形状同源，
 * 藏在渲染函数里的话，哪天有人把 `fill` 改成 `skin.ink`（= 整块填实）
 * 一条断言都不会响 —— 而那正是 用户 说的"质感明显和其他图案不一样"。
 * @param shape - shapeSpec 的结果，要有 `poly`
 * @param size - 点的直径
 * @param skin - `inkOf` 的结果
 * @param stroke - 描边宽度
 * @param dashed - 画成虚线（空节点的记号）
 * @returns polygon 的属性
 */
export function polyProps(shape, size, skin, stroke, dashed) {
	return {
		points: polyPoints(shape.poly, shapeBox(shape, size), stroke / 2),
		fill: skin.fill,
		stroke: skin.ink,
		strokeWidth: stroke,
		strokeLinejoin: 'round',
		// 虚线是空节点的记号。方框类靠 borderStyle: dashed，多边形只能自己描
		strokeDasharray: dashed === true ? `${(stroke * 2).toFixed(2)} ${(stroke * 1.5).toFixed(2)}` : 'none',
	}
}
