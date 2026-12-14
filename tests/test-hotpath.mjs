/**
 * dsh-session-forest —— 滚动热路径与四字摘要浮层。
 *
 * 【导读】
 * 干嘛的：钉住两件事，都是"肉眼看不出、性能上看得出"的那类。
 *   · 滚动时每帧重算的东西必须**按内容指纹缓存**：树没变就返回上一次那个对象，
 *     别每帧重跑分组 / 整批自动标签（每棵树一次 `Intl.Segmenter`）/ 图标。
 *   · "当前看到第几轮"要有一个**视口指纹**：同一轮 + 容器没动 + 可见集合没变，
 *     就不许再 setState 一遍。兜底轮询也不许再回到 400ms 那种抢主线程的密度。
 *   · 四字摘要是一块**浮层**：宽度按最宽那行定死（所以不会逐字折行）、
 *     不参与列距 / 行高（根节点仍是普通点径）。
 *
 * 阅读顺序：
 *   第1步  用例 1：森林卡片按指纹缓存（同一指纹两次 → 同一个对象引用）
 *   第2步  用例 2：指纹里任一字段变了 → 新对象
 *   第3步  用例 3：视口指纹只在内容真变时变
 *   第4步  用例 4：兜底轮询 ≥ 1500ms
 *   第5步  用例 5：四字摘要是浮层 —— 根节点照旧是普通点径，不进列距
 *   第6步  用例 6：浮层宽度按最宽行算（两行不塌成一行 / 不逐字折行）
 *   第7步  用例 7：非根节点 char2 字框的行内居中（glyphBoxStyle）
 *   第8步  用例 8：森林指纹必须收树级派生字段（撤回 / 改父 / 换首选会话）
 *   第9步  用例 9：一帧最多量一次（frameCoalescer）
 *   第10步 用例 10：没钉住时切会话也要通知 watcher
 *
 * 跑法：node tests/test-hotpath.mjs
 *
 * @module test-hotpath
 */

import { readFileSync } from 'node:fs'

import { check, loadClientPure, report } from './test-kit.mjs'

/** 生成物源码：用来钉"调用点真的接线了"，而不只是常量等于几。 */
const BUNDLE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const pure = await loadClientPure()

/** 一份"一棵树、两条会话"的最小输入；每个用例复制一份再改字段。 */
function inputOf() {
	const sessions = [
		{ id: 'a1', turns: [{ time: 10 }] },
		{ id: 'a2', turns: [{ time: 20 }] },
	]
	return {
		graph: { treeKey: pure.rootKeyOf('a1'), allTrees: [{ key: pure.rootKeyOf('a1'), rootSessionId: 'a1', defaultSessionId: 'a2', sessions: ['a1', 'a2'], navigable: true }] },
		current: 'a2',
		allSessions: sessions,
		groupOf: { a2: 'a1' },
		listState: { ids: ['a2', 'a1'], byId: { a1: { title: '修复会话森林', updatedAt: 1 }, a2: { title: '适配最新 DSH 版本', updatedAt: 2 } } },
		labels: {},
		treeIcons: {},
		favorites: new Set(),
		favIcons: {},
		treeSessions: {},
		tuned: { autoRootIcon: true, autoRootIconChars: 4, rootLabelSize: 10 },
		theme: { treeRootShape: 'circle' },
	}
}

// ===== 第1步：用例 1 —— 同一指纹两次调用返回同一个对象 =====
{
	console.log('用例 1：森林卡片按输入指纹缓存（滚动时不再每帧重算）')
	pure.resetForestCache()
	const input = inputOf()
	const first = pure.forestCardsOf(input)
	const second = pure.forestCardsOf(input)
	// 帧与帧之间输入是新对象（listState / labels 每次渲染都是新的包装）—— 但内容一样。
	const third = pure.forestCardsOf(inputOf())
	check(first === second, '同一份输入连着调用两次，必须拿到**同一个对象**（不重建数组 / Map）')
	check(first === third, '内容相同的新对象输入也必须命中缓存（指纹按内容算，不按引用算）')
	check(second.cards === first.cards && third.labels === first.labels, '缓存命中时 cards / labels 这些子结构也必须是同一份')
	const stats = pure.forestCacheStats()
	check(stats.misses === 1 && stats.hits === 2, `三次调用该只有 1 次未命中、2 次命中，实际 misses=${stats.misses} hits=${stats.hits}`)
	check(first.cards.length === 1 && first.cards[0].key === pure.rootKeyOf('a1'), `缓存不许改变结果内容（一棵树一张卡），实际 ${first.cards.map((one) => one.key).join(',')}`)
	console.log(`  三次调用：misses=${stats.misses} hits=${stats.hits}，卡片 ${first.cards.map((one) => one.title).join(' / ')}`)
}

