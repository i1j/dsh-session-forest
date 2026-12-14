/**
 * 根节点自动图标：四字两行（动词 + 名词）、按树去重（T15）。
 *
 * 【为什么单独一份】这张卡的规则全是**启发式**，没有一条能被"看界面"验出来：
 * 四字还是两字、动词和名词是不是配上了、三棵同名前缀的树是不是真的不撞 —— 长得都差不多。
 * 而它们的失败方式都是静默的：撞了就是两个根节点一模一样（用户当初提的那件事），
 * 停用词表空了就退回「修复|一下」这种没信息的标签，去重那层注掉了也不报错。
 * 所以每条规则一条断言，两个变异（注掉去重 / 清空停用词表）必须能把对应那条打红。
 *
 * 顺序：选词（`rootLabelOf`）→ 整批去重（`rootLabelsOf`）→ 优先级（手填压自动）
 *      → 形状值（`char2:`）与小格子降级（`forestCellIcon`）。
 *
 * @module test-root-label
 */

import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()

console.log('用例 1：四字两行 —— 形状值是 char2:动词|名词')
{
	const value = pure.rootIconOf('修复会话森林', { auto: true })
	check(value === 'char2:修复|会话', `自动图标该是 char2:修复|会话，实际「${value}」`)
	const shape = pure.shapeSpec(value)
	check(shape.value === value, '存的值必须原样回来（截断只发生在画出来的字上）')
	check(Array.isArray(shape.lines) && shape.lines.length === 2, `该解析成两行，实际 ${JSON.stringify(shape.lines)}`)
	check(shape.lines[0] === '修复' && shape.lines[1] === '会话', `两行该是「修复」「会话」，实际 ${JSON.stringify(shape.lines)}`)
	// 两行框 ≈2.7em：高 = 2 行 + 上下 padding，宽 = 最宽那行 + 左右 padding
	const dot = 10
	// T17：两行框的字号单独抬一档（round(尺寸 × 1.25)），框高 = 2.7 × 字号
	const font = pure.stackedFontOf(shape, dot)
	const style = pure.glyphBoxStyle(shape, dot, { ink: '#000', fill: '#fff' }, 1, false)
	check(font === Math.round(dot * 1.25), `字号该是 round(${dot} × 1.25) = ${Math.round(dot * 1.25)}，实际 ${font}`)
	check(style.fontSize === `${font}px`, `盒子 fontSize 该是 ${font}px，实际 ${style.fontSize}`)
	check(Math.abs(pure.shapeHeight(shape, dot) - font * pure.GLYPH_BOX2) < 1e-9, `两行框高该是 字号 × 2.7 = ${(font * pure.GLYPH_BOX2).toFixed(1)}，实际 ${pure.shapeHeight(shape, dot).toFixed(1)}`)
	check(Math.abs(pure.stackedFontOf(shape, 11) - 14) < 1e-9, `点径 11 时字号必须是 14（T17 实测），实际 ${pure.stackedFontOf(shape, 11)}`)
	check(Math.abs(pure.GLYPH_BOX2 - 2.7) < 1e-9, `两行框高度常量该是 2.7em，实际 ${pure.GLYPH_BOX2}`)
	// 字号抬到 1.25 倍后，两字 + 两侧 padding ≈ 3.75 个点径（宽度跟着字号走）
	check(pure.drawnWidth(shape, dot) > dot * 3 && pure.drawnWidth(shape, dot) <= dot * 4 + 1e-9, '两字宽的框该在 3~4 个点径之间（字号 × 1.25 后的 2 字 + 两侧 padding）')
	// 单行 char: 的高一点都没变（坑：两行框不许改单行）
	// 单行 char: 一个字都不许改：字号仍是点径、高仍是 1.7 × 点径
	const single = pure.shapeSpec('char:修复')
	check(Math.abs(pure.shapeHeight(single, dot) - dot * pure.GLYPH_BOX) < 1e-9, '单行 char: 的高必须还是 GLYPH_BOX')
	check(pure.glyphBoxStyle(single, dot, { ink: '#000', fill: '#fff' }, 1, false).fontSize === `${dot}px`, '单行 char: 的字号仍必须等于点径')
}

