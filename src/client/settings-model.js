/**
 * 设置项总表 + 设置 store。
 *
 * **加一项设置只动三个地方**：host 的 SETTINGS_SCHEMA、这里的 FIELDS、以及（外观类的）SHAPE_ROWS / INK_ROWS。
 * 卡片和 store 都是按表渲染的，不用改。
 */
import { BAND, DEPTH, RADIUS, SCALE, SETTINGS_NS } from './const.js'
import { warn } from './net.js'
import { THEME, favShape, isLine, paletteOf, shapeSpec } from './shapes.js'

/** 「按步数」的档位：10..60，最后一格是"不省略"。 */
export const STEPS = Array.from({ length: RADIUS.max - RADIUS.min + 1 }, (_, i) => RADIUS.min + i).concat([RADIUS.off])

/** 「按层数」的档位：1..30，最后一格是"不省略"。 */
export const LAYERS = Array.from({ length: DEPTH.max - DEPTH.min + 1 }, (_, i) => DEPTH.min + i).concat([DEPTH.off])

/** 占位带子的档位：0..600px，每档 20。 */
export const BANDS = Array.from({ length: (BAND.max - BAND.min) / BAND.step + 1 }, (_, i) => BAND.min + i * BAND.step)

/**
 * 占位宽度一档的人话。
 * @param step - 像素
 */
export function bandText(step) {
	return step === 0 ? '不占位' : `${step}px`
}

/** 缩放的档位：50%..250%，每档 10。 */
export const SCALES = Array.from({ length: (SCALE.max - SCALE.min) / SCALE.step + 1 }, (_, i) => SCALE.min + i * SCALE.step)

/** 单个 Unicode / emoji 图标的字号档位：50%..200%，每档 10。 */
export const ICON_SCALES = Array.from({ length: 16 }, (_, i) => 50 + i * 10)

/**
 * 可以单独覆盖图标字号的状态。顺序就是设置卡里的顺序。
 * `0` = 跟随全局 `iconScale`；没有这个状态时也跟随全局。
 */
export const ICON_OVERRIDES = [
	{ key: 'normal', field: 'plainIconScale', label: '普通轮', shape: 'plainShape' },
	{ key: 'l2', field: 'l2IconScale', label: 'L2 摘要', shape: 'l2Shape' },
	{ key: 'l1', field: 'l1IconScale', label: 'L1 操作', shape: 'l1Shape' },
	{ key: 'compact', field: 'nativeIconScale', label: '原生压缩', shape: 'nativeShape' },
	{ key: 'empty', field: 'emptyIconScale', label: '空节点', shape: 'emptyShape' },
	{ key: 'favorite', field: 'favoriteIconScale', label: '收藏', shape: 'favoriteShape' },
]

/**
 * 一档的人话。
 * @param step - 档位值
 */
export function stepText(step) {
	return step === RADIUS.off ? '不省略' : `${step} 步`
}

/**
 * 「按层数」一档的人话。
 * @param step - 档位值
 */
export function layerText(step) {
	return step === DEPTH.off ? '不省略' : `${step} 层`
}

/**
 * 显示范围的两种量法。**二选一**，`visibleMode` 说了算，两边各记各的档位，
 * 来回切换不会把对方的值冲掉。设置卡里左右各画一半（左 = 默认的按层数）。
 */
export const VISIBLE = [
	{
		mode: 'depth', field: 'visibleDepth', label: '按层数', steps: LAYERS, text: layerText, fallback: DEPTH.fallback,
		hint: '只画与当前这一轮相差指定层数以内的节点。同一层要么都画，要么都不画。',
	},
	{
		mode: 'step', field: 'visibleRadius', label: '按步数', steps: STEPS, text: stepText, fallback: RADIUS.fallback,
		hint: '只画与当前这一轮相距指定步数以内的节点。父节点算 1 步，父节点的另一个孩子算 2 步。',
	},
]

/** `visibleMode` 认的值。 */
export const isMode = (value) => VISIBLE.some((one) => one.mode === value)

/**
 * 这一帧到底画多大一片：量法 + 上限 + 读数。**rail 和设置卡共用这一个出口**，
 * 免得两边各自兜底、各兜各的。
 * @param values - 设置里存的值
 * @returns `{mode, limit, text, spec}`
 */
export function visibleRange(values) {
	const tuned = values || {}
	const spec = VISIBLE.find((one) => one.mode === tuned.visibleMode) || VISIBLE[0]
	const limit = Number.isFinite(tuned[spec.field]) ? tuned[spec.field] : spec.fallback
	return { mode: spec.mode, limit, text: spec.text(limit), spec }
}

/**
 * 缩放档位的人话。
 * @param step - 百分比
 */
export function scaleText(step) {
	return `${step}%`
}

/**
 * 单个 Unicode / emoji 图标的字号百分比。缺省 / 脏值都回到 120%。
 * 只影响图标本身，不影响多字标签和几何形状。
 * @param values - 设置里存的值
 * @returns 50..200 的百分比
 */
export function iconScaleOf(values, state) {
	const raw = values === undefined || values === null ? undefined : values.iconScale
	const base = Math.max(50, Math.min(200, Number.isFinite(raw) ? raw : 120))
	if (state === undefined || state === null) return base
	const one = ICON_OVERRIDES.find((row) => row.key === state)
	if (one === undefined) return base
	const override = values[one.field]
	return Number.isFinite(override) && override > 0 ? Math.max(50, Math.min(200, override)) : base
}