// ===== 第2步：用例 2 —— 指纹里任一字段变了就换新对象 =====
{
	console.log('用例 2：输入指纹里任一字段变了，必须重新算')
	pure.resetForestCache()
	const base = pure.forestCardsOf(inputOf())
	const variants = [
		['标注变了', () => Object.assign(inputOf(), { labels: { a1: '手写的树名' } })],
		['手填图标变了', () => Object.assign(inputOf(), { treeIcons: { a1: 'char:★' } })],
		['设置（几个字）变了', () => {
			const one = inputOf()
			one.tuned = { autoRootIcon: true, autoRootIconChars: 2, rootLabelSize: 10 }
			return one
		}],
		['会话在跑 / 未读状态变了', () => {
			const one = inputOf()
			one.listState = { ids: ['a2', 'a1'], byId: { a1: { title: '修复会话森林', updatedAt: 1, running: true }, a2: { title: '适配最新 DSH 版本', updatedAt: 2 } } }
			return one
		}],
		['收藏变了', () => Object.assign(inputOf(), { favorites: new Set(['a1']) })],
		['标题变了', () => {
			const one = inputOf()
			one.listState = { ids: ['a2', 'a1'], byId: { a1: { title: '另一棵树', updatedAt: 1 }, a2: { title: '适配最新 DSH 版本', updatedAt: 2 } } }
			return one
		}],
	]
	for (const [name, make] of variants) {
		// 每个变体都从"原输入刚命中过一次"的缓存状态出发，免得拿变体 A 的结果当基准
		pure.resetForestCache()
		const before = pure.forestCardsOf(inputOf())
		const next = pure.forestCardsOf(make())
		check(next !== before, `${name}之后必须换一份新对象（指纹没算到它）`)
	}
	// 反过来：内容一样的新输入必须命中缓存（不管缓存里此刻是哪个变体）
	const again = pure.forestCardsOf(inputOf())
	const againSame = pure.forestCardsOf(inputOf())
	check(again === againSame, '内容一样的新输入仍然必须命中缓存（不许每帧新建）')
	check(JSON.stringify(again.cards.map((one) => one.title)) === JSON.stringify(base.cards.map((one) => one.title)), '回到原输入时卡片内容也要回到原样')
	console.log(`  ${variants.length} 个字段各变一次 → 各换一份新对象；无关输入仍命中`)
}

// ===== 第3步：用例 3 —— 视口指纹 =====
{
	console.log('用例 3：视口指纹只在"选中的轮 / 容器几何 / 可见集合"真变时变')
	const seen = { box: { top: 100, bottom: 700 }, rows: [{ turn: 1, top: 0, bottom: 90 }, { turn: 2, top: 90, bottom: 600 }, { turn: 3, top: 600, bottom: 900 }] }
	const base = pure.viewportKeyOf(seen, 2)
	check(base === pure.viewportKeyOf(seen, 2), '同样的量测结果两次必须给同一个指纹（否则每帧都会 setState）')
	check(pure.viewportKeyOf(seen, 1) !== base, '选中的轮次变了，指纹必须变')
	// 半像素以内的抖动不算几何变了（滚动条 / 亚像素）
	check(pure.viewportKeyOf({ box: { top: 100.2, bottom: 700.2 }, rows: seen.rows }, 2) === base, '零点几像素的抖动不该算"容器几何变了"')
	check(pure.viewportKeyOf({ box: { top: 104, bottom: 704 }, rows: seen.rows }, 2) !== base, '容器整体挪了 4px 必须算几何变了')
	// 可见集合：把行 3 挪出视口
	const shrunk = { box: { top: 100, bottom: 700 }, rows: [{ turn: 1, top: 0, bottom: 90 }, { turn: 2, top: 90, bottom: 600 }, { turn: 3, top: 780, bottom: 900 }] }
	check(pure.viewportKeyOf(shrunk, 2) !== base, '可见节点集合变了（第 3 行滚出视口）指纹必须变')
	check(pure.viewportKeyOf(undefined, 2) === '', '量不到容器时给空串，不许抛')
	console.log(`  指纹 ${base}`)
}

