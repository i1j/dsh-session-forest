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
const { SettingsCard, FIELDS, SETTING_SECTIONS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, INK_ROWS, DOT_STEPS, LANE_STEPS, ICON_STEPS, BRANCH_COLUMNS, WHEEL_STEPS, ROW_STEPS, ROW_COUNTS, DOT, LANE, ICON, BRANCH, WHEEL, ROW, ROWS, TIP, TIP_DELAY_STEPS, TIP_OPACITY_STEPS, WORKSPACE_RECENTS_KEY } = pure

// ===== 第 0 步：字号「自动」= 与对话正文同号（0.1.5 的行为） =====
console.log('用例 0：提示 / 列表的自动字号等于对话正文字号')
{
	check(pure.tipFontOf({}, 16) === 16, `量到正文 16px 时提示该是 16px，实际 ${pure.tipFontOf({}, 16)}`)
	check(pure.listFontOf({}, 14) === 14, `量到正文 14px 时列表该是 14px，实际 ${pure.listFontOf({}, 14)}`)
	check(pure.tipFontOf({ tipFontSize: 0 }, 16) === 16, '显式选「自动」(0) 时同样与正文同号')
	check(pure.listFontOf({ listFontSize: 0 }, 15) === 15, '列表选「自动」时同样与正文同号')
	check(pure.tipFontOf({}, 16.4) === 16 && pure.tipFontOf({}, 17.6) === 18, '小数正文四舍五入')
	check(pure.tipFontOf({}, undefined) === 13, '量不到正文时仍回落 13px')
	check(pure.tipFontOf({}, 8) === 10, '正文小于下限时夹到 10px')
	check(pure.tipFontOf({ tipFontSize: 12 }, 16) === 12, '显式档位优先，不被自动覆盖')
	check(pure.tipFontOf({ tipFontSize: 9 }, 16) === 16, '越界脏值回落到自动')
	const hint = FIELDS.find((one) => one.field === 'tipFontSize').hint
	const listHint = FIELDS.find((one) => one.field === 'listFontSize').hint
	check(hint.includes('与对话正文同号'), `提示字号的说明该写「与对话正文同号」，实际「${hint}」`)
	check(listHint.includes('与对话正文同号'), `列表字号的说明该写「与对话正文同号」，实际「${listHint}」`)
}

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
const numbers = (card) => card.findAll((el) => el.tag === 'input' && el.props.type === 'number')

// ===== 第 2 步：用例 1 =====
console.log('用例 1：不可写时说明原因，控件全禁用')
{
	const store = fakeStore({ writable: false, status: 'loading', mode: undefined })
	const card = open(store)
	const note = card.find((el) => el.props.role === 'status')
	check(note !== undefined && note.textContent.includes('暂时不可写') && note.textContent.includes('loading'), `不可写时该有一行说明带状态，实际 ${note && note.textContent}`)
	check(numbers(card).length === 14 && numbers(card).every((el) => el.props.disabled === true), '不可写时每个数值框都该禁用')
	card.unmount()
}

