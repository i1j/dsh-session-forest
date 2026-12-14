/**
 * 图例三层与话题边界开关。
 *
 * 钉住：
 *   1. 优先级 `图片 > Unicode > CSS`，清空覆盖回退；
 *   2. 旧版本存在 shape 字段里的 `char:` / `img:` 还能读；
 *   3. 每种节点类型的最近字符最多 15 个，新的在前、去重，互不串候选；
 *   4. “显示话题边界”开关写进 showTopicBoundary，默认开。
 *
 * 跑法：node tests/test-marks.mjs
 * @module test-marks
 */
import { check, h, loadClient, mount, report, tick } from './test-kit.mjs'

const { __pure: pure } = await loadClient()
const { SHAPE_ROWS, SPECIAL_SHAPE_ROWS, shapeLayersOf, themeFrom, isCharValue, isImageValue, nextRecentChars, readRecentChars, RECENT_CHARS_MAX, branchMarkText, summaryFontOf, topicBoundaryOn } = pure
const row = SHAPE_ROWS[0]
const id = 'a'.repeat(32)
const image = `img:${id}`

console.log('用例 1：三层优先级与清空回退')
{
	const base = shapeLayersOf(row, { plainShape: 'diamond' }, { plainShape: true })
	check(base.shape === 'diamond' && base.char === '' && base.image === '' && base.effective === 'diamond', `只有 CSS 时该画 diamond，实际 ${JSON.stringify(base)}`)

	const char = shapeLayersOf(row, { plainShape: 'diamond', plainChar: '◆' }, { plainShape: true, plainChar: true })
	check(char.shape === 'diamond' && char.char === '◆' && char.effective === 'char:◆', `Unicode 该盖住 CSS，实际 ${JSON.stringify(char)}`)

	const picture = shapeLayersOf(row, { plainShape: 'diamond', plainChar: '◆', plainImage: image }, { plainShape: true, plainChar: true, plainImage: true })
	check(picture.effective === image, `图片该盖住 Unicode，实际 ${picture.effective}`)

	const clearChar = shapeLayersOf(row, { plainShape: 'diamond', plainChar: '' }, { plainShape: true, plainChar: true })
	check(clearChar.effective === 'diamond' && clearChar.char === '', `清空 Unicode 该退回 CSS，实际 ${JSON.stringify(clearChar)}`)

	const clearImage = shapeLayersOf(row, { plainShape: 'diamond', plainChar: '◆', plainImage: '' }, { plainShape: true, plainChar: true, plainImage: true })
	check(clearImage.effective === 'char:◆', `清空图片该退回 Unicode，实际 ${clearImage.effective}`)

	check(pure.favoriteStyleOf({}) === 'star', '没设默认图标时用星形')
	check(pure.favoriteStyleOf({ favoriteImage: image }) === image, '图片层该优先')
	check(pure.favoriteStyleOf({ favoriteChar: '★' }) === 'char:★', 'Unicode 层该盖住 CSS')
	check(pure.favoriteStyleOf({ favoriteShape: 'diamond' }) === 'diamond', 'CSS 层该生效')
	check(pure.favoriteStyleOf({ favoriteShape: 'char:★' }) === 'char:★', '旧 char: 存法仍要认')
	check(pure.favoriteCssCandidates('normal').length === 5 && pure.favoriteCssCandidates('favorite')[0] === 'star', '每类节点 5 个 CSS 候选，收藏类以星开头')
	for (const type of ['normal', 'l2', 'l1', 'compact', 'empty', 'treeRoot', 'favorite']) { const list = pure.favoriteCssCandidates(type); check(list.length === 5 && list.every((one) => pure.favShape(one).value === one), type + ' 的 5 个 CSS 候选必须合法') }

	console.log('  CSS / Unicode / 图片按优先级合成；清空上层退回下层')
}

