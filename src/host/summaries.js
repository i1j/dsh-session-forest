/**
 * 轮摘要 provider 注册表：给本地文本摘要 / 记忆插件留的只读接口。
 *
 * 内置来源（由浏览器半直接选，不经过这里）：
 *   · prompt —— 用户提问首句，默认；
 *   · hdl    —— CA-slim 的 turn_hdl。
 *
 * 第三方插件可以 `ctx.inject(['sessionForestSummaries'], ...)` 后调用
 * `register({ id, label, summaryOf(context) })`。provider 只能返回一段文字，
 * 不能改树的结构、形状、颜色；拿不到就返回空串 / undefined，树会退回 prompt。
 *
 * summaryOf 收到：{ sessionId, cwd, title, entry, log }，可以同步或返回 Promise。
 * 抛错只告警一次，不阻断整棵树。
 */

/** 单个 provider 最多带多少字，避免把整篇笔记塞进每次轮询。 */
export const SUMMARY_TEXT_MAX = 2000

/** 内置来源。自定义 id 不能和它们重名。 */
export const BUILTIN_SUMMARY_SOURCES = [
	{ id: 'prompt', label: '用户提问首句（默认）' },
	{ id: 'hdl', label: 'CA 轮要旨（turn_hdl）' },
]

const providers = new Map()
const warned = new Set()

/**
 * 注册一个摘要来源。
 * @param provider - { id, label?, summaryOf(context): string | Promise<string> }
 * @returns 注销函数
 */
export function registerSummaryProvider(provider) {
	if (provider === null || typeof provider !== 'object') throw new TypeError('summary provider 必须是对象')
	const id = typeof provider.id === 'string' ? provider.id.trim() : ''
	if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) throw new TypeError(`summary provider id 不合法：${id}`)
	if (BUILTIN_SUMMARY_SOURCES.some((one) => one.id === id)) throw new Error(`summary provider id 是内置保留字：${id}`)
	if (typeof provider.summaryOf !== 'function') throw new TypeError(`summary provider ${id} 缺少 summaryOf()`)
	const entry = {
		id,
		label: typeof provider.label === 'string' && provider.label.trim() !== '' ? provider.label.trim() : id,
		summaryOf: provider.summaryOf,
	}
	providers.set(id, entry)
	return () => {
		if (providers.get(id) === entry) providers.delete(id)
	}
}

/** 当前可选的来源；给设置卡 / 文档发现用。 */
export function summarySources() {
	return [
		...BUILTIN_SUMMARY_SOURCES.map((one) => ({ ...one, builtin: true })),
		...[...providers.values()].map((one) => ({ id: one.id, label: one.label, builtin: false })),
	]
}

/** 测试用：清掉所有第三方 provider 和一次性告警。 */
export function resetSummaryProviders() {
	providers.clear()
	warned.clear()
}

/**
 * 给每一轮挂上第三方摘要：`entry.summaries[id]`。
 * 内置的 prompt / hdl 不在这里生成；浏览器半按 summarySource 选。
 * @param turns - 轮次数组（不修改输入对象）
 * @param context - { sessionId, cwd, title, log }
 * @returns 新数组
 */
export async function attachSummaries(turns, context) {
	const list = Array.isArray(turns) ? turns : []
	if (providers.size === 0) return list
	const base = context === undefined || context === null ? {} : context
	const out = []
	for (const entry of list) {
		let next = entry
		for (const provider of providers.values()) {
			let text
			try {
				text = await provider.summaryOf({
					sessionId: base.sessionId,
					cwd: base.cwd,
					title: base.title,
					entry,
					log: base.log,
				})
			} catch (error) {
				if (!warned.has(provider.id)) {
					warned.add(provider.id)
					base.log?.warn?.(`dsh-session-forest: 摘要 provider ${provider.id} 失败，退回提问首句：${String(error && error.message ? error.message : error)}`)
				}
				continue
			}
			if (typeof text !== 'string') continue
			const clean = text.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_TEXT_MAX)
			if (clean === '') continue
			next = Object.assign({}, next, { summaries: Object.assign({}, next.summaries, { [provider.id]: clean }) })
		}
		out.push(next)
	}
	return out
}