/** 覆盖档位的人话：0 不是"0%"，是"跟随全局"。 */
export function iconScaleText(step) {
	return step === 0 ? '跟随全局' : `${step}%`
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

/**
 * 压缩 / 摘要状态：**只由形状区分**。一行一档，设置卡上每行只有一个形状选择器。
 */
export const SHAPE_ROWS = [
	{ key: 'normal', label: '普通轮', shape: 'plainShape', hint: '没有被压缩或摘要的轮。' },
	{ key: 'l2', label: 'L2 轮摘要', shape: 'l2Shape', hint: 'CA-slim 把整轮替换成轮摘要；只换形状，不换颜色。' },
	{ key: 'l1', label: 'L1 操作摘要', shape: 'l1Shape', hint: 'CA-slim 只折叠一轮里的操作块；默认用方形折两角。' },
	{ key: 'compact', label: '原生压缩', shape: 'nativeShape', hint: '宿主 /compact 压缩掉的那一轮。' },
]

/** 不是压缩状态，但同样有形状的两个特殊节点。 */
export const SPECIAL_SHAPE_ROWS = [
	{ key: 'empty', label: '空节点', shape: 'emptyShape', hint: '树根的"新对话"占位节点。' },
	{ key: 'favorite', label: '收藏图标', shape: 'favoriteShape', extra: ['star'], hint: '盖在任何状态上的收藏记号。' },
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
	{ key: 'empty', label: '空节点', color: 'emptyColor', line: 'emptyLine', hint: '树根的"新对话"占位节点。' },
	{ key: 'favorite', label: '收藏', color: 'favoriteColor', line: 'favoriteLine', hint: '收藏节点的默认颜色与描边线型。' },
]



/**
 * 设置项总表。卡片按表渲染、store 按表取值 —— 加一项只改这张表和 host 的 schema。
 * `kind` 决定用哪种控件；`accept` 决定什么样的值算数（host 那边存的是任意 JSON）。
 */
export const FIELDS = [
	// 显示范围是**一项设置、三个字段**：一个量法 + 两个各自的上限。
	// `group: 'visible'` 让设置卡把它们收进同一个方框里左右排开，别一项一行 ——
	// 二选一的东西分成三行，看着就像三项互不相干的设置。
	{ field: 'visibleMode', kind: 'mode', group: 'visible', label: '显示范围', fallback: VISIBLE[0].mode, accept: isMode, hint: '' },
	...VISIBLE.map((one) => ({
		field: one.field, kind: 'range', group: 'visible', label: `显示范围（${one.label}）`,
		steps: one.steps, text: one.text, fallback: one.fallback, accept: Number.isFinite, hint: one.hint,
	})),
	{ field: 'nodeScale', kind: 'range', label: '节点大小', steps: SCALES, text: scaleText, fallback: SCALE.fallback, accept: Number.isFinite,
		hint: '点、连线、列间距、命中区一起等比例缩放。' },
	{ field: 'iconScale', kind: 'range', label: 'Unicode 图标大小', steps: ICON_SCALES, text: scaleText, fallback: 120, accept: Number.isFinite,
		hint: '单个 Unicode 字符 / emoji 图标的字号，占节点直径的比例。多字标签和几何形状不受影响。' },
	// 覆盖项不排在上面：它们只在对应状态的形状是单字符图标时才有意义，设置卡里单独一组。
	...ICON_OVERRIDES.map((one) => ({
		field: one.field, kind: 'range', group: 'iconSize', label: `${one.label}图标大小`,
		steps: [0, ...ICON_SCALES], text: iconScaleText, fallback: 0,
		accept: (value) => value === 0 || (Number.isFinite(value) && value >= 50 && value <= 200), hint: '',
	})),
	// 聊天区右侧给树垫出来的带子。拖树左边那条分隔线也能改，存的是任意像素，滑杆只给整档。
	{ field: 'railBand', kind: 'range', label: '会话森林占位宽度', steps: BANDS, text: bandText, fallback: BAND.fallback, accept: Number.isFinite,
		hint: '在聊天区右侧给树留一条带子，正文栏在剩下的宽度里居中。也可以直接拖树左边那条分隔线。0 = 不留，树只用正文旁边本来的空当。' },
	// 左侧会话列表按会话森林折叠（sidebar.js）。开关项，默认开。
	{ field: 'sidebarFold', kind: 'switch', label: '侧栏按对话折叠', fallback: true, accept: (value) => typeof value === 'boolean',
		hint: '左侧会话列表里，一棵树只占一行，分支收在树头底下，点箭头摊开。关掉就回到宿主原样，每条分支各占一行。' },
	// 形状：只回答"这一轮处于什么压缩 / 摘要状态"。
	...SHAPE_ROWS.map((row) => ({ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: isShape, hint: '' })),
	// 空节点 / 收藏不是压缩状态，但形状仍要能挑；它们单独一组，不混进压缩状态。
	...SPECIAL_SHAPE_ROWS.map((row) => ({ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: row.key === 'favorite' ? isFavShape : isShape, hint: '' })),
	// 颜色 + 线型：原插件那几行原样保留，只回答"这是哪一种节点 / 已阅状态"。
	...INK_ROWS.flatMap((row) => [
		{ field: row.color, kind: 'color', label: `${row.label}颜色`, fallback: THEME[row.color], accept: isHex, hint: '' },
		{ field: row.line, kind: 'line', label: `${row.label}线型`, fallback: THEME[row.line], accept: isLine, hint: '' },
	]),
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
	for (const spec of FIELDS) {
		if (spec.kind !== 'color' && spec.kind !== 'shape' && spec.kind !== 'line') continue
		const touched = (user || {})[spec.field] === true
		if (touched && spec.accept((values || {})[spec.field])) theme[spec.field] = values[spec.field]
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