console.log('用例 2：旧值兼容与 Rail 的最终形状')
{
	const legacyChar = shapeLayersOf(row, { plainShape: 'char:★' }, { plainShape: true })
	check(legacyChar.shape === 'square' && legacyChar.char === '★' && legacyChar.effective === 'char:★', `旧的 char:★ 该迁到 Unicode 层，实际 ${JSON.stringify(legacyChar)}`)

	const legacyImage = shapeLayersOf(row, { plainShape: image }, { plainShape: true })
	check(legacyImage.shape === 'square' && legacyImage.image === image && legacyImage.effective === image, `旧的 img: 该迁到图片层，实际 ${JSON.stringify(legacyImage)}`)

	const cleared = shapeLayersOf(row, { plainShape: 'char:★', plainChar: '' }, { plainShape: true, plainChar: true })
	check(cleared.effective === 'square', `用户清空 Unicode 后不该再冒出旧 char:★，实际 ${cleared.effective}`)

	const theme = themeFrom({ plainChar: '◇' }, { plainChar: true })
	check(theme.plainShape === 'char:◇', `themeFrom 该把 Unicode 合成为最终形状，实际 ${theme.plainShape}`)
	check(pure.compressionShapeOf('normal', theme).glyph === '◇', 'Rail 的压缩形状查询该拿到 Unicode 覆盖')
	const rootOnly = themeFrom({ treeRootChar: 'X' }, { treeRootChar: true })
	check(rootOnly.treeRootShape === 'char:X', `树根 Unicode 只该改 treeRootShape，实际 ${rootOnly.treeRootShape}`)
	const untouched = themeFrom({}, {})
	for (const field of ['plainShape', 'l2Shape', 'l1Shape', 'nativeShape', 'emptyShape']) {
		check(rootOnly[field] === untouched[field], `树根 Unicode 不能污染 ${field}，实际 ${rootOnly[field]}`)
	}
	const pictured = themeFrom({ plainImage: image }, { plainImage: true })
	check(pure.compressionShapeOf('normal', pictured).image === id, 'Rail 的压缩形状查询该拿到图片覆盖')
	console.log('  旧 char:/img: 不丢；清空回 CSS；最终值被 Rail 读到')
}

console.log('用例 3：合法值与最近 15 个')
{
	check(isCharValue('★') && isCharValue('🌟') && isCharValue('甲乙'), '单字 / emoji / 多字标签都该收')
	check(!isCharValue('') && !isCharValue('   '), '空值不该算覆盖')
	check(isImageValue(image) && isImageValue(''), '正确的 img:<32 位哈希> 和空串该收')
	check(!isImageValue('img:../x') && !isImageValue('img:ABCDEF'), '路径穿越 / 长度不对的图片 id 不该收')

	check(RECENT_CHARS_MAX === 15, `用户要求至少 15 个，实际 ${RECENT_CHARS_MAX}`)
	let list = []
	for (let i = 1; i <= 18; i += 1) list = nextRecentChars(list, `c${i}`)
	check(list.length === 15, `最多该留 15 个，实际 ${list.length}`)
	check(list[0] === 'c18' && list[list.length - 1] === 'c4', `该淘汰最旧的，实际 ${list.join(',')}`)
	check(nextRecentChars(list, 'c5')[0] === 'c5' && nextRecentChars(list, 'c5').filter((one) => one === 'c5').length === 1, '重复的该提到最前且只留一个')
	localStorage.removeItem(pure.recentCharsKey('plainChar'))
	localStorage.removeItem(pure.recentCharsKey('treeRootChar'))
	const saved = pure.rememberChar('plainChar', '◇')
	check(saved[0] === '◇' && readRecentChars('plainChar')[0] === '◇', 'rememberChar 该写进该节点自己的 localStorage 并读回来')
	check(readRecentChars('treeRootChar').length === 0, '普通轮的候选不能出现在树根的候选表里')
	console.log('  Unicode 非空、图片只认内容哈希、15 个上限')
}