// ===== 第 3 步：用例 2 =====
console.log('用例 2：可写时每一项都在；分类用分割线隔开，同类参数并排；默认读数是 18 行 / 24px')
{
	const store = fakeStore()
	const card = open(store)
	check(card.find((el) => el.props.role === 'status') === undefined, '可写时不该有"不可写"那行')
	for (const label of ['尺度与间距', '窗口与滚动', '提示与交互', '摘要与命名', '行间距', '列间距', '显示行数', '最多展开列数', '节点直径', '图标字号', '提示触发延时', '提示不透明度', '轮摘要来源', '分支摘要模型', '侧栏按对话折叠', '当前路径固定在右列', '显示话题边界', '自动采用主对话首字', '压缩与摘要形状', '特殊形状', '颜色与线型', ...SHAPE_ROWS.map((row) => row.label), ...SPECIAL_SHAPE_ROWS.map((row) => row.label), ...INK_ROWS.map((row) => row.label)]) {
		check(card.byText(label) !== undefined, `设置卡上该有「${label}」这一项`)
	}
	const sectionEl = (key) => card.find((el) => el.props['data-section'] === key)
	const sectionGrid = (key) => card.findAll((el) => el.tag === 'div' && el.style.display === 'grid' && sectionEl(key) !== undefined && sectionEl(key).contains(el))[0]
	check(JSON.stringify(card.findAll((el) => typeof el.props['data-section'] === 'string').map((el) => el.props['data-section'])) === JSON.stringify(SETTING_SECTIONS.map((one) => one.key)), '分区顺序该和 SETTING_SECTIONS 一致')
	check(card.findAll((el) => el.tag === 'hr').length === SETTING_SECTIONS.length - 1, '每个分类之后（首个除外）都该有一条分割线')
	check(sectionGrid('scale') !== undefined && sectionGrid('scale').children.length === 4, '尺度与间距该把 4 项排进同一张网格')
	check(sectionGrid('window') !== undefined && sectionGrid('window').children.length === 4, '窗口与滚动该把 4 项排进同一张网格')
	check(sectionGrid('interaction') !== undefined && sectionGrid('interaction').children.length === 10, '提示与交互该把 6 个数值 + 4 个开关排进同一张网格')
	check(String(sectionGrid('scale').style.gridTemplateColumns).includes('260px'), '标量网格该按 260px 起排，宽屏一行两项')
	check(sectionGrid('shape') !== undefined && sectionGrid('shape').children.length === SHAPE_ROWS.length && String(sectionGrid('shape').style.gridTemplateColumns).includes('300px'), '压缩与摘要形状该用 300px 起排的两列网格')
	check(sectionGrid('ink') !== undefined && sectionGrid('ink').children.length === INK_ROWS.length && String(sectionGrid('ink').style.gridTemplateColumns).includes('280px'), '颜色与线型该用 280px 起排的两列网格')
	const tint = card.find((el) => el.props.role === 'switch' && el.props['aria-label'] === '收藏只改颜色')
	check(tint !== undefined && sectionEl('special') !== undefined && sectionEl('special').contains(tint), '收藏只改颜色该跟默认收藏图标一起放在特殊形状里')
	const scalarKinds = new Set(['range', 'text', 'model', 'switch'])
	const expectedScalars = FIELDS.filter((spec) => scalarKinds.has(spec.kind) && spec.group !== 'iconSize').map((spec) => spec.field).sort()
	const listedScalars = SETTING_SECTIONS.flatMap((one) => one.fields || []).sort()
	check(JSON.stringify(listedScalars) === JSON.stringify(expectedScalars), `每个标量设置都该恰好归入一个分类，实际 ${JSON.stringify(listedScalars)}，期望 ${JSON.stringify(expectedScalars)}`)
	const covers = card.findAll((el) => el.tag === 'div' && el.style.gap === '8px 14px')
	check(covers.length === SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.length, `每个形状行的字符 / 图片该合并到同一覆盖行，实际 ${covers.length} 行`)
	check(covers.every((el) => el.children.length === 2), '覆盖行里该同时有字符和图片两个入口')
	// 十四个数值框：行间距、列间距、节点直径、图标字号、显示行数、最多分支、滚轮步长、占位、提示延时、提示字号、列表字号、提示不透明度、根节点自动图标字数（T15）、两行字框字号（T17）
	const boxes = numbers(card)
	check(boxes.length === 14, `该有 14 个数值框，实际 ${boxes.length}`)
	const input = (label) => card.find((el) => el.tag === 'input' && el.props['aria-label'] === label)
	check(input('行间距').props.value === String(ROW.fallback) && input('显示行数').props.value === String(ROWS.fallback), '行高 / 显示行数默认值不对')
	check(input('最多展开列数').props.value === String(BRANCH.colsFallback) && input('滚轮步长').props.value === String(WHEEL.fallback), '最多分支 / 滚轮步长默认值不对')
	check(input('节点直径').props.value === String(DOT.fallback) && input('列间距').props.value === String(LANE.fallback) && input('图标字号').props.value === String(ICON.fallback), '直径 / 列间距 / 图标默认值不对')
	check(input('提示触发延时').props.value === String(TIP.delayFallback) && input('提示不透明度').props.value === String(TIP.opacityFallback), '提示延时 / 不透明度默认值不对')
	const summary = card.find((el) => el.tag === 'input' && el.props.type === 'text' && el.props['aria-label'] === '轮摘要来源')
	check(summary !== undefined && summary.props.value === 'prompt', '轮摘要来源默认该是 prompt')
	const branchModel = card.find((el) => el.tag === 'input' && el.props.type === 'text' && el.props['aria-label'] === '分支摘要模型')
	check(branchModel !== undefined && branchModel.props.value === '', '分支摘要模型默认该留空（沿用命名模型）')
	check(branchModel !== undefined && String(branchModel.props.placeholder).includes('会话命名模型'), '分支摘要模型要说明留空的含义')
	card.unmount()
}

