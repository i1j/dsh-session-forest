/**
 * 两半之间的契约 —— host 半和浏览器半各写一份、必须一字不差的那些东西。
 *
 * 【为什么要有这个】这个插件分两个进程跑，很多东西两边各有一份：设置的字段名和默认值、
 * 路由的路径、命名空间 / entry id。以前靠文档里一句"必须和那边对得上"，于是 agent
 * 改了浏览器半的默认值、忘了 host 的 schema —— 设置卡上显示 18 层，重置后宿主却写回 10。
 * 这里把每一对都**逐项核对**，错一处就红，并且说清楚该改哪两个文件。
 *
 * 阅读顺序：
 *   第1步  设置：字段集合、默认值、上下限、volatile 标记
 *   第2步  路由：index.js 开的 和 浏览器半调的 必须是同一组
 *   第3步  身份：SETTINGS_NS = cordis entry id = 包名
 *   第4步  出口：__pure / __test 里没有 undefined（import 了没导出的名字会变成这样）
 *   第5步  发布：package.json 的 files 带全了运行需要的东西
 *
 * 跑法：node tests/test-contract.mjs
 *
 * @module test-contract
 */

import { readFileSync, readdirSync } from 'node:fs'
import { check, loadClientPure, report } from './test-kit.mjs'
import { SETTINGS_NS as HOST_NS, SETTINGS_SCHEMA } from '../src/host/settings.js'
import { __test } from '../index.js'

const pure = await loadClientPure()
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

// ===== 第 1 步：设置 =====
console.log('用例 1：设置字段 —— host schema 和浏览器 FIELDS 是同一组名字')
{
	const hostFields = Object.keys(SETTINGS_SCHEMA.dict).sort()
	const clientFields = pure.FIELDS.map((spec) => spec.field).sort()
	const onlyHost = hostFields.filter((name) => !clientFields.includes(name))
	const onlyClient = clientFields.filter((name) => !hostFields.includes(name))
	check(onlyHost.length === 0, `只在 host schema 里有：${onlyHost.join(', ')} —— 加进 src/client/settings-model.js 的 FIELDS（或 SHAPE_ROWS / INK_ROWS）`)
	check(onlyClient.length === 0, `只在浏览器 FIELDS 里有：${onlyClient.join(', ')} —— 加进 src/host/settings.js 的 schema`)
	console.log(`  ${hostFields.length} 个字段两边一致`)
}

console.log('用例 2：默认值 —— schema 的 default 和 FIELDS 的 fallback 逐项相等')
{
	for (const spec of pure.FIELDS) {
		const field = SETTINGS_SCHEMA.dict[spec.field]
		if (field === undefined) continue
		const hostDefault = field.meta.default
		const same = hostDefault !== null && typeof hostDefault === 'object' ? JSON.stringify(hostDefault) === JSON.stringify(spec.fallback) : Object.is(hostDefault, spec.fallback)
		check(same, `${spec.field}：host 默认 ${JSON.stringify(hostDefault)}，浏览器默认 ${JSON.stringify(spec.fallback)} —— 两边要一起改（src/host/settings.js ↔ src/client/const.js / shapes.js PALETTE）`)
	}
	// 根节点自动图标字数只认 1 / 2 / 4（T15）：3 这种"看起来也行"的值必须被 host schema 拒掉
	const charsField = SETTINGS_SCHEMA.dict.autoRootIconChars
	let charsRejected = false
	try {
		charsField(3)
	} catch {
		charsRejected = true
	}
	check(charsRejected, 'host schema 必须拒掉 autoRootIconChars = 3（只认 1 / 2 / 4）')
	check(charsField(4) === 4 && charsField(2) === 2, 'host schema 要收 2 / 4')
}