console.log('用例 4：单字符图标钉在列心，多字标签才借位')
{
	const icon = pure.shapeSpec('char:◆')
	const label = pure.shapeSpec('char:甲乙')
	check(icon.icon === true && label.icon !== true, '前提：◆ 是图标，甲乙 是标签')
	check(pure.glyphShift(icon, 20, 2, 30) === 0, '旁支把地盘挤成左 2 / 右 30 时，图标也不许挪，实际 ' + pure.glyphShift(icon, 20, 2, 30))
	check(pure.glyphShift(label, 20, 2, 30) === pure.boxShift(20, 2, 30), '多字标签仍按 boxShift 借位')
	check(pure.glyphShift(undefined, 20, 2, 30) === pure.boxShift(20, 2, 30), '没有形状时保持旧行为')
	console.log('  图标按列心；标签按行内空位')
}

console.log('用例 5：话题边界开关默认开，关掉是显式 false')
{
	check(topicBoundaryOn({}) === true && topicBoundaryOn({ showTopicBoundary: true }) === true, '默认该显示话题边界')
	check(topicBoundaryOn({ showTopicBoundary: false }) === false, '显式 false 该关掉话题边界')
	check(pure.FIELDS.some((one) => one.field === 'showTopicBoundary' && one.kind === 'switch' && one.fallback === true), 'FIELDS 里该有默认开的话题边界开关')
	console.log('  默认显示；关闭只影响折痕和断边')
}

console.log('用例 6：设置卡把三个入口和话题开关分开写')
{
	const values = {}
	for (const spec of pure.FIELDS) values[spec.field] = spec.fallback
	let state = { values, user: {}, writable: true, status: 'ready', mode: 'host' }
	const writes = []
	const fans = new Set()
	const store = {
		writes,
		getSnapshot: () => state,
		subscribe: (fn) => { fans.add(fn); return () => fans.delete(fn) },
		set: (field, value) => { writes.push(['set', field, value]); return Promise.resolve() },
		reset: (field) => { writes.push(['reset', field]); return Promise.resolve() },
		push: (next) => { state = Object.assign({}, state, next); for (const fn of fans) fn() },
	}
	const card = mount(h(pure.SettingsCard, { store, section: true }))

	const topic = card.find((el) => el.props['aria-label'] === '显示话题边界')
	check(topic !== undefined && topic.props['aria-checked'] === true, '话题边界开关默认该是开的')
	card.fire(topic, 'onClick')
	await tick()
	check(writes.some((one) => one[1] === 'showTopicBoundary' && one[2] === false), `点开关该写 showTopicBoundary=false，实际 ${JSON.stringify(writes)}`)

	writes.length = 0
	const diamond = card.byTitle('diamond')
	check(diamond !== undefined, '形状选择器该还在')
	card.fire(diamond, 'onClick')
	await tick()
	check(writes.some((one) => one[1] === 'plainShape' && one[2] === 'diamond'), `点形状该只写 plainShape，实际 ${JSON.stringify(writes)}`)

	writes.length = 0
	const charInput = card.find((el) => el.tag === 'input' && el.props.placeholder === 'Unicode / 填字')
	check(charInput !== undefined, '该有 Unicode 输入框')
	charInput.value = '◆'
	card.fire(charInput, 'onChange', { target: charInput })
	await tick()
	check(writes.some((one) => one[1] === 'plainChar' && one[2] === '◆'), `输入字符该写 plainChar，实际 ${JSON.stringify(writes)}`)
	check(!writes.some((one) => one[1] === 'plainShape'), '输入字符不该再改 plainShape')
	check(card.byTitle('用 ◆') !== undefined, '刚输入的字符该出现在最近记录里')
	check(card.findAll((el) => el.tag === 'input' && el.props.type === 'file').length >= SHAPE_ROWS.length + SPECIAL_SHAPE_ROWS.length, '每个形状行都该有自己的图片入口')

	store.push({ values: Object.assign({}, state.values, { plainImage: image }), user: { plainImage: true } })
	writes.length = 0
	const remove = card.byTitle('移除图片')
	check(remove !== undefined, '图片覆盖后该有「移除图片」')
	card.fire(remove, 'onClick')
	await tick()
	check(writes.some((one) => one[1] === 'plainImage' && one[2] === ''), `移除图片该只清 plainImage，实际 ${JSON.stringify(writes)}`)
	card.unmount()
}

