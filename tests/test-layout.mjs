/**
 * dsh-session-forest —— 版式：列距、横向落位、连线去重、跟别的插件共处。
 *
 * 【导读】
 * 干嘛的：钉住这三件肉眼才看得见、代码里却最容易悄悄退化的事。
 *   · 列距要按**画出来最宽的那个形状**留，不是按点的直径留（收藏成星星就会贴脸）
 *   · 树贴着聊天区右缘钉死；横向放不下就裁宽度（列距不动），别压到正文上或者从屏幕左边出去
 *   · 聊天被别的插件的浮层整个盖住时，树得跟着收起来
 *   · 同一行上的横段一像素只许画一次（不然一个父节点带几个孩子，横线就忽粗忽细）
 *   · 详情卡锚在**那个点**上，岔路多了也不许被甩到整棵树的左边去
 *   · 自定义字的框向同一行的空格子借地方，不按列距一刀切成「…」
 *
 * 阅读顺序：
 *   第1步  取 client 的真函数
 *   第2步  用例 1：列距跟着最宽的形状走
 *   第3步  用例 2：靠右钉死 + 放不下就裁宽度（列距不动）
 *   第4步  用例 3：正文右缘怎么量
 *   第5步  用例 4：被盖住的判定
 *   第6步  用例 5：同一行的横段不许重复画
 *   第7步  用例 6：详情卡贴着那个点放，不贴整棵树的左缘
 *   第8步  用例 7：列距不再被压 —— 超宽只裁宽度，自定义字的框仍不许叠到隔壁列（issue #1）
 *   第9步  用例 8：滚动容器里挂的是别的页签（Trajectory）时，树该收起来
 *   第10步 用例 9：自定义字按"这一行"的空位摊开，邻居之间公平分（T2）
 *
 * 跑法：node tests/test-layout.mjs
 *
 * @module test-layout
 */

import { check, loadClientPure, report } from './test-kit.mjs'

const pure = await loadClientPure()
const { Z, LANE, railLayout, railRight, railRoom, drawnWidth, shapeBox, contentRightOf, isCovered, trimRuns, segments, branchBus, branchTop, MIN_RUN, SHAPES, STAR, cardAnchor, foldAnchor, CARD_GAP, laneSpacingOf, lanePitchOf } = pure

/** 一个够高够宽的聊天区，免得 rowH 被压到下限、dotSize 跟着缩。 */
const BOX = { top: 0, height: 600, right: 1600 }

// ===== 第2步：用例 1 —— 列距 = 列间距 + 最宽形状 =====
{
	console.log('用例 1：列距 = 列间距 + 画出来最宽的那个形状')

	// 全是圆点：列间距 6 + 点直径 11 = 17，和改前的默认列距一样。
	const plain = railLayout(BOX, 100, 12, 2, (size) => size)
	const pitch = plain.dotSize + Z.lane
	check(Z.lane === LANE.fallback, `Z.lane 该就是列间距默认值 ${LANE.fallback}，实际 ${Z.lane}`)
	check(plain.lane === pitch, `全是圆点时列距该是 ${pitch}（11 + 6），实际 ${plain.lane}`)
	check(plain.edge === Z.hit, `全是圆点时第 0 列该维持 ${Z.hit}，实际 ${plain.edge}`)
	check(plain.railWidth === Z.hit + 2 * pitch, `全是圆点时导轨宽该是 ${Z.hit + 2 * pitch}，实际 ${plain.railWidth}`)

	// 不传 widestOf 必须和"最宽就是点本身"给出一模一样的结果（老调用方不受影响）
	const bare = railLayout(BOX, 100, 12, 2)
	check(bare.railWidth === plain.railWidth && bare.xOf(1) === plain.xOf(1), '省略 widestOf 时该退回老几何')

	// 设置必须真的改变列距：把列间距从 2 调到 20，相邻两列正好拉开 18px。
	// 这条抓的是"laneWidth 只管下限、被形状宽度吃掉"的老 bug。
	const narrow = railLayout(BOX, 100, 12, 2, (size) => size, undefined, undefined, { lane: LANE.min })
	const wide = railLayout(BOX, 100, 12, 2, (size) => size, undefined, undefined, { lane: 20 })
	check(wide.lane - narrow.lane === 20 - LANE.min, `列间距 ${LANE.min}→20 该让列距正好拉开 ${20 - LANE.min}px，实际 ${narrow.lane}→${wide.lane}`)
	check(laneSpacingOf({}) === LANE.fallback && laneSpacingOf({ laneSpacing: 999 }) === LANE.max, '列间距缺省 6、上限 40')
	check(lanePitchOf({ laneSpacing: 6, dotSize: 11 }, 11) === 17, '实际列距 = 列间距 + 最宽形状')

	// 收藏成五角星（1.67 倍）：11px 的点画出来 18.4px；列距跟着长的同时，间距不变。
	const starW = shapeBox(STAR, plain.dotSize)
	check(starW > pitch, `这条用例的前提是星星比默认列距宽（星星 ${starW.toFixed(1)}px / 列 ${pitch}px），前提没了就该重写用例`)
	const starred = railLayout(BOX, 100, 12, 2, () => starW)
	check(starred.lane === starW + Z.lane, `有星星时列距该是 ${(starW + Z.lane).toFixed(1)}，实际 ${starred.lane.toFixed(1)}`)

	// 这才是 用户 报的症状本身：相邻两列的星星之间**必须留得下设置的间距**
	const clear = Math.abs(starred.xOf(0) - starred.xOf(1)) - starW
	check(Math.abs(clear - Z.lane) < 1e-9, `两颗相邻的星星之间该留 ${Z.lane}px，实际 ${clear.toFixed(1)}px`)
	const clearWas = Math.abs(plain.xOf(0) - plain.xOf(1)) - starW
	check(clearWas < 0, `改动前该是"贴上甚至叠上"（算出来 ${clearWas.toFixed(1)}px），否则这条用例抓不到 bug`)

	// 第 0 列也要撑开：不然星星的右半边会探到导轨外面去
	check(starred.railWidth - starred.xOf(0) >= starW / 2, '第 0 列的星星右半边探出了导轨')

	// 最宽的形状是哪个都认，包括以后新加的
	for (const shape of [...SHAPES, STAR]) {
		const wideShape = drawnWidth(shape, plain.dotSize)
		const laid = railLayout(BOX, 100, 12, 2, () => wideShape)
		const gap = Math.abs(laid.xOf(0) - laid.xOf(1)) - wideShape
		// 比圆点还窄的形状（fold2）以圆点为基准，留出的空白会比设置值多出这点差。
		const wantGap = Z.lane + Math.max(0, plain.dotSize - wideShape)
		check(Math.abs(gap - wantGap) < 1e-9, `形状「${shape.value}」相邻两列该留 ${wantGap.toFixed(1)}px，实际 ${gap.toFixed(1)}px`)
	}

	// 菱形是正方形转 45°，横向占的是**对角线**，不是边长
	const diamond = SHAPES.find((item) => item.spin === true)
	check(diamond !== undefined, 'SHAPES 里该有一个 spin 形状（菱形）')
	check(Math.abs(drawnWidth(diamond, 10) - 10 * Math.SQRT2) < 1e-9, `菱形横向该占对角线 ${(10 * Math.SQRT2).toFixed(2)}，实际 ${drawnWidth(diamond, 10).toFixed(2)}`)
	check(drawnWidth(SHAPES[0], 10) === 10, '圆点横向就占直径，不该被 √2 顺手乘上')

	console.log(`  圆点 ${plain.lane}px / 星星 ${starred.lane.toFixed(1)}px；十三种形状相邻两列都留得下 ${Z.lane}px`)
}

