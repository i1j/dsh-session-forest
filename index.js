/**
 * dsh-session-forest host 半的入口。**只负责装配**，逻辑都在 `src/host/` 里。
 *
 * 干三件事：
 *   ① 听 `agent/created`，每条新分支一出生就接管（修掉原生 fork 的两个缺陷）→ src/host/adopt.js
 *   ② 注册设置 namespace → src/host/settings.js
 *   ③ 开五个路由 → outlines / detail / labels / shape / icon
 *
 * 【想改点什么，去哪个文件】
 *   日志怎么折成轮次 ······ src/host/outline.js
 *   撤回过的轮次 ·········· src/host/rewind.js（⚠️ 读旁车那一段的规矩不许放宽）
 *   哪几条对话算一棵树 ···· src/host/shape.js
 *   自定义节点图片 ········ src/host/icons.js
 *   外部引擎的记忆嫁接 ···· src/host/graft.js
 *   HTTP 那层壳 ··········· src/host/http.js
 *
 * 浏览器半在 `client.js`，那是 `node build.mjs` 从 `src/client/` 拼出来的**生成物**。
 * 背景和踩坑记录见 DESIGN.md。
 * @module dsh-session-forest
 */

import { adoptBranch, agentOf, cancelPendingGrafts, forkTurnOf, inheritedPendingIds, scheduleGraftRetry } from './src/host/adopt.js'
import { BRANCH_SUMMARY_LIMIT, appendSessionTitle, branchFingerprint, branchRollupPrompt, branchSummariesPath, branchSummaryPrompt, cleanBranchTitle, generateBranchTitle, isBranchModelText, namingRouteOf, parseBranchModel, readBranchSummaries, summarizeBranches } from './src/host/branch-summary.js'
import { applyTopicStarts, parseTopicLog, topicLogPath, topicStartsOf } from './src/host/ca-topics.js'
import { collect } from './src/host/collect.js'
import { detailOf } from './src/host/detail.js'
import { cacheKeyOf, compressionKindOf, effectiveForkTurn, flattenSeqs, foldedTurnRangeOf, latestReplacementOf, outlineOf, shadowedSeqs, surfaceReplacements } from './src/host/outline.js'
import { patchLabels, readLabels } from './src/host/labels.js'
import { graft } from './src/host/graft.js'
import { HttpError, raw, route } from './src/host/http.js'
import { ICON_KEEP, ICON_MAX, isIconId, putIcon, readIcon } from './src/host/icons.js'
import { lineage } from './src/host/lineage.js'
import { iconDir } from './src/host/paths.js'
import { SIDECAR_QUIET_MS, markRewound, rewindStateOf, statusProbe, turnHidden } from './src/host/rewind.js'
import { readShape, reshape } from './src/host/shape.js'
import { registerSummaryProvider, summarySources, attachSummaries } from './src/host/summaries.js'
import { SETTINGS_NS, SETTINGS_SCHEMA } from './src/host/settings.js'
import { readTurnHdls, withTurnHdl } from './src/host/turn-hdl.js'

/** cordis 插件名。 */
export const name = 'tree'

/**
 * 必须的宿主服务；少一个都会让 fiber 永远 pending，所以只收真的离不开的。
 *
 * 七条路由的信任围栏不再是一个服务：每条路由在自己的 spec 上声明 `auth: 'required'`，
 * 由宿主 webserver 在交给 handler 之前做完准入（见 src/host/http.js 顶部）。
 * 所以这里**没有 `connection`** —— 本包已经没有任何代码用它，顶层 inject 里留着它，
 * 等于跟宿主说"没有这个服务就别加载我"。
 */
export const inject = ['webServer', 'sessionPersistence', 'agents']

/**
 * 插件配置的 schema —— cordis 的约定出口名。
 *
 * dsh 0.2 起（桌面版就是）宿主不再有 `settings.register`，而是读插件导出的 `Config`
 * 自动生成设置表单，值写进 profile `cordis.patch.yml` 里这个 entry 的 `config`。
 * 我们 host 半不读 config（浏览器半自己去拉），导出它只为让宿主认得这些字段。
 * 0.1.5 的宿主也会拿它校验 entry 的 config —— 那儿 config 是空的，全走默认，无害。
 */
export const Config = SETTINGS_SCHEMA

// 对外出口。测试和别人从这里取，别直接 import src/ 里的文件 ——
// 那些是内部结构，哪天拆了合了不该惊动外面。
export { SETTINGS_NS, SETTINGS_SCHEMA, graft, reshape }
export { foldOutline } from './src/host/outline.js'