console.log('用例 7：省略段 / 分支标识的字号跟随图标字号')
{
	check(summaryFontOf({ iconSize: 8 }) === 10, `图标字号 8 时标识该跳到下一档 10px，实际 ${summaryFontOf({ iconSize: 8 })}`)
	check(summaryFontOf({}) === 14, `未设置时标识该是默认 14px，实际 ${summaryFontOf({})}`)
	check(summaryFontOf({ iconSize: 32 }) === 20, `超过标识地盘上限时该压到 20px，实际 ${summaryFontOf({ iconSize: 32 })}`)
	check(summaryFontOf({ iconSize: 0 }) === 10, `非法小值跟随默认图标字号再跳一档，实际 ${summaryFontOf({ iconSize: 0 })}`)
	check(branchMarkText(9) === '9' && branchMarkText(10) === 'N', `分支 9 条写 9、10 条写大写 N，实际 ${branchMarkText(9)} / ${branchMarkText(10)}`)
}

console.log('用例 8：子代理支线的头一个自有轮次画 Ⓢ，别的节点一个字节都不变')
{
	// 一条子代理支线：继承来的 1-2 轮 + 自己跑的第 3 轮 —— 岔路口在 2 之后，
	// 所以"头一个自有轮次"是 3（判据是 tree.js 的 isBranchHead，不在这儿重写一遍）。
	const turns = [
		{ turn: 1, inherited: true },
		{ turn: 2, inherited: true },
		{ turn: 3, inherited: false },
	]
	/**
	 * 造一个够 `subagentShapeOf` 用的节点（形状和 graph.js 摊出来的那个一样）。
	 * @param origin - 会话日志头的 origin；用户自己开的 fork 没有这个字段
	 * @param turn - 这个节点是哪一轮
	 * @returns 图节点
	 */
	const nodeOf = (origin, turn) => ({
		key: `s:${turn}`,
		root: false,
		kind: 'normal',
		active: false,
		entry: { turn },
		session: { id: 's', origin, turns },
	})

	check(pure.SUBAGENT_GLYPH === 'Ⓢ', `钉住的符号该是 Ⓢ，实际 ${pure.SUBAGENT_GLYPH}`)
	const head = pure.subagentShapeOf(nodeOf('subagent', 3))
	check(head !== undefined && head.glyph === 'Ⓢ', `子代理支线的头该画 Ⓢ，实际 ${JSON.stringify(head)}`)
	// 单字符图标：不套字框、不占列宽，所以列距和连线不会为它让位 —— 别的节点一个字节都不变。
	// （`subagentShapeOf` 不收 span：单字符字形的字号按 iconSize 走，摊宽参数在这儿是惰性的。）
	check(head.icon === true && head.grow === 1, `Ⓢ 该是单字符图标，实际 ${JSON.stringify(head)}`)
	check(pure.drawnWidth(head, 11) === 11 && pure.shapeHeight(head, 11) === 11, 'Ⓢ 不该撑大自己的地盘')

	check(pure.subagentShapeOf(nodeOf(undefined, 3)) === undefined, '用户自己开的 fork 没有 origin，不能画 Ⓢ')
	check(pure.subagentShapeOf(nodeOf('user', 3)) === undefined, 'origin 不是 subagent 的不能画 Ⓢ')
	check(pure.subagentShapeOf(nodeOf('subagent', 1)) === undefined, '子代理支线里**不是头**的轮次要照原样走压缩形状')
	check(pure.subagentShapeOf(nodeOf('subagent', 2)) === undefined, '继承来的轮次连"自有"都不算，更不能画 Ⓢ')
	check(pure.subagentShapeOf(undefined) === undefined && pure.subagentShapeOf({}) === undefined, '没有节点 / 没有会话时不许抛')
	console.log('  只有 subagent + 头一个自有轮次 → Ⓢ；普通分支头 / 非头节点一律 undefined')
}