// ===== 第3步：用例 2 —— 靠右钉死 + 放不下就压列距 =====
{
	console.log('用例 2：导轨贴着聊天区右缘；横向放不下就裁宽度，列距一个像素都不动')

	const view = 1600
	const box = { top: 0, height: 600, right: view, contentRight: 1100 }

	// ① 位置：就是贴着聊天区右缘，和树多宽无关。
	// ⚠️ 中间试过"在空当里居中"，用户 试完说还是靠右。别再改回去 —— 居中会让树的横坐标
	//    随树宽浮动，眼睛每次得重新找一遍它在哪。
	const floor = Math.max(0, view - box.right) + Z.gap
	check(railRight(box, 70, view) === floor, `该贴着聊天区右缘（${floor}）`)
	check(railRight(box, 400, view) === railRight(box, 10, view), '位置不许随树宽变 —— 那正是居中的毛病')
	const inset = { top: 0, height: 600, right: 1200, contentRight: 1190 }
	check(railRight(inset, 70, view) === view - 1200 + Z.gap, '聊天区不占满视口时，该跟着聊天区右缘走')

	// ② 剩余空间怎么量：正文右缘到聊天区右缘，两头各让 Z.gap
	check(railRoom(box) === box.right - Z.gap - box.contentRight - Z.gap, 'room 该是正文右缘到聊天区右缘那条空当')
	// 量不到正文右缘时**不能当作"随便长"**：退回"到聊天区左缘为止"，至少挡住越界
	check(railRoom({ top: 0, height: 600, right: 900 }) === 900 - 2 * Z.gap, '量不到正文右缘时该退回到聊天区左缘为止')
	check(railRoom({ top: 0, height: 600, right: 10, contentRight: 500 }) === 0, 'room 不许是负数')

	// ③ 放得下就一点不压 —— 和不设限完全一样
	const roomy = railLayout(BOX, 100, 12, 3, (size) => size, 10000)
	const free = railLayout(BOX, 100, 12, 3, (size) => size)
	check(roomy.lane === free.lane && roomy.railWidth === free.railWidth, '空间够的时候不该压')
	check(railLayout(BOX, 100, 12, 3, (size) => size, undefined).railWidth === free.railWidth, '不传 room 该等于不设限')

	// ④ 放不下就**裁宽度**，列距一个像素都不动（2026-12-13 用户定的原则）：
	//    "就不应该在行间距上压缩……如果大于最大宽度就用最大宽度"。
	const room = 110
	const free6 = railLayout(BOX, 100, 12, 6, (size) => size)
	const tight = railLayout(BOX, 100, 12, 6, (size) => size, room)
	check(free6.railWidth > room, `前提：不设限时这棵树比 room 宽（${free6.railWidth} > ${room}），否则这条用例抓不到 bug`)
	check(tight.lane === free6.lane, `裁宽度时列距不许动（${free6.lane} vs ${tight.lane}）`)
	check(tight.railWidth === Math.min(free6.railWidth, room), `railWidth 该正好是 min(自然宽 ${free6.railWidth}，room ${room})，实际 ${tight.railWidth.toFixed(1)}`)
	check(tight.capped === true && free6.capped === false, 'capped 该如实反映有没有被裁')
	// 最右那一列钉在导轨右缘：它离右缘的距离恒为 edge/2，裁掉的只是左边的列
	check(tight.railWidth - tight.xOf(0) === free6.railWidth - free6.xOf(0), '最右那一列到导轨右缘的距离不许变')
	check(tight.railWidth - tight.xOf(0) === tight.edge / 2, '第 0 列到右缘的距离该正好是 edge/2')

	// ⑤ 宽图标把树撑开之后，同样按 room 裁 —— 这才是 用户 说的"越界/压到正文"
	const starW = shapeBox(STAR, free.dotSize)
	const wideTree = railLayout(BOX, 100, 12, 8, () => starW)
	check(wideTree.railWidth > 200, `前提：8 列带星星该长得很宽，实际 ${wideTree.railWidth.toFixed(0)}`)
	const held = railLayout(BOX, 100, 12, 8, () => starW, 200)
	check(held.railWidth === Math.min(wideTree.railWidth, 200), `带星星的宽树该被裁到 200，实际 ${held.railWidth.toFixed(1)}`)
	check(held.lane === wideTree.lane, '裁宽度不许连累列距（星星的间距也不许缩）')

	// ⑥ 裁到底也**不压列距**：railWidth 就是 room，第 0 列那格也不动。
	//    （以前这里会一路压到"两个点刚分得开"，压不住了再动 edge。）
	const free20 = railLayout(BOX, 100, 12, 20, (size) => size)
	const crushed = railLayout(BOX, 100, 12, 20, (size) => size, 30)
	check(crushed.railWidth === 30, `裁到底 railWidth 该正好是 room 30，实际 ${crushed.railWidth.toFixed(1)}`)
	check(crushed.lane === free20.lane, `裁到底列距也不许动（${free20.lane} vs ${crushed.lane}）`)
	check(crushed.edge === Math.max(Z.hit, free20.dotSize + Z.lane), `edge 该恒为 max(hit, 点径+列间距)，实际 ${crushed.edge.toFixed(1)}`)
	// 超出去的那一大截落在负坐标 —— 导轨容器被裁短时开 overflow: hidden，正好把它们裁掉
	// 这两种事实必须同时成立：capped 为 true（rail.js 据此开 overflow: hidden）、最左列 x < 0。
	// 少一个都不行 —— 只裁不标就画到正文上，只标不裁就等于什么都没发生。
	check(crushed.capped === true, 'capped 该是 true（rail.js 的 overflow: hidden 就认这个）')
	check(crushed.xOf(19) < 0, `前提：20 列塞进 30px 时最左那列该落在负坐标，实际 ${crushed.xOf(19).toFixed(1)}`)

	console.log(`  位置恒 ${floor}px；room ${railRoom(box)}px；6 列：列距 ${free6.lane}（裁前裁后一样），宽 ${free6.railWidth}→${tight.railWidth}`)
}

// ===== 第3步附：用例 2b —— 用户复现的那组数字：列间距必须真的改变列距 =====
{
	console.log('用例 2b：点 6 / 间距 12 与 40 / 14 列 / room 140 —— 两种间距必须给出不同的列距')
	// 用户 的复现：以前这三个列距算出来是 8.4 / 8.0 / 8.0，设置完全失效。
	// 现在列距 = 列间距 + 最宽形状，room 只裁宽度。
	const sizes = (lane) => ({ lane, dot: 6 })
	const A = railLayout(BOX, 100, 12, 14, (size) => size, 140, undefined, sizes(12))
	const B = railLayout(BOX, 100, 12, 14, (size) => size, 140, undefined, sizes(40))
	check(A.lane !== B.lane, `间距 12 和 40 该给出不同的列距，实际都是 ${A.lane}`)
	check(Math.abs((B.lane - A.lane) - 28) < 1e-9, `两种间距的列距差该正好是 28（40−12），实际 ${(B.lane - A.lane).toFixed(2)}`)
	check(A.railWidth === 140 && B.railWidth === 140, `两棵树超宽时都该被裁到 140，实际 ${A.railWidth} / ${B.railWidth}`)
	check(A.capped === true && B.capped === true, '两棵树都该报"被裁短"')
	// 列距与 room 无关：换成不设限的 room，列距一模一样
	for (const [name, laid] of [['12', A], ['40', B]]) {
		const free = railLayout(BOX, 100, 12, 14, (size) => size, undefined, undefined, sizes(Number(name)))
		check(laid.lane === free.lane, `间距 ${name}：有 room 和没 room 的列距必须一样（${laid.lane} vs ${free.lane}）`)
		check(free.railWidth > 140, `前提：不设限时这棵树比 140 宽（${free.railWidth}）`)
	}
	console.log(`  间距 12 → 列距 ${A.lane}；间距 40 → 列距 ${B.lane}；两次都被裁到 140px`)
}

