/**
 * 设置卡（ui-settings.js 的 SettingsCard）—— 用 react-lite 挂起来测。
 *
 * 【导读】
 * 干嘛的：设置卡是"按 FIELDS 表渲染"的，所以最容易出的 bug 是"表改了卡没跟上"
 * （少一项、读数不对、滑杆改了写错字段）。这里喂一个假 store，看它画了什么、
 * 拖滑杆点按钮之后往 store 写了什么。
 *
 * 阅读顺序：
 *   第1步  假 store
 *   第2步  用例 1：不可写时说明原因、控件全禁用
 *   第3步  用例 2：可写时每一项都在；默认读数是 18 层（按层数）
 *   第4步  用例 3：滑杆 / 量法按钮 / 开关 写的是对的字段和档位值
 *   第5步  用例 4：改过的项有「已修改」和「重置」；重置写 reset(field)
 *   第6步  用例 5：色值框和形状格子
 *
 * 跑法：node tests/test-ui-settings.mjs
 *
 * @module test-ui-settings
 */

import { check, h, loadClient, mount, report, tick } from './test-kit.mjs'

const { __pure: pure } = await loadClient()
const { SettingsCard, FIELDS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, INK_ROWS, DOT_STEPS, LANE_STEPS, ICON_STEPS, BRANCH_STEPS, BRANCH_COLUMNS, ROW_STEPS, ROW_COUNTS, DOT, LANE, ICON, BRANCH, ROW, ROWS } = pure

// ===== 第 1 步：假 store =====

/**
 * 一个 settingsStore 形状的假货：快照可改、写入记账。
 * @param snapshot - 初始快照的覆盖项
 */
function fakeStore(snapshot) {
	const values = {}
	for (const spec of FIELDS) values[spec.field] = spec.fallback
	let state = Object.assign({ values, user: {}, writable: true, status: 'ready', mode: 'host' }, snapshot || {})
	const fans = new Set()
	const writes = []
	return {
		writes,
		getSnapshot: () => state,
		subscribe: (fn) => {
			fans.add(fn)
			return () => fans.delete(fn)
		},
		set: (field, value) => {
			writes.push(['set', field, value])
			return Promise.resolve()
		},
		reset: (field) => {
			writes.push(['reset', field])
			return Promise.resolve()
		},
		push: (next) => {
			state = Object.assign({}, state, next)
			for (const fn of fans) fn()
		},
	}
}

const open = (store) => mount(h(SettingsCard, { store, section: true }))
// ⚠️ SettingsCard 的 write() 走 Promise.resolve().then(run)，store.set 在下一拍才被调 —— 派完事件要 await tick()
const ranges = (card) => card.findAll((el) => el.tag === 'input' && el.props.type === 'range')

// ===== 第 2 步：用例 1 =====
console.log('用例 1：不可写时说明原因，控件全禁用')
{
	const store = fakeStore({ writable: false, status: 'loading', mode: undefined })
	const card = open(store)
	const note = card.find((el) => el.props.role === 'status')
	check(note !== undefined && note.textContent.includes('暂时不可写') && note.textContent.includes('loading'), `不可写时该有一行说明带状态，实际 ${note && note.textContent}`)
	check(ranges(card).length > 0 && ranges(card).every((el) => el.props.disabled === true), '不可写时每根滑杆都该禁用')
	card.unmount()
}

