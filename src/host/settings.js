/**
 * 设置：命名空间 + schema。前端 `src/client/settings-model.js` 的 FIELDS 必须和这里对得上。
 *
 * 同一份 schema 喂给两代宿主（DESIGN.md「设置：两代宿主」）：
 *   · dsh 0.1.5：`settings.register(SETTINGS_NS, SETTINGS_SCHEMA)`，值存 `settings.yaml`
 *   · dsh 0.2（桌面版起）：插件 `export const Config`，宿主按它自动出表单，
 *     值存进 profile `cordis.patch.yml` 里我们这个 entry 的 `config`
 */
import Schema from 'schemastery'

/**
 * 设置命名空间。client.js 里的 SETTINGS_NS 必须和它一字不差。
 *
 * ⚠️ 0.2 起它同时还是 **cordis entry id**（`cordis.patch.yml` 里 `insert` 的那个 id）：
 *    宿主的设置表单按 entry id 分组，浏览器半 `configForms.get(SETTINGS_NS)` 要的也是它。
 *    三处（这里 / const.js / cordis.patch.yml）改一处就全断。
 */
export const SETTINGS_NS = 'dsh-session-forest'

/**
 * 标成「在线可改」。
 *
 * 0.2 的宿主只把 `meta.volatile` 的字段投影成表单（dsh-settings 的 `volatileForm`），
 * 没标的字段既不显示、写了也被拒（"Config field … is not volatile"）。标了之后改值
 * **不会重挂插件** —— 我们 host 半根本不读 config（值全由浏览器半自己拉），所以
 * 每一项都能标。@deepseek-ai 那份 schemastery 有 `.volatile()`，npm 版没有，
 * 但两边读的都是 `meta.volatile`，用 `extra` 写进去效果一样。
 * @param schema - 一个字段
 * @returns 同一个字段，带 volatile 标记
 */
const live = (schema) => schema.extra('volatile', true)

/**
 * 显示范围是**三个字段**：量法 + 两种量法各自的上限。
 * 两个上限各记各的，来回切换量法不会把对方的值冲掉。
 * 前端滑杆只给这几档，但设置文件是人可以手改的，所以边界还是写在 schema 里。
 */