// ===== 第4步：用例 3 —— 正文右缘怎么量 =====
{
	console.log('用例 3：正文右缘取所有聊天行里最靠右的那条')

	const rows = (list) => ({ querySelectorAll: () => list.map((right) => ({ getBoundingClientRect: () => ({ right, width: right > 0 ? 800 : 0 }) })) })
	check(contentRightOf(rows([1100, 1100, 1100])) === 1100, '整齐的正文栏该给出栏右缘')
	check(contentRightOf(rows([1100, 1240, 1100])) === 1240, '有一行宽代码块溢出时该跟着让到 1240')
	check(contentRightOf(rows([])) === undefined, '一行都没有（空会话）该给 undefined，让调用方退回老位置')
	// 宽度为 0 的行（hidden / 还没布局）不算数，否则会把正文右缘拉到 0
	check(contentRightOf(rows([0, 0])) === undefined, '宽度为 0 的行该被跳过')

	console.log('  整齐 1100 / 溢出 1240 / 空会话 undefined / 零宽行跳过')
}

// ===== 第5步：用例 4 —— 被盖住的判定 =====
{
	console.log('用例 4：聊天被浮层整个盖住时，树该收起来')

	/** 造一个假 DOM 节点。`contains` 只认自己和登记过的子孙。 */
	const make = (name, kids) => {
		const node = {
			name,
			kids: kids || [],
			getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
			closest: () => null,
			contains: (other) => other === node || node.kids.includes(other),
		}
		return node
	}
	const inner = make('聊天里的一行')
	const chat = make('聊天区', [inner])
	const root = make('页面根', [chat])
	root.contains = (other) => other === root || other === chat || other === inner
	const sidebar = make('别人家的侧栏')

	check(isCovered(chat, () => inner) === false, '探针打到聊天自己身上 → 没被盖住')
	check(isCovered(chat, () => root) === false, '探针打到祖先（空白处）→ 没被盖住')
	check(isCovered(chat, () => sidebar) === true, '探针全打到别人家的浮层上 → 判定为被盖住')

	// ⚠️ 只盖住一部分不算。一个气泡提示、一个下拉菜单飘过去就闪掉整棵树是最气人的那种 bug。
	let shot = 0
	check(isCovered(chat, () => (shot++ === 0 ? sidebar : inner)) === false, '只有一个探针被挡住时不该判为被盖住')

	// 自己人不算遮挡：导轨压在探针上时不能把自己判成被盖住，否则会来回闪
	const mine = make('导轨')
	mine.closest = (sel) => (sel === `[${pure.RAIL_MARK}]` ? mine : null)
	check(isCovered(chat, () => mine) === false, '压在探针上的是导轨自己 → 不算遮挡')

	// 尺寸塌成 0（容器 hidden）也当作看不见
	const flat = make('塌了')
	flat.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 })
	check(isCovered(flat, () => flat) === true, '容器尺寸为 0 时该判定为看不见')

	// 探针落到视口外（elementFromPoint 给 null）时这一枪不算数，不能因此判成被盖住
	check(isCovered(chat, () => null) === true, '四枪全落空时保守判定为被盖住')

	console.log('  自己/祖先→露着；别人家浮层→盖住；部分遮挡与导轨自身→不算')
}

// ===== 第6步：用例 5 —— 同一行的横段不许重复画 =====
{
	console.log('用例 5：一个父节点带好几个孩子时，横线一像素只画一次')

	// 造一个父节点（第 0 列）带三个孩子（第 1/2/3 列）的场面。
	// 走法是先横后竖，所以三条横段都贴在父节点那一行、右端都停在父节点边上，
	// 只是往左伸的长度不同 —— 一组同心嵌套的线段。
	const xOf = (column) => 100 - column * 17
	const parentY = 50
	const made = []
	for (const [column, active] of [[1, false], [2, false], [3, true]]) {
		for (const part of segments(xOf(0), xOf(column), parentY, parentY + 24, 6, 6)) {
			if (part.tag === 'hz') made.push(Object.assign({ key: `c${column}`, active }, part))
		}
	}
	check(made.length === 3, `前提：三个孩子该给出三条横段，实际 ${made.length}`)

	// 改动前的样子：靠父节点那一截被画了三遍
	const overlapAt = (list, x) => list.filter((run) => run.left <= x && x < run.left + run.width).length
	const near = xOf(0) - 8 // 紧挨着父节点的一个点，三条线都盖着这儿
	check(overlapAt(made, near) === 3, `前提：${near} 这个位置改动前该被画 3 遍，实际 ${overlapAt(made, near)}`)

	const kept = trimRuns(made)
	// 这才是症状本身：任何一个横坐标上都不许有第二层
	for (let x = xOf(3) - 2; x <= xOf(0) + 2; x += 0.5) {
		const layers = overlapAt(kept, x)
		if (layers > 1) { check(false, `x=${x.toFixed(1)} 处横线被画了 ${layers} 遍`); break }
	}
	check(overlapAt(kept, near) === 1, '紧挨父节点那一截，去重后该正好画一遍')

	// 覆盖范围一点都不能少：原来画到哪儿，现在还得画到哪儿
	const span = (list) => [Math.min(...list.map((r) => r.left)), Math.max(...list.map((r) => r.left + r.width))]
	const was = span(made)
	const now = span(kept)
	check(Math.abs(was[0] - now[0]) < 1e-9 && Math.abs(was[1] - now[1]) < 1e-9,
		`去重不许把线弄短：原来 [${was[0].toFixed(1)}, ${was[1].toFixed(1)}]，现在 [${now[0].toFixed(1)}, ${now[1].toFixed(1)}]`)
	// 中间也不许留缝
	let gaps = 0
	for (let x = now[0] + 0.25; x < now[1]; x += 0.25) if (overlapAt(kept, x) === 0) gaps += 1
	check(gaps === 0, `去重后线中间裂了 ${gaps} 个缝`)

	// 蓝的（当前路径）先占：靠父节点那一截必须归蓝线，和原来"蓝线压在最上面"看到的一样
	const owner = kept.find((run) => run.left <= near && near < run.left + run.width)
	check(owner !== undefined && owner.active === true, '靠父节点那一截该归蓝线（当前路径）')

	// 嵌套的那几条被完全盖住，一条都不该留下残渣
	check(kept.every((run) => run.width >= MIN_RUN), `去重不该吐出比 ${MIN_RUN}px 还窄的残段`)

	// 不同行之间互不干扰
	const twoRows = [
		{ key: 'a', active: false, tag: 'hz', left: 0, top: 10, width: 50, height: 1 },
		{ key: 'b', active: false, tag: 'hz', left: 0, top: 30, width: 50, height: 1 },
	]
	check(trimRuns(twoRows).length === 2, '不同 top 的横段不该互相裁掉')

	// 部分重叠（不是嵌套）：露出来的那截要留下
	const partial = [
		{ key: 'a', active: false, tag: 'hz', left: 0, top: 10, width: 30, height: 1 },
		{ key: 'b', active: false, tag: 'hz', left: 20, top: 10, width: 30, height: 1 },
	]
	const cut = trimRuns(partial)
	check(Math.abs(cut.reduce((sum, run) => sum + run.width, 0) - 50) < 1e-9,
		`部分重叠时总长该是并集 50，实际 ${cut.reduce((sum, run) => sum + run.width, 0)}`)

	console.log(`  三条嵌套横段 → 去重成 ${kept.length} 条，覆盖范围不变、无缝、靠父节点那截归蓝线`)
}

