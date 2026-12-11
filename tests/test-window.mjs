/**
 * dsh-session-forest —— 纵向行窗口的合成用例。
 *
 * 【导读】
 * 干嘛的：钉死「固定行高 + 窗口总行数 + 窗口内滚动」的纯算术。
 * 这段还没接到 rail，但它是 P1 窗口化的地基；先把它测死，后面接 UI 时只调像素换算。
 *
 * 跑法：node tests/test-window.mjs（先 npm run build，测的是生成物 client.js）
 *
 * @module test-window
 */

import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()

const same = (got, want) => JSON.stringify(got) === JSON.stringify(want)

console.log('用例 1：容量 = floor(可用高度 / 行高)，至少 1 行')
{
	check(pure.rowCapacity(600, 24) === 25, `600/24 应为 25，实际 ${pure.rowCapacity(600, 24)}`)
	check(pure.rowCapacity(100, 8) === 12, `100/8 应为 12，实际 ${pure.rowCapacity(100, 8)}`)
	check(pure.rowCapacity(0, 24) === 1, `没有高度也应至少 1 行，实际 ${pure.rowCapacity(0, 24)}`)
	check(pure.rowCapacity(600, 0) === 25, `行高非法时按 24 兜底，实际 ${pure.rowCapacity(600, 0)}`)
	console.log('  ✓ 容量')
}

console.log('用例 2：窗口比屏幕小 → 整块居中，不滚动')
{
	const got = pure.windowPlan({ totalRows: 100, capacity: 33, visibleRows: 18, focusRow: 50 })
	check(same(got, {
		totalRows: 100, capacity: 33, requested: 18, viewportRows: 18,
		start: 41, viewportStart: 41, viewportEnd: 59, scrollRow: 0, scrollMax: 0,
		offsetRows: 7, centered: true,
	}), `实际 ${JSON.stringify(got)}`)
	console.log(`  看到 41..58，上下各空 7 行`)
}

console.log('用例 3：窗口比屏幕大 → 占满容量，只在窗口内滚')
{
	const first = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 18, focusRow: 50 })
	check(first.scrollMax === 8, `窗口内最多滚 8 行，实际 ${first.scrollMax}`)
	check(first.viewportStart === 41 && first.viewportEnd === 51, `初始窗口应为 41..50，实际 ${first.viewportStart}..${first.viewportEnd - 1}`)
	const last = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 18, focusRow: 50, scrollRow: 8 })
	check(last.viewportStart === 49 && last.viewportEnd === 59, `滚到底应为 49..58，实际 ${last.viewportStart}..${last.viewportEnd - 1}`)
	const over = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 18, focusRow: 50, scrollRow: 999 })
	check(over.scrollRow === 8, `越界滚动应夹到 8，实际 ${over.scrollRow}`)
	console.log('  ✓ 窗口内滚动')
}

console.log('用例 4：焦点靠边时窗口夹紧')
{
	const top = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 18, focusRow: 0 })
	check(top.start === 0, `焦点在开头，窗口应从 0 开始，实际 ${top.start}`)
	const bottom = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 18, focusRow: 99 })
	check(bottom.start === 82, `焦点在末尾，窗口应从 82 开始，实际 ${bottom.start}`)
	console.log('  ✓ 头尾夹紧')
}

console.log('用例 5：visibleRows = 0 → 窗口是全部行')
{
	const first = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 0, focusRow: 50 })
	check(first.requested === 100 && first.scrollMax === 90, `应为 100 行、可滚 90，实际 ${first.requested}/${first.scrollMax}`)
	const last = pure.windowPlan({ totalRows: 100, capacity: 10, visibleRows: 0, focusRow: 50, scrollRow: 90 })
	check(last.viewportStart === 90 && last.viewportEnd === 100, `滚到底应到 100，实际 ${last.viewportStart}..${last.viewportEnd}`)
	const nodes = Array.from({ length: 100 }, (_, depth) => ({ key: 'U:' + depth, depth }))
	const view = pure.windowView(nodes, nodes[50], { visibleRows: 0, capacity: 10, scrollRow: 90, lift: false })
	check(view.viewportStart === 90 && view.shown.has(nodes[90]) && !view.shown.has(nodes[80]), `不限行数滚到底应看 90..99，实际 ${view.viewportStart}`)
	console.log('  ✓ 不限制')
}