console.log('用例 3：上下限 —— 滑杆的档位表不许超出 schema 认的范围，也不许比它窄')
{
	const row = SETTINGS_SCHEMA.dict.rowSpacing.meta
	const depth = SETTINGS_SCHEMA.dict.visibleDepth.meta
	const dot = SETTINGS_SCHEMA.dict.dotSize.meta
	const lane = SETTINGS_SCHEMA.dict.laneSpacing.meta
	const legacyLane = SETTINGS_SCHEMA.dict.laneWidth.meta
	const icon = SETTINGS_SCHEMA.dict.iconSize.meta
	const columns = SETTINGS_SCHEMA.dict.maxBranchColumns.meta
	check(row.min === pure.ROW.min && row.max === pure.ROW.max, `rowSpacing：host ${row.min}..${row.max}，浏览器 ROW ${pure.ROW.min}..${pure.ROW.max}`)
	check(depth.max === pure.ROWS.max, `visibleDepth：host max ${depth.max}，浏览器 ROWS.max ${pure.ROWS.max}`)
	check(dot.min === pure.DOT.min && dot.max === pure.DOT.max, `dotSize：host ${dot.min}..${dot.max}，浏览器 DOT ${pure.DOT.min}..${pure.DOT.max}`)
	check(lane.min === pure.LANE.min && lane.max === pure.LANE.max, `laneSpacing：host ${lane.min}..${lane.max}，浏览器 LANE ${pure.LANE.min}..${pure.LANE.max}`)
	check(legacyLane.default === 17, `旧 laneWidth 还留在 schema 里，默认值该保持 17，实际 ${legacyLane.default}`)
	check(icon.min === pure.ICON.min && icon.max === pure.ICON.max, `iconSize：host ${icon.min}..${icon.max}，浏览器 ICON ${pure.ICON.min}..${pure.ICON.max}`)
	check(columns.max === pure.BRANCH.colsMax, `maxBranchColumns：host max ${columns.max}，浏览器 ${pure.BRANCH.colsMax}`)
	const tipDelay = SETTINGS_SCHEMA.dict.tipDelay.meta
	const tipOpacity = SETTINGS_SCHEMA.dict.tipOpacity.meta
	check(tipDelay.min === pure.TIP.delayMin && tipDelay.max === pure.TIP.delayMax, `tipDelay：host ${tipDelay.min}..${tipDelay.max}，浏览器 TIP ${pure.TIP.delayMin}..${pure.TIP.delayMax}`)
	check(tipOpacity.min === pure.TIP.opacityMin && tipOpacity.max === pure.TIP.opacityMax, `tipOpacity：host ${tipOpacity.min}..${tipOpacity.max}，浏览器 TIP ${pure.TIP.opacityMin}..${pure.TIP.opacityMax}`)
	// 档位表里每一格 host 都得认：0（不限制）靠 natural() 的下限 0 放行
	const bad = (steps, meta) => steps.filter((step) => step < (meta.min === undefined ? 0 : meta.min) || step > meta.max)
	check(bad(pure.ROW_STEPS, row).length === 0, `ROW_STEPS 里 host 不认的档位：${bad(pure.ROW_STEPS, row).join(',')}`)
	check(bad(pure.ROW_COUNTS, depth).length === 0, `ROW_COUNTS 里 host 不认的档位：${bad(pure.ROW_COUNTS, depth).join(',')}`)
	check(bad(pure.DOT_STEPS, dot).length === 0, `DOT_STEPS 里 host 不认的档位：${bad(pure.DOT_STEPS, dot).join(',')}`)
	check(bad(pure.LANE_STEPS, lane).length === 0, `LANE_STEPS 里 host 不认的档位：${bad(pure.LANE_STEPS, lane).join(',')}`)
	check(bad(pure.ICON_STEPS, icon).length === 0, `ICON_STEPS 里 host 不认的档位：${bad(pure.ICON_STEPS, icon).join(',')}`)
	check(bad(pure.BRANCH_COLUMNS, columns).length === 0, `BRANCH_COLUMNS 里 host 不认的档位：${bad(pure.BRANCH_COLUMNS, columns).join(',')}`)
	check(bad(pure.TIP_DELAY_STEPS, tipDelay).length === 0, `TIP_DELAY_STEPS 里 host 不认的档位：${bad(pure.TIP_DELAY_STEPS, tipDelay).join(',')}`)
	check(bad(pure.TIP_OPACITY_STEPS, tipOpacity).length === 0, `TIP_OPACITY_STEPS 里 host 不认的档位：${bad(pure.TIP_OPACITY_STEPS, tipOpacity).join(',')}`)
	// 默认档必须在档位表里，否则滑杆第一帧就跳到第 0 格
	check(pure.ROW_STEPS.includes(pure.ROW.fallback), `ROW.fallback=${pure.ROW.fallback} 不在 ROW_STEPS 里`)
	check(pure.ROW_COUNTS.includes(pure.ROWS.fallback), `ROWS.fallback=${pure.ROWS.fallback} 不在 ROW_COUNTS 里`)
	check(pure.DOT_STEPS.includes(pure.DOT.fallback), `DOT.fallback=${pure.DOT.fallback} 不在 DOT_STEPS 里`)
	check(pure.LANE_STEPS.includes(pure.LANE.fallback), `LANE.fallback=${pure.LANE.fallback} 不在 LANE_STEPS 里`)
	check(pure.ICON_STEPS.includes(pure.ICON.fallback), `ICON.fallback=${pure.ICON.fallback} 不在 ICON_STEPS 里`)
	check(pure.BRANCH_COLUMNS.includes(pure.BRANCH.colsFallback), `maxBranchColumns fallback 不在档位里`)
	check(pure.TIP_DELAY_STEPS.includes(pure.TIP.delayFallback), `tipDelay fallback 不在档位里`)
	check(pure.TIP_OPACITY_STEPS.includes(pure.TIP.opacityFallback), `tipOpacity fallback 不在档位里`)
	check(pure.tipDelayOf(undefined) === pure.TIP.delayFallback && pure.tipDelayOf({ tipDelay: 1 }) === pure.TIP.delayMin && pure.tipDelayOf({ tipDelay: 99999 }) === pure.TIP.delayMax, 'tipDelayOf 的缺省 / 夹取不对')
	check(pure.tipBackgroundOf({ tipOpacity: 50 }).includes(' 50%'), 'tipBackgroundOf 没把设置写进 color-mix')
}