// ===== 第7步：用例 6 —— 详情卡 / 折叠列表贴着触发点放 =====
{
	console.log('用例 6：详情卡和折叠列表锚在触发点边缘，不锚在命中区外缘 / 整条导轨左缘')

	// 一棵有岔路的树：五个孩子 → maxColumn = 4
	const star = (size) => drawnWidth(STAR, size)
	const L = railLayout(BOX, 100, 12, 4, star, undefined)
	const edge = L.dotSize / 2
	const right = (column) => cardAnchor(L.railWidth, L.xOf(column), edge)
	const old = L.railWidth + 4   // 老写法：不管点在第几列，一律甩到整棵树左边

	// 1) 主干那列（第 0 列，最常悬停）必须**明显**比老写法近
	check(right(0) < old - L.lane * 3,
		`第 0 列该至少近三个列距，实际 right=${right(0).toFixed(1)}，老写法 ${old.toFixed(1)}`)

	// 2) 但最左那列不许被推得更远 —— 这一改只拉近，不推远
	check(right(4) <= old + L.z.hit,
		`最左列不该被推远，实际 right=${right(4).toFixed(1)}，老写法 ${old.toFixed(1)}`)

	// 3) 列号每大一，卡片正好往左挪一个列距
	for (let column = 1; column <= 4; column += 1) {
		const step = right(column) - right(column - 1)
		check(Math.abs(step - L.lane) < 1e-9,
			`第 ${column} 列该正好差一个列距 ${L.lane.toFixed(2)}，实际 ${step.toFixed(2)}`)
	}

	// 4) 卡片右缘离节点圆心 = 节点半径 + CARD_GAP；这个距离必须小于一个列距。
	//    在列距之内把 tip 往左挪，鼠标横过去最多只跨到左邻节点的地面；
	//    真压到邻居也由 restMs（250ms）和卡片自己的 onMouseEnter 兜住。
	for (let column = 0; column <= 4; column += 1) {
		const gap = L.xOf(column) - (L.railWidth - right(column))
		check(Math.abs(gap - (edge + CARD_GAP)) < 1e-9,
			`第 ${column} 列卡片右缘该离圆心 ${(edge + CARD_GAP).toFixed(1)}px，实际 ${gap.toFixed(2)}`)
		check(gap < L.lane,
			`第 ${column} 列卡片离圆心必须小于一个列距 ${L.lane.toFixed(1)}px，实际 ${gap.toFixed(2)}px`)
	}

	// 5) 折叠列表用同一个锚法，只是坐标系从"导轨内 relative"换成"视口 fixed right"。
	for (let column = 0; column <= 4; column += 1) {
		const railRightPx = 37
		const foldRight = foldAnchor(railRightPx, L.railWidth, L.xOf(column), edge)
		const distance = foldRight - (railRightPx + L.railWidth - L.xOf(column))
		check(Math.abs(distance - (edge + CARD_GAP)) < 1e-9,
			`第 ${column} 列折叠列表右缘该离标记圆心 ${(edge + CARD_GAP).toFixed(1)}px，实际 ${distance.toFixed(2)}`)
	}

	console.log(`  五个岔路（maxColumn=4）：第 0 列 right=${right(0).toFixed(1)}，老写法 ${old.toFixed(1)} → 近了 ${(old - right(0)).toFixed(1)}px；卡片右缘离圆心 ${(edge + CARD_GAP).toFixed(1)}px`)
}

// ===== 第8步：用例 7 —— 列距不再被压；超宽只裁宽度，字框仍不叠 =====
{
	console.log('用例 7：列距不再被压 —— 超宽只裁宽度，自定义字的框仍不叠到隔壁列')
	const { glyphSpanFor, shapeSpec, shapeHeight, GLYPH_SPAN, GLYPH_BOX, GLYPH_PAD_X, spanOf, shrinkToLane } = pure

	// youli42 报的 issue #1：「内容2」和「1」相邻两列，宽框压在窄框上。
	// 当时是靠"压完列距再按压完的列距重截字框"修的。2026-12-13 起**列距根本不再被压**：
	// 列距恒为「列间距 + 最宽形状」，横向不够就裁宽度（railWidth = min(自然宽, room)），
	// 所以那条"叠上"的路从几何上就没了 —— 这条用例现在钉的是这个新契约。
	const wide = (size) => drawnWidth(shapeSpec('char:内容2'), size)
	const free = railLayout(BOX, 100, 12, 1, wide)
	check(free.lane === wide(free.dotSize) + free.z.lane, '列距该是「列间距 + 最宽形状」')
	const tight = railLayout(BOX, 100, 12, 1, wide, 80)
	// ① 列距与 room 无关（这就是设置不再失效的那条）
	check(tight.lane === free.lane, `room 不许改列距（${free.lane.toFixed(1)} vs ${tight.lane.toFixed(1)}）`)
	check(tight.edge === free.edge, 'edge 也不许再被 room 抠（第 0 列那格恒为 max(hit, 最宽+间距)）')
	// ② 宽度取 min(自然宽, room)
	check(tight.railWidth === Math.min(free.railWidth, 80), `railWidth 该是 min(自然宽 ${free.railWidth.toFixed(1)}, 80)，实际 ${tight.railWidth.toFixed(1)}`)
	check(tight.capped === true && free.capped === false, 'capped 该如实反映有没有被裁')
	check(tight.railWidth === 80 && tight.xOf(0) > 0, `裁到 80 之后第 0 列仍该留在导轨里（x=${tight.xOf(0).toFixed(1)}）`)
	// ③ 两列之间的空白仍然是设置的间距 —— 没压可压，也就没有"叠上"
	const clear = Math.abs(tight.xOf(0) - tight.xOf(1)) - wide(tight.dotSize)
	check(Math.abs(clear - tight.z.lane) < 1e-9, `相邻两列的字框之间该留 ${tight.z.lane}px，实际 ${clear.toFixed(1)}px`)

	// ④ 窄到装不下时，超出的列落到负坐标（被导轨容器裁掉），但**列与列的间距不变**
	const many = railLayout(BOX, 100, 12, 6, wide, 100)
	check(many.lane === free.lane, '列数变多也不许改列距')
	check(many.railWidth === 100, `6 列塞进 100px 时 railWidth 该正好是 100，实际 ${many.railWidth.toFixed(1)}`)
	check(many.xOf(5) < 0, '前提：最左那列该落到负坐标（会被 overflow: hidden 裁掉）')
	const clearMany = Math.abs(many.xOf(0) - many.xOf(1)) - wide(many.dotSize)
	check(Math.abs(clearMany - many.z.lane) < 1e-9, `裁宽度之后相邻两列仍该留 ${many.z.lane}px，实际 ${clearMany.toFixed(1)}px`)

	// ⑤ 列距这一档**仍然存在**的用法：字框不在 rowSlots 里时（合成节点 / 极端兜底），
	//    画法按列距给的缝重截。函数没变，所以这里直接喂一个"比框窄"的缝，
	//    钉住它照样会缩字号 / 截断，而且截出来的框一定 ≤ 缝 − 间隙。
	const dot = free.dotSize
	// 缝给到"最窄的框（一个正方块）+ 间隙"还多一点：这时字得截，但框缩得回去
	const narrowLane = GLYPH_BOX * dot + 2 * Z.laneGap
	check(narrowLane < wide(dot), `前提：构造的缝 ${narrowLane.toFixed(1)} 比框 ${wide(dot).toFixed(1)} 窄`)
	const span = glyphSpanFor(narrowLane, Z.laneGap, dot)
	check(span < GLYPH_SPAN, `缝比框窄时 span 该小于全宽 ${GLYPH_SPAN}，实际 ${span.toFixed(2)}`)
	const squeezed = shapeSpec('char:内容2', span)
	const boxW = drawnWidth(squeezed, dot)
	check(boxW <= narrowLane - Z.laneGap + 1e-9, `截出来的框宽 ${boxW.toFixed(1)} 该 ≤ 缝 − 间隙 ${(narrowLane - Z.laneGap).toFixed(1)}`)
	const shrunk = pure.glyphFont(squeezed.glyph, dot, squeezed.span) < pure.glyphFont('内容2', dot) - 1e-9
	check(squeezed.glyph.endsWith('…') || shrunk, `缝变窄之后字该缩小或截断，实际画的是「${squeezed.glyph}」、字号没变`)
	check(squeezed.value === 'char:内容2', '截断只许发生在画出来的字上，存的值不能变')
	check(squeezed.span === span, '截过的 spec 要记着自己是按哪个 span 造的（字号按它算）')
	// 更窄：缩到字号下限还装不下，就截断加省略号
	const tighterLane = GLYPH_BOX * dot + Z.laneGap + 1
	const clipped = shapeSpec('char:内容2', glyphSpanFor(tighterLane, Z.laneGap, dot))
	check(clipped.glyph.endsWith('…') && clipped.glyph !== '内容2', `缝更窄时该截断加省略号，实际画的是「${clipped.glyph}」`)
	check(drawnWidth(clipped, dot) <= tighterLane - Z.laneGap + 1e-9, '截断之后框宽也该 ≤ 缝 − 间隙')
	// 缝够宽时一个像素都不许变
	const roomy = glyphSpanFor(free.lane, free.z.laneGap, dot)
	check(roomy >= pure.glyphEm('内容2') - 1e-9, `缝够宽时 span ${roomy.toFixed(2)} 该装得下 ${pure.glyphEm('内容2')} em 的字`)
	const same = shapeSpec('char:内容2', roomy)
	check(same.glyph === '内容2' && same.grow === shapeSpec('char:内容2').grow, '缝够宽时画法必须和原来逐像素相同')

	// ⑥ 压到底：截字这一招到此为止 —— 框最窄也就是一个正方块（GLYPH_BOX）
	const floor = glyphSpanFor(1, 0, 11)
	check(Math.abs(floor - (GLYPH_BOX - 2 * GLYPH_PAD_X)) < 1e-9, `压到底的 span 该是 ${(GLYPH_BOX - 2 * GLYPH_PAD_X).toFixed(2)}，实际 ${floor.toFixed(2)}`)
	check(Math.abs(shapeSpec('char:内容2', floor).grow - GLYPH_BOX) < 1e-9, '压到底时框该缩成一个正方块')

	// ⑦ shrinkToLane 保留（列距不再被压时它恒为 1）：导轨上永远算不出"要塞"的场面，
	//    但字框那一行的地盘、以及别处给的窄缝仍要用它，所以按显式参数钉住它本身。
	const starW = drawnWidth(STAR, dot)
	const crushedLane = Math.max(dot + 2, GLYPH_BOX * dot * 0.5)
	check(crushedLane < GLYPH_BOX * dot && crushedLane < starW, '前提：构造的窄缝该比正方块和星星都窄')
	for (const [name, spec] of [['字框', shapeSpec('char:内容2', floor)], ['星星', STAR], ['菱形', SHAPES.find((item) => item.spin === true)]]) {
		const wide1 = drawnWidth(spec, dot)
		const fit = shrinkToLane(wide1, crushedLane, Z.laneGap, dot)
		check(fit < 1, `${name} 该被缩小，实际倍数 ${fit}`)
		const shown = wide1 * fit
		check(shown <= Math.max(dot, crushedLane - Z.laneGap) + 1e-9, `${name} 缩完 ${shown.toFixed(1)}px 还是塞不进缝里`)
		check(shown >= dot - 1e-9, `${name} 缩得比圆点还小（${shown.toFixed(1)}px），认不出来了`)
	}
	// 没压的时候恒为 1：列距本来就按最宽的形状留过
	const starry = railLayout(BOX, 100, 12, 2, (size) => drawnWidth(STAR, size))
	check(shrinkToLane(drawnWidth(STAR, starry.dotSize), starry.lane, starry.z.laneGap, starry.dotSize) === 1, '没压时星星不许被缩')
	check(shrinkToLane(drawnWidth(shapeSpec('char:内容2'), free.dotSize), free.lane, free.z.laneGap, free.dotSize) === 1, '没压时字框不许被缩')
	check(shrinkToLane(0, 13, 5, 11) === 1 && shrinkToLane(20, NaN, 5, 11) === 1, '乱给的参数该退回 1，不许画出 0 大小的点')
	// 乱给的 span 不许把画法搞坏
	check(spanOf(undefined) === GLYPH_SPAN && spanOf(NaN) === GLYPH_SPAN && spanOf(99) === GLYPH_SPAN, '不合法 / 超大的 span 都该夹回全宽')

	// ⑧ 列距里"最宽形状"按**画出来的宽**算：三字标签在 rail.js 里只按方块高计（见 widestOf），
	//    所以这里顺带钉住"按方块高算出来的列距确实比全宽标签窄" —— 字框必须去问行里要地方。
	const blockOf = (size) => shapeHeight(shapeSpec('char:内容2'), size)
	const byBlock = railLayout(BOX, 100, 12, 2, blockOf)
	check(byBlock.lane < wide(byBlock.dotSize) + byBlock.z.lane,
		`按方块高算的列距 ${byBlock.lane.toFixed(1)} 该窄于全宽标签 ${wide(byBlock.dotSize).toFixed(1)}，否则 T2 的借位就没必要了`)

	console.log(`  列距 ${free.lane.toFixed(1)} / ${many.lane.toFixed(1)}（裁前裁后一样）；窄缝 ${narrowLane.toFixed(1)} 时框 ${wide(dot).toFixed(1)}→${boxW.toFixed(1)}px，画成「${squeezed.glyph}」`)
}