const FIELDS = {
	// ⚠️ 上限 / 默认值和浏览器半 const.js 的 ROWS / ROW 必须一致（test-contract.mjs 逐项核对）
	// 旧版字段：只为了让已经写进 profile 的旧配置还能通过 schema，运行时完全忽略。
	rowHeight: Schema.natural().min(2).max(48).default(13).description('旧版行高（已废弃，忽略）'),
	rowSpacing: Schema.natural().min(2).max(40).default(13).description('相邻节点之间的行间距（像素）；实际行高 = 行间距 + 节点直径'),
	visibleDepth: Schema.natural().max(80).default(0).description('窗口最多显示几行；0 = 不限制，超出屏幕容量时用滚轮在窗口内移动'),
	maxBranchColumns: Schema.natural().max(20).default(5).description('最多展开几列；超出的自动分支折成 -N，0 = 不限制'),
	wheelStep: Schema.natural().min(1).max(20).default(3).description('导轨滚轮一次移动几行'),
	dotSize: Schema.natural().min(6).max(20).default(11).description('普通圆点直径（像素）'),
	laneSpacing: Schema.natural().min(2).max(40).default(6).description('列间距（像素）；实际列距 = 列间距 + 最宽形状的宽度'),
	// 旧版列距：只为了让已经写进 profile 的旧配置还能通过 schema，运行时完全忽略。
	laneWidth: Schema.natural().min(10).max(40).default(17).description('旧版列距（已废弃，忽略）'),
	iconSize: Schema.natural().min(8).max(32).default(13).description('单个 Unicode / emoji 图标的绝对字号（像素）'),
	// 0 = 跟随 iconSize。只在该状态形状是单字符图标时有意义。
	plainIconSize: Schema.natural().max(32).default(0).description('普通轮 Unicode 图标字号；0 = 跟随全局'),
	l2IconSize: Schema.natural().max(32).default(0).description('L2 轮摘要 Unicode 图标字号；0 = 跟随全局'),
	l1IconSize: Schema.natural().max(32).default(0).description('L1 操作摘要 Unicode 图标字号；0 = 跟随全局'),
	nativeIconSize: Schema.natural().max(32).default(0).description('原生压缩 Unicode 图标字号；0 = 跟随全局'),
	emptyIconSize: Schema.natural().max(32).default(0).description('空节点 Unicode 图标字号；0 = 跟随全局'),
	treeRootIconSize: Schema.natural().max(32).default(0).description('根节点 Unicode 图标字号；0 = 跟随全局'),
	railBand: Schema.natural().max(600).default(80).description('聊天区右侧给会话森林留的带子宽度（像素）；0 = 不留'),
	tipDelay: Schema.natural().min(50).max(1000).default(250).description('鼠标在节点或 n 上停多久才弹出提示（毫秒）'),
	tipOpacity: Schema.natural().min(20).max(100).default(66).description('详情卡 / n 列表底色的不透明度（百分比）；越低越能看见下面的树'),
	tipFontSize: Schema.natural().min(0).max(24).default(0).description('编号提示与动作提示的字号（像素）；0 = 自动，比对话正文小一号'),
	listFontSize: Schema.natural().min(0).max(24).default(0).description('折叠列表与森林面板的字号（像素）；0 = 自动，比对话正文小一号'),
	sidebarFold: Schema.boolean().default(true).description('左侧会话列表按会话森林折叠：一棵树一行，分支收在树头底下'),
	pinCurrentPath: Schema.boolean().default(true).description('始终把从根到本树最后一次提问的路径固定在最右列；关掉后按焦点链 / 同会话延续选主干'),
	showTopicBoundary: Schema.boolean().default(true).description('显示话题边界：切换处的折痕与断边；关掉后按连续对话链画'),
	autoRootIcon: Schema.boolean().default(true).description('自动采用主对话标题的首字作为根节点图标；单树手填图标和全局 Unicode / 图片优先'),
	rootLabelSize: Schema.union([10, 12, 14]).default(12).description('根节点两行字框的字号（像素）：0 = 自动（点径 × 1.25）。只管两行字框，单字 / emoji 根图标看 treeRootIconSize'),
	autoRootIconChars: Schema.union([1, 2, 4]).default(4).description('根节点自动图标的字数：4 = 四字两行（动词 + 名词，默认），1 / 2 = 单行老观感'),
	summarySource: Schema.string().default('prompt').description('轮摘要来源：prompt = 用户提问首句（默认）；hdl = CA 轮要旨；其它值 = 摘要插件注册的 provider id'),
	branchSummaryModel: Schema.string().default('').description('分支摘要模型：留空 = 沿用会话命名模型；也可填本地模型的 provider/model'),
	// 形状一维：只表达压缩 / 摘要状态。
	plainShape: Schema.string().default('square').description('普通轮的 CSS 基准形状（没有被压缩或摘要）'),
	plainChar: Schema.string().default('').description('普通轮的 Unicode 覆盖；空 = 不用'),
	plainImage: Schema.string().default('').description('普通轮的图片覆盖（img:<哈希>）；空 = 不用'),
	l2Shape: Schema.string().default('diamond').description('CA-slim L2 轮摘要的 CSS 基准形状'),
	l2Char: Schema.string().default('').description('L2 轮摘要的 Unicode 覆盖；空 = 不用'),
	l2Image: Schema.string().default('').description('L2 轮摘要的图片覆盖；空 = 不用'),
	l1Shape: Schema.string().default('fold2').description('CA-slim L1 操作摘要的 CSS 基准形状；fold2 = 方形折两角'),
	l1Char: Schema.string().default('').description('L1 操作摘要的 Unicode 覆盖；空 = 不用'),
	l1Image: Schema.string().default('').description('L1 操作摘要的图片覆盖；空 = 不用'),
	nativeShape: Schema.string().default('triangle').description('原生压缩轮的 CSS 基准形状'),
	nativeChar: Schema.string().default('').description('原生压缩轮的 Unicode 覆盖；空 = 不用'),
	nativeImage: Schema.string().default('').description('原生压缩轮的图片覆盖；空 = 不用'),
	emptyShape: Schema.string().default('circle').description('空节点的 CSS 基准形状'),
	emptyChar: Schema.string().default('').description('空节点的 Unicode 覆盖；空 = 不用'),
	emptyImage: Schema.string().default('').description('空节点的图片覆盖；空 = 不用'),
	treeRootShape: Schema.string().default('hexagon').description('根节点的 CSS 基准形状'),
	treeRootChar: Schema.string().default('').description('根节点的 Unicode 覆盖；空 = 不用'),
	treeRootImage: Schema.string().default('').description('根节点的图片覆盖；空 = 不用'),
	// 颜色 + 线型一维：只表达已阅 / 未阅 / 当前 / 空节点。
	// ⚠️ default 只是"存进配置文件时的样子"；真正画树用的是浏览器半的 themeFrom：
	// 没被用户亲手改过的，按默认值现算。
	normalColor: Schema.string().default('#6e7681').description('普通节点的颜色'),
	normalLine: Schema.string().default('solid').description('普通节点的线型：solid / dashed'),
	currentColor: Schema.string().default('#58a6ff').description('当前路径的节点、连线与当前轮填充色'),
	currentLine: Schema.string().default('solid').description('当前路径的线型：solid / dashed'),
	compactColor: Schema.string().default('#ffa657').description('压缩节点的颜色'),
	compactLine: Schema.string().default('solid').description('压缩节点的线型：solid / dashed'),
	unreadColor: Schema.string().default('#3fb950').description('未读节点的颜色：别的分支跑完了你还没看的那一轮'),
	unreadLine: Schema.string().default('dashed').description('未读节点的线型：solid / dashed'),
	emptyColor: Schema.string().default('#58a6ff').description('根节点那个"新对话"空节点的颜色'),
	emptyLine: Schema.string().default('dashed').description('空节点的线型：solid / dashed'),
	favoriteColor: Schema.string().default('#ffd43b').description('收藏节点的默认颜色；描边和填充都是它，填充只是半透明版'),
	favoriteLine: Schema.string().default('solid').description('收藏图标的描边线型：solid / dashed'),
	// 旧版收藏单图标字段：保留 schema 兼容，运行时忽略。
	favoriteIconSize: Schema.natural().max(32).default(0).description('默认收藏图标的字号覆盖；0 = 跟随全局'),
	favoriteShape: Schema.string().default('star').description('默认收藏图标的 CSS 基准形状；star = 五角星'),
	favoriteChar: Schema.string().default('').description('默认收藏图标的 Unicode 覆盖；空 = 不用'),
	favoriteImage: Schema.string().default('').description('默认收藏图标的图片覆盖；空 = 不用'),
	favoriteDefault: Schema.string().default('star').description('旧版默认收藏类别（已废弃，忽略）'),
	favoriteTintOnly: Schema.boolean().default(false).description('收藏只改颜色：沿用节点原形状，只套收藏色'),
	favoriteStyles: Schema.dict(Schema.string()).default({}).description('旧版收藏类别样式（已废弃，忽略）'),
}

export const SETTINGS_SCHEMA = Schema.object(Object.fromEntries(Object.entries(FIELDS).map(([name, field]) => [name, live(field)])))