console.log('用例 2：一个动词 + 一个名词（卡里的两个例子）')
{
	check(pure.rootLabelOf('修复会话森林，适配最新 DSH 版本') === '修复|会话', `实际「${pure.rootLabelOf('修复会话森林，适配最新 DSH 版本')}」`)
	// 动词后面只有「到 0.3.0」：名词退到动词前面那段实词（「把」是胶水字）
	check(pure.rootLabelOf('把宿主围栏迁到 0.3.0') === '迁|宿主', `实际「${pure.rootLabelOf('把宿主围栏迁到 0.3.0')}」`)
	// 跳停用词：动词和名词之间的「一下」要跳过
	check(pure.rootLabelOf('修复一下会话森林') === '修复|会话', `实际「${pure.rootLabelOf('修复一下会话森林')}」`)
	// 清洗：markdown / 代码块 / URL / 路径 / @提及 / 括号补充 / 标点 / 行首编号
	check(pure.rootLabelOf('1. **修复** `C:\\x\\y` 会话森林 (次要) @某人') === '修复|会话', `清洗不对：${pure.rootLabelOf('1. **修复** `C:\\\\x\\\\y` 会话森林 (次要) @某人')}`)
}

console.log('用例 3：三棵同名标题必须拿到三个不同的标签（换"下一段名词"，不移动窗口）')
{
	const titles = ['修复会话森林，适配最新 DSH 版本', '修复会话森林，适配最新 DSH 版本', '修复会话森林，适配最新 DSH 版本']
	const map = pure.rootLabelsOf(['a', 'b', 'c'], (key) => titles['abc'.indexOf(key)])
	const labels = ['a', 'b', 'c'].map((key) => map.get(key))
	check(labels[0] === '修复|会话', `第一棵先到先得该是「修复|会话」，实际「${labels[0]}」`)
	check(new Set(labels).size === 3, `三棵树该有三个不同的标签，实际 ${JSON.stringify(labels)}`)
	check(labels.every((one) => one.includes('|')), `撑得住的时候都该是两行，实际 ${JSON.stringify(labels)}`)
}

console.log('用例 4：冲突换「下一段名词」，再换动词 —— 段内绝不右移')
{
	// 同标题四棵：第 2、3 棵换后面两段名词（适配 / 版本），第 4 棵换下一个动词（适配）
	const map = pure.rootLabelsOf(['a', 'b', 'c', 'd'], () => '修复会话森林，适配最新 DSH 版本')
	const labels = ['a', 'b', 'c', 'd'].map((key) => map.get(key))
	check(labels[0] === '修复|会话', `实际 ${JSON.stringify(labels)}`)
	check(labels[1] === '修复|适配', `第二棵该换下一段名词「修复|适配」，实际「${labels[1]}」`)
	check(labels[2] === '修复|版本', `第三棵再换一段「修复|版本」，实际「${labels[2]}」`)
	check(labels[3] === '适配|最新', `第四棵该换动词「适配|最新」，实际「${labels[3]}」`)
	check(new Set(labels).size === 4, `四棵仍要互不相同：${JSON.stringify(labels)}`)
	// ⚠️ 这是卡里明令禁止的那个毛病：「话森」是段内右移一个字切出来的半个词
	check(labels.every((one) => !one.includes('话森')), `不许出现段内右移切出来的「话森」：${JSON.stringify(labels)}`)
}

console.log('用例 5：降级链 4 → 3(2+1) → 2(单行) → 1')
{
	check(pure.rootLabelOf('会话森') === '会话|森', `三字该降成 2+1「会话|森」，实际「${pure.rootLabelOf('会话森')}」`)
	check(pure.rootLabelOf('修复') === '修复', `两字该降成单行「修复」，实际「${pure.rootLabelOf('修复')}」`)
	check(pure.rootLabelOf('修') === '修', `一字就给一个字，实际「${pure.rootLabelOf('修')}」`)
	check(pure.rootIconOf('修复', { auto: true }) === 'char:修复', '两字必须走单行 char:（不许硬塞进两行框）')
	check(pure.rootIconOf('修', { auto: true }) === 'char:修', '一字走单字 char:')
	// 没有动词时取开头 4 字窗口（2+2）
	check(pure.rootLabelOf('会话森林') === '会话|森林', `无动词时取开头四字，实际「${pure.rootLabelOf('会话森林')}」`)
}

console.log('用例 6：空标题给空串，不造字')
{
	check(pure.rootLabelOf('') === '' && pure.rootLabelOf(undefined) === '' && pure.rootLabelOf(null) === '', '空标题必须是空串')
	check(pure.rootLabelOf(' \n\t ') === '', '全空白也是空串')
	check(pure.rootLabelsOf(['a'], () => '').get('a') === '', '整批里空标题同样给空串')
}