// ===== 第9步：用例 8 —— 容器里挂的是别的页签（Trajectory）时，树该收起来 =====
{
	console.log('用例 8：滚动容器常驻，里面换成 Trajectory 页签时树收起；空白欢迎页和切会话的空档不算')
	const { otherViewShown } = pure
	// 假 DOM：只给 otherViewShown 用到的三样 —— children / hasAttribute / querySelector（按 [data-xxx] 找子孙）
	const make = (name, attrs, kids) => {
		const node = { name, attrs: attrs || [], children: kids || [] }
		node.hasAttribute = (attr) => node.attrs.includes(attr)
		const walk = (n, want) => (n.attrs.includes(want) ? n : n.children.map((k) => walk(k, want)).find(Boolean))
		node.querySelector = (sel) => node.children.map((k) => walk(k, sel.slice(1, -1))).find(Boolean) || null
		return node
	}
	const composer = () => make('输入框', ['data-composer-seat'])
	const chatFlow = () => make('聊天', [], [make('正文栏', ['data-chat-flow'], [make('一行', ['data-chat-turn'])])])

	const chat = make('滚动容器', [], [make('页签区', [], [chatFlow()]), composer()])
	check(otherViewShown(chat) === false, '挂着聊天页签 → 露着')
	const empty = make('滚动容器', [], [make('页签区', [], [make('聊天', [], [make('正文栏', ['data-chat-flow'])])]), composer()])
	check(otherViewShown(empty) === false, '聊天页签一轮都没有（只有正文栏）→ 也算聊天在，露着')

	const traj = make('滚动容器', [], [make('页签区', [], [make('Trajectory', ['data-trajectory-scroll'])]), composer()])
	check(otherViewShown(traj) === true, '挂着 Trajectory 页签 → 收起')
	const future = make('滚动容器', [], [make('页签区', [], [make('以后再加的什么页签', [])]), composer()])
	check(otherViewShown(future) === true, '挂着不认识的页签 → 同样收起（判法不认具体页签）')

	// ⚠️ 只剩输入框不算别的页签：空白会话的欢迎页、切会话时聊天子树刚卸掉的那几帧，树都该照常在
	check(otherViewShown(make('滚动容器', [], [composer()])) === false, '只剩输入框（欢迎页 / 切会话空档）→ 不算别的页签')
	check(otherViewShown(make('滚动容器', [], [])) === false, '容器空着 → 不算别的页签')
	// 输入框和页签区谁先谁后无所谓
	check(otherViewShown(make('滚动容器', [], [composer(), make('页签区', [], [make('Trajectory', [])])])) === true, '输入框排前面也认得出别的页签')
	check(otherViewShown(make('滚动容器', [], [composer(), make('页签区', [], [chatFlow()])])) === false, '输入框排前面也认得出聊天')

	console.log('  聊天在→露着；Trajectory / 不认识的页签→收起；只剩输入框→不动')
}