/** 内部件出口，仅供离线测试（cordis 只读 name/inject/apply）。 */
export const __test = {
	adoptBranch, forkTurnOf, inheritedPendingIds, lineage, scheduleGraftRetry, cancelPendingGrafts,
	putIcon, readIcon, isIconId, iconDir, ICON_KEEP, ICON_MAX,
	statusProbe, rewindStateOf, markRewound, turnHidden, SIDECAR_QUIET_MS,
	collect, shadowedSeqs, surfaceReplacements, latestReplacementOf, compressionKindOf, foldedTurnRangeOf, flattenSeqs,
	applyTopicStarts, parseTopicLog, topicLogPath, topicStartsOf,
	effectiveForkTurn, cacheKeyOf, readLabels, patchLabels,
	registerSummaryProvider, summarySources, attachSummaries,
	BRANCH_SUMMARY_LIMIT, appendSessionTitle, branchFingerprint, branchRollupPrompt, branchSummariesPath, branchSummaryPrompt, cleanBranchTitle, generateBranchTitle, isBranchModelText, namingRouteOf, parseBranchModel, readBranchSummaries, summarizeBranches,
}

/**
 * 装上监听、设置和七条路由。
 * @param ctx - 携带 webServer / sessionPersistence / agents 的 context
 */
export function apply(ctx) {
	// 给本地摘要 / 记忆插件留的只读接口。第三方只能补每一轮的 `summaries[id]`，
	// 不能改树的结构、形状或颜色。注册表随插件卸载一起消失。
	ctx.effect(() => {
		try {
			const dispose = ctx.provide('sessionForestSummaries', {
				register: registerSummaryProvider,
				list: summarySources,
				builtins: ['prompt', 'hdl'],
			})
			return () => { if (typeof dispose === 'function') dispose() }
		} catch (error) {
			ctx.logger?.warn?.(`dsh-session-forest: 注册摘要接口失败（不影响默认提问首句）：${error}`)
			return () => {}
		}
	}, 'dsh-session-forest: 摘要 provider 接口')

	ctx.effect(() => {
		// 开机报到：看不到这行就说明监听没装上
		ctx.logger?.info?.('dsh-session-forest: 已接管分支创建（agent/created）')
		const off = ctx.on('agent/created', (...args) => {
			const agent = agentOf(args)
			if (agent === undefined) {
				ctx.logger?.warn?.('dsh-session-forest: agent/created 的参数里没认出 agent，分支不会被接管')
				return
			}
			adoptBranch(ctx, agent)
		})
		// ⚠️ 停用时得把「等父会话空下来再补 graft」的定时器一并取消，
		//    否则它们会活过插件本身，在插件已经卸掉之后去写别人的旁车。
		return () => {
			off()
			const dropped = cancelPendingGrafts()
			if (dropped > 0) ctx.logger?.info?.(`dsh-session-forest: 取消了 ${dropped} 个等待中的上下文补接`)
		}
	}, 'dsh-session-forest: 接管新分支')

	// 设置 namespace。ctx.settings 是可选服务，所以走 ctx.inject 而不是顶层 inject
	// —— 写进顶层 inject 的话，没挂设置提供方的部署会让整个 fiber 永远 pending。
	//
	// 两代宿主在这儿分岔（DESIGN.md「设置：两代宿主」）：
	//   · 0.1.5 的 settings 服务有 `register`，按 namespace 登记 schema；
	//   · 0.2 的 settings 服务（SettingsForms）没有它，宿主直接读上面的 `Config`，
	//     这里什么都不用做。**别在没有 register 时抛错**：回调跑在宿主的 fiber 里，
	//     抛出去只会在日志里留一条红字，设置照样不工作，还让人以为插件坏了。
	try {
		ctx.inject(['settings'], (scoped) => {
			if (typeof scoped.settings.register === 'function') {
				scoped.settings.register(SETTINGS_NS, SETTINGS_SCHEMA)
				scoped.logger?.info?.(`dsh-session-forest: 设置 namespace ${SETTINGS_NS} 已注册`)
			} else {
				scoped.logger?.info?.('dsh-session-forest: 宿主按插件导出的 Config 生成设置表单（dsh ≥ 0.2），不用登记 namespace')
			}
		})
	} catch (error) {
		ctx.logger?.warn?.(`dsh-session-forest: 注册设置失败，前端会按默认半径画（${error}）`)
	}

	// 画树要的全部数据。形状跟大纲一起发：少一个往返，也不会出现
	// "大纲到了形状没到"那一帧的错分组。
	// 同一个工作目录的拉取**合并**：浏览器半在一轮开始、结束、跑完补拉这几个点上会接连催几次，
	// 切会话时上一个目录的请求也可能还没回。每次都是整份 list() + 几十条大纲，排着队跑只会把
	// 最新那次（真正要画的）拖在后面。正在算的那份直接给后来者共用，算完就清。
	const inflight = new Map()
	route(ctx, '/outlines', {
		GET: ({ query }) => {
			const cwd = query.get('cwd') || ''
			const running = inflight.get(cwd)
			if (running !== undefined) return running
			const task = collect(ctx, cwd)
				.then((body) => Object.assign(body, { shape: readShape(), labels: readLabels() }))
				.finally(() => {
					if (inflight.get(cwd) === task) inflight.delete(cwd)
				})
			inflight.set(cwd, task)
			return task
		},
	})

	// 点树根时重生成森林摘要和原生标题。浏览器只送当前树的会话 id，host 自己判断
	// 哪条分支真的有节点变动；已经没变的直接报 unchanged，不重复打模型。
	route(ctx, '/branch-summaries', {
		POST: async ({ body }) => {
			const sessions = body !== null && typeof body === 'object' && Array.isArray(body.sessions)
				? body.sessions.filter((id) => typeof id === 'string' && id !== '').slice(0, BRANCH_SUMMARY_LIMIT)
				: undefined
			if (sessions === undefined) throw new HttpError(400, '缺少 sessions 数组')
			const model = body !== null && typeof body === 'object' && typeof body.model === 'string' ? body.model.trim() : ''
			if (!isBranchModelText(model)) throw new HttpError(400, '分支摘要模型要写成 provider/model，或留空')
			const warm = body !== null && typeof body === 'object' && body.warm === true
			const maxFailures = body !== null && typeof body === 'object' && Number.isInteger(body.maxFailures) ? Math.max(0, Math.min(20, body.maxFailures)) : 0
			return summarizeBranches(ctx, { sessions, model, warm, maxFailures })
		},
	})

	// 设置卡里「分支摘要模型」的候选列表。只读宿主的模型目录，不改任何配置。
	// 拿不到（旧宿主 / provider 目录失败）就回空数组，设置里仍可手填 provider/model。
	let modelCatalog
	route(ctx, '/models', {
		GET: async () => {
			const now = Date.now()
			if (modelCatalog !== undefined && now - modelCatalog.at < 30000) return modelCatalog.body
			const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
			const providers = []
			if (llm !== undefined && llm !== null && typeof llm.listProviders === 'function') {
				for (const provider of llm.listProviders()) {
					if (provider === null || typeof provider !== 'object' || typeof provider.id !== 'string') continue
					let models = []
					try {
						models = typeof llm.listModels === 'function' ? await llm.listModels(provider.id) : []
					} catch (error) {
						ctx.logger?.warn?.(`dsh-session-forest: 读 ${provider.id} 的模型目录失败：${String(error && error.message ? error.message : error)}`)
					}
					if (!Array.isArray(models) || models.length === 0) continue
					providers.push({
						provider: provider.id,
						name: typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
						models: models.filter((model) => model !== null && typeof model === 'object' && typeof model.id === 'string').map((model) => ({
							id: model.id,
							name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
						})),
					})
				}
			}
			const body = { providers }
			modelCatalog = { at: now, body }
			return body
		},
	})

	// 局部细节卡：只读当前会话日志，按焦点轮取前后 radius 轮。
	// 不把摘要塞进 /outlines —— 那是每次轮询全量下发的目录数据。
	route(ctx, '/detail', {
		GET: async ({ query }) => {
			const id = query.get('session') || ''
			const turn = Number.parseInt(query.get('turn') || '', 10)
			const radiusRaw = Number.parseInt(query.get('radius') || '2', 10)
			if (id === '' || !Number.isInteger(turn)) throw new HttpError(400, '缺少 session / turn')
			const radius = Number.isFinite(radiusRaw) ? Math.max(0, Math.min(10, radiusRaw)) : 2
			const snapshots = await ctx.sessionPersistence.list()
			const snapshot = snapshots.find((one) => one.header && one.header.id === id)
			if (snapshot === undefined) throw new HttpError(404, '没有这条会话')
			const outline = await outlineOf(ctx, snapshot)
			// 局部卡也要 L2 轮要旨；和 /outlines 共用同一条只读查询。
			const hdls = readTurnHdls(id, { log: ctx.logger })
			const turns = await attachSummaries(withTurnHdl(outline.turns, hdls), {
				sessionId: id, cwd: snapshot.header.cwd, title: outline.title, log: ctx.logger,
			})
			const body = detailOf({ ...outline, turns }, turn, radius)
			return { session: id, ...body }
		},
	})

	// 改名 / 收藏 / 收藏图标 / 收藏颜色。存在宿主这边，换浏览器、上手机都还在。
	route(ctx, '/labels', {
		GET: () => readLabels(),
		POST: ({ body }) => patchLabels(body),
	})

	route(ctx, '/shape', {
		GET: () => readShape(),
		POST: ({ body }) => reshape(body),
	})

	route(ctx, '/icon', {
		GET: ({ query }) => {
			const bytes = readIcon(query.get('id') || '')
			if (bytes === undefined) throw new HttpError(404, '没有这张图')
			// 短缓存而不是 immutable：每次取走都会刷新 mtime，靠这个把"正在用的"
			// 那几张顶在 pruneIcons 的保留名单里（见 icons.js 的 readIcon）
			return raw({ 'content-type': 'image/png', 'cache-control': 'private, max-age=300' }, bytes)
		},
		POST: ({ body }) => ({ id: putIcon(body.data) }),
	})
}