console.log('用例 6：总行数比容量还少 → 全部显示并居中')
{
	const got = pure.windowPlan({ totalRows: 5, capacity: 10, visibleRows: 18, focusRow: 2 })
	check(got.requested === 5 && got.viewportRows === 5 && got.offsetRows === 2 && got.centered, `实际 ${JSON.stringify(got)}`)
	const empty = pure.windowPlan({ totalRows: 0, capacity: 10, visibleRows: 18, focusRow: 0 })
	check(empty.viewportRows === 0 && empty.scrollMax === 0, `空图应返回空窗口，实际 ${JSON.stringify(empty)}`)
	console.log('  ✓ 小图与空图')
}

console.log('用例 7：随机扫不变式')
{
	let bad = 0
	for (let i = 0; i < 2000; i += 1) {
		const total = Math.floor(Math.random() * 200)
		const capacity = 1 + Math.floor(Math.random() * 60)
		const visible = Math.random() < 0.2 ? 0 : 1 + Math.floor(Math.random() * 80)
		const focus = Math.floor(Math.random() * Math.max(1, total))
		const scroll = Math.floor(Math.random() * 120)
		const got = pure.windowPlan({ totalRows: total, capacity, visibleRows: visible, focusRow: focus, scrollRow: scroll })
		const requested = visible === 0 ? total : Math.min(visible, total)
		const ok = got.requested === requested &&
			got.viewportRows === Math.min(requested, capacity) &&
			got.start >= 0 && got.start + got.requested <= total &&
			got.scrollRow >= 0 && got.scrollRow <= got.scrollMax &&
			got.viewportStart >= got.start &&
			got.viewportEnd <= got.start + got.requested &&
			got.viewportEnd <= total &&
			(got.centered ? got.viewportRows < capacity : got.viewportRows === capacity)
		if (!ok) {
			bad += 1
			if (bad <= 3) console.log('  ✗ 反例', { total, capacity, visible, focus, scroll, got })
		}
	}
	check(bad === 0, `2000 组随机输入里有 ${bad} 组破坏不变式`)
	console.log('  ✓ 不变式')
}

console.log('用例 8：行高 / 行数设置——缺省、边界、0 = 不限制')
{
	check(pure.rowSpacingOf({}) === 13, `缺省行间距该是 13，实际 ${pure.rowSpacingOf({})}`)
	check(pure.rowSpacingOf({ rowSpacing: 0 }) === 2 && pure.rowSpacingOf({ rowSpacing: 99 }) === 40, '行间距该夹到 2..40')
	check(pure.rowPitchOf({ rowSpacing: 13, dotSize: 11 }) === 24, '行高 = 行间距 + 节点直径')
	check(pure.visibleRows({}) === 0, `缺省行数该是 0（不限制），实际 ${pure.visibleRows({})}`)
	check(pure.visibleRows({ visibleDepth: 0 }) === 0, '0 表示不限制')
	check(pure.visibleRows({ visibleDepth: 999 }) === 80, '行数上限 80')
	check(pure.rowText(24) === '24px' && pure.rowsText(18) === '18 行' && pure.rowsText(0) === '不限制', '读数')
}

console.log('用例 9：windowView 按 depth 行窗口，同层兄弟同进同出')
{
	const nodes = []
	for (let depth = 0; depth < 5; depth += 1) {
		nodes.push({ key: `A:${depth}`, depth })
		if (depth === 2) nodes.push({ key: `B:${depth}`, depth })
	}
	const anchor = nodes.find((node) => node.key === 'A:2')
	const first = pure.windowView(nodes, anchor, { visibleRows: 5, capacity: 3, scrollRow: 0 })
	check(first.rows === 3 && first.viewportStart === 0 && first.viewportEnd === 3, `初始应看 0..2，实际 ${first.viewportStart}..${first.viewportEnd - 1}`)
	check(first.shown.has(anchor) && first.shown.has(nodes.find((node) => node.key === 'B:2')), '同层兄弟必须一起出现')
	check(first.topHidden === 0 && first.bottomHidden === 2, `上下藏行数应为 0/2，实际 ${first.topHidden}/${first.bottomHidden}`)
	check(first.dimOf === undefined, '窗口不再提供淡出档位，节点一律正常显示')
	const later = pure.windowView(nodes, anchor, { visibleRows: 5, capacity: 3, scrollRow: 2 })
	check(later.topHidden === 2 && later.viewportStart === 2, `滚两行后应看 2..4，实际 ${later.viewportStart}..${later.viewportEnd - 1}`)
	check(later.rowOf.get(2) === 0, '滚到窗口顶部的行号应压成 0')
	console.log('  ✓ depth 行窗口')
}