console.log('用例 M：徽章只剩文字 + 主题蓝（T19 / T20）—— 无边框、无底色、外框随字号缩')
{
	// 字号降一档后（默认 10），徽章 27×30、浮层外框 31×34（四周各 2px）
	const badge = pure.rootBadgeOf('char2:修复|会话', 10)
	const hit = pure.rootBadgeHit(badge)
	check(badge.font === 10, `默认字号该是 10，实际 ${badge.font}`)
	check(badge.width === 27 && badge.height === 30, `徽章该是 27×30，实际 ${badge.width}×${badge.height}`)
	check(hit.width === 31 && hit.height === 34, `浮层外框该是 31×34，实际 ${hit.width}×${hit.height}`)
	// 字色 = 主题里的蓝（根节点 / 当前路径那一档），不跟皮肤、不用宿主主文字色
	const style = pure.rootBadgeStyleOf(badge, hit, { currentColor: '#58a6ff' })
	check(style.color === '#58a6ff', `字色该取 theme.currentColor，实际 ${style.color}`)
	check(style.color !== pure.C.text, '字色不许再用宿主主文字色（T19 那版理解错了）')
	check(style.border === undefined, '徽章不许有边框（T19 去掉外框）')
	check(style.background === undefined, '徽章不许有底色（T19 去掉底色）')
	check(style.boxShadow === undefined, '徽章不许有阴影')
	check(style.outline === undefined, '徽章不许有描边')
	check(style.borderRadius === undefined, '没有边框 / 底色时不该还留着圆角')
	check(style.fontSize === '10px', `fontSize 该是 10px，实际 ${style.fontSize}`)
	// 文字仍在
	check(badge.lines.join('\n') === '修复\n会话', `文字该原样两行，实际 ${JSON.stringify(badge.lines)}`)
	// 浮层像素尺寸与 style 一致
	check(style.width === `${hit.width}px` && style.height === `${hit.height}px`, `浮层尺寸该是外框那档（${hit.width}×${hit.height}），实际 ${style.width}×${style.height}`)
	console.log(`  无 border / background / boxShadow / outline / borderRadius；字色 ${style.color}；字号 ${style.fontSize}；徽章 ${badge.width}×${badge.height}；浮层外框 ${hit.width}×${hit.height}`)
}

console.log('用例 N：浮层的外框只定尺寸，不再是可点区域（T21 收尾）')
{
	// T18 时这块还接鼠标，2px 是"可点容差"；T21 起浮层整块 pointer-events: none，
	// 底下的邻居 / 根节点照常接鼠标。所以这里钉的是**尺寸与穿透**，不是"能不能点"。
	const badge = pure.rootBadgeOf('char2:修复|会话', 10)
	const box = pure.rootBadgeHit(badge)
	check(box.width === badge.width + 4 && box.height === badge.height + 4, `外框该比字框四周各大 2px：${badge.width + 4}×${badge.height + 4}，实际 ${box.width}×${box.height}`)
	check(box.pad === 2, `那圈呼吸位该是 2px，实际 ${box.pad}`)
	check(box.contains === undefined, '不许再暴露 contains()：浮层不可点，这个 API 只会把下一个人带回"热区"')
	const style = pure.rootBadgeStyleOf(badge, box, { currentColor: '#58a6ff' })
	check(style.pointerEvents === 'none', `浮层必须整块可穿透（pointer-events: none），实际 ${String(style.pointerEvents)}`)
	check(style.width === `${box.width}px` && style.height === `${box.height}px`, `外框尺寸要落在 style 上：${box.width}×${box.height}，实际 ${style.width}×${style.height}`)
	check(style.padding === `${box.pad}px` && style.boxSizing === 'border-box', '那 2px 是 padding + border-box：内容区正好是字框大小，视觉位置不变')
	console.log(`  外框 ${box.width}×${box.height}（pad ${box.pad}），pointerEvents=${style.pointerEvents}，无 contains()`)
}

report()