// ===== 第 4 步：用例 3 =====
console.log('用例 3：滑杆 / 开关写的是对的字段和档位值')
{
	const store = fakeStore()
	const card = open(store)
	const input = (label) => card.find((el) => el.tag === 'input' && el.props['aria-label'] === label)
	const commit = async (label, value) => {
		const field = input(label)
		field.value = String(value)
		card.fire(field, 'onChange', { target: field })
		card.fire(field, 'onBlur', { target: field })
		await tick()
	}
	// 用 `>` 按钮走档位；其余直接填值
	const plus = card.find((el) => el.props['aria-label'] === '增大行间距')
	check(plus !== undefined, '行高该有增大按钮')
	card.fire(plus, 'onClick')
	await tick()
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'rowSpacing' && one[2] === ROW_STEPS[7]), `点增大行间距该写 rowSpacing=${ROW_STEPS[7]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('显示行数', 4)
	check(store.writes.some((one) => one[1] === 'visibleDepth' && one[2] === 4), `填显示行数 4 该写 visibleDepth=4，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('最多展开列数', 2)
	check(store.writes.some((one) => one[1] === 'maxBranchColumns' && one[2] === 2), `填最多分支 2 该写 maxBranchColumns=2`)

	store.writes.length = 0
	await commit('滚轮步长', 4)
	check(store.writes.some((one) => one[1] === 'wheelStep' && one[2] === 4), `填滚轮步长 4 该写 wheelStep=4`)

	store.writes.length = 0
	await commit('节点直径', DOT_STEPS[2])
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'dotSize' && one[2] === DOT_STEPS[2]), `填节点直径 ${DOT_STEPS[2]} 该写 dotSize=${DOT_STEPS[2]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('列间距', LANE_STEPS[3])
	check(store.writes.some((one) => one[1] === 'laneSpacing' && one[2] === LANE_STEPS[3]), `填列间距 ${LANE_STEPS[3]} 该写 laneSpacing=${LANE_STEPS[3]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	const summary = card.find((el) => el.tag === 'input' && el.props.type === 'text' && el.props['aria-label'] === '轮摘要来源')
	summary.value = 'hdl'
	card.fire(summary, 'onChange', { target: summary })
	card.fire(summary, 'onBlur', { target: summary })
	await tick()
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'summarySource' && one[2] === 'hdl'), `轮摘要来源该写 summarySource=hdl，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('图标字号', ICON_STEPS[4])
	check(store.writes.some((one) => one[1] === 'iconSize' && one[2] === ICON_STEPS[4]), `填图标字号 ${ICON_STEPS[4]} 该写 iconSize=${ICON_STEPS[4]}，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('提示触发延时', 400)
	check(store.writes.some((one) => one[1] === 'tipDelay' && one[2] === 400), `填提示延时 400 该写 tipDelay=400，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	await commit('提示不透明度', 50)
	check(store.writes.some((one) => one[1] === 'tipOpacity' && one[2] === 50), `填提示不透明度 50 该写 tipOpacity=50，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	const branchModel = card.find((el) => el.tag === 'input' && el.props.type === 'text' && el.props['aria-label'] === '分支摘要模型')
	branchModel.value = 'ollama/qwen2.5'
	card.fire(branchModel, 'onChange', { target: branchModel })
	card.fire(branchModel, 'onBlur', { target: branchModel })
	await tick()
	check(store.writes.some((one) => one[0] === 'set' && one[1] === 'branchSummaryModel' && one[2] === 'ollama/qwen2.5'), `分支摘要模型该写 branchSummaryModel，实际 ${JSON.stringify(store.writes)}`)

	store.writes.length = 0
	const toggle = card.find((el) => el.props.role === 'switch')
	check(toggle !== undefined && toggle.props['aria-checked'] === true, '侧栏折叠的开关默认该是开的')
	card.fire(toggle, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === 'sidebarFold' && one[2] === false), '点开关该写 sidebarFold=false')

	store.writes.length = 0
	const pin = card.find((el) => el.props.role === 'switch' && el.props['aria-label'] === '当前路径固定在右列')
	check(pin !== undefined && pin.props['aria-checked'] === true, '当前路径固定在右列的开关默认该是开的')
	card.fire(pin, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === 'pinCurrentPath' && one[2] === false), '关掉右缘固定该写 pinCurrentPath=false')

	store.writes.length = 0
	const autoRoot = card.find((el) => el.props.role === 'switch' && el.props['aria-label'] === '自动采用主对话首字')
	check(autoRoot !== undefined && autoRoot.props['aria-checked'] === true, '自动采用主对话首字默认该是开的')
	card.fire(autoRoot, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === 'autoRootIcon' && one[2] === false), '关掉自动首字该写 autoRootIcon=false')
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

// ===== 用例 4b：树根 Unicode 只写自己的字段 =====
console.log('用例 4b：树根 Unicode 只写 treeRootChar，不串到其它节点')
{
	const store = fakeStore()
	const card = open(store)
	const chars = card.findAll((el) => el.tag === 'input' && el.props.placeholder === 'Unicode / 填字')
	check(chars.length === SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.length, `每个形状行一个字符框，实际 ${chars.length}`)
	const rootInput = chars[SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.findIndex((row) => row.key === 'treeRoot')]
	rootInput.value = 'X'
	card.fire(rootInput, 'onChange', { target: rootInput })
	await tick()
	check(store.writes.length === 1 && store.writes[0][1] === 'treeRootChar' && store.writes[0][2] === 'X', `树根 Unicode 只该写 treeRootChar，实际 ${JSON.stringify(store.writes)}`)
	check(chars.every((el, index) => index === SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.findIndex((row) => row.key === 'treeRoot') || el.props.value === ''), '树根 Unicode 不能回显到其它形状行')
	check(card.findAll((el) => el.tag === 'button' && el.textContent === 'X').length === 1, '树根 Unicode 候选只该出现在树根行')
	card.unmount()
}