console.log('用例 4：每个字段都标了 volatile —— 0.2 宿主只把 volatile 的字段投影成表单')
{
	for (const [name, field] of Object.entries(SETTINGS_SCHEMA.dict)) {
		check(field.meta.volatile === true, `${name} 没标 volatile（用 src/host/settings.js 的 live() 包一下），桌面版设置里会看不到它`)
	}
}

// ===== 第 2 步：路由 =====
console.log('用例 5：路由 —— index.js 开的路径和浏览器半调的是同一组')
{
	const hostRoutes = new Set([...read('index.js').matchAll(/route\(ctx,\s*'(\/[\w-]+)'/g)].map((one) => one[1]))
	const clientRoutes = new Set()
	for (const name of readdirSync(new URL('../src/client/', import.meta.url))) {
		const source = read(`src/client/${name}`)
		for (const one of source.matchAll(/(?:getJson|postJson)\(\s*'(\/[\w-]+)'/g)) clientRoutes.add(one[1])
		for (const one of source.matchAll(/\$\{API\}(\/[\w-]+)/g)) clientRoutes.add(one[1])
	}
	const onlyHost = [...hostRoutes].filter((path) => !clientRoutes.has(path))
	const onlyClient = [...clientRoutes].filter((path) => !hostRoutes.has(path))
	check(hostRoutes.size >= 4, `index.js 里只扫到 ${hostRoutes.size} 条 route() —— 正则没对上写法？`)
	check(onlyHost.length === 0, `host 开了但浏览器没人调：${onlyHost.join(', ')}`)
	check(onlyClient.length === 0, `浏览器在调但 host 没开：${onlyClient.join(', ')} —— index.js 里加一条 route(ctx, …)`)
	console.log(`  ${[...hostRoutes].sort().join(' ')}`)
}

// ===== 第 3 步：身份 =====
console.log('用例 6：SETTINGS_NS = cordis entry id = npm 包名，三处一字不差')
{
	const pkg = JSON.parse(read('package.json'))
	const patch = read('cordis.patch.yml')
	const id = /^\s*-\s*id:\s*(\S+)/m.exec(patch)
	check(HOST_NS === pure.SETTINGS_NS, `host SETTINGS_NS=${HOST_NS}，浏览器 SETTINGS_NS=${pure.SETTINGS_NS}`)
	check(id !== null && id[1] === HOST_NS, `cordis.patch.yml 的 insert id 是 ${id && id[1]}，该是 ${HOST_NS}`)
	check(pkg.name === HOST_NS, `package.json name=${pkg.name}，该是 ${HOST_NS}（0.2 宿主按 entry id 找设置表单）`)
	check(pkg.exports['./client'] === './client.js', 'package.json exports["./client"] 必须指向 ./client.js')
}

// ===== 第 4 步：出口 =====
console.log('用例 7：__pure / __test 里没有 undefined')
{
	const holes = Object.entries(pure).filter(([, value]) => value === undefined).map(([name]) => name)
	check(holes.length === 0, `__pure 里这些是 undefined（pure.js import 了一个没 export 的名字）：${holes.join(', ')}`)
	const hostHoles = Object.entries(__test).filter(([, value]) => value === undefined).map(([name]) => name)
	check(hostHoles.length === 0, `index.js 的 __test 里这些是 undefined：${hostHoles.join(', ')}`)
	// 组件也要在：UI 测试靠它们
	for (const name of ['Detail', 'SettingsCard', 'Rail']) check(typeof pure[name] === 'function', `__pure 里缺组件 ${name}`)
	console.log(`  __pure ${Object.keys(pure).length} 项，__test ${Object.keys(__test).length} 项`)
}

// ===== 第 5 步：发布 =====
console.log('用例 8：package.json 的 files 带全了运行需要的东西')
{
	const pkg = JSON.parse(read('package.json'))
	for (const need of ['index.js', 'client.js', 'src', 'cordis.patch.yml']) {
		check(pkg.files.includes(need), `package.json files 里缺 ${need} —— 装出去就跑不起来`)
	}
	check(pkg.scripts.test.includes('tests/run.mjs'), 'npm test 该走 tests/run.mjs（自动发现测试文件），别回退成 && 链')
	check(pkg.scripts.test.includes('tools/lint.mjs'), 'npm test 该先跑 tools/lint.mjs')
	check(pkg.scripts.prepare === undefined, '别加 prepare 脚本（AGENTS.md §2：git 安装会触发 pnpm 的构建闸）')
}

report()