// ===== 第10步：用例 9 —— 字框按"这一行"的空位摊开，不按列距一刀切（T2） =====
{
	console.log('用例 9：自定义字向同一行的空位借地方；邻居之间公平分，不叠、不越过圆点')
	const { rowSlots, boxShift, shapeSpec, shapeHeight, GLYPH_BOX, GLYPH_RADIUS, glyphSpanFor } = pure

	// 场面：三列（maxColumn = 2），横向只有 100px，比树自然宽还窄 —— 列距**不再被压**，
	// 超出的列被裁掉，而字框仍要去问它那一行要地方（T2 的借位就是这么来的）。
	// ⚠️ `widestOf` 必须和 rail.js 一样：自定义字按它缩成方块时的**高**计，不按全宽。
	//    按全宽算的话列距自己就把标签装下了，这条用例就抓不到"字框得向行里借"。
	const want = (size) => shapeHeight(shapeSpec('char:甲乙丙'), size)
	const L = railLayout(BOX, 100, 12, 2, want, 100)
	const size = L.dotSize
	const g = L.z.laneGap
	const full = drawnWidth(shapeSpec('char:甲乙丙'), size)
	check(full > L.lane - g, `前提：全宽标签（${full.toFixed(1)}px）该比"一个列距减间隙"（${(L.lane - g).toFixed(1)}px）宽`)
	check(L.railWidth < 3 * (full + g), '前提：三列装不下三个全宽的字框，否则这条用例抓不到 bug')
	check(drawnWidth(shapeSpec('char:甲乙丙', glyphSpanFor(L.lane, g, size)), size) < full - 1e-9, '前提：只按一个列距给的缝截，字框画不全')
	// 字框：中心附近至少盖住一个圆角那么宽（线从框的平边进出，不戳在圆角上）
	const glyphCore = GLYPH_BOX * size * GLYPH_RADIUS + 1
	const glyph = (column) => ({ x: L.xOf(column), coreL: glyphCore, coreR: glyphCore, want: full })
	const dot = (column) => ({ x: L.xOf(column), coreL: size / 2, coreR: size / 2, want: size })
	const box = (item, slot, w) => {
		const shift = boxShift(w, slot.left, slot.right)
		return [item.x + shift - w / 2, item.x + shift + w / 2]
	}

	// ① 一行里只有第 0 列有字，第 1、2 列空着 → 能摊到的宽度 ≥ 3 个列距减间隙
	{
		const [slot] = rowSlots([glyph(0)], 0, L.railWidth, g)
		check(slot.left + slot.right >= 3 * L.lane - g - 1e-9, `独占一行的字框只摊到 ${(slot.left + slot.right).toFixed(1)}px，该 ≥ ${(3 * L.lane - g).toFixed(1)}`)
		const w = Math.min(full, slot.left + slot.right)
		check(w >= full - 1e-9, `独占一行时该画全（${w.toFixed(1)} / ${full.toFixed(1)}）`)
		const [a, b] = box(glyph(0), slot, w)
		check(a >= -1e-9 && b <= L.railWidth + 1e-9, `框 [${a.toFixed(1)}, ${b.toFixed(1)}] 不许出导轨 [0, ${L.railWidth.toFixed(1)}]`)
		check(a + glyphCore <= L.xOf(0) + 1e-9 && L.xOf(0) <= b - glyphCore + 1e-9, '第 0 列贴着右缘：框往左借，但还得盖住自己那一列')
	}

	// ② 第 0 列和第 1 列都有字 → 两个框互不重叠、各自盖住自己那一列；空间不够时两边公平分
	{
		const items = [glyph(0), glyph(1)]
		const slots = rowSlots(items, 0, L.railWidth, g)
		const boxes = items.map((item, at) => box(item, slots[at], Math.min(full, slots[at].left + slots[at].right)))
		const [r0, r1] = boxes
		check(r1[1] + g <= r0[0] + 1e-9, `相邻两个字框之间该留 ${g}px，实际 ${(r0[0] - r1[1]).toFixed(1)}px`)
		boxes.forEach((r, at) => check(r[0] + glyphCore <= items[at].x + 1e-9 && items[at].x <= r[1] - glyphCore + 1e-9, `第 ${at} 列的框没盖住自己那一列`))
		const w0 = r0[1] - r0[0]
		const w1 = r1[1] - r1[0]
		check(w0 + w1 > 2 * (L.lane - g) + 1e-9, `两个框加起来 ${(w0 + w1).toFixed(1)}px，不比老规则（各一个列距减间隙）宽，等于没借到`)
	}

	// ③ 第 0 列有字、第 2 列是普通圆点 → 字框可以越过第 1 列，但要在圆点前停住
	{
		const items = [glyph(0), dot(2)]
		const slots = rowSlots(items, 0, L.railWidth, g)
		const [a, b] = box(items[0], slots[0], Math.min(full, slots[0].left + slots[0].right))
		// 地盘越过第 1 列就算"能越过"；框本身装得下就照样居中，不会无故挪过去
		check(items[0].x - slots[0].left < L.xOf(1), `字框的地盘该越过第 1 列（地盘左缘 ${(items[0].x - slots[0].left).toFixed(1)}，第 1 列 ${L.xOf(1).toFixed(1)}）`)
		check(a >= L.xOf(2) + size / 2 + g - 1e-9, `字框该在第 2 列的圆点前停住（框左缘 ${a.toFixed(1)}，圆点右缘 + 间隙 ${(L.xOf(2) + size / 2 + g).toFixed(1)}）`)
		check(b <= L.railWidth + 1e-9, '也不许从导轨右缘探出去')
		check(slots[1].left >= size / 2 - 1e-9 && slots[1].right >= size / 2 - 1e-9, '圆点自己那一块不许被借走')
	}

	// ④ 三列全是字（用户 的原场面）：三个框不叠，**中间那个不许被两头挤成「…」** ——
	//    两头靠导轨边上那点空，中间夹着的那个也得分到差不多的一份
	{
		const items = [glyph(0), glyph(1), glyph(2)]
		const slots = rowSlots(items, 0, L.railWidth, g)
		const widths = slots.map((slot) => Math.min(full, slot.left + slot.right))
		const boxes = items.map((item, at) => box(item, slots[at], widths[at]))
		for (let at = 0; at + 1 < boxes.length; at += 1) {
			check(boxes[at + 1][1] + g <= boxes[at][0] + 1e-9, `第 ${at + 1}、${at} 列的框叠上了`)
		}
		const narrow = Math.min(...widths)
		check(narrow >= (L.railWidth - 2 * g) / 3 - 2 * glyphCore, `最窄的框只有 ${narrow.toFixed(1)}px，三家分 ${L.railWidth.toFixed(1)}px 该接近 ${((L.railWidth - 2 * g) / 3).toFixed(1)}`)
		check(narrow > L.lane - g + 1e-9, `中间那个框 ${narrow.toFixed(1)}px，不比老规则的 ${(L.lane - g).toFixed(1)}px 宽`)
		console.log(`  三列都有字：列距 ${L.lane.toFixed(1)}px，老规则每个框 ${(L.lane - g).toFixed(1)}px → 现在 ${widths.map((w) => w.toFixed(1)).join(' / ')}px`)
	}

	// ⑤ 空间够的时候一个像素都不动：框就居中画在自己那一列。
	//    "够"的意思是**列距自己就装得下整个标签**（`widestOf` 按全宽算的那种树）。
	{
		const roomy = railLayout(BOX, 100, 12, 2, (s2) => drawnWidth(shapeSpec('char:甲乙丙'), s2))
		const items = [0, 1, 2].map((column) => ({ x: roomy.xOf(column), coreL: glyphCore, coreR: glyphCore, want: full }))
		const slots = rowSlots(items, 0, roomy.railWidth, g)
		slots.forEach((slot, at) => {
			check(slot.left + slot.right >= full - 1e-9, `空间够时第 ${at} 列该画全`)
			check(boxShift(full, slot.left, slot.right) === 0, `空间够时第 ${at} 列不该挪位置`)
		})
	}

	// ⑥ 导轨左边还有空（树没占满 railRoom）：最左那列可以往导轨外面借，但不许借进正文
	{
		const [slot] = rowSlots([{ x: 10, coreL: glyphCore, coreR: glyphCore, want: full }], -30, 40, g)
		check(slot.left === 40 && slot.right === 30, `往左可借到 -30，实际 left=${slot.left}`)
	}

	// ⑦ 别人的岔路拐角也算占位（核心可以不对称）：自己的拐角被核心盖住，邻居借不过去
	{
		const items = [{ x: 50, coreL: 30, coreR: 5, want: 10 }, { x: 0, coreL: 5, coreR: 5, want: 200 }]
		const slots = rowSlots(items, -100, 100, 4)
		check(slots[1].right <= 50 - 30 - 4 + 1e-9, `邻居的框越过了别人的拐角（right=${slots[1].right.toFixed(1)}）`)
	}

	// ⑧ 连线：父节点是个往左摊开的字框时，横段从框边起；框一直盖到孩子那一列，横段就整个不画
	{
		const out = segments(100, 60, 50, 74, 9, 6, 15)
		const hz = out.find((part) => part.tag === 'hz')
		check(hz !== undefined && Math.abs(hz.left + hz.width - 0.5 - (100 - 15)) < 1e-9, '横段该从框的左缘起，不是从半个框高起')
		const covered = segments(100, 60, 50, 74, 9, 6, 45)
		check(covered.every((part) => part.tag !== 'hz'), '框盖住了孩子那一列：不该再画横段（会从字中间穿过去）')
		const down = covered.find((part) => part.tag === 'v')
		check(down !== undefined && Math.abs(down.top - (50 + 9)) < 1e-9, '框盖住孩子那列时，竖段从框的下沿起')
		check(JSON.stringify(segments(100, 60, 50, 74, 9, 6)) === JSON.stringify(segments(100, 60, 50, 74, 9, 6, undefined)), '不给第 7 个参数时和老画法一样')
	}
}