console.log('用例 7：手填压过自动，手填的字也算占用名额')
{
	check(pure.rootIconOf('修复会话森林', { auto: true, own: 'char:手' }) === 'char:手', '单树手填必须压过自动标签')
	check(pure.rootIconOf('修复会话森林', { auto: false }) === '', '自动开关关掉时不该有标签')
	check(pure.rootIconOf('修复会话森林', { auto: true, globalIcon: 'char:◆' }) === '', '全局 Unicode 仍是明确设置，挡住自动标签')
	check(pure.rootIconOf('修复会话森林', { auto: true, globalIcon: 'img:' + 'a'.repeat(32) }) === '', '全局图片也要挡住自动标签')
	// 手填「修复|会话」占住这四个字，自动出来的树不许再撞上去
	const map = pure.rootLabelsOf(['a', 'b'], () => '修复会话森林', { taken: ['修复|会话'] })
	check(map.get('a') !== '修复|会话' && map.get('b') !== '修复|会话', `手填的标签被抢走了：${JSON.stringify([map.get('a'), map.get('b')])}`)
	check(map.get('a') !== map.get('b'), '两棵自动树之间仍不许重名')
}

console.log('用例 8：autoRootIconChars = 1 / 2 回退单行（老观感）')
{
	check(pure.rootLabelOf('修复会话森林', { chars: 1 }) === '修', `单字模式实际「${pure.rootLabelOf('修复会话森林', { chars: 1 })}」`)
	check(pure.rootLabelOf('修复会话森林', { chars: 2 }) === '修复', `两字模式实际「${pure.rootLabelOf('修复会话森林', { chars: 2 })}」`)
	check(pure.rootIconOf('主对话', { auto: true, chars: 1 }) === 'char:主', '单字模式的形状值要和 0.1.6 一样')
	check(pure.rootIconOf('主对话', { auto: true, chars: 2 }) === 'char:主对', '两字模式走单行 char:')
	// 单字模式也去重，只是只能在别的字上找位置
	const map = pure.rootLabelsOf(['a', 'b'], () => '修复分列', { chars: 1 })
	check(map.get('a') === '修', `实际「${map.get('a')}」`)
	check(map.get('b') !== '修' && map.get('b') !== '', `第二棵要换一个字，实际「${map.get('b')}」`)
}

{
	// T20：两行字框字号默认 10、档位 8 / 10 / 12（12 在真机上仍偏大）
	const size = pure.FIELDS.find((one) => one.field === 'rootLabelSize')
	check(size !== undefined, 'FIELDS 里必须有 rootLabelSize')
	check(size.fallback === 10, `默认字号该是 10，实际 ${size.fallback}`)
	check(size.steps.join(',') === '8,10,12', `档位该是 8,10,12，实际 ${size.steps.join(',')}`)
	check(size.accept(8) === true && size.accept(10) === true && size.accept(12) === true, '8 / 10 / 12 都该收')
	check(size.accept(14) === false && size.accept(6) === false, '档位外（14 / 6）不该收')
}
console.log('用例 9：设置默认值是 4，host 那一半由 test-contract 逐项核')
{
	const field = pure.FIELDS.find((one) => one.field === 'autoRootIconChars')
	check(field !== undefined, 'settings-model 的 FIELDS 里没有 autoRootIconChars')
	check(field !== undefined && field.fallback === 4, `默认值该是 4，实际 ${field === undefined ? '缺字段' : field.fallback}`)
	check(field !== undefined && field.steps.join(',') === '1,2,4', `档位该是 1,2,4，实际 ${field && field.steps}`)
	check(field.accept(3) === false, '客户端 accept 必须拒掉 3（只认 1 / 2 / 4）')
	check(field.accept(4) === true && field.accept(2) === true && field.accept(1) === true, '客户端 accept 要收 1 / 2 / 4')
}

console.log('用例 10：森林条小格子只画一个字 —— 那里放不下两行')
{
	check(pure.forestCellIcon('char2:修复|会话') === 'char:修', `小格子该退回首字，实际「${pure.forestCellIcon('char2:修复|会话')}」`)
	check(pure.forestCellIcon('char:修复') === 'char:修', `单行两字在小格子里也只画一个字，实际「${pure.forestCellIcon('char:修复')}」`)
	check(pure.forestCellIcon('char:👨‍👩‍👧家') === 'char:👨‍👩‍👧', 'emoji 按 grapheme 取，不许切半个')
	check(pure.forestCellIcon('char:修') === 'char:修', '本来就是一个字的不动')
	check(pure.forestCellIcon('img:' + 'a'.repeat(32)) === 'img:' + 'a'.repeat(32), '图片图标原样')
	check(pure.forestCellIcon('hexagon') === 'hexagon' && pure.forestCellIcon('') === '', 'CSS 形状 / 空值原样')
}