// ===== 第4步：用例 4 —— 兜底轮询间隔 =====
{
	console.log('用例 4：兜底轮询 ≥ 1500ms（它是兜"不发 scroll 的变化"，不是兜滚动）')
	check(Number.isFinite(pure.ACTIVE_TURN_POLL_MS), `ACTIVE_TURN_POLL_MS 该是数字，实际 ${String(pure.ACTIVE_TURN_POLL_MS)}`)
	check(pure.ACTIVE_TURN_POLL_MS >= 1500, `兜底轮询必须 ≥ 1500ms，实际 ${pure.ACTIVE_TURN_POLL_MS}ms`)
	// ⚠️ 只钉常量不够：把调用点改回 `setInterval(measure, 400)` 而常量仍是 1500 时，
	//    上面两条照样绿。所以这里直接读**生成物**和源码，钉住调用点用的是常量。
	const source = readFileSync(new URL('../src/client/hooks.js', import.meta.url), 'utf8')
	check(BUNDLE.includes('setInterval(measure, ACTIVE_TURN_POLL_MS)'), '生成物里兜底轮询必须用 ACTIVE_TURN_POLL_MS，不许写死数字')
	check(/setInterval\(measure,\s*\d/.test(BUNDLE) === false, '生成物里不许出现写死数字的 setInterval(measure, 数字)')
	check(/setInterval\(measure,\s*\d/.test(source) === false, '源码里也不许出现写死数字的 setInterval(measure, 数字)')
	// 「聊天容器在哪」那条兜底也一样：调用点用常量，不许写死数字
	check(BUNDLE.includes('setInterval(measure, CHAT_BOX_POLL_MS)'), '生成物里容器轮询必须用 CHAT_BOX_POLL_MS，不许写死数字')
	check(/setInterval\(measure,\s*\d/.test(source.split('CHAT_BOX_POLL_MS')[1] || '') === false, '源码里容器轮询也不许写死数字')
	// 关系而非可调值：容器那条必须比"哪一轮在视口"更敏感
	check(pure.CHAT_BOX_POLL_MS < pure.ACTIVE_TURN_POLL_MS, `容器轮询该比兜底轮询更短（切页签要立刻见效），实际 ${pure.CHAT_BOX_POLL_MS} vs ${pure.ACTIVE_TURN_POLL_MS}`)
	console.log(`  兜底轮询 ${pure.ACTIVE_TURN_POLL_MS}ms / 容器轮询 ${pure.CHAT_BOX_POLL_MS}ms（调用点都用常量，生成物与源码都核过）`)
}

// ===== 第5步：用例 5 —— 根节点是普通点径，四字摘要不进列距 =====
{
	console.log('用例 5：四字摘要是浮层 —— 根节点照旧普通点径，不进列距')
	const dot = 11
	// ① 两行字框那条路（每个字一行、2.7 倍点径）—— 根节点**不许**再走它
	const stacked = pure.shapeHeight(pure.shapeSpec('char2:修复|会话'), dot)
	const stackedFont = Math.round(dot * pure.ROOT_FONT_SCALE)
	check(Math.abs(stacked - stackedFont * pure.GLYPH_BOX2) < 1e-9, `（前提）char2 节点形状确实是 ${pure.GLYPH_BOX2} 倍（放大后的）字号，实际 ${stacked}`)
	// ② 根节点的真实形状：`specialShapeOf('treeRoot')`，高度就在点径那一档（默认主题是六边形，1.1 倍）
	const rootShape = pure.specialShapeOf('treeRoot', pure.THEME)
	const rootHeight = pure.shapeHeight(rootShape, dot)
	check(rootHeight < dot * (1 + 2 * pure.GLYPH_PAD_Y), `根节点高度必须小于单行字框（${(dot * (1 + 2 * pure.GLYPH_PAD_Y)).toFixed(1)}），实际 ${rootHeight.toFixed(2)}`)
	check(rootHeight >= dot, `根节点不该比点径还小，实际 ${rootHeight.toFixed(2)}`)
	// ③ 图标里带 char2 也进不了节点形状（lookOf 的过滤）
	check(pure.rootNodeGlyphOf('char2:修复|会话') === '', '根节点的节点形状不许吃 char2（吃了就会被画成两行字框）')
	// 根节点不参与"这棵树画得最宽的形状"
	check(pure.countsForLane({ root: true, key: 'a1' }) === false, '根节点不许参与列距的 widestOf')
	check(pure.countsForLane({ key: 'a1:2' }) === true, '普通节点照旧参与 widestOf')
	// 列距：`railLayout` 只有 `widestOf` 一个口子能看见形状，徽章根本不在其中，
	// 所以这里钉的是"widestOf 不含徽章"这件事的后果 —— 列距必须等于纯点径那一档。
	const box = { top: 0, height: 600, right: 1600 }
	const plain = pure.railLayout(box, 100, 12, 2, (size) => size)
	const badgeShape = pure.shapeSpec('char2:修复|会话')
	const ifBadgeCounted = pure.railLayout(box, 100, 12, 2, (size) => Math.max(size, pure.shapeHeight(badgeShape, size)))
	check(plain.lane === plain.dotSize + pure.Z.lane, `列距该是"点径 + 列间距"（徽章不参与），实际 ${plain.lane}`)
	check(ifBadgeCounted.lane !== plain.lane, `反证：把两行字框高度算进 widestOf 时列距本该跟着变（${ifBadgeCounted.lane} vs ${plain.lane}）`)
	console.log(`  列距 ${plain.lane}（= 点径 ${plain.dotSize} + 列间距 ${pure.Z.lane}），行高 ${plain.rowH}；把字框算进去会变成 ${ifBadgeCounted.lane}`)
}

// ===== 第6步：用例 6 —— 浮层宽度按最宽行算，两行不塌 =====
{
	console.log('用例 6：四字摘要浮层的宽度按最宽那行定死（px，不许 auto / ch）')
	const font = 10
	const badge = pure.rootBadgeOf('char2:迁|宿主', font)
	check(badge !== undefined, '两行图标该建出徽章')
	check(badge.lines.join('|') === '迁|宿主', `文字该原样两行，实际 ${JSON.stringify(badge.lines)}`)
	// 最宽行 2 个字 → 宽度必须是 2 个字宽 + 上下留白，不是最窄那行的 1 个字
	check(badge.width === 2 * font + 2 * pure.ROOT_PAD_Y * font, `宽度该按最宽行（2 字）算：${2 * font + 2 * pure.ROOT_PAD_Y * font}，实际 ${badge.width}`)
	check(badge.width > font + 2 * pure.ROOT_PAD_Y * font, '宽度不许按最窄那行算（那样 1 字行会顶到框沿、2 字行被折成两行）')
	const box = pure.rootBadgeHit(badge)
	check(box.width === badge.width + 2 * box.pad, `浮层外框 = 字框 + 四周 ${box.pad}px，实际 ${box.width}`)
	const style = pure.rootBadgeStyleOf(badge, box, { currentColor: '#58a6ff' })
	check(style.whiteSpace === 'pre-line', `两行必须 pre-line（靠 \\n 换行），实际 ${String(style.whiteSpace)}`)
	check(style.textAlign === 'center', `两行必须 text-align: center，实际 ${String(style.textAlign)}`)
	check(style.pointerEvents === 'none', `浮层必须整块可穿透（不许挡邻居的点击），实际 ${String(style.pointerEvents)}`)
	check(style.width === `${box.width}px`, `宽度必须是像素值，实际 ${String(style.width)}`)
	check(!String(style.width).includes('auto') && !String(style.width).includes('ch'), `宽度不许写成 auto / ch（那样会按容器宽度折行），实际 ${String(style.width)}`)
	check(style.fontSize === `${pure.ROOT_LABEL_FONT}px` || style.fontSize === `${badge.font}px`, `字号仍读设置那一档，实际 ${String(style.fontSize)}`)
	console.log(`  「${badge.lines.join('|')}」→ ${badge.width}×${badge.height}，style.width=${style.width}，whiteSpace=${style.whiteSpace}，textAlign=${style.textAlign}`)
}

// ===== 第7步：用例 7 —— 非根节点的 char2 字框（glyphBoxStyle）也要行内居中 =====
{
	console.log('用例 7：非根节点的两行字框也靠 text-align 居中的那一行（不是根徽章那条路）')
	// ⚠️ 根节点徽章**不走**这里：它走 rail.js 的 rootBadgeStyleOf（用例 6 钉的是它）。
	//    这一条钉的是 shapes.js 的 glyphBoxStyle —— 分支 / 折叠列表里的 char2 字框。
	const two = pure.glyphBoxStyle(pure.shapeSpec('char2:迁|宿主'), 10, pure.paint('#58a6ff', false, true), 1, false)
	check(two.whiteSpace === 'pre-line', `两行字框仍必须 pre-line，实际 ${String(two.whiteSpace)}`)
	check(two.textAlign === 'center', `两行字框必须 text-align: center（少了它短的那行贴左沿），实际 ${String(two.textAlign)}`)
	// 单行 char: 不受影响：仍是 nowrap，flex 已经把那一行居中
	const one = pure.glyphBoxStyle(pure.shapeSpec('char:★'), 10, pure.paint('#58a6ff', false, true), 1, false)
	check(one.whiteSpace === 'nowrap', `单行字框仍必须 nowrap，实际 ${String(one.whiteSpace)}`)
	console.log(`  char2 字框 textAlign=${two.textAlign}（whiteSpace=${two.whiteSpace}）；单行 char: ${one.whiteSpace}`)
}

// ===== 第8步：用例 8 —— 指纹必须收"树级派生字段" =====
{
	console.log('用例 8：另一棵树的撤回 / 改父 / 首选会话变了，缓存必须立刻失效')
	// 评审给的三组反例：旧指纹只收 `graph.allTrees` 的 key/root/default，而这三种改动
	// 全都发生在 `forestTrees(allSessions, groupOf)` 的**输出**里，于是 sameRef=true 却内容是旧的。
	const ROOT_A = pure.rootKeyOf('a1')

	/** 只造图那一侧：当前树 a1（会话 a1 + a2），别的树都靠 forestTrees 现分。 */
	const graphOf = () => ({
		treeKey: ROOT_A,
		allTrees: [{ key: ROOT_A, rootSessionId: 'a1', defaultSessionId: 'a2', sessions: ['a1', 'a2'], navigableSessions: ['a1', 'a2'], navigable: true }],
	})
	const base = () => ({
		graph: graphOf(),
		current: 'a2',
		allSessions: [
			{ id: 'a1', turns: [{ time: 10 }] },
			{ id: 'a2', parentId: 'a1', turns: [{ time: 20 }] },
		],
		groupOf: {},
		listState: { ids: ['a1', 'a2'], byId: { a1: { title: '主对话' }, a2: { title: '分支' } } },
		labels: {},
		treeIcons: {},
		favorites: new Set(),
		favIcons: {},
		treeSessions: {},
		tuned: { autoRootIcon: true, autoRootIconChars: 4, rootLabelSize: 10 },
		theme: { treeRootShape: 'circle' },
	})

	// ① 另一棵树唯一一轮被撤回 → forestTrees 判 navigable=false → 卡片必须消失
	pure.resetForestCache()
	const live = base()
	live.allSessions.push({ id: 'c1', turns: [{ time: 30 }] })
	const before1 = pure.forestCardsOf(live)
	const keys1 = before1.cards.map((tree) => tree.key)
	const dead = base()
	dead.allSessions.push({ id: 'c1', turns: [{ time: 30, rewound: true }] })
	const after1 = pure.forestCardsOf(dead)
	check(keys1.includes(pure.rootKeyOf('c1')), `（前提）撤回前 C1 应该是一张卡，实际 ${keys1.join(',')}`)
	check(after1 !== before1, '另一棵树被撤回后必须重算（旧缓存会返回同一份带 C1 的卡片）')
	check(after1.cards.some((tree) => tree.key === pure.rootKeyOf('c1')) === false, `C1 的轮全撤回了，卡片必须消失，实际 ${after1.cards.map((tree) => tree.key).join(',')}`)

	// ② 另一棵树的 parentId 改指向当前树 → 两棵树并成一棵
	pure.resetForestCache()
	const split = base()
	split.allSessions.push({ id: 'c1', turns: [] })
	split.allSessions.push({ id: 'c2', parentId: 'c1', turns: [{ time: 40 }] })
	const before2 = pure.forestCardsOf(split)
	const keys2 = before2.cards.map((tree) => tree.key)
	const mergedInput = base()
	mergedInput.allSessions.push({ id: 'c1', turns: [] })
	mergedInput.allSessions.push({ id: 'c2', parentId: 'a1', turns: [{ time: 40 }] })
	const after2 = pure.forestCardsOf(mergedInput)
	check(keys2.length === 2, `（前提）改父之前该是两棵树，实际 ${keys2.join(',')}`)
	check(after2 !== before2, 'parentId 改了必须重算（旧缓存会把两棵树当成还是一棵）')
	check(after2.cards.length === 1 && after2.cards[0].key === ROOT_A, `改父之后该只剩当前树，实际 ${after2.cards.map((tree) => tree.key).join(',')}`)

	// ③ 另一棵树的首选会话该从 C2 退到 C1（defaultSessionId 变了）
	pure.resetForestCache()
	const two = base()
	two.allSessions.push({ id: 'c1', turns: [{ time: 30 }] })
	two.allSessions.push({ id: 'c2', parentId: 'c1', turns: [{ time: 50 }] })
	const before3 = pure.forestCardsOf(two)
	const cardC = before3.cards.find((tree) => tree.key === pure.rootKeyOf('c1'))
	const one2 = base()
	one2.allSessions.push({ id: 'c1', turns: [{ time: 30 }] })
	one2.allSessions.push({ id: 'c2', parentId: 'c1', turns: [{ time: 50, rewound: true }] })
	const after3 = pure.forestCardsOf(one2)
	const cardC2 = after3.cards.find((tree) => tree.key === pure.rootKeyOf('c1'))
	check(cardC !== undefined && cardC.defaultSessionId === 'c2', `（前提）撤回前首选会话该是 c2，实际 ${cardC === undefined ? '没有卡' : cardC.defaultSessionId}`)
	check(after3 !== before3, '首选会话变了必须重算')
	check(cardC2 !== undefined && cardC2.defaultSessionId === 'c1', `撤回后首选会话该退到 c1，实际 ${cardC2 === undefined ? '没有卡' : cardC2.defaultSessionId}`)

	// ④ 分隔符：`a|b` + `c` 与 `a` + `b|c` 不许拼出同一个指纹（旧版用 `|` 就撞）
	const left = base()
	left.graph = { ...graphOf(), treeKey: 'a|b' }
	left.current = 'c'
	const right = base()
	right.graph = { ...graphOf(), treeKey: 'a' }
	right.current = 'b|c'
	check(pure.forestKeyOf(left) !== pure.forestKeyOf(right), '字段里带 `|` 也不许撞指纹（分隔符必须是 \\u0000）')

	// ⑤ 按层各钉一条：两层各自都能独立挡住"输入没变但结果变了"
	const layerInput = base()
	const forestLive = pure.forestTrees(layerInput.allSessions, layerInput.groupOf)
	const forestDead = forestLive.map((tree, index) => (index === 0 ? { ...tree, navigable: false } : tree))
	check(forestLive.length > 0 && forestDead.length === forestLive.length, '（前提）注入的两份 forest 该同构，只差 navigable')
	check(pure.forestKeyOf(layerInput, forestLive) !== pure.forestKeyOf(layerInput, forestDead), '派生层：同一份输入、forest 只差 navigable，指纹必须变')
	const fixedForest = pure.forestTrees(layerInput.allSessions, layerInput.groupOf)
	const rewound = base()
	rewound.allSessions[0].turns[0].rewound = true
	check(pure.forestKeyOf(rewound, fixedForest) !== pure.forestKeyOf(layerInput, fixedForest), '原始层：forest 固定、只改 turns 的 rewound，指纹也必须变')

	// ⑥ 当前会话既不在 `listState.ids` 也不在 `allSessions`（首帧兜底卡）时，
	//    卡的 title / running 只从 `sessionFieldsOf(current)` 读得到，必须单独进指纹。
	const onlyById = base()
	onlyById.allSessions = []
	onlyById.listState = { ids: [], byId: { a2: { title: '首帧兜底', running: false } } }
	const onlyByIdRunning = base()
	onlyByIdRunning.allSessions = []
	onlyByIdRunning.listState = { ids: [], byId: { a2: { title: '首帧兜底', running: true } } }
	check(pure.forestKeyOf(onlyByIdRunning) !== pure.forestKeyOf(onlyById), '当前会话只在 byId 里时，running 变了指纹也必须变（否则卡片一直显示旧的运行状态）')
	console.log('  三组反例：撤回 → C1 卡片消失；改父 → 并成一棵树；撤回 → 首选会话退回 c1；带 `|` 的字段不撞')

}

// ===== 第9步：用例 9 —— 一帧最多量一次 =====
{
	console.log('用例 9：frameCoalescer 一帧最多一次（滚动事件风暴只在下一帧量一次）')
	// 假的 rAF：request 把回调存起来，cancel 把它标死；`flush()` 模拟"这一帧到了"，
	// 已取消的回调按浏览器的行为**不会**被执行。
	const requests = []
	const cancelled = new Set()
	const cancels = []
	const scheduler = pure.frameCoalescer(
		(fn) => {
			requests.push({ id: requests.length + 1, fn })
			return requests.length
		},
		(id) => {
			cancels.push(id)
			cancelled.add(id)
		},
	)
	const done = new Set()
	const flush = () => {
		for (const one of requests) {
			if (cancelled.has(one.id) || done.has(one.id)) continue
			done.add(one.id)
			one.fn()
		}
	}
	let ran = 0
	const run = () => { ran += 1 }
	// 同一帧里来 5 个 scroll 事件
	const accepted = [1, 2, 3, 4, 5].map(() => scheduler.schedule(run))
	check(requests.length === 1, `5 次 schedule 只该排 1 个 rAF，实际 ${requests.length}`)
	check(accepted.filter((one) => one === true).length === 1, '只有第一次 schedule 该返回 true（后面的都被合并）')
	check(scheduler.isPending() === true, '排上之后 isPending 该是 true')
	// 这一帧到了
	flush()
	check(ran === 1, `那一帧只该跑一次，实际 ${ran}`)
	check(scheduler.isPending() === false, '跑完之后 isPending 该归位')
	// 下一帧还能再排
	scheduler.schedule(run)
	check(requests.length === 2, `跑完之后再 schedule 该排第二个 rAF，实际 ${requests.length}`)
	// 卸载：还挂着的那一帧要取消，状态归位
	scheduler.reset()
	check(cancels.length === 1 && cancels[0] === 2, `reset 该取消还挂着的那个 rAF，实际 ${JSON.stringify(cancels)}`)
	check(scheduler.isPending() === false, 'reset 之后 isPending 必须归位（否则卸载后这个 hook 再也不量了）')
	flush()
	check(ran === 1, 'reset 之后那一帧不该再跑（否则卸载了还在量）')
	// 接线：hook 必须真的走这个合并器 —— 光测纯函数证明不了它被用上了
	check(BUNDLE.includes('frames.schedule(measure)'), 'useActiveTurn 必须走 frameCoalescer.schedule（裸 requestAnimationFrame 就没有一帧合并了）')
	check(BUNDLE.includes('frames.reset()'), 'useActiveTurn 卸载时必须调 frameCoalescer.reset（否则取消不了挂着的那一帧）')
	console.log(`  5 次 schedule → ${requests.length} 个 rAF，flush 跑 ${ran} 次，reset 取消 ${cancels.length} 个；生成物里已接线`)
}

// ===== 第10步：用例 10 —— 切会话（没钉住）也必须通知 =====
{
	console.log('用例 10：没钉住时切会话也要通知 watcher（否则看到的是上一棵会话的轮次）')
	let hits = 0
	const off = pure.subscribePin(() => { hits += 1 })
	pure.unpinActiveTurn()
	check(hits === 1, `没钉住时 unpinActiveTurn 也必须通知一次，实际 ${hits} 次（切会话就是走这条路，不通知就停在旧轮次上）`)
	pure.pinActiveTurn(3)
	check(hits === 2, `钉住要通知，实际累计 ${hits} 次`)
	pure.unpinActiveTurn()
	check(hits === 3, `解钉要通知，实际累计 ${hits} 次`)
	check(pure.pinnedTurn() === undefined, '解钉之后 pinnedTurn 该是 undefined')
	off()
	pure.unpinActiveTurn()
	check(hits === 3, `退订之后不许再通知，实际累计 ${hits} 次`)
	console.log(`  通知 ${hits} 次（未钉 1 + 钉住 1 + 解钉 1），退订后不再增加`)
}

report()