// ===== 第 3 步：用例 2 =====
console.log('用例 2：可写时每一项都在；默认读数是 18 行 / 24px')
{
	const store = fakeStore()
	const card = open(store)
	check(card.find((el) => el.props.role === 'status') === undefined, '可写时不该有"不可写"那行')
	for (const label of ['行高', '显示行数', '节点直径', '列距', '图标字号', '侧栏按对话折叠', '压缩与摘要形状', '特殊形状', '颜色与线型', ...SHAPE_ROWS.map((row) => row.label), ...SPECIAL_SHAPE_ROWS.map((row) => row.label), ...INK_ROWS.map((row) => row.label)]) {
		check(card.byText(label) !== undefined, `设置卡上该有「${label}」这一项`)
	}
	check(card.byText('18 行') !== undefined, '显示行数默认读数该是 18 行')
	check(card.byText('24px') !== undefined, '行高默认读数该是 24px')
	// 八根滑杆：行高、显示行数、分支窗口、最多分支、节点直径、列距、图标字号、占位
	const sliders = ranges(card)
	check(sliders.length === 8, `该有 8 根滑杆，实际 ${sliders.length}`)
	check(Number(sliders[0].props.max) === ROW_STEPS.length - 1 && Number(sliders[1].props.max) === ROW_COUNTS.length - 1, '两根范围滑杆的档数该等于档位表长度')
	check(Number(sliders[1].props.value) === ROW_COUNTS.indexOf(ROWS.fallback), `显示行数滑杆初始该停在默认档 ${ROWS.fallback}`)
	check(Number(sliders[2].props.value) === BRANCH_STEPS.indexOf(BRANCH.windowFallback) && Number(sliders[3].props.value) === BRANCH_COLUMNS.indexOf(BRANCH.colsFallback), '分支窗口 / 最多分支滑杆初始档不对')
	check(Number(sliders[4].props.value) === DOT_STEPS.indexOf(DOT.fallback) && Number(sliders[5].props.value) === LANE_STEPS.indexOf(LANE.fallback) && Number(sliders[6].props.value) === ICON_STEPS.indexOf(ICON.fallback), '直径 / 列距 / 图标滑杆初始档不对')
	card.unmount()
}