console.log('用例 11：两行框按行截断（坑②：不是整体一个省略号）')
{
	// 缝窄到一行只放得下 1 个字、且放不下「字 + 省略号」时：长的那行给「…」，短的那行照样画出来。
	// 整块拟合的话两行会一起被吞掉 —— 那就分不出"按行"和"整体"了。
	// span 1.14 → fit 1.9 em：一个全角字装得下，「字 + 省略号」装不下。
	const tight = pure.shapeSpec('char2:会话|宿', 1.14)
	check(Array.isArray(tight.lines) && tight.lines.length === 2, `仍是两行，实际 ${JSON.stringify(tight.lines)}`)
	check(tight.lines[0] === '…', `长的那行该截成「…」，实际 ${JSON.stringify(tight.lines[0])}`)
	check(tight.lines[1] === '宿', `短的那行不该被牵连，实际 ${JSON.stringify(tight.lines[1])}`)
	check(tight.glyph === '…\n宿', `画出来的字该是两行拼起来的，实际 ${JSON.stringify(tight.glyph)}`)
}

console.log('用例 12：真实样本回归（BACKLOG T15 那张表，逐行对上；主管实测过的真标题）')
{
	// ⚠️ 这张表是**回归基线**，不是示例：改选词层时逐行跑，任何一行变了都要先问清楚再改。
	//    这里出现的每个毛病都真发生过：拉丁词当名词（wi / BA / sq）、段内右移（话森）、
	//    客套前缀当动词（帮我）、"的"后面的头没接住（分支）。
	const rows = [
		['修复 wide-dock 适配最新版本', '修复|适配'],
		['修复会话森林，适配最新DSH版本', '修复|会话'],
		['修复会话森林的分支摘要', '修复|分支'],
		['把宿主围栏迁到 0.3.0 的 auth 声明', '迁|宿主'],
		['帮我看看 llama.cpp 路由', '看看|路由'],
		['整理 BACKLOG 里的待办', '整理|待办'],
		['升级 sql-vet 知识库索引', '升级|知识'],
		['调研 dsh 插件升级路径', '升级|路径'],
	]
	for (const [title, want] of rows) {
		const got = pure.rootLabelOf(title)
		check(got === want, `「${title}」该是「${want}」，实际「${got}」`)
	}
	console.log(`  ${rows.length} 行全部对上`)
}

console.log('用例 13：两行徽章绝不出现「…」（T18）—— 节点路径也不许吃 char2')
{
	// 徽章是浮层，不参与 spanFor / rowShrink，也不走 glyphFit：每行原样 2 字。
	const badge = pure.rootBadgeOf('char2:修复|会话', 12)
	check(badge.lines[0] === '修复' && badge.lines[1] === '会话', `两行该原样给，实际 ${JSON.stringify(badge.lines)}`)
	check(!badge.lines.some((one) => one.includes('…')), '徽章行里不许出现省略号')
	const long = pure.rootBadgeOf('char2:修复会话|森林深处', 12)
	check(!long.lines.some((one) => one.includes('…')), `超长也按每行 2 字硬切、不许加省略号，实际 ${JSON.stringify(long.lines)}`)
	// 节点路径必须拒收 char2：交给它就会按 17px 列宽 glyphFit 成「…」
	check(pure.rootNodeGlyphOf('char2:修复|会话') === '', '根节点的节点形状不许吃 char2（否则会被 glyphFit 截成 …）')
	check(pure.rootNodeGlyphOf('char:修') === 'char:修', '单行 char: 仍走节点形状')
	check(pure.rootNodeGlyphOf('') === '', '没有图标时节点不画字形')
}

console.log('用例 14：双字动词不许被单字「查」劈开（真实缺陷一）')
{
	// 动词表里原来只有单字 `查`：`查验` / `检查` 会被劈成「查」+ 后面的一个字，
	// 标签读起来像错字（`查|验` / `查|工具`），而这不是排版问题 —— 是**词被切开了**。
	const rows = [
		['查验 dsh-session-forest 运行状态', '查验|运行'],
		['执行 pshw echo 并检查工具', '检查|工具'],
	]
	for (const [title, want] of rows) {
		const got = pure.rootLabelOf(title)
		check(got === want, `「${title}」该是「${want}」，实际「${got}」`)
	}
	// 同一族的双字动词（查看 / 核对 / 比对 / 定制）：少了它们，标题会掉进无动词分支，
	// 整条标签只剩动词那两个字（「查看 sql-vet 的索引状态」→ `查看` 而不是 `查看|索引`）。
	const same = [
		['查看 sql-vet 的索引状态', '查看|索引'],
		['核对 BACKLOG 清单', '核对|清单'],
		['比对 outline.json 的声明', '比对|声明'],
		['定制 两行徽章', '定制|两行'],
	]
	for (const [title, want] of same) {
		const got = pure.rootLabelOf(title)
		check(got === want, `「${title}」该是「${want}」，实际「${got}」`)
	}
}