console.log('用例 10：indexView 用固定行窗口在完整索引上滚动')
{
	const nodes = Array.from({ length: 20 }, (_, depth) => ({ key: `A:${depth}`, depth }))
	const anchor = nodes.find((node) => node.depth === 10)
	const first = pure.indexView(nodes, anchor, { rows: 5, capacity: 3, start: 0 })
	check(first.scrollMax === 15 && first.viewportRows === 3, `20 行 / 5 行窗口 / 3 行容量应有 15 行可滚、看 3 行，实际 ${first.scrollMax}/${first.viewportRows}`)
	check(first.viewportStart === 0 && first.shown.has(nodes[0]) && !first.shown.has(nodes[3]), '窗口只画前 3 行')
	const last = pure.indexView(nodes, anchor, { rows: 5, capacity: 3, start: 99 })
	check(last.scrollRow === 15 && last.viewportStart === 15 && last.rowOf.get(15) === 0, '滚到底夹到 15，只画 15..17')
	const centered = pure.indexView(nodes, anchor, { rows: 5, capacity: 10, start: 3 })
	check(centered.viewportRows === 5 && centered.offsetRows === 2 && centered.shown.has(nodes[7]), '窗口小于容量时 5 行居中，且从 start 开始画')
}

console.log('用例 11b：滚轮移动窗口时不再被分支头补位拉回顶部')
{
	// 展开全部节点后，每一行都可能从别的列岔出来；补头逻辑若每帧都把窗口往上提，
	// 滚轮看起来就完全不动。lift:false 只用于滚轮态，保留纯 start。
	const nodes = Array.from({ length: 24 }, (_, depth) => ({
		key: 'N:' + depth,
		depth,
		column: depth % 2,
		parent: depth === 0 ? undefined : { key: 'N:' + (depth - 1), depth: depth - 1, column: (depth - 1) % 2 },
	}))
	const anchor = nodes[12]
	const lifted = pure.indexView(nodes, anchor, { rows: 6, capacity: 4, start: 10 })
	check(lifted.viewportStart < 10, '默认补头应当把顶行往上提（原行为不能丢）')
	const free = pure.indexView(nodes, anchor, { rows: 6, capacity: 4, start: 10, lift: false })
	check(free.viewportStart === 10, '滚轮态该保留用户滚到的 start，实际 ' + free.viewportStart)
	const windowed = pure.windowView(nodes, nodes[9], { visibleRows: 6, capacity: 4, scrollRow: 4, lift: false })
	check(windowed.viewportStart === 8, 'windowView 的滚轮态同样不能被补头拉回，实际 ' + windowed.viewportStart)
}

console.log('用例 11：窗口顶行碰到分支头时向上补父行，不能让分支只剩 …n…')
{
	const root = { key: 'root', depth: 0, column: 0, children: [] }
	const fork = { key: 'fork', depth: 1, column: 0, parent: root, children: [] }
	const branch = { key: 'branch', depth: 2, column: 1, parent: fork, children: [] }
	const gap = { key: 'gap', depth: 3, column: 1, parent: branch, synthetic: 'gap', children: [] }
	root.children = [fork]
	fork.children = [branch]
	branch.children = [gap]
	const nodes = [root, fork, branch, gap]

	// 窗口从 branch 的下一行开始：不补父行时只剩 branch + gap，fork 的 ┬ 头看不到。
	const indexed = pure.indexView(nodes, branch, { rows: 2, capacity: 10, start: 2 })
	check(indexed.viewportStart === 1, `顶行分支头该把窗口上提到 fork 行，实际 ${indexed.viewportStart}`)
	check(indexed.shown.has(fork) && indexed.shown.has(branch), '分支头和分叉点必须一起出现')
	check(!indexed.shown.has(gap), '补头后窗口底部的省略段让位，不能反过来把分支头挤掉')

	const windowed = pure.windowView(nodes, gap, { visibleRows: 2, capacity: 10 })
	check(windowed.viewportStart === 1 && windowed.start === 1, `windowView 也要把分支头带进来，实际从 ${windowed.viewportStart} 开始`)
	check(windowed.shown.has(fork) && windowed.shown.has(branch) && !windowed.shown.has(gap), 'windowView 下分支头和 …n… 不能只留后者')
}

report()