// ===== 第 4 步：用例 3 =====
console.log('用例 3：滑杆 / 开关写的是对的字段和档位值')
{
	const store = fakeStore()
	const card = open(store)
	const [row, rows, branch, columns, dot, lane, icon, band] = ranges(card)
	void band
	row.value = '2'
	card.fire(row, 'onChange', { target: row })
	await tick()
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'rowHeight' && one[2] === ROW_STEPS[2]), `拖行高到第 2 档该写 rowHeight=${ROW_STEPS[2]}，实际 ${JSON.stringify(store.writes)}`)
	check(card.byText(`${ROW_STEPS[2]}px`) !== undefined, '读数该立刻回显成新档位（不等 store 回来）')

	store.writes.length = 0
	rows.value = '4'
	card.fire(rows, 'onChange', { target: rows })
	await tick()
	check(store.writes.some((one) => one[1] === 'visibleDepth' && one[2] === ROW_COUNTS[4]), `拖显示行数到第 4 档该写 visibleDepth=${ROW_COUNTS[4]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	dot.value = '2'
	card.fire(dot, 'onChange', { target: dot })
	await tick()
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'dotSize' && one[2] === DOT_STEPS[2]), `拖节点直径到第 2 档该写 dotSize=${DOT_STEPS[2]}，实际 ${JSON.stringify(store.writes)}`)
	check(card.byText(`${DOT_STEPS[2]}px`) !== undefined, '直径读数该立刻回显')

	store.writes.length = 0
	lane.value = '3'
	card.fire(lane, 'onChange', { target: lane })
	await tick()
	check(store.writes.some((one) => one[1] === 'laneWidth' && one[2] === LANE_STEPS[3]), `拖列距到第 3 档该写 laneWidth=${LANE_STEPS[3]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	icon.value = '4'
	card.fire(icon, 'onChange', { target: icon })
	await tick()
	check(store.writes.some((one) => one[1] === 'iconSize' && one[2] === ICON_STEPS[4]), `拖图标字号到第 4 档该写 iconSize=${ICON_STEPS[4]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	const toggle = card.find((el) => el.props.role === 'switch')
	check(toggle !== undefined && toggle.props['aria-checked'] === true, '侧栏折叠的开关默认该是开的')
	card.fire(toggle, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === 'sidebarFold' && one[2] === false), '点开关该写 sidebarFold=false')
	card.unmount()
}

// ===== 第 5 步：用例 4 =====
console.log('用例 4：改过的项有「已修改」和「重置」，重置写 reset(field)')
{
	const store = fakeStore({ user: { dotSize: true } })
	const card = open(store)
	check(card.byText('已修改') !== undefined, 'user 层里有的字段该标「已修改」')
	const reset = card.byText('重置')
	check(reset !== undefined, '改过的项该有「重置」')
	card.fire(reset, 'onClick')
	await tick()
	check(store.writes.some((one) => one[0] === 'reset' && one[1] === 'dotSize'), `重置该叫 reset('dotSize')，实际 ${JSON.stringify(store.writes)}`)
	// store 推一帧"已经重置"的快照过来，标记该消失
	store.push({ user: {} })
	await tick()
	check(card.byText('已修改') === undefined, '快照里 user 清空后「已修改」该消失')
	card.unmount()
}

// ===== 第 6 步：用例 5 =====
console.log('用例 5：颜色 / 线型 / 形状分属两组，各写各的字段')
{
	const store = fakeStore()
	const card = open(store)
	// 颜色线型组的第一行是「普通节点」：第一个 maxLength=7 的文本框
	const hex = card.find((el) => el.tag === 'input' && el.props.maxLength === 7)
	check(hex !== undefined, '每行该有一个六位色值框')
	hex.value = 'ABCDEF'
	card.fire(hex, 'onChange', { target: hex })
	await tick()
	check(store.writes.some((one) => one[1] === INK_ROWS[0].color && one[2] === '#abcdef'), `色值框打 ABCDEF 该写 ${INK_ROWS[0].color}=#abcdef，实际 ${JSON.stringify(store.writes)}`)
	hex.value = 'AB'
	store.writes.length = 0
	card.fire(hex, 'onChange', { target: hex })
	await tick()
	check(store.writes.length === 0, '打到一半（AB）不该写任何东西')

	// 线型是下拉，不是开关；改的是这一行的 *Line 字段
	const select = card.find((el) => el.tag === 'select' && el.props['aria-label'] === '线型')
	check(select !== undefined && select.props.value === 'solid', '普通节点的线型默认该是实线')
	select.value = 'dashed'
	card.fire(select, 'onChange', { target: select })
	await tick()
	check(store.writes.some((one) => one[1] === INK_ROWS[0].line && one[2] === 'dashed'), `线型改成虚线该写 ${INK_ROWS[0].line}=dashed`)

	// 形状组独立：普通轮那行点 diamond
	store.writes.length = 0
	const diamond = card.byTitle('diamond')
	check(diamond !== undefined && diamond.props.disabled !== true, '普通轮形状格子该可选')
	card.fire(diamond, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === SHAPE_ROWS[0].shape && one[2] === 'diamond'), `点 diamond 该写 ${SHAPE_ROWS[0].shape}=diamond`)

	// 旧的折纸模式 / L1 开关已经删掉，不再有按钮式总开关
	check(card.findAll((el) => el.props['aria-label'] === '折纸形状' || el.props['aria-label'] === 'L1 折叠记号').length === 0, '不该再有折纸 / L1 按钮开关')
	// 收藏形状仍出现在特殊形状组
	check(card.byTitle('star') !== undefined, '收藏形状组该有 star 这一格')
	card.unmount()
}

// ===== 第 7 步：用例 6 =====
console.log('用例 6：按状态覆盖图标大小只在形状是 Unicode 图标时可改')
{
	const store = fakeStore()
	const before = store.getSnapshot()
	store.push({ values: Object.assign({}, before.values, { plainShape: 'char:○' }), user: { plainShape: true } })
	const card = open(store)
	const plain = card.find((el) => el.tag === 'select' && el.props['aria-label'] === '普通轮图标字号')
	check(plain !== undefined && plain.props.disabled !== true, '普通轮改成 Unicode 图标后，覆盖下拉该可改')
	plain.value = '20'
	card.fire(plain, 'onChange', { target: plain })
	await tick()
	check(store.writes.some((one) => one[1] === 'plainIconSize' && one[2] === 20), '选 20px 该写 plainIconSize=20')
	const favorite = card.find((el) => el.tag === 'select' && el.props['aria-label'] === '收藏图标字号')
	check(favorite === undefined, '收藏还是五角星，不该出现图标大小控件')
	card.unmount()
}

report()