console.log('用例 15：无动词时只认中文实词段，拉丁 / 数字不下场（真实缺陷二）')
{
	// 旧的无动词分支取的是"非空白字符"，虚词开头接拉丁串时拉丁被吃进标签：`为q|we`。
	check(pure.rootLabelOf('为 qwen4 与 DSH0.3.0 定制分支与配置') === '定制|分支',
		`实际「${pure.rootLabelOf('为 qwen4 与 DSH0.3.0 定制分支与配置')}」`)
	// 开头就是拉丁时也一样：跳过它，取后面第一段够长的中文实词段
	check(pure.rootLabelOf('dsh 插件路径') === '插件|路径', `实际「${pure.rootLabelOf('dsh 插件路径')}」`)
	// 整句一个中文字都没有时，才轮到拉丁段的前两个字（卡里的第 4 条）
	check(pure.rootLabelOf('dsh plugin') === 'ds', `实际「${pure.rootLabelOf('dsh plugin')}」`)
}

console.log('用例 16：动词后的 4 字窗口只从连续中文里取（真实缺陷三）')
{
	// ② 那一步以前用 `usableOf`（= 去掉空白），动词后面只有拉丁 / 数字时照样拼出标签：
	// 「升级 v3.0」会变成 `v3|0` —— 半中半西，两个"字"都不是内容。
	check(pure.rootLabelOf('升级 v3.0') === '升级', `实际「${pure.rootLabelOf('升级 v3.0')}」`)
}

console.log('用例 17：1+1 绝不出现，1+2 与 2+1 不许被误伤')
{
	// 单字动词 + 只剩一个字的实词段 = 两行各一个字，读起来就是被劈开的词（`查|验` 那种）。
	// 跳过这一段试下一段；都没有就落回 ② / ③ 的降级链（宁可只给动词那两个字）。
	check(pure.rootLabelOf('迁站 宿主') === '迁|宿主', `该跳过一个字的段换下一段，实际「${pure.rootLabelOf('迁站 宿主')}」`)
	check(pure.rootLabelOf('迁站') === '迁', `没段可换时该降到动词两字，实际「${pure.rootLabelOf('迁站')}」`)
	// 「动词前名词」那条兜底同样不许造 1+1（「把站迁到 0.3.0」的名词只有一个字）
	check(pure.rootLabelOf('把站迁到 0.3.0') === '迁', `实际「${pure.rootLabelOf('把站迁到 0.3.0')}」`)
	// 2+1 是合法的三字标签，不许被守卫扩大化打伤（1+2 由用例 12 的 `迁|宿主` 钉着）
	check(pure.rootLabelOf('验收口') === '验收|口', `2+1 被误伤：实际「${pure.rootLabelOf('验收口')}」`)
}

console.log('用例 18：四字模式复用分段器，不再每个标题位置 new 一次')
{
	const Real = Intl.Segmenter
	let made = 0
	class Counting extends Real {
		constructor(...args) {
			super(...args)
			made += 1
		}
	}
	Intl.Segmenter = Counting
	try {
		const titles = [
			'排查 DSH 标题卡顿与树跳动问题',
			'环境自检与根节点标题排查',
			'根据DSH0 0.3.0 测试完善dsh-session-forest',
			'修复 wide-dock 适配最新版本',
			'修复会话森林，适配最新 DSH 版本',
			'为 qwen4 与 DSH0.3.0 定制分支与配置',
			'把宿主围栏迁到 0.3.0',
			'帮我看看 llama.cpp 路由',
		]
		const labels = pure.rootLabelsOf(titles, (key) => key, { chars: 4 })
		check(labels.get(titles[0]) === '排查|标题', `复用分段器后选词结果变了：${labels.get(titles[0])}`)
		check(made === 1, `8 个四字标题应只构造 1 个 Intl.Segmenter，实际构造了 ${made} 个`)
		check(pure.graphemesOf('🦊👨‍👩‍👧‍👦').length === 2, '复用分段器后组合 emoji 的 grapheme 切分不对')
	} finally {
		Intl.Segmenter = Real
	}
}

report()
