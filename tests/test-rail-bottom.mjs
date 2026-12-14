/**
 * 导轨下缘给「回到底部」按钮让出的高度 —— 纯函数用例。
 *
 * 【导读】
 * 干嘛的：钉死 `src/client/rail-bottom.js` 那两个函数。宿主不保证按钮一直在（贴底时它不渲染），
 * 也不保证 DOM 一定给得出来，所以"拿不到就退回常量"这条路和"量得准"同样重要。
 * 跑法：node tests/test-rail-bottom.mjs（先 npm run build，测的是生成物 client.js）
 *
 * @module test-rail-bottom
 */

import { check, loadClient, report } from './test-kit.mjs'

const { __pure } = await loadClient()
const { measureJumpReserve, withBottomReserve, JUMP_RESERVE } = __pure

// 假 doc：滚动容器有底边；输入区 / 按钮按选择器分别给顶边。不碰真 DOM。
const fakeDoc = (options = {}) => {
	const scroll = {
		getBoundingClientRect: () => ({ bottom: options.bottom }),
		querySelector: (selector) => {
			if (selector === '[data-composer-seat]') {
				return options.seatTop === undefined ? null : { getBoundingClientRect: () => ({ top: options.seatTop }) }
			}
			if (typeof selector === 'string' && selector.includes('_toBottom')) {
				return options.buttonTop === undefined ? null : { getBoundingClientRect: () => ({ top: options.buttonTop }) }
			}
			return null
		},
	}
	return { querySelector: (selector) => (selector === '[data-conversation-scroll]' ? scroll : null) }
}

console.log('用例 1：拿不到东西时一律退回兜底常量')
{
	check(measureJumpReserve(undefined) === JUMP_RESERVE, 'doc 是 undefined 时没有退回兜底常量')
	check(measureJumpReserve(null) === JUMP_RESERVE, 'doc 是 null 时没有退回兜底常量')
	check(measureJumpReserve({}) === JUMP_RESERVE, 'doc 没有 querySelector 时没有退回兜底常量')
	check(measureJumpReserve({ querySelector: () => null }) === JUMP_RESERVE, '没有滚动容器时没有退回兜底常量')
	check(measureJumpReserve({ querySelector: () => ({ querySelector: () => null }) }) === JUMP_RESERVE, '容器里没有按钮时没有退回兜底常量')
}

console.log('用例 2：以输入区顶边为锚，按钮显隐不改变预留高度')
{
	const withButton = measureJumpReserve(fakeDoc({ bottom: 800, seatTop: 670, buttonTop: 620 }))
	const withoutButton = measureJumpReserve(fakeDoc({ bottom: 800, seatTop: 670 }))
	check(withButton === 180, `底边 800 / 输入区顶边 670 该预留 130 + 50 = 180，实际 ${withButton}`)
	check(withoutButton === withButton, `按钮消失后预留高度变了：${withButton} → ${withoutButton}`)
	check(measureJumpReserve(fakeDoc({ bottom: 800, seatTop: 640, buttonTop: 590 })) === 210, '输入区变高后预留没有跟着变')
	check(measureJumpReserve(fakeDoc({ bottom: 800, seatTop: 640 })) === 210, '输入区变高且按钮隐藏时预留没有跟着变')
}

console.log('用例 3：没有输入区时退回量按钮；量不出来就退回兜底常量')
{
	check(measureJumpReserve(fakeDoc({ bottom: 900, buttonTop: 850 })) === 50, '没有输入区时按钮在位的兜底测量坏了')
	check(measureJumpReserve(fakeDoc({ bottom: 1000, buttonTop: 880 })) === 120, '没有输入区时按钮兜底测量坏了')
	check(measureJumpReserve(fakeDoc({ bottom: 700, buttonTop: 900 })) === JUMP_RESERVE, '按钮在容器下方（负数）没有退回兜底常量')
	check(measureJumpReserve(fakeDoc({ bottom: 900, buttonTop: 900 })) === JUMP_RESERVE, '量出 0 时没有退回兜底常量')
	check(measureJumpReserve(fakeDoc({ bottom: Number.NaN, seatTop: 670 })) === JUMP_RESERVE, '底边是 NaN 时没有退回兜底常量')
	check(measureJumpReserve(fakeDoc({ bottom: Number.NaN, buttonTop: 850 })) === JUMP_RESERVE, '按钮兜底也量出 NaN 时没有退回兜底常量')
	check(
		measureJumpReserve({ querySelector: () => ({ querySelector: () => ({}), getBoundingClientRect: () => ({ bottom: 900 }) }) }) === JUMP_RESERVE,
		'按钮没有 getBoundingClientRect 时没有退回兜底常量',
	)
}

console.log('用例 4：withBottomReserve 扣高度、不改入参')
{
	const box = { height: 600, top: 10, right: 20, width: 30 }
	const out = withBottomReserve(box, 50)
	check(out.height === 550, `扣掉 50 后 height 该是 550，实际 ${out.height}`)
	check(out.top === 10 && out.right === 20 && out.width === 30, '其余字段被改动了')
	check(out !== box, '没有返回新对象')
	check(box.height === 600, '入参对象的 height 被改动了')
	check(withBottomReserve({ height: 20 }, 50).height === 0, 'height 不够扣时没有落到 0')
	check(withBottomReserve({ height: 600 }, Number.NaN).height === 600, 'reserve 是 NaN 时没有当作 0')
	check(withBottomReserve({ height: 600 }, -30).height === 600, 'reserve 是负数时没有当作 0')
	check(withBottomReserve(undefined, 50) === undefined, 'box 是 undefined 时没有原样返回')
	check(withBottomReserve(null, 50) === null, 'box 是 null 时没有原样返回')
}

report()