// ===== 第 6 步：用例 5 =====

console.log('用例 4c：默认收藏图标走原来的形状行')
{
	const store = fakeStore()
	const card = open(store)
	check(card.byText('默认收藏图标') !== undefined, '特殊形状组该有默认收藏图标')
	const chars = card.findAll((el) => el.tag === 'input' && el.props.placeholder === 'Unicode / 填字')
	check(chars.length === SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.length, '每个形状行一个字符框')
	const labels = card.all().map((el) => el.props.title).filter((one) => typeof one === 'string')
	check(labels.some((one) => one === 'star'), '默认收藏图标该有 CSS 形状选择')
	card.unmount()
}

console.log('用例 5：颜色 / 线型 / 形状分属两组，各写各的字段')
{
	const store = fakeStore()
	const card = open(store)
	const hex = card.find((el) => el.tag === 'input' && el.props.maxLength === 7)
	check(hex !== undefined, '每行该有一个六位色值框')
	hex.value = 'ABCDEF'
	card.fire(hex, 'onChange', { target: hex })
	await tick()
	check(store.writes.some((one) => one[1] === INK_ROWS[0].color && one[2] === '#abcdef'), '色值框打 ABCDEF 该写颜色字段')
	hex.value = 'AB'
	store.writes.length = 0
	card.fire(hex, 'onChange', { target: hex })
	await tick()
	check(store.writes.length === 0, '打到一半（AB）不该写任何东西')
	const select = card.find((el) => el.tag === 'select' && el.props['aria-label'] === '线型')
	check(select !== undefined && select.props.value === 'solid', '普通节点的线型默认该是实线')
	select.value = 'dashed'
	card.fire(select, 'onChange', { target: select })
	await tick()
	check(store.writes.some((one) => one[1] === INK_ROWS[0].line && one[2] === 'dashed'), '线型改成虚线该写线型字段')
	store.writes.length = 0
	const diamond = card.byTitle('diamond')
	check(diamond !== undefined && diamond.props.disabled !== true, '普通轮形状格子该可选')
	card.fire(diamond, 'onClick')
	await tick()
	check(store.writes.some((one) => one[1] === SHAPE_ROWS[0].shape && one[2] === 'diamond'), '点 diamond 该写普通轮形状')
	check(card.findAll((el) => el.props['aria-label'] === '折纸形状' || el.props['aria-label'] === 'L1 折叠记号').length === 0, '不该再有折纸 / L1 按钮开关')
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

// ===== 第 8 步：用例 7 =====
console.log('用例 7：最近工作区按钮 —— 带上模型、显示进度与结果')
{
	localStorage.setItem(WORKSPACE_RECENTS_KEY, JSON.stringify(['/a', '/b']))
	const store = fakeStore()
	const calls = []
	let release = () => {}
	const gate = new Promise((resolve) => { release = resolve })
	const onBackfillRecent = async (model, progress) => {
		calls.push(model)
		progress({ stage: 'outlines', cwd: '/a', index: 0, total: 2 })
		progress({ stage: 'summaries', cwd: '/a', index: 0, total: 2, count: 3 })
		await gate
		return { workspaces: 2, sessions: 5, updated: 3, failed: 0, failedWorkspaces: 0 }
	}
	const card = mount(h(SettingsCard, { store, section: true, onBackfillRecent }))
	const button = card.find((el) => el.tag === 'button' && el.textContent === '开始重构')
	check(button !== undefined && button.props.disabled !== true, '有最近工作区时该有可点的重构按钮')
	check(card.byText('已记录 2 / 15 个工作区') !== undefined, '按钮旁边要显示最近工作区记录数与上限')
	card.fire(button, 'onClick')
	await tick()
	check(card.byText('正在处理 1 / 2 个工作区') !== undefined, '处理中要显示真实进度，不能一直停在旧记录数')
	release()
	await tick()
	await tick()
	check(calls[0] === '', '默认分支摘要模型留空，按钮要把空串传给 host')
	const status = card.find((el) => el.props.role === 'status' && String(el.textContent).includes('完成：'))
	check(status !== undefined && status.textContent.includes('2 个工作区') && status.textContent.includes('更新 3'), `结果要显示工作区 / 更新数，实际 ${status && status.textContent}`)
	card.unmount()
	localStorage.removeItem(WORKSPACE_RECENTS_KEY)
}

report()
