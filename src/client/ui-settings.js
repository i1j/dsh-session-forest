/**
 * 设置 → 插件 → 插件配置 里的那张卡。
 *
 * 容器归我们自己画：宿主只铺一个 `<ul>` 再按 namespace 派发，所以根元素**必须是 `<li>`**。
 */
import { h, react } from './runtime.js'
import { getJson } from './net.js'
import { C, WORKSPACE_RECENT_MAX } from './const.js'
import { CUSTOM, GLYPH_STORE_MAX, ICON_EDGE, LINES, PICK_SHAPES, PICTURE, favShape, preview, shapeSpec } from './shapes.js'
import { upload } from './icon-upload.js'
import { readRecentChars, readRecentWorkspaces, rememberChar } from './labels.js'
import { HexField } from './ui-detail.js'
import { useObservable } from './hooks.js'
import { useColorScheme } from './theme.js'
import { useHover } from './pointer.js'
import { FIELDS, ICON_OVERRIDES, ICON_STEPS, INK_ROWS, SETTING_SECTIONS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, iconSizeOf, shapeLayersOf, themeFrom } from './settings-model.js'

/**
 * 宿主设置卡片的设计令牌，照抄 ui-settings-plugins 的 PluginCard / fields。
 * 值全是 `--dsw-alias-*` 变量而不是写死的色号 —— 换主题时跟着一起变。
 */