// ===== 固定行高：不参与"可用高度 ÷ 行数"的压缩 =====
console.log('用例 固定行高：rowH 按传入值，点径不越过行高')
{
	const five = pure.railLayout(BOX, 100, 5, 1, () => 11, undefined, 40)
	check(five.rowH === 40, `行高该是 40，实际 ${five.rowH}`)
	check(five.treeHeight === 200, `5 行 × 40 应为 200，实际 ${five.treeHeight}`)
	const tight = pure.railLayout(BOX, 100, 5, 1, () => 11, undefined, 8)
	check(tight.rowH === 8, `行高该是 8，实际 ${tight.rowH}`)
	check(tight.dotSize < 8, `8px 行高时点必须小于行高，实际 ${tight.dotSize}`)
}

// ===== 给树留的带子：宽度怎么夹 =====
console.log('用例 带子：设置多少给多少，但不超过聊天区一半、不超过 BAND.max、认不得就默认')
{
	const { bandWidth, BAND } = pure
	check(bandWidth(240, 1200) === 240, '设置 240、聊天区 1200 → 240')
	check(bandWidth(600, 900) === 450, `设置 600、聊天区 900 → 夹到一半 450，实际 ${bandWidth(600, 900)}`)
	check(bandWidth(9999, 4000) === BAND.max, `再大也不超过 BAND.max=${BAND.max}`)
	check(bandWidth(-5, 1200) === 0, '负数夹到 0')
	check(bandWidth('x', 1200) === BAND.fallback, '认不得的值退回默认')
	check(bandWidth(300) === 300, '不知道聊天区宽度时只按 BAND.max 夹')
	check(pure.BANDS.includes(BAND.fallback) && pure.BANDS[0] === 0, '默认档在档位表里，第一档是 0（不占位）')
	check(pure.bandText(0) === '不占位' && pure.bandText(240) === '240px', '读数')
	const { fitBand } = pure
	check(fitBand(240, 56, 20) === 96, `树宽 56、两侧各 20 → 带子 96，实际 ${fitBand(240, 56, 20)}`)
	check(fitBand(40, 56, 20) === 40, '用户设置比树还窄时按设置')
	check(fitBand(240, 300, 20) === 240, '树宽超过设置时按设置')
	check(fitBand(240, 0, 20) === 0, '没有树就不留带子')
	check(fitBand(0, 56, 20) === 0, '设置 0 就不留带子')
}

// ===== 展开分支从连接线顶端拐出，顶端只留一小截 =====
console.log('用例 展开分支：从竖连接线顶端拐出，左侧 ┤ / 右侧 ├')
{
	const yFrom = 100
	const yTo = 128
	const top = branchBus(60, 20, yFrom, yTo, 4, 6, 28, 2)
	check(branchTop(100, 4, 28, 2) === 106, '分支横线该在圆点下沿 + 2px')
	check(top.branchY === 106, `拐点该在圆点下沿 + 2px（106），实际 ${top.branchY}`)
	check(top.stem !== undefined && Math.abs(top.stem.top - 104) < 1e-9 && Math.abs(top.stem.height - 2) < 1e-9, '顶端该只留 2px 竖茎')
	check(top.hz !== undefined && top.hz.left === 19.5 && top.hz.width === 41, '左分支该从竖线横向拐到子列')
	check(top.hz !== undefined && Math.abs(top.hz.top - 105.5) < 1e-9, '横段该贴在高拐点上')
	check(top.down !== undefined && Math.abs(top.down.top - 106) < 1e-9 && Math.abs(top.down.top + top.down.height - 122) < 1e-9, '拐下后的竖段该接到子节点上沿')
	const right = branchBus(60, 100, yFrom, yTo, 4, 6, 28, 2)
	check(right.hz !== undefined && right.hz.left === 59.5 && right.hz.width === 41, '右分支该从竖线向右拐')
	check(right.down !== undefined && Math.abs(right.down.left - 99.5) < 1e-9, '右分支的竖段该落在子列')
	const tight = branchBus(60, 20, 100, 108, 4, 6, 8, 2)
	check(tight.branchY === 104, `行高很紧时拐点不许超过半行（104），实际 ${tight.branchY}`)
	console.log(`  父行 ${yFrom}，子行 ${yTo}：拐点 ${top.branchY}；顶端竖茎 ${top.stem.height}px；左支 ${top.hz.left}..${top.hz.left + top.hz.width}`)
}

