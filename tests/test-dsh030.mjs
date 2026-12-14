/**
 * DSH 0.3.0 原生轮次导轨的隐藏适配：
 *   · 宿主内置轮次导轨的样式标签从 `data-plugin-css` 换成了 `data-path`，而且可能晚于 Rail 挂载；
 *   · 本文件用假 document / MutationObserver 钉住 CSS 识别、晚到补挂和卸载清理。
 *
 * `uiWorkspace.selection` 转发与列表缺项时的 cwd 回退在 `test-lifecycle.mjs`。
 *
 * @module test-dsh030
 */

import { check, report, loadClientPure } from './test-kit.mjs'

const pure = await loadClientPure()

console.log('用例 1：从轮次导轨 CSS 认哈希前缀')
{
	// 0.3.0-rc.2 的构建产物：类名带哈希，样式文本里有 --turn-rail-band；标签上没有 data-plugin-css
	const turnCss = '.SNx2jG_slot{--dsh-chat-end-inset:initial;--turn-rail-band:calc(100dvh - 152px);z-index:7}'
	check(pure.nativeRailCssOf(turnCss) === 'SNx2jG', `没认出 0.3 的 TurnNavigator 前缀：${pure.nativeRailCssOf(turnCss)}`)
	check(pure.nativeRailCssOf('.f3_ruq_slot{display:flex}') === '', '没有 --turn-rail-band 的其他插件 _slot 不该被误认成宿主轮次导轨')
	check(pure.nativeRailCssOf('') === '' && pure.nativeRailCssOf(undefined) === '', '空样式文本要给空串，不许抛错')
}

console.log('用例 2：样式已经挂上时立刻注入隐藏规则，卸载时摘干净')
{
	const realDocument = globalThis.document
	const sources = [{ textContent: '.other{color:red}' }, { textContent: '.SNx2jG_slot{--turn-rail-band:1px;display:block}' }]
	const headChildren = []
	const injected = []
	const fakeDocument = {
		querySelectorAll: (selector) => (selector === 'style' ? sources : []),
		createElement: () => {
			const tag = {
				dataset: {},
				textContent: '',
				removed: false,
				remove() {
					this.removed = true
					const at = headChildren.indexOf(this)
					if (at >= 0) headChildren.splice(at, 1)
				},
			}
			injected.push(tag)
			return tag
		},
		head: { appendChild: (tag) => headChildren.push(tag) },
	}
	globalThis.document = fakeDocument
	try {
		const cleanup = pure.hideNativeRail()
		check(injected.length === 1, `应该注入 1 条隐藏规则，实际 ${injected.length}`)
		const tag = injected[0]
		check(tag.dataset.dshTree === 'hide-native-rail', '注入的样式标签没带 data-dsh-tree=hide-native-rail')
		check(tag.textContent === '.SNx2jG_slot{display:none !important}', `隐藏规则不对：${tag.textContent}`)
		check(headChildren.includes(tag), '隐藏规则没挂到 head 上')
		cleanup()
		check(tag.removed && headChildren.length === 0, '卸载后隐藏规则还留在 head 里')
	} finally {
		globalThis.document = realDocument
	}
}

console.log('用例 3：样式晚到时会盯着 head 补上，卸载时断开观察器')
{
	const realDocument = globalThis.document
	const realObserver = globalThis.MutationObserver
	const sources = []
	const headChildren = []
	const injected = []
	let observerCallback
	let observed = false
	let disconnected = false
	globalThis.document = {
		querySelectorAll: (selector) => (selector === 'style' ? sources : []),
		createElement: () => {
			const tag = {
				dataset: {},
				textContent: '',
				remove() {
					const at = headChildren.indexOf(this)
					if (at >= 0) headChildren.splice(at, 1)
				},
			}
			injected.push(tag)
			return tag
		},
		head: { appendChild: (tag) => headChildren.push(tag) },
	}
	globalThis.MutationObserver = class {
		constructor(callback) {
			observerCallback = callback
		}
		observe() {
			observed = true
		}
		disconnect() {
			disconnected = true
		}
	}
	try {
		const cleanup = pure.hideNativeRail()
		check(observed && injected.length === 0, '样式还没到时应先挂观察器、不注入空规则')
		sources.push({ textContent: '.SNx2jG_slot{--turn-rail-band:1px}' })
		observerCallback()
		check(injected.length === 1 && injected[0].textContent === '.SNx2jG_slot{display:none !important}', '样式晚到后没有补上隐藏规则')
		check(disconnected === true, '补上规则后没断开观察器')
		cleanup()
		check(headChildren.length === 0, '卸载后晚到的隐藏规则没摘掉')
	} finally {
		globalThis.document = realDocument
		if (realObserver === undefined) delete globalThis.MutationObserver
		else globalThis.MutationObserver = realObserver
	}
}

report()