export const S = {
	card: (open, hover) => ({
		listStyle: 'none', borderWidth: '.5px', borderStyle: 'solid',
		borderColor: open || hover ? 'var(--dsw-alias-label-dimmed)' : 'var(--dsw-alias-border-l4)',
		background: open ? 'var(--dsw-alias-bg-layer-2)' : 'var(--dsw-alias-bg-layer-3)',
		borderRadius: '16px', transition: 'border-color .16s, background .16s',
	}),
	header: {
		appearance: 'none', width: '100%', font: 'inherit', color: 'inherit', textAlign: 'left',
		cursor: 'pointer', background: 'none', border: 0, borderRadius: '12px',
		display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px',
	},
	headText: { display: 'flex', flexDirection: 'column', flex: 1, gap: '4px', minWidth: 0 },
	name: { color: 'var(--dsw-alias-label-primary)', fontSize: '15px', fontWeight: 600, lineHeight: 1.4 },
	description: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '13px', lineHeight: 1.5 },
	chevron: (open) => ({ flex: 'none', color: 'var(--dsw-alias-label-tertiary)', transition: 'transform .16s', transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }),
	body: { borderTop: '.5px solid var(--dsw-alias-border-l2)', margin: '0 16px', paddingBottom: '10px' },
	// 每个标量参数占网格里的一格：标签在左、读数 / 控件在右。
	// 网格按 260px 起排，宽屏一行两项，窄屏自动退回一项 —— 不再一项占一整行。
	grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', columnGap: '20px', alignItems: 'start' },
	full: { gridColumn: '1 / -1', minWidth: 0 },
	field: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '5px 0', minWidth: 0 },
	fieldLine: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '26px' },
	stepper: { display: 'flex', alignItems: 'center', gap: '2px', flex: 'none' },
	stepButton: (on) => ({ width: '22px', height: '24px', padding: 0, font: '13px/1 inherit', color: 'var(--dsw-alias-label-secondary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'pointer' : 'default', opacity: on ? 1 : 0.5 }),
	stepInput: (on) => ({ width: '58px', height: '24px', boxSizing: 'border-box', padding: '0 4px', textAlign: 'center', font: 'inherit', fontSize: '12px', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-primary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'text' : 'default' }),
	textInput: (on) => ({ width: '150px', height: '24px', boxSizing: 'border-box', padding: '0 7px', font: 'inherit', fontSize: '12px', color: 'var(--dsw-alias-label-primary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'text' : 'default' }),
	fieldHead: { display: 'flex', alignItems: 'center', gap: '8px' },
	label: { flex: 1, minWidth: 0, color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: 500, lineHeight: 1.5 },
	value: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontVariantNumeric: 'tabular-nums' },
	tag: { border: '.5px solid var(--dsw-alias-border-l4)', borderRadius: '6px', padding: '0 6px', fontSize: '11px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
	reset: { font: 'inherit', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', background: 'none', border: 'none', padding: 0, fontSize: '12px', lineHeight: 1.5 },
	action: (on) => ({
		height: '26px', padding: '0 10px', font: 'inherit', fontSize: '12px', lineHeight: '1.4',
		color: 'var(--dsw-alias-label-primary)', background: 'none', cursor: on ? 'pointer' : 'default',
		borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '6px',
		opacity: on ? 1 : 0.55,
	}),
	range: (on) => ({ width: '100%', height: '34px', accentColor: 'var(--dsw-alias-brand-primary)', cursor: on ? 'pointer' : 'default' }),
	// 开关：一条 34×20 的轨道，圆钮左右滑。开着用品牌色，关着用宿主的"压暗"灰。
	toggle: (checked, on) => ({
		flex: 'none', width: '34px', height: '20px', padding: '2px', boxSizing: 'border-box', border: 0, borderRadius: '10px',
		display: 'flex', alignItems: 'center', cursor: on ? 'pointer' : 'default', transition: 'background .16s',
		background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-dimmed)', opacity: on ? 1 : 0.6,
	}),
	knob: (checked) => ({
		display: 'block', width: '16px', height: '16px', borderRadius: '50%', background: '#fff',
		boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'transform .16s', transform: checked ? 'translateX(14px)' : 'translateX(0)',
	}),
	// 显示范围那一排：两种量法各占一半，左右并排。**二选一**要一眼看得出来 ——
	// 选中的那半有亮边框，没选中的那半整体压暗；滑杆两边都能拖，拖谁就选谁。
	two: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' },
	half: (picked) => ({
		display: 'flex', flexDirection: 'column', gap: '2px', padding: '6px 8px 2px', minWidth: 0,
		borderWidth: '.5px', borderStyle: 'solid', borderRadius: '10px',
		borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
		background: picked ? 'var(--dsw-alias-bg-layer-2)' : 'none',
		opacity: picked ? 1 : 0.62, transition: 'opacity .16s, border-color .16s, background .16s',
	}),
	mode: (on) => ({
		appearance: 'none', font: 'inherit', fontSize: '12px', lineHeight: 1.5, textAlign: 'left',
		display: 'flex', alignItems: 'center', gap: '6px', padding: 0, border: 0, background: 'none',
		color: 'var(--dsw-alias-label-primary)', cursor: on ? 'pointer' : 'default',
	}),
	tick: (picked) => ({
		flex: 'none', width: '10px', height: '10px', borderRadius: '50%', boxSizing: 'border-box',
		borderWidth: picked ? '3px' : '1px', borderStyle: 'solid',
		borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-dimmed)',
	}),
	read: { marginLeft: 'auto', color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' },
	pair: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
	swatch: (on) => ({ flex: '0 0 56px', height: '26px', padding: 0, border: 'none', background: 'none', cursor: on ? 'pointer' : 'default' }),
	picks: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' },
	// 最近字符可能 15 个：一行横着放，放不下就横向滚，不把卡片撑成好几行。
	recent: { display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', minWidth: 0, flex: '1 1 120px', paddingBottom: '2px' },
	// 形状按钮：里面画的就是那个形状本身，所以按钮上不写任何字
	chip: (picked, on) => ({
		appearance: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
		width: '28px', height: '28px', padding: 0, cursor: on ? 'pointer' : 'default', overflow: 'hidden',
		borderWidth: '.5px', borderStyle: 'solid',
		borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
		background: picked ? 'var(--dsw-alias-bg-layer-2)' : 'none',
		borderRadius: '6px',
	}),
	own: (picked, on) => ({
		width: '58px', height: '26px', boxSizing: 'border-box', font: 'inherit', fontSize: '12px',
		textAlign: 'center', color: 'var(--dsw-alias-label-primary)', background: 'none',
		borderWidth: '.5px', borderStyle: 'solid',
		borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
		borderRadius: '6px', cursor: on ? 'text' : 'default',
	}),
	hint: { color: 'var(--dsw-alias-label-tertiary)', margin: 0, fontSize: '12px', lineHeight: 1.5 },
	// 分类之间是一条真分割线；标题和说明并在一行，省掉两行竖向留白。
	divider: { border: 0, borderTop: '.5px solid var(--dsw-alias-border-l2)', margin: '12px 0 0' },
	group: { marginTop: '2px' },
	groupHead: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '2px 10px', margin: '10px 0 4px' },
	groupTitle: { margin: 0, color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontWeight: 600, letterSpacing: '.02em' },
	groupHint: { flex: '1 1 260px', margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px', lineHeight: 1.5 },
	// 某一行的形状选到单字符图标之后，尺寸就紧跟在形状格子后面，不再另起一组。
	inline: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '2px' },
	// 字符 / 图片两种覆盖并到同一行：能并排就并排，放不下再换行。
	cover: { display: 'flex', alignItems: 'center', gap: '8px 14px', flexWrap: 'wrap', marginTop: '2px' },
	inlineLabel: { flex: 'none', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1.5 },
	select: (on) => ({
		flex: 'none', height: '26px', padding: '0 6px', font: 'inherit', fontSize: '12px',
		color: 'var(--dsw-alias-label-primary)', background: 'none', cursor: on ? 'pointer' : 'default',
		borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '6px',
	}),
	note: { color: 'var(--dsw-alias-label-tertiary)', margin: '12px 0 0', fontSize: '12px', lineHeight: 1.5 },
}

/** 和宿主同款的 14px 折角箭头（IconChevronDownOutline14）。 */
export function Chevron(props) {
	return h(
		'svg',
		{ width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': true, style: S.chevron(props.open) },
		h('path', { d: 'M3.5 5.5 L7 9 L10.5 5.5', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round' }),
	)
}

/**
 * 设置 → 插件 → 插件配置 里的那张卡。
 *
 * 容器归我们自己画 —— 宿主的契约是"带前端的插件自己拥有自己的卡"，它只铺一个
 * `<ul>` 再按 namespace 派发，所以这里**必须是 `<li>`**，样式也照抄 PluginCard：
 * 收起时只有标题+说明+箭头，点开才露出控件。
 *
 * 0.2 起的宿主没有那个 `<ul>`：这张卡自己占设置导航里的一节（`settings.section`），
 * 那时 `props.section` 为真 —— 根元素换成 `<div>`（`<li>` 不能没有列表），
 * 而且一进来就是展开的：整节就这一张卡，还要人再点一下才露控件就多余了。
 * @param props.store - 半径 store
 * @param props.section - 是不是独占一节（0.2 的宿主）
 */
/**
 * 数值设置：直接填，或者用左右键 / `<` `>` 键按档位调。
 *
 * 不再画一整条 34px 高的滑杆 —— 一屏十几个参数时那样太占地方。
 * 允许填档位表以外的合法值（比如行高 23px）；填坏了回退到最近的档位。
 * @param props.spec - FIELDS 里的一项
 * @param props.value - 当前值
 * @param props.disabled - 设置不可写
 * @param props.onSet - 提交新值
 */
function Stepper(props) {
	const { spec, value, disabled, onSet } = props
	const [text, setText] = react.useState(String(value))
	const editing = react.useRef(false)
	const steps = spec.steps || []
	const low = steps.length > 0 ? Math.min(...steps) : 0
	const high = steps.length > 0 ? Math.max(...steps) : 0

	react.useEffect(() => {
		if (!editing.current) setText(String(value))
	}, [value])

	const nearest = (n) => {
		if (!Number.isFinite(n)) return value
		const clamped = Math.max(low, Math.min(high, n))
		if (spec.accept(clamped)) return clamped
		return steps.reduce((best, step) => (Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best), steps[0] === undefined ? value : steps[0])
	}
	const commit = (raw) => {
		const n = Number(raw)
		const next = nearest(n)
		setText(String(next))
		if (next !== value) onSet(next)
	}
	const bump = (direction) => {
		const at = steps.indexOf(value)
		if (steps.length === 0) return
		const from = at >= 0 ? at : steps.reduce((best, step, index) => (Math.abs(step - value) < Math.abs(steps[best] - value) ? index : best), 0)
		const next = steps[Math.max(0, Math.min(steps.length - 1, from + direction))]
		setText(String(next))
		if (next !== value) onSet(next)
	}
	return h('div', { key: 'st', style: S.stepper }, [
		h('button', { key: 'l', type: 'button', disabled: !disabled ? false : true, 'aria-label': `减小${spec.label}`, style: S.stepButton(!disabled), onClick: () => bump(-1) }, '<'),
		h('input', {
			key: 'i', type: 'number', value: text, disabled: disabled, 'aria-label': spec.label,
			min: low, max: high, inputMode: 'numeric', style: S.stepInput(!disabled),
			onFocus: () => { editing.current = true },
			onBlur: (event) => { editing.current = false; commit(event.target.value) },
			onKeyDown: (event) => {
				if (event.key === 'Enter') { event.preventDefault(); commit(event.target.value); event.target.blur() }
				else if (event.key === '<' || event.key === 'ArrowLeft' || event.key === 'ArrowDown') { event.preventDefault(); bump(-1) }
				else if (event.key === '>' || event.key === 'ArrowRight' || event.key === 'ArrowUp') { event.preventDefault(); bump(1) }
				else if (event.key === 'Escape') { event.preventDefault(); setText(String(value)); event.target.blur() }
			},
			onChange: (event) => setText(event.target.value),
		}),
		h('button', { key: 'r', type: 'button', disabled: !disabled ? false : true, 'aria-label': `增大${spec.label}`, style: S.stepButton(!disabled), onClick: () => bump(1) }, '>'),
	])
}

/** 按字段名查设置项；分类表只存名字，渲染时从 FIELDS 取完整定义。 */
const FIELD_BY = new Map(FIELDS.map((spec) => [spec.field, spec]))

export function SettingsCard(props) {
	const store = props.store || {}
	const state = useObservable(store) || {}
	const section = props.section === true
	const [open, setOpen] = react.useState(section)
	const [hover, setHover] = react.useState(false)
	const [failed, setFailed] = react.useState('')
	// 「重构最近工作区」的进行状态。补全完成后会把处理过的工作区写回 localStorage。
	const [backfill, setBackfill] = react.useState({ busy: false, text: '', done: 0, total: 0 })
	const recentWorkspaces = readRecentWorkspaces()
	// 「分支摘要模型」的候选项。只读宿主 /models；拿不到就保留手填输入框。
	const [modelGroups, setModelGroups] = react.useState([])
	react.useEffect(() => {
		let live = true
		Promise.resolve(getJson('/models'))
			.then((body) => { if (live && body && Array.isArray(body.providers)) setModelGroups(body.providers) })
			.catch(() => {})
		return () => { live = false }
	}, [])
	const dark = useColorScheme()
	// 只为一件事：iOS 上聚焦小于 16px 的输入框会把整页放大过去（见 NameField 那条注释）。
	const canHover = useHover()

	const on = state.writable === true
	const values = state.values || {}
	const user = state.user || {}
	const write = (run) => {
		setFailed('')
		Promise.resolve()
			.then(run)
			.catch((error) => setFailed(String((error && error.message) || error)))
	}

	// 本地回显。写设置要绕 host 转一圈，拖色板时那一圈跟不上手 ——
	// 读数和预览会一直停在旧值上，看着就是"调完下面没跟着变"。
	// 所以先本地记一份立刻画上，等设置真的回到这个值再撤掉。
	const [draft, setDraft] = react.useState({})
	react.useEffect(() => {
		setDraft((now) => {
			const next = {}
			let dirty = false
			for (const field of Object.keys(now)) {
				if (values[field] === now[field]) dirty = true
				else next[field] = now[field]
			}
			return dirty ? next : now
		})
	}, [values])

	/** 取一项的当前值：优先本地回显，其次设置，存的认不得就用默认。 */
	const valueOf = (field) => {
		if (draft[field] !== undefined) return draft[field]
		const spec = FIELD_BY.get(field)
		// 颜色和形状没被亲手改过时，实际画上去的是**方案色**（themeFrom 的规矩），
		// 这里也得显示方案色 —— 否则色板上写着 A、树上画的是 B，还以为坏了
		if (spec.kind === 'color' || spec.kind === 'shape') return themeFrom(values, user)[field]
		return spec.accept(values[field]) ? values[field] : spec.fallback
	}

	/**
	 * 改一项：立刻回显，再写进设置。写失败就把回显撤掉，别让界面撒谎。
	 * @param field - 字段名
	 * @param next - 新值
	 */
	const put = (field, next) => {
		setDraft((now) => Object.assign({}, now, { [field]: next }))
		write(() =>
			Promise.resolve(store.set(field, next)).catch((error) => {
				setDraft((now) => {
					const back = Object.assign({}, now)
					delete back[field]
					return back
				})
				throw error
			}),
		)
	}

	/**
	 * 还原一项：回显也一起清掉。
	 * @param fields - 字段名
	 */
	const clear = (fields) => {
		setDraft((now) => {
			const back = Object.assign({}, now)
			for (const field of fields) delete back[field]
			return back
		})
		write(() => Promise.all(fields.map((field) => store.reset(field))))
	}

	/** 标题那一行：名字 + 读数 + 已修改 / 重置。`fields` 里任意一项被改过就算改过。 */
	const head = (label, text, fields) => {
		const changed = fields.some((field) => user[field] === true)
		return h('div', { key: 'hd', style: S.fieldHead }, [
			h('label', { key: 'l', style: S.label }, label),
			// 空字符串 = 这一项的值已经在控件里看得见了，标题栏不再重复一遍。
			// 颜色行就是这种：右边那个框里写着 #FFD43B，标题栏再写一遍纯属冗余（用户 提的）。
			text === '' ? null : h('span', { key: 'v', style: S.value }, text),
			changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
			changed
				? h('button', {
						key: 'r', type: 'button', style: S.reset, disabled: !on,
						onClick: () => clear(fields),
					}, '重置')
				: null,
		])
	}

	/** 数值项：一行放完 —— 标签 + 输入框 + `<` / `>`，鼠标点或键盘调都行。 */
	const row = (spec) => {
		const now = valueOf(spec.field)
		const changed = user[spec.field] === true
		return h('div', { key: spec.field, style: S.field }, [
			h('div', { key: 'hd', style: S.fieldLine }, [
				h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
				h(Stepper, { spec, value: now, disabled: !on, onSet: (next) => put(spec.field, next) }),
				changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
				changed ? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置') : null,
			]),
		])
	}

	/** 文本项：一行输入；回车 / 失焦提交，空值退回默认。 */
	const textRow = (spec) => {
		const draft = textDraft[spec.field]
		const now = draft === undefined ? String(valueOf(spec.field)) : draft
		const changed = user[spec.field] === true
		const commit = (raw) => {
			const value = String(raw || '').trim()
			setTextDraft((old) => { const next = Object.assign({}, old); delete next[spec.field]; return next })
			if (value === '') clear([spec.field])
			else put(spec.field, value)
		}
		return h('div', { key: spec.field, style: S.field }, [
			h('div', { key: 'hd', style: S.fieldLine }, [
				h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
				changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
				changed
					? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
					: null,
				h('input', {
					key: 'i', type: 'text', value: now, disabled: !on, 'aria-label': spec.label,
					style: S.textInput(on), placeholder: spec.placeholder || 'prompt / hdl / provider id',
					onChange: (event) => setTextDraft((old) => Object.assign({}, old, { [spec.field]: event.target.value })),
					onBlur: (event) => commit(event.target.value),
					onKeyDown: (event) => { if (event.key === 'Enter') commit(event.target.value) },
				}),
			]),
		])
	}

	/** 模型项：一个可手填、也可从宿主模型目录里挑的输入框。 */
	const modelRow = (spec) => {
		const draft = textDraft[spec.field]
		const now = draft === undefined ? String(valueOf(spec.field)) : draft
		const changed = user[spec.field] === true
		const id = 'forest-branch-models'
		const commit = (raw) => {
			const value = String(raw || '').trim()
			setTextDraft((old) => { const next = Object.assign({}, old); delete next[spec.field]; return next })
			if (value === '') clear([spec.field])
			else put(spec.field, value)
		}
		const options = []
		for (const group of modelGroups) {
			if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
			for (const model of group.models) {
				if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue
				const value = `${group.provider}/${model.id}`
				options.push(h('option', { key: value, value }, `${group.name || group.provider} · ${model.name || model.id}`))
			}
		}
		return h('div', { key: spec.field, style: S.field }, [
			h('div', { key: 'hd', style: S.fieldLine }, [
				h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
				changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
				changed
					? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
					: null,
				h('input', {
					key: 'i', type: 'text', value: now, disabled: !on, 'aria-label': spec.label, list: id,
					style: S.textInput(on), placeholder: spec.placeholder || '',
					onChange: (event) => setTextDraft((old) => Object.assign({}, old, { [spec.field]: event.target.value })),
					onBlur: (event) => commit(event.target.value),
					onKeyDown: (event) => { if (event.key === 'Enter') commit(event.target.value) },
				}),
			]),
			h('datalist', { key: 'dl', id }, options),
		])
	}

	/** 开关项：标题一行，开关就在这一行右边（没有读数，开关本身就是读数）。 */
	const flag = (spec) => {
		const now = valueOf(spec.field) === true
		const changed = user[spec.field] === true
		return h('div', { key: spec.field, style: S.field }, [
			h('div', { key: 'hd', style: S.fieldLine }, [
				h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
				changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
				changed
					? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
					: null,
				h('button', {
					key: 's', type: 'button', role: 'switch', 'aria-checked': now, 'aria-label': spec.label,
					disabled: !on, style: S.toggle(now, on),
					onClick: () => put(spec.field, !now),
				}, h('span', { style: S.knob(now) })),
			]),
		])
	}

	/**
	 * 形状选择器：按钮里**画出形状本身**，不写"圆形""菱形"这种字，
	 * 而且跟着这一行选的颜色走 —— 按钮上看到的就是节点将来的样子。
	 * 预设后面跟两格自定义：传图片，或者填一个字符。
	 */
	// 「填字」那个框自己拿草稿 + 认拼字，理由见下面那段 ⚠️
	// ⚠️ 名字别和上面那个色值回显用的 `draft` 撞 —— 两件事，两份状态。
	const [textDraft, setTextDraft] = react.useState({})
	const [glyph, setGlyph] = react.useState(null)
	// 每种节点类型有自己的 Unicode 候选表；不把一份全局候选铺到所有形状行下面。
	const [recent, setRecent] = react.useState(() => {
		const out = {}
		for (const row of [...SHAPE_ROWS, ...SPECIAL_SHAPE_ROWS]) out[row.char] = readRecentChars(row.char)
		return out
	})
	const recentOf = (field) => (Array.isArray(recent[field]) ? recent[field] : [])
	const remember = (field, one) => setRecent((now) => Object.assign({}, now, { [field]: rememberChar(field, one) }))
	const composing = react.useRef(false)
	/** 拼字落地：按码点裁到上限再写进设置。空了就清掉这一项，回到默认。 */
	const land = (field, raw, commit = put) => {
		const cut = [...String(raw)].slice(0, GLYPH_STORE_MAX).join('').trim()
		setGlyph({ field, value: cut })
		if (cut === '') commit(field, '')
		else {
			commit(field, cut)
			remember(field, cut)
		}
	}

	const iconSizeFor = (state) => {
		const values = { iconSize: valueOf('iconSize') }
		for (const one of ICON_OVERRIDES) values[one.field] = valueOf(one.field)
		return iconSizeOf(values, state)
	}
	const cssShapes = (field, now, color, dashed, extra, iconPx = iconSizeFor(), pick = put) =>
		h('div', { key: 'sp', style: S.picks }, [
			// 额外那几格：目前只有收藏那一行的五角星。它**故意不在 SHAPES 里**
			// （进了就会出现在四个角色的选择器里，"哪个是收藏"当场失效），
			// 所以预览得走 favShape 解，不然画出来是个圆。
			...(extra || []).map((one) =>
				h('button', {
					key: one, type: 'button', disabled: !on, title: one,
					style: S.chip(now === one, on),
					onClick: () => pick(field, one),
				}, preview(one, color, 13, dashed, favShape(one), undefined, iconPx)),
			),
			...PICK_SHAPES.map((one) =>
				h('button', {
					key: one.value, type: 'button', disabled: !on, title: one.value,
					style: S.chip(now === one.value, on),
					onClick: () => pick(field, one.value),
				}, preview(one.value, color, 13, dashed, undefined, undefined, iconPx)),
			),
		])

	/** 字符覆盖：一个输入框 + 全局最近 15 个。单字符是图标，多字符是带框标签。 */
	const charPicker = (field, now, commit = put) => h('div', { key: 'ch', style: S.inline }, [
		h('span', { key: 'l', style: S.inlineLabel }, '字符'),
		// Unicode 图标 / 填字：单个字符或 emoji 直接画成图标；两个字以上变成带框标签。
		// ⚠️ 这个框和详情卡里那个「字」框是**同一套规矩**，别只改一边：
		//    · 不挂 maxLength —— 中文是先把拼音打进框里再换成汉字的，
		//      "zhongguo" 八个字符才换来两个字，挂上限就永远拼不出来
		//    · 拼字期间只改草稿，一个字节都不写设置（写一次就整棵树重画，
		//      那一圈落在拼字中途会把候选冲掉 —— 用户 在详情卡那个框里报过）
		//    · 上限在**落地之后**按码点裁，见 land
		h('input', {
			key: 'own', type: 'text', disabled: !on,
			value: glyph !== null && glyph.field === field ? glyph.value : now,
			placeholder: 'Unicode / 填字', title: '粘贴一个 Unicode 图标或 emoji；单字符直接画图标，多字符加字框。',
			autoCapitalize: 'off', autoCorrect: 'off',
			style: Object.assign({}, S.own(now !== '', on), canHover ? {} : { fontSize: '16px' }),
			onCompositionStart: () => { composing.current = true },
			onCompositionEnd: (event) => {
				composing.current = false
				land(field, event.target.value, commit)
			},
			onBlur: () => {
				composing.current = false
				setGlyph((one) => (one !== null && one.field === field ? null : one))
			},
			onChange: (event) => {
				if (composing.current) return setGlyph({ field, value: event.target.value })
				land(field, event.target.value, commit)
			},
		}),
		h('div', { key: 'recent', style: S.recent }, recentOf(field).map((one) => h('button', {
			key: `r-${one}`, type: 'button', disabled: !on, title: `用 ${one}`,
			style: S.chip(now === one, on),
			onClick: () => {
				setGlyph({ field, value: one })
				commit(field, one)
				remember(field, one)
			},
		}, one))),
	])

	/** 图片覆盖：一个上传入口。选完在浏览器里缩成 PNG 再交给 host，见 shrink()。 */
	const imagePicker = (field, now, color, iconPx = iconSizeFor(), commit = put) => h('div', { key: 'im', style: S.inline }, [
		h('span', { key: 'l', style: S.inlineLabel }, '图片'),
		h('label', {
			key: 'img',
			title: `传一张图当节点。png / jpg / webp / svg 都行，会等比缩到 ${ICON_EDGE}×${ICON_EDGE}`,
			style: S.chip(String(now).startsWith(PICTURE), on),
		}, [
			String(now).startsWith(PICTURE)
				? preview(now, color, 15, false, undefined, undefined, iconPx)
				// ⚠️ 别放 emoji —— 这里一度是 🖼，在 用户 那台 Windows 上是个豆腐块。
				//    详情卡里那颗同理，两处要一起改。
				: h('span', { key: 'p', style: { fontSize: '13px', lineHeight: 1, color: 'var(--dsw-alias-label-secondary)' } }, '+'),
			h('input', {
				key: 'f', type: 'file', accept: 'image/*', disabled: !on,
				style: { display: 'none' },
				onChange: (event) => {
					const file = event.target.files && event.target.files[0]
					event.target.value = '' // 同一个文件再传一次也要触发
					if (file === undefined || file === null) return
					write(() => upload(file).then((value) => commit(field, value)))
				},
			}),
		]),
		String(now).startsWith(PICTURE)
			? h('button', {
				key: 'rm', type: 'button', disabled: !on, title: '移除图片',
				style: S.chip(false, on),
				onClick: () => commit(field, ''),
			}, '×')
			: null,
	])

	/**
	 * 线型选择：下拉 + 一颗小圆的轮廓预览。
	 *
	 * 预览特意画成**形状**而不是一条横线 —— 线型画的是圆 / 方 / 菱形 / 多边形的
	 * 轮廓，不是额外套一圈边框。让用户在设置里看到的就是树上那个边的样子。
	 */
	const linePicker = (field, color) => {
		const now = valueOf(field)
		return h('div', { key: 'ln', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
			preview('circle', color, 14, now === 'dashed'),
			h('select', {
				key: 'v', value: now, disabled: !on, style: S.select(on), 'aria-label': '线型',
				onChange: (event) => put(field, event.target.value),
			}, LINES.map((one) => h('option', { key: one.value, value: one.value }, one.label))),
		])
	}

	/**
	 * 压缩 / 摘要状态的一行：**只有形状**，没有颜色也没有线型。
	 * 预览色借原插件对应角色的颜色，只为让形状看得清，不是把颜色写进这一维。
	 */
	const shapeRow = (spot) => {
		const tint = spot.key === 'compact' ? valueOf('compactColor')
			: spot.key === 'empty' ? valueOf('emptyColor')
				: spot.key === 'favorite' ? valueOf('favoriteColor')
					: valueOf('normalColor')
		const override = ICON_OVERRIDES.find((one) => one.key === spot.key)
		const layers = shapeLayersOf(spot, values, user, draft)
		const isIcon = shapeSpec(layers.effective).icon === true
		const fields = override === undefined ? [spot.shape, spot.char, spot.image] : [spot.shape, spot.char, spot.image, override.field]
		return h('div', { key: spot.key, style: S.field }, [
			head(spot.label, '', fields),
			// 形状、字号和两种覆盖压进同一块：形状选完紧跟着就是“用多大”，不用再往下找。
			h('div', { key: 'sh', style: S.inline, role: 'group', 'aria-label': '形状' }, [
				cssShapes(spot.shape, layers.shape, tint, spot.key === 'empty', spot.extra, iconSizeFor(spot.key)),
				iconSizeControl(override, isIcon),
			]),
			h('div', { key: 'cv', style: S.cover }, [
				charPicker(spot.char, layers.char),
				imagePicker(spot.image, layers.image, tint, iconSizeFor(spot.key)),
			]),
			h('p', { key: 'p', style: S.hint }, spot.hint),
		])
	}

	/**
	 * 一个状态的图标字号覆盖。只在它当前形状是单字符 Unicode / emoji 图标时出现，
	 * 紧跟在形状格子后面 —— 形状选了图标，尺寸就是同一个决定的下一半。
	 */
	const iconSizeControl = (one, active) => {
		if (one === undefined || !active) return null
		const raw = valueOf(one.field)
		const base = iconSizeFor()
		return h('div', { key: 'sz', style: S.inline }, [
			h('label', { key: 'l', style: S.inlineLabel }, '图标字号'),
			h('select', {
				key: 'v', value: String(raw), disabled: !on,
				'aria-label': `${one.label}图标字号`,
				style: S.select(on),
				onChange: (event) => put(one.field, Number(event.target.value)),
			}, [
				h('option', { key: 'auto', value: '0' }, `跟随全局（${base}px）`),
				...ICON_STEPS.map((step) => h('option', { key: step, value: String(step) }, `${step}px`)),
			]),
		])
	}

	/** 原插件自带的那几行：**颜色 + 线型**，形状不在这儿。 */
	const inkRow = (spot) => {
		const color = valueOf(spot.color)
		return h('div', { key: spot.key, style: S.field }, [
			head(spot.label, '', [spot.color, spot.line]),
			h('div', { key: 'bd', style: S.pair }, [
				h('input', {
					key: 'c', type: 'color', value: color, disabled: !on, style: S.swatch(on),
					onChange: (event) => put(spot.color, event.target.value),
				}),
				// 取色盘只给三个十进制数字，而人手里的色值都是六位十六进制
				h(HexField, { key: 'hex', value: color, disabled: !on, onPick: (value) => put(spot.color, value) }),
				linePicker(spot.line, color),
			]),
			h('p', { key: 'p', style: S.hint }, spot.hint),
		])
	}

	/**
	 * 补全最近访问过的工作区：重拉大纲 + 按当前模型补分支摘要。
	 * 真正的请求在 apply.js 的 `backfillRecent` 里；这里只负责按钮状态和进度。
	 */
	const runBackfill = () => {
		if (typeof props.onBackfillRecent !== 'function' || backfill.busy) return
		setBackfill({ busy: true, text: '正在准备…', done: 0, total: 0 })
		const progress = (info) => {
			if (info === undefined || info === null) return
			const at = `${info.index + 1}/${info.total}`
			setBackfill({
				busy: true,
				done: info.stage === 'discover' ? 0 : info.index + 1,
				total: info.stage === 'discover' ? 0 : info.total,
				text: info.stage === 'summaries'
					? `补摘要 ${at}：${info.cwd}（${info.count} 条分支）`
					: info.stage === 'discover'
						? '正在发现最近工作区…'
						: `重建大纲 ${at}：${info.cwd}`,
			})
		}
		Promise.resolve()
			.then(() => props.onBackfillRecent(valueOf('branchSummaryModel'), progress))
			.then((result) => {
				const done = result || {}
				const failed = (done.failed || 0) + (done.failedWorkspaces || 0)
				setBackfill({
					busy: false,
					done: 0,
					total: 0,
					text: done.aborted
						? `已中止（${done.abortReason || '模型连续失败'}）：${done.workspaces || 0} 个工作区 / ${done.sessions || 0} 条分支，更新 ${done.updated || 0}，失败 ${failed}`
						: `完成：${done.workspaces || 0} 个工作区 / ${done.sessions || 0} 条分支，更新 ${done.updated || 0}，失败 ${failed}`,
				})
			})
			.catch((error) => setBackfill({ busy: false, done: 0, total: 0, text: `重构失败：${String((error && error.message) || error)}` }))
	}
	const backfillRow = () => {
		const count = recentWorkspaces.length
		const disabled = backfill.busy || typeof props.onBackfillRecent !== 'function'
		return h('div', { key: 'backfill', style: S.field }, [
			h('div', { key: 'line', style: S.fieldLine }, [
				h('label', { key: 'l', style: S.label }, backfill.busy
					? backfill.total > 0
						? `正在处理 ${backfill.done} / ${backfill.total} 个工作区`
						: '正在准备最近工作区…'
					: `已记录 ${count} / ${WORKSPACE_RECENT_MAX} 个工作区`),
				h('button', {
					key: 'b', type: 'button', style: S.action(!disabled), disabled,
					onClick: runBackfill,
				}, backfill.busy ? '重构中…' : '开始重构'),
			]),
			backfill.text !== ''
				? h('p', { key: 's', style: S.note, role: 'status' }, backfill.text)
				: count === 0
					? h('p', { key: 's', style: S.note }, '还没有访问记录；点开始重构会按最近会话活动补足最近 15 个工作区。')
					: null,
		])
	}

	/** 一组标量参数：按分类表里的顺序排进自适应网格，宽屏一行两项。 */
	const grid = (rows, min) => h('div', {
		key: 'grid',
		style: Object.assign({}, S.grid, { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min || 260}px), 1fr))` }),
	}, rows)

	/** 分类表只存字段名；控件类型仍由 FIELDS 的 kind 决定。 */
	const scalarRows = (one) => (one.fields || []).map((field) => {
		const spec = FIELD_BY.get(field)
		if (spec === undefined) return null
		if (spec.kind === 'range') return row(spec)
		if (spec.kind === 'text') return textRow(spec)
		if (spec.kind === 'model') return modelRow(spec)
		if (spec.kind === 'switch') return flag(spec)
		return null
	}).filter((cell) => cell !== null)

	/** 一组设置的正文：标量走网格，形状 / 颜色走自己的整行控件。 */
	const sectionBody = (one) => {
		if (one.layout === 'shape') return [grid(SHAPE_ROWS.map(shapeRow), 300)]
		if (one.layout === 'ink') return [grid(INK_ROWS.map(inkRow), one.min || 280)]
		const scalar = scalarRows(one)
		if (one.layout === 'special') return [grid(SPECIAL_SHAPE_ROWS.map(shapeRow), 300), h('div', { key: 'extra' }, scalar)]
		if (one.key === 'summary') return [grid(scalar, one.min || 280), typeof props.onBackfillRecent === 'function' ? backfillRow() : null]
		return [grid(scalar, one.min || 260)]
	}

	/** 一组设置：分割线 + 标题 / 说明同一行 + 内容。 */
	const group = (one, first, rows) => h('div', { key: `g-${one.key}`, 'data-section': one.key, style: S.group }, [
		first ? null : h('hr', { key: 'divider', style: S.divider }),
		h('div', { key: 'hd', style: S.groupHead }, [
			h('p', { key: 't', style: S.groupTitle }, one.title),
			h('p', { key: 'h', style: S.groupHint }, one.hint),
		]),
		...rows,
	])

	return h(section ? 'div' : 'li', {
		style: S.card(open, hover),
		onMouseEnter: () => setHover(true),
		onMouseLeave: () => setHover(false),
	}, [
		h('button', { key: 'h', type: 'button', style: S.header, 'aria-expanded': open, onClick: () => setOpen(!open) }, [
			h('span', { key: 't', style: S.headText }, [
				h('span', { key: 'n', style: S.name }, '会话森林'),
				h('span', { key: 'd', style: S.description }, '按尺度、窗口、提示、摘要与形状分组；同类参数并排，调密度不用来回找'),
			]),
			h(Chevron, { key: 'c', open }),
		]),
		open
			? h('div', { key: 'b', style: S.body }, [
					...SETTING_SECTIONS.map((one, index) => group(one, index === 0, sectionBody(one))),
					failed === '' ? null : h('p', { key: 'e', style: S.note, role: 'status' }, `保存失败：${failed}`),
					on ? null : h('p', { key: 'w', style: S.note, role: 'status' }, `设置暂时不可写（状态 ${state.status || '未连接'}，模式 ${state.mode || '未知'}）。树按默认值画。`),
				])
			: null,
	])
}