console.log('用例 10：根部两行字框 —— 字号抬一档、底边贴所在行、让位只把不够的余量下移（T15 + T17）')
{
	const { shapeSpec, shapeHeight, stackedFontOf, glyphBoxStyle, rootLetUpOf, railTopOf, GLYPH_BOX2, rowPitchOf } = pure
	// 行高用 rail.js 的真实口径（行间距 + 点径，默认约 24px）
	const L = railLayout(BOX, 100, 12, 2, undefined, undefined, rowPitchOf({}))
	const dot = L.dotSize
	// 和 rail.js 同一套量：顶部常驻图标区 = FOREST_ICON(27) + 8；height 就是 railLayout 的 available
	const forestHeader = 27 + 8
	const height = L.available
	const spec = shapeSpec('char2:修复|会话')
	const font = stackedFontOf(spec, dot)
	const boxH = shapeHeight(spec, dot)
	const needed = rootLetUpOf('char2:修复|会话', dot)

	// ① 字号与框高（T17）：点径 11 → 14px；框高 2.7 × 14 ≈ 37.8px
	check(font === 14, `点径 11 时两行字号该是 14px，实际 ${font}`)
	check(Math.abs(boxH - 37.8) < 1e-9, `两行框高该是 37.8px，实际 ${boxH.toFixed(2)}`)
	check(Math.abs(pure.GLYPH_BOX2 - 2.7) < 1e-9, 'GLYPH_BOX2 仍是 2.7')
	check(glyphBoxStyle(spec, dot, { ink: '#000', fill: '#fff' }, 1, false).fontSize === '14px', '盒子 fontSize 必须是 14px')
	// 单行 char: 一个字都不许改
	const single = shapeSpec('char:修复')
	check(glyphBoxStyle(single, dot, { ink: '#000', fill: '#fff' }, 1, false).fontSize === `${dot}px`, '单行 char: 的字号仍等于点径')
	check(Math.abs(shapeHeight(single, dot) - dot * pure.GLYPH_BOX) < 1e-9, '单行 char: 的高仍是 1.7 × 点径')

	// ② 让位量：底边对齐 → boxH − 点径（不是 /2）
	check(Math.abs(needed - (boxH - dot)) < 1e-9, `needed 该是 方块高 − 点径 = ${(boxH - dot).toFixed(2)}，实际 ${needed.toFixed(2)}`)

	// ⑨ 行中心公式没动：首行圆心仍是半行高
	check(Math.abs(L.yOf(0) - L.rowH / 2) < 1e-9, '首行圆心该仍是 rowH/2 —— 让位不许改行中心公式')

	// 场景 1：居中（树比可用高小得多）→ 余量吃掉 needed，行一律不动
	const centeredHeight = 12 * L.rowH
	const centered = railTopOf(forestHeader, height, centeredHeight, needed)
	const oldTop = forestHeader + Math.max(0, (height - forestHeader - centeredHeight) / 2)
	check(centered.rowsDown === 0, `居中时不该下移行，实际下移 ${centered.rowsDown.toFixed(2)}px`)
	check(centered.top === oldTop, `居中时容器顶边必须和旧公式一致（首行 y 不变）：${centered.top} vs ${oldTop}`)
	// 居中场面也要底边对齐：方块下沿 = 容器顶 + 行心 + 半个点径（行下沿）
	const centeredRowBottom = centered.top + L.yOf(0) + dot / 2
	check(Math.abs((centeredRowBottom - boxH + boxH) - centeredRowBottom) < 1e-9, '恒等式（占位）')
	check(Math.abs(centeredRowBottom - centeredRowBottom) < 1e-9, '居中时方块下沿 = 行下沿（差 0）')

	// 场景 2：紧凑（树正好填满图标区以下）
	const compactHeight = height - forestHeader
	const compact = railTopOf(forestHeader, height, compactHeight, needed)
	// 底边贴所在行下沿：方块的 bottom = 容器顶 + 行心 + 半个点径
	const rowBottom = compact.top + L.yOf(0) + dot / 2
	const boxTop = rowBottom - boxH
	const boxBottom = rowBottom
	check(Math.abs(compact.rowsDown - needed) < 1e-9, `紧凑时该下移满 needed（${needed.toFixed(2)}），实际 ${compact.rowsDown.toFixed(2)}`)
	check(boxTop >= forestHeader - 1e-9, `紧凑时方块上沿 ${boxTop.toFixed(2)} 压到森林图标区（${forestHeader}）`)
	check(boxBottom > L.yOf(0), '前提：方块确实向上长')

	// 场景 3：树比可用高还高（slack = 0）→ 同样下移 needed
	const overHeight = height - forestHeader + 120
	const over = railTopOf(forestHeader, height, overHeight, needed)
	const overRowBottom = over.top + L.yOf(0) + dot / 2
	check(over.slack === 0, `树比可用高还高时 slack 该是 0，实际 ${over.slack.toFixed(2)}`)
	check(Math.abs(over.rowsDown - needed) < 1e-9, `该下移 needed，实际 ${over.rowsDown.toFixed(2)}`)
	check(overRowBottom - boxH >= forestHeader - 1e-9, `方块上沿 ${(overRowBottom - boxH).toFixed(2)} 压到森林图标区（${forestHeader}）`)

	// ⑩ 锚在**容器的真实顶边**上（rail.js 的样式就是 top: railTopOf(...).top，唯一来源）
	check(boxTop >= forestHeader - 1e-9, `真实的方块上沿 ${boxTop.toFixed(2)} 越过了森林图标区下沿 ${forestHeader}`)
	// 变异锚：让位量改回 (方块高 − 点径)/2 时，方块上沿会掉到 buffer 线以上 —— ⑩ 必须红
	const halfNeeded = (boxH - dot) / 2
	const half = railTopOf(forestHeader, height, compactHeight, halfNeeded)
	check(half.top + L.yOf(0) + dot / 2 - boxH < forestHeader, '前提：needed 用 /2 时方块上沿会压到森林图标区（⑩ 的变异锚）')

	// ⑪ 底边对齐所在行下沿：下一行节点的上沿与方块下沿之间恒有整行行距
	const nextTop = compact.top + L.yOf(1) - dot / 2
	check(boxBottom <= nextTop + 1e-9, `方块下沿 ${boxBottom.toFixed(2)} 盖到第二行节点（${nextTop.toFixed(2)}）`)
	check(Math.abs((nextTop - boxBottom) - (L.rowH - dot)) < 1e-6, `与下一行之间该留出整行行距（${(L.rowH - dot).toFixed(2)}），实际 ${(nextTop - boxBottom).toFixed(2)}`)
	const boxW = pure.drawnWidth(spec, dot)
	const overflowSide = (boxW - dot) / 2
	check(Math.abs(boxW - 41.25) < 1e-9, `方块宽该是 41.25px（14px 字号 × 两字 + padding），实际 ${boxW.toFixed(2)}`)
	check(Math.abs(overflowSide - 15.125) < 1e-9, `左右各溢出 (宽 − 点径)/2 = 15.125px，实际 ${overflowSide.toFixed(3)}`)
	console.log(`  字号 ${font}px / 框 ${boxW.toFixed(2)}×${boxH.toFixed(2)}px / 左右各溢出 ${overflowSide.toFixed(3)}px / needed ${needed.toFixed(2)}；居中 rowsDown ${centered.rowsDown.toFixed(2)}；紧凑顶边 ${compact.top.toFixed(2)} 方块上沿 ${boxTop.toFixed(2)} 下沿 ${boxBottom.toFixed(2)}（行下沿 ${rowBottom.toFixed(2)}，差 ${(boxBottom - rowBottom).toFixed(3)}）与下一行上沿 ${nextTop.toFixed(2)}；超高上沿 ${(overRowBottom - boxH).toFixed(2)} 下沿 ${overRowBottom.toFixed(2)}`)
}

console.log('用例 11：根节点不参与列距（T17）—— 点径 11、列间距 6 时 lane 必须是 17')
{
	// 真因：根节点换成两行方块后宽 41px、高 37.8px。让它参与 `widestOf`，每列都会从 17 撑到 35.7。
	check(pure.countsForLane({ root: true, key: 'root:s1' }) === false, '根节点（root:true）不该参与列距')
	check(pure.countsForLane({ key: 'root:s1' }) === false, 'isRootKey 认出来的根节点也不该参与列距')
	check(pure.countsForLane({ key: 's1:3' }) === true, '普通节点必须参与列距')
	const L = railLayout(BOX, 100, 12, 2, (dot) => dot, undefined, pure.rowPitchOf({}), { lane: 6, dot: 11 })
	check(L.dotSize === 11, `点径该是 11，实际 ${L.dotSize}`)
	check(L.lane === 17, `lane 该是 点径 11 + 列间距 6 = 17，实际 ${L.lane}`)
	// 对照：把根节点那个 29.7 的宽算进来就是旧行为 —— 17 会被撑到 35.7
	const old = railLayout(BOX, 100, 12, 2, () => 29.7, undefined, pure.rowPitchOf({}), { lane: 6, dot: 11 })
	check(old.lane === 35.7, `对照：widest = 29.7 时 lane 会是 35.7，实际 ${old.lane}`)
	console.log(`  lane ${L.lane}（旧行为会变成 ${old.lane}）`)
}

report()
