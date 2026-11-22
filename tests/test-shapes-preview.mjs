/**
 * 形状预览：带字 / 带图标的节点也不能在局部卡里抛错。
 *
 * 以前 preview 用了未定义的 GLYPH_PAD，只有 glyph 分支才会踩到；普通圆点测试
 * 一直是绿的，直到右侧栏把真实节点（含自定义字）塞进 preview 才暴露。
 */
import { check, loadClient, report } from './test-kit.mjs'

const { __pure: pure } = await loadClient()
const { preview, shapeSpec, starSkin, fade, FILL_ALPHA } = pure

console.log('用例 1：普通圆点预览')
{
	const node = preview('circle', '#58a6ff', 14, false)
	check(node !== null && node !== undefined, '普通圆点应返回元素')
}

console.log('用例 2：带框的字预览不抛错')
{
	const spec = Object.assign({}, shapeSpec('circle'), { glyph: '甲', glyphScale: 1, glyphSpan: 1 })
	let node
	let error
	try {
		node = preview('circle', '#58a6ff', 14, false, spec)
	} catch (caught) {
		error = caught
	}
	check(error === undefined && node !== null && node !== undefined, '带字节点应返回元素，不该 ReferenceError：' + String(error && (error.stack || error.message)))
}

console.log('用例 3：收藏点填充要够实，黄色不能只剩虚影')
{
	const skin = starSkin(false, 'star', undefined, undefined, 1)
	check(FILL_ALPHA >= 0.24, '未聚焦填充应至少 0.24，实际 ' + FILL_ALPHA)
	check(skin.fill === fade(skin.ink, FILL_ALPHA), '收藏填充仍必须是描边色的统一半透明版')
	const focused = starSkin(true, 'star', undefined, undefined, 1)
	check(focused.fill === focused.ink, '聚焦时仍用实心')
}

console.log('用例 4：带图标的收藏预览')
{
	const spec = Object.assign({}, shapeSpec('star'), { glyph: '★' })
	let node
	let error
	try {
		node = preview('star', '#ffd43b', 14, false, spec, undefined, 8)
	} catch (caught) {
		error = caught
	}
	check(error === undefined && node !== null && node !== undefined, '带图标预览应返回元素：' + String(error && (error.stack || error.message)))
}

report()
