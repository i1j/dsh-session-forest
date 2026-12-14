/**
 * dsh-session-forest 浏览器半：贴着聊天区右缘的会话森林。
 *
 * ⚠️ 这个文件是 `node build.mjs` 从 `src/client/*.js` 拼出来的，**别手改**：
 *    下一次构建就会把你的改动冲掉。要改去改 src/client/ 里对应的那个 part。
 *
 * 数据流：host 的 /outlines 给「每个分支的自有轮次」→ 扣掉归档 → 只留当前那棵树
 * → buildGraph 摊成节点算出 (column, depth) → 绝对定位画点和折线。
 *
 * 三条规矩（改之前先看 DESIGN.md §5）：
 *   · y = 树深度，不是行号 —— 同一岔路分出去的两条支线，第一个节点同高度。
 *   · x = 列，**与"当前在哪条分支"无关** —— 切分支只换颜色，图的形状不动。
 *   · 太远的节点省略掉（elide），最外两圈**鱼眼淡出**（越远越小越淡），不画「⋯」这类记号；
 *     半径设为 0 就退回"永远画全"。
 *
 * 高亮两条判据，别混：
 *   边框蓝 ⟺ 节点在当前会话的对话里；填充蓝 ⟺ 边框已蓝 且 轮次 == 现在滑到的那一轮。
 */

window.__ModuleLoader__.load({
	id: 'dsh-session-forest',
	factory: (require) => {
		var module = { exports: {} }
		var exports = module.exports
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

		// ===== const.js ================================================

		/**
		 * 全局常量：设置命名空间、滑杆档位、基准尺寸、配色。
		 *
		 * 这些东西**不属于任何一个功能**，谁都要用，所以单独一份。
		 * 改 `Z` 之前先看它自己的注释（那张表是 1.2 倍老基准取整出来的）。
		 */

		/** 设置命名空间。host 半用同名 namespace 注册 schema，两边必须一致。 */
		const SETTINGS_NS = 'dsh-session-forest'

		/**
		 * 最近访问过的工作区上限。
		 * 浏览器半的大纲 LRU 和设置卡里的「重构最近工作区」共用这个数，改一处两边一起变。
		 */
		const WORKSPACE_RECENT_MAX = 15

		/** 设置卡补完工作区后通知 Rail 重拉一次的自定义事件。 */
		const OUTLINES_REFRESH_EVENT = 'dsh-session-forest:refresh'

		/**
		 * 给树留的带子（聊天区右侧垫出来的那一条）宽度，像素。0 = 不垫，树只用宿主本来留的空当。
		 * 和 host schema 的 railBand 一致（test-contract.mjs 核对）。
		 */
		const BAND = { min: 0, max: 600, step: 20, fallback: 80 }

		/** 固定行高（像素）。8 = 很挤，48 = 很松。 */
		const ROW = { min: 2, max: 40, fallback: 13 }

		/** 窗口最多显示几行；0 = 不限制。 */
		const ROWS = { min: 6, max: 80, fallback: 0, off: 0 }

		/** 普通圆点直径（像素）。 */
		const DOT = { min: 6, max: 20, fallback: 11 }

		/** 列间距（像素）。实际列距 = 列间距 + 最宽形状的宽度。 */
		const LANE = { min: 2, max: 40, fallback: 6 }

		/** 单字符 / emoji 图标的绝对字号（像素）。 */
		const ICON = { min: 8, max: 32, fallback: 13 }

		/** 横向折叠：最多展开几条侧分支。 */
		const BRANCH = { colsMin: 0, colsMax: 20, colsFallback: 5 }

		/** 滚轮一次移动的行数。 */
		const WHEEL = { min: 1, max: 20, fallback: 3 }

		/** 悬停提示：触发延时（毫秒）与底色不透明度（百分比）。 */
		const TIP = { delayMin: 50, delayMax: 1000, delayFallback: 250, opacityMin: 20, opacityMax: 100, opacityFallback: 66 }

		/** 提示 / 列表字号：0 = 自动（对话正文小一号），其余是显式像素数。 */
		const TIP_FONT = { min: 10, max: 24, auto: 0 }

		/** 字号档位：0 = 自动，后面是 10..24 里常用的几档。 */
		const TIP_FONT_STEPS = [0, 10, 11, 12, 13, 14, 16, 18, 20, 24]

		// hit = 命中区宽度，同时也是导轨右侧留给第 0 列的**下限**（圆心在这条宽度的一半处）。
		// 以前 18 和 9 是散在渲染里的魔数，收进来才能跟着缩放一起动。
		//
		// laneGap = 同一行里相邻两样东西之间至少要留多少空白（列距、字框地盘、形状缩小时都用它）。
		// ⚠️ `lane` 现在是**列间距**，不是列距本身。实际列距由「列间距 + 这棵树上画得最宽的那个
		//    形状」算出来（见 geometry.js 的 railLayout）：收藏的五角星是 1.67 倍，11px 的点画出来
		//    18.4px，列间距 6px 时两列相距 24.4px —— 和行间距 + 节点直径是同一种算法。
		/**
		 * 基准尺寸。滑杆上的 100% 指的就是这张表。
		 *
		 * 前八项（`scaleZ` 会缩的那些）是**老基准的 1.2 倍再取整** —— 原来要调到 120%
		 * 才顺眼，那就把 120% 挪成默认的 100%。取整是为了 1px 描边落在整像素上不发虚，
		 * 代价是各项相对老基准差 ±2% 以内。
		 * 老基准：row 20 / rowMin 7 / dot 9 / dotMin 6 / dotPad 5 / lane 14 / hit 18
		 */
		const Z = { row: 24, rowMin: 8, dot: 11, dotMin: 7, dotPad: 6, lane: 6, hit: 22, laneGap: 5, pad: 16, card: 270, cardOpen: 340, gap: 20, restMs: 250, tipLeaveMs: 500, graceMs: 600, rewindMs: 2000, settleMs: 1500 }

		/**
		 * 按百分比缩放尺寸。**只缩几何量** —— `restMs` / `tipLeaveMs` 是时间、`card` 是文字卡片宽度，
		 * 跟着点一起放大只会挡住聊天区，所以都不动。
		 *
		 * 小例子（percent=150）：dot 11→16.5、lane 6→9、hit 22→33，
		 * 于是点变大、列间距变大、命中区同比变宽，图整体等比例放大。
		 *
		 * @param percent - 百分比，100 = 原样
		 * @returns 新的尺寸表；`scaleZ(100)` 必须与 Z 逐字段相等
		 */
		function scaleZ(percent) {
			const k = Number.isFinite(percent) && percent > 0 ? percent / 100 : 1
			const out = Object.assign({}, Z)
			for (const key of ['row', 'rowMin', 'dot', 'dotMin', 'dotPad', 'lane', 'hit', 'laneGap']) out[key] = Z[key] * k
			return out
		}

		// ===== 中性色：一律用宿主的主题变量，别写死 =====
		//
		// ⚠️ 这里曾经全是写死的深色（`bg: '#161b22'` 之类）。暗色模式下正好和页面同色，
		//    普通节点看着就是个"空心圈"；**换到亮色模式就露馅了** —— 同一个深色填充糊在
		//    白底上，成了一个深色实心点，而那圈灰描边反倒看不见了（用户 报的就是这条）。
		//
		// 宿主用 `body[data-ds-dark-theme]` 切换一整套 `--dsw-alias-*` 变量（见
		// dsh-client-ui-theme）。直接引用这些变量，**明暗切换不需要我们写一行 JS**，
		// 用户改宿主主题的那一刻就跟着变了。
		//
		// 只有"角色色"（普通/当前/压缩/空节点）还是真实色值 —— 它们要参与 `rgba()` 运算
		// （垫色、外发光），而 CSS 变量算不了。那几个在 shapes.js 的 PALETTE 里，分明暗两版。
		const C = {
			/** 连线、卡片描边 */
			line: 'var(--dsw-alias-border-l3)',
			/** 次要文字：轮次号、⏳、清单里的「N 轮」 */
			muted: 'var(--dsw-alias-label-tertiary)',
			/** 正文 */
			text: 'var(--dsw-alias-label-primary)',
			/** 卡片底色 */
			card: 'var(--dsw-alias-bg-layer-2)',
			/** tip / 浮层底色的兜底值；运行时由设置 `tipOpacity` 通过 tipBackgroundOf 覆盖 */
			cardTranslucent: 'color-mix(in srgb, var(--dsw-alias-bg-layer-2) 66%, transparent)',
			/** 输入框底色 */
			input: 'var(--dsw-alias-bg-base)',
			/** 清单里一行被鼠标压住时的底色 */
			hover: 'var(--dsw-alias-interactive-bg-hover)',
			/** 强调色（改名输入框的边框） */
			accent: 'var(--dsw-alias-link)',
			/**
			 * 节点"不垫色"时的填充 —— 就是页面底色。
			 * 不能用 `transparent`：那样连线会从半透明的点中间穿过去。
			 */
			bg: 'var(--dsw-alias-bg-layer-1)',
		}

		// ===== summary.js ==============================================

		/**
		 * 轮摘要显示源的选择：默认用户提问首句，其次是 CA 的 turn_hdl，或者别的插件注册的 id。
		 *
		 * 这里只做**纯选择**，不读盘、不碰 react；host 把可选的摘要挂在 `entry.summaries[id]`，
		 * CA 的轮要旨仍在 `entry.turnHdl`。两条内置来源：
		 *   · prompt —— 用户提问的首句（host 的 outline.js 已截好），默认；
		 *   · hdl    —— CA-slim 的 turn_hdl；没有就退回 prompt。
		 * 其它 id 先查 `entry.summaries[id]`，查不到也退回 prompt。
		 */

		/** 默认来源：用户提问首句。 */
		const SUMMARY_SOURCE_DEFAULT = 'prompt'

		/** 内置来源：CA-slim 的轮要旨。 */
		const SUMMARY_SOURCE_HDL = 'hdl'

		/**
		 * 取这一轮要显示的摘要文字。
		 * @param entry - 轮次大纲
		 * @param source - 设置里的 summarySource；空值按默认
		 * @returns 单行摘要；没有提问时返回空串
		 */
		function turnSummaryOf(entry, source) {
			const item = entry === undefined || entry === null ? {} : entry
			const id = typeof source === 'string' && source.trim() !== '' ? source.trim() : SUMMARY_SOURCE_DEFAULT
			const custom = item.summaries && typeof item.summaries === 'object' ? item.summaries[id] : undefined
			if (typeof custom === 'string' && custom.trim() !== '') return custom.trim()
			if (id === SUMMARY_SOURCE_HDL) {
				const hdl = typeof item.turnHdl === 'string' ? item.turnHdl.trim() : ''
				if (hdl !== '') return hdl
			}
			return typeof item.prompt === 'string' ? item.prompt : ''
		}

		// ===== runtime.js ==============================================

		/**
		 * 浏览器运行时：宿主注入的 react。
		 *
		 * bundle 里 `require` 是 `__ModuleLoader__` 交给 factory 的那个参数（见 build.mjs）；
		 * 在 node 里跑离线测试时它根本不存在，于是这里全是 undefined。
		 *
		 * 所以约定是：**纯函数模块一律不 import 这个文件**，只有画界面的模块才碰 `h`。
		 * 哪天某个 `*.js` 突然要用 react 了，先想想它是不是该拆成"算"和"画"两半。
		 */

		// `typeof` 不会因为 require 不存在而抛 ReferenceError —— 整个文件能同时在浏览器和
		// node 里被加载，靠的就是这一行。
		const loaded = typeof require === 'function'

		const react = loaded ? require('react') : undefined

		const reactDom = loaded ? require('react-dom') : undefined

		const h = loaded ? react.createElement : undefined

		const portal = loaded ? reactDom.createPortal : undefined

		// ===== net.js ==================================================

		/**
		 * 和 host 半说话的唯一出口：七条路由的前缀、两个 fetch、一个 warn。
		 *
		 * 【为什么单独一份】以前三处各写一遍 `fetch(...).then(r => r.ok ? r.json() : reject)`，
		 * 三处的出错处理各不相同（一处吞掉、一处抛、一处 console.warn），加第四个路由时
		 * 还得挑一份抄。现在的约定只有一条：
		 *
		 *   **失败一律 throw**，要不要吞由调用方决定（画树的吞，上传图片的不吞）。
		 *
		 * host 那边的对应物是 `src/host/http.js`，两边的错误体格式都是 `{error: string}`。
		 */

		/** host 半七条路由的公共前缀。改路由只改这一行（host 的 `src/host/http.js` 里有同一个常量）。 */
		const API = '/plugins/dsh-session-forest'

		/**
		 * 统一的告警。前缀固定成 `[dsh-session-forest]`，好在一屏控制台里一眼捞出来是谁在叫。
		 * @param what - 人话，说清楚是哪件事没成
		 * @param error - 原始错误
		 */
		function warn(what, error) {
			console.warn(`[dsh-session-forest] ${what}`, error)
		}

		/**
		 * 把答复解出来；HTTP 不是 2xx 就抛。
		 *
		 * 错误信息优先取 body 里的 `error` 字段 —— host 半出错时回的就是 `{error: '…'}`，
		 * 直接把那句话摆给用户看，比 "400" 有用得多。
		 * @param response - fetch 的答复
		 * @returns 解析好的 body
		 */
		async function unwrap(response) {
			const body = await response.json().catch(() => undefined)
			if (!response.ok) throw new Error((body && body.error) || `HTTP ${response.status}`)
			return body
		}

		/**
		 * 走不走 `remote-web-ui` 的 `/remote` 通道。
		 *
		 * 【为什么需要这个】host 半的七条路由都在 spec 上声明了 `auth: 'required'`，
		 * 准入是宿主 webserver 做的（Host 围栏 + 来源检查 + token cookie），其中 Host 这道是
		 * **loopback-only** 的：Host 不是 127.0.0.1 / localhost 就拒绝。手机在局域网里开的页面，
		 * Host 是局域网 IP —— 直连必然被拒（403）。
		 *
		 * 宿主给这种情况留的路是 `remote-web-ui` 的 `/remote` 前缀：它做完配对校验，
		 * 再以 127.0.0.1 把请求重发进来，于是准入自然过。那是个**通用前缀转发**
		 * （`/remote/<任意路径>`），不限于它自己那几条路由，我们直接借用即可 ——
		 * 不碰它任何内部 API。
		 *
		 * ⚠️ 不能改成"一上来就走 /remote"：桌面端（127.0.0.1）压根没装 remote-web-ui 时
		 *    那个前缀是 404。所以是**先直连，被拒了才换路，换成了就记住**。
		 */
		const REMOTE_PREFIX = '/remote'

		/** 已经确认要走 /remote 了吗。一旦为真就不再试直连。 */
		let viaRemote = false

		/**
		 * 现在该用哪个前缀。
		 *
		 * 给**不走 fetch 的东西**用 —— CSS `url(...)` 里的节点图片就是（`shapes.js` 的 `iconUrl`）。
		 * 那类请求没有重试的机会，只能沿用 `send()` 已经试出来的结论。
		 * 时序上够用：图片是在 `/outlines` 回来之后才画的，那时 `viaRemote` 已经定了。
		 * @returns '' 或 '/remote'
		 */
		function apiPrefix() {
			return viaRemote ? REMOTE_PREFIX : ''
		}

		/**
		 * `remote-web-ui` 的免 cookie 设备凭据。
		 *
		 * 它自己的 fetch 补丁只给**被它改写过**的请求加这个头，而 `/plugins/...` 不在它的
		 * 改写名单里 —— 我们自己拼的 `/remote/...` 因此拿不到。cookie 那条路通常够用
		 * （同源请求自带），这里是补上无痕模式/跨标签页那种只有 sessionStorage 的情形。
		 * 取不到就算了，配对校验自会说话。
		 * @returns 设备 id，没有就是 undefined
		 */
		function deviceId() {
			try {
				return globalThis.sessionStorage?.getItem('dsh-remote-device') || undefined
			} catch {
				return undefined
			}
		}

		/**
		 * 发一次请求；直连被围栏拒掉就改走 `/remote` 再试一次。
		 *
		 * 只对 401 / 403 重试 —— 这两个码才是"宿主的准入说不行"：
		 *   · **401** = 没有 token cookie，或 cookie 过期（签名对不上）。桌面窗口进来时宿主会
		 *     用 `authenticatedUrl` 换一张，浏览器刷新后也可能过期 —— 换个入口重新签一次就好。
		 *   · **403** = 来源检查不过（跨站 / Origin 不同源），或 Host 不在 `trustedHosts` 里。
		 *     局域网页面直连撞到的就是这条：Host 是 192.168.x.x，不是 loopback。
		 * 404 / 500 是别的毛病，换条路一样错。**503 也不算**：那是宿主 `required` 路由没人给判决
		 * （准入服务自己坏了），/remote 过来的请求照样撞同一堵墙 —— 把它算进来只是多跑一个来回、
		 * 还把真正的错误换成 /remote 那份。这是放宽条件，别做。
		 * 重试只发生一次，成了就把 `viaRemote` 钉住，之后不再多跑一个来回。
		 * @param path - `API` 之后那一段
		 * @param init - fetch 的第二个参数
		 * @returns fetch 的答复
		 */
		async function send(path, init, options = {}) {
			const device = deviceId()
			const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 0
			const controller = timeoutMs > 0 && typeof AbortController !== 'undefined' ? new AbortController() : undefined
			const timer = controller === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs)
			const signal = controller === undefined
				? init && init.signal
				: init && init.signal !== undefined
					? AbortSignal.any([init.signal, controller.signal])
					: controller.signal
			const request = { ...init, ...(signal === undefined ? {} : { signal }) }
			const go = (prefix) =>
				fetch(`${prefix}${API}${path}`, {
					...request,
					credentials: 'same-origin',
					headers: {
						...(request && request.headers),
						...(prefix !== '' && device !== undefined ? { 'x-dsh-remote-device': device } : {}),
					},
				})
			try {
				if (viaRemote) return await go(REMOTE_PREFIX)
				const direct = await go('')
				// 只有宿主的准入会回 401 / 403。别的码（404 路由没挂、500 我写错了、
				// 503 宿主没人给判决）换条路也是同一堵墙，别把它们也算进来 —— 那叫放宽条件。
				if (direct.status !== 401 && direct.status !== 403) return direct
				const relayed = await go(REMOTE_PREFIX)
				if (relayed.ok) viaRemote = true
				// 换路也不行：把**直连**那份答复还回去。它的错误信息说的是真正的原因
				// （"没有登录凭据"），而 /remote 的 404 只会让人以为是路由写错了。
				return relayed.ok ? relayed : direct
			} catch (error) {
				if (controller !== undefined && controller.signal.aborted) throw new Error(`请求超时（${timeoutMs} 毫秒）`)
				throw error
			} finally {
				if (timer !== undefined) clearTimeout(timer)
			}
		}

		/**
		 * GET 一个 JSON。
		 * @param path - `API` 之后那一段，比如 `/outlines`
		 * @param params - 查询串，值会自己 encode
		 * @returns 解析好的 body
		 */
		async function getJson(path, params, options) {
			const query = new URLSearchParams(params || {}).toString()
			return unwrap(await send(`${path}${query === '' ? '' : `?${query}`}`, undefined, options))
		}

		/**
		 * POST 一个 JSON。
		 * @param path - `API` 之后那一段，比如 `/shape`
		 * @param body - 会被 JSON.stringify 的东西
		 * @returns 解析好的 body
		 */
		async function postJson(path, body, options) {
			return unwrap(
				await send(path, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body),
				}, options),
			)
		}

		// ===== theme.js ================================================

		/**
		 * 现在是亮色还是暗色。
		 *
		 * 宿主（dsh-client-ui-theme）把暗色标在 **`body[data-ds-dark-theme]`** 上，
		 * 一整套 `--dsw-alias-*` 变量跟着换。中性色我们直接引用那些变量，所以**不需要**
		 * 知道明暗；但**角色色**（普通/当前/压缩/空节点）要参与 `rgba()` 运算，
		 * CSS 变量算不了，只能自己按明暗挑一套真实色值 —— 这个文件就为这件事存在。
		 *
		 * ⚠️ 别改成 `matchMedia('(prefers-color-scheme: dark)')`：宿主的主题是**可以手动
		 *    指定**的（设置里选浅色/深色/跟随系统），跟系统偏好不一定一致。以 body 上那个
		 *    属性为准才是宿主说了算。
		 */

		/** 宿主标记暗色的那个属性。 */
		const DARK_ATTRIBUTE = 'data-ds-dark-theme'

		/**
		 * 此刻是不是暗色。
		 * @returns 是否暗色；在 node 里（离线测试）恒为 true，走默认那套
		 */
		function isDark() {
			if (typeof document === 'undefined' || document.body === null || document.body === undefined) return true
			if (typeof document.body.hasAttribute !== 'function') return true
			return document.body.hasAttribute(DARK_ATTRIBUTE)
		}

		/**
		 * 跟着宿主主题走。用户在设置里切明暗时**立刻**重画，不用刷新页面。
		 * @returns 是否暗色
		 */
		function useColorScheme() {
			const [dark, setDark] = react.useState(isDark)
			react.useEffect(() => {
				if (typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.body) return undefined
				const check = () => setDark((was) => (was === isDark() ? was : isDark()))
				const observer = new MutationObserver(check)
				observer.observe(document.body, { attributes: true, attributeFilter: [DARK_ATTRIBUTE] })
				check()
				return () => observer.disconnect()
			}, [])
			return dark
		}

		// ===== pointer.js ==============================================

		/**
		 * 这台设备**怎么指**：有没有悬停、点一下算什么、以及 WebKit 上那几条必须补的样式。
		 *
		 * 【为什么要有这个文件】整条导轨的交互原本只建立在 `mousemove` 上 ——
		 * 鼠标滑到点上出卡片，卡片上再按 ＋ / ☆ / ⇥。这套在 Windows + Chrome 和
		 * macOS + 触控板上都成立（触控板照样发 mousemove），但在 **iPad / iPhone
		 * 以及带触摸屏的 Windows 本**上完全不成立：手指没有"滑过"这个状态，
		 * 于是点一下节点＝直接跳走，卡片永远开不出来 —— 分支、收藏、改名、合并、
		 * 分离这五件事一件也够不着，插件退化成一张只能点的静态图。
		 *
		 * 【思路】不去猜"是不是 iOS"（UA 嗅探在 iPad 上本来就分不清），
		 * 而是问浏览器**这块屏能不能悬停**：`(hover: hover)`。
		 * 能悬停 → 原样走 hover intent，一个字节的行为都不变；
		 * 不能悬停 → 换成"点一下开卡片，再点一下才跳"（就是 iOS 自己对 :hover 的那套语义）。
		 *
		 * ⚠️ 别改成 `'ontouchstart' in window`：现在的 Chrome 桌面版也有这个属性，
		 *    而 Surface 这类设备是**两种指针都有**，需要跟着用户当下用哪只手实时切换 ——
		 *    matchMedia 会在切换时发 change 事件，这正是我们要的。
		 */

		/** 判据：这块屏的主指针能不能悬停。 */
		const HOVER_QUERY = '(hover: hover)'

		/**
		 * 此刻能不能悬停。
		 *
		 * 查不出来（老浏览器、node 里跑测试）一律当**能** —— 宁可退回原来那套鼠标交互，
		 * 也不要在桌面上误判成触摸，把"滑过出卡片"改成"要点两下"。
		 * @returns 能悬停返回 true
		 */
		function hasHover() {
			if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
			try {
				return window.matchMedia(HOVER_QUERY).matches
			} catch {
				return true
			}
		}

		/**
		 * 跟着设备走的"能不能悬停"。二合一本子上插拔键盘、iPad 接妙控板都会实时切换。
		 * @returns 能悬停返回 true
		 */
		function useHover() {
			const [able, setAble] = react.useState(hasHover)
			react.useEffect(() => {
				if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
				let media
				try {
					media = window.matchMedia(HOVER_QUERY)
				} catch {
					return undefined
				}
				const check = () => setAble((was) => (was === media.matches ? was : media.matches))
				check()
				// ⚠️ Safari 13 及更早只有 addListener，没有 addEventListener。
				//    直接调 addEventListener 会抛，整个 Rail 跟着白屏。
				if (typeof media.addEventListener === 'function') {
					media.addEventListener('change', check)
					return () => media.removeEventListener('change', check)
				}
				if (typeof media.addListener === 'function') {
					media.addListener(check)
					return () => media.removeListener(check)
				}
				return undefined
			}, [])
			return able
		}

		/**
		 * 触摸设备上，点一下某个节点该干嘛。
		 *
		 * 这是 `hoverNext` 的触摸版孪生：那边回答"鼠标压着谁的时候换不换卡片"，
		 * 这边回答"手指戳下去是开卡片还是真跳过去"。
		 *
		 * ⚠️ 必须是**两下**。一下就跳的话卡片没有任何机会出现（原来的毛病）；
		 *    而一下只开卡片、永远不跳，又会让"点节点＝滚到那一轮"这个最常用的动作
		 *    平白多一步。所以：第一下把卡片开在这个点上（顺便把 ＋ ☆ 送到手边），
		 *    第二下**戳同一个点**才跳 —— 和 iOS 自己处理 :hover 菜单的规矩一致，
		 *    不用教。
		 * @param hovered - 卡片现在停在哪个点；null = 卡片没开
		 * @param node - 手指戳的那个点
		 * @returns 'go' 真的跳过去 / 'open' 先把卡片开出来
		 */
		function tapNext(hovered, node) {
			return hovered === node && hovered !== null && hovered !== undefined ? 'go' : 'open'
		}

		/**
		 * 任何能点的东西都该带上这两条 —— **连带文字一起的面板也能用**。
		 *
		 * · `touchAction: 'manipulation'` —— 关掉双击缩放。**重点不是缩放**：
		 *   Safari 为了等"你是不是还要点第二下"，会把 click 压后约 300ms 才派发，
		 *   于是每个按钮手感都发黏。顺带它让卡片上的"双击展开"真的能用 ——
		 *   否则那两下被浏览器当成缩放手势吃掉，`dblclick` 根本不发。
		 * · `WebkitTapHighlightColor` —— iOS 默认给可点元素盖一层灰方块，
		 *   盖在 11px 的小圆点上就是糊的一坨。
		 */
		const NO_ZOOM = {
			touchAction: 'manipulation',
			WebkitTapHighlightColor: 'transparent',
		}

		/**
		 * 纯按钮／纯图形用这一套：`NO_ZOOM` 再加上"别让手指选中它"。
		 *
		 * ⚠️ **别往含 `<input>` 的容器上招呼**。iOS 上祖先的 `-webkit-user-select: none`
		 *    会连输入框里的文字一起变得选不中，改名框就没法放光标、没法全选重打了。
		 *    所以卡片外壳只用 `NO_ZOOM`，这一套只给按钮和节点本身。
		 *
		 * · `WebkitTouchCallout` —— 长按不再弹"拷贝 / 共享"那张系统菜单。
		 *   导轨上手指难免多停一会儿，弹一次就把卡片挤没了。
		 * · `WebkitUserSelect` —— Safari 16.4 之前不认不带前缀的 `userSelect`，
		 *   而 **React 的内联样式不会自动补前缀**。不补的话，手指在导轨上一划
		 *   就选中一片文字，还会弹出两个选择手柄。
		 */
		const TAPPABLE = Object.assign({
			WebkitTouchCallout: 'none',
			WebkitUserSelect: 'none',
			userSelect: 'none',
		}, NO_ZOOM)

		/**
		 * 鼠标此刻到底在不在导轨（含浮在旁边的详情卡）上面。
		 *
		 * 【为什么不能只信 mouseleave】卡片里点一下会改版式 —— 收藏图标那排消失、导轨变宽变窄、
		 * 卡片竖直居中所以变矮就等于内容在鼠标底下挪走。鼠标一动没动，浏览器照样派一个
		 * `mouseleave` 过来。只信它的话，点一下"取消收藏"卡片就自己收了（用户 报的）。
		 *
		 * 判法是**回到现场问一句**：这个坐标上最上面的那个元素，还是不是导轨的子孙。
		 * 用 DOM 包含关系而不是矩形：卡片浮在导轨框的左边、几何上在框外，但它是导轨的子孙。
		 *
		 * ⚠️ 还没收到过 mousemove（`at` 是 null）时返回 `false` —— 也就是"该关就关"。
		 *    反过来会让卡片在鼠标从没进过页面时永远关不掉。
		 * @param shell - 导轨最外层元素
		 * @param at - 最近一次鼠标位置 `{x, y}`，没有就是 null
		 * @param probe - `(x, y) => 那个位置最上面的元素`，缺省用 document.elementFromPoint
		 * @returns 鼠标还在导轨上吗
		 */
		function overRail(shell, at, probe) {
			if (shell === null || shell === undefined) return false
			if (at === null || at === undefined) return false
			const pick = typeof probe === 'function'
				? probe
				: typeof document !== 'undefined' && typeof document.elementFromPoint === 'function'
					? (x, y) => document.elementFromPoint(x, y)
					: undefined
			if (pick === undefined) return false
			const hit = pick(at.x, at.y)
			if (hit === null || hit === undefined) return false
			return typeof shell.contains === 'function' && shell.contains(hit)
		}

		// ===== labels.js ===============================================

		/**
		 * 节点上的用户标注：**改名**、**收藏**、收藏图标、收藏颜色。
		 *
		 * 落盘在宿主那边（`$DSH_HOME/plugins/dsh-session-forest/labels.json`，见 src/host/labels.js），
		 * 换浏览器、上手机都还在。这里的 localStorage 只是**缓存**：每次拉到 `/outlines`
		 * 就用宿主那份盖一遍（adoptLabels），写的时候本地先改、再把补丁 POST 给宿主。
		 * 宿主是空的而本地有货（老版本留下的）→ 把本地整份送上去一次（seedFromLocal）。
		 *
		 * 两者的键都是**节点 key**（`<sessionId>:<turn>`，树根是 `root:<树根会话 id>`，见 tree.js），
		 * 所以改名和收藏天然对齐到同一个点上。
		 */


		/**
		 * 老版本的树根 key：所有树共用一个裸 `root`，给一棵树的空节点起的名字会出现在每棵树上。
		 * 读的时候直接扔掉，**不迁移** —— 那条当初是给哪棵树起的已经无从得知；宿主 labels.json 里留着无害。
		 * @param key - 节点 key
		 * @returns 是不是该扔掉的老条目
		 */
		const isLegacyRoot = (key) => key === ROOT_KEY

		const LS_KEY = 'dsh-session-forest.labels'

		/** 把补丁送给宿主。失败只记一笔：本地缓存已经改了，界面照常。 */
		function push(patch) {
			postJson('/labels', patch).catch((error) => warn('标注没存到宿主，只留在了本浏览器', error))
		}

		const setItem = (key, value) => {
			try {
				localStorage.setItem(key, JSON.stringify(value))
			} catch {
				/* 存不下就算了 */
			}
		}

		/**
		 * 用宿主那份盖掉本地缓存。宿主没给（老版本 host）就什么都不做。
		 * @param doc - `/outlines` 里带来的 `labels`
		 */
		function adoptLabels(doc) {
			if (doc === null || typeof doc !== 'object' || doc.version !== 1) return
			if (seedFromLocal(doc)) return // 本地的更全，送上去，别用空的把它盖掉
			setItem(LS_KEY, doc.labels || {})
			setItem(FAVORITES_KEY, Array.isArray(doc.favorites) ? doc.favorites : [])
			setItem(FAVICONS_KEY, doc.favIcons || {})
			setItem(FAVCOLORS_KEY, doc.favColors || {})
			// 老宿主（没有 treeIcons 字段）不要拿空对象把本地树图标冲掉；等宿主升级后以宿主为准。
			if (doc.treeIcons !== undefined) setItem(TREEICONS_KEY, doc.treeIcons || {})
		}

		/**
		 * 宿主空、本地有 → 把本地整份送上去。只在这一种情况下做，做过一次就不再做。
		 * @param doc - 宿主那份
		 * @returns 是否送了
		 */
		function seedFromLocal(doc) {
			const hostEmpty = Object.keys(doc.labels || {}).length === 0 && (doc.favorites || []).length === 0
				&& Object.keys(doc.favIcons || {}).length === 0 && Object.keys(doc.favColors || {}).length === 0
				&& Object.keys(doc.treeIcons || {}).length === 0
			if (!hostEmpty) return false
			const labels = readLabels()
			const favorites = readFavorites()
			const favIcons = readFavIcons()
			const favColors = readFavColors()
			const treeIcons = readTreeIcons()
			if (Object.keys(labels).length === 0 && favorites.size === 0 && Object.keys(favIcons).length === 0 && Object.keys(favColors).length === 0 && Object.keys(treeIcons).length === 0) return false
			const patch = { labels, favorites: {}, favIcons, favColors, treeIcons }
			for (const key of favorites) patch.favorites[key] = true
			push(patch)
			return true
		}

		/** 收藏清单存哪。和改名分开存：改名是一张字典，收藏是一个集合，混在一起迟早要判类型。 */
		const FAVORITES_KEY = 'dsh-session-forest.favorites'

		/** Unicode 图标的最近记录。每种节点状态单独一份，互不串候选。 */
		const RECENT_CHARS_KEY = 'dsh-session-forest.chars'

		/** 某个形状字段的最近字符存储键。 */
		function recentCharsKey(field) {
			return typeof field === 'string' && field !== '' ? `${RECENT_CHARS_KEY}.${field}` : RECENT_CHARS_KEY
		}

		/** 最近记录最多留几个。用户定的下限是 15；再多设置卡会摊成好几行。 */
		const RECENT_CHARS_MAX = 15

		/**
		 * 算一条新的最近字符记录：新的在前、去重、最多 `max` 个。
		 *
		 * 纯函数，不碰 localStorage —— 淘汰规则可以在 node 里直接测。
		 * @param current - 现在的记录
		 * @param char - 刚输入的字符
		 * @param max - 最多留几个
		 * @returns 新数组
		 */
		function nextRecentChars(current, char, max = RECENT_CHARS_MAX) {
			const limit = Number.isFinite(max) && max > 0 ? Math.trunc(max) : RECENT_CHARS_MAX
			const text = typeof char === 'string' ? char.trim() : ''
			const list = Array.isArray(current) ? current : []
			if (text === '') return list.filter((item) => typeof item === 'string' && item !== '').slice(0, limit)
			const out = [text]
			for (const item of list) {
				if (out.length >= limit) break
				if (typeof item === 'string' && item !== '' && item !== text && !out.includes(item)) out.push(item)
			}
			return out
		}

		/**
		 * 读某个形状字段的最近字符记录。坏 JSON / 不是数组都退回空。
		 * @param field - 形状字段，如 `plainChar` / `treeRootChar`
		 * @returns {string[]}
		 */
		function readRecentChars(field) {
			try {
				const raw = JSON.parse(localStorage.getItem(recentCharsKey(field)) || '[]')
				if (!Array.isArray(raw)) return []
				return nextRecentChars(raw, '')
			} catch {
				return []
			}
		}

		/**
		 * 记一个字符到某个形状字段自己的候选表，并写回 localStorage。
		 * @param field - 形状字段
		 * @param char - 刚输入的字符
		 * @returns 新的记录
		 */
		function rememberChar(field, char) {
			const next = nextRecentChars(readRecentChars(field), char)
			setItem(recentCharsKey(field), next)
			return next
		}

		/** @returns {Record<string,string>} */
		function readLabels() {
			try {
				const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}
				if (typeof raw !== 'object' || Array.isArray(raw)) return {}
				const out = {}
				for (const [key, value] of Object.entries(raw)) if (!isLegacyRoot(key)) out[key] = value
				return out
			} catch {
				return {}
			}
		}

		/**
		 * @param key - `<sessionId>:<turn>` 或 `root:<树根会话 id>`
		 * @param value - 名字；空串 = 删除，回到默认
		 */
		function writeLabel(key, value) {
			const all = readLabels()
			if (value) all[key] = value
			else delete all[key]
			setItem(LS_KEY, all)
			push({ labels: { [key]: value || '' } })
		}

		// ===== 收藏 =====
		//
		// 存盘格式是个**字符串数组**（不是 `{key: true}`）：它本来就是个集合，
		// 存成字典的话早晚有人写出 `favorites[key] === false` 这种"取消收藏"的假动作，
		// 于是清单里躺满了取消过的键。数组里没有就是没有。

		/**
		 * 收藏清单。
		 * @returns 节点 key 的集合
		 */
		function readFavorites() {
			try {
				const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]')
				return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === 'string' && item.length > 0 && !isLegacyRoot(item)) : [])
			} catch {
				return new Set()
			}
		}

		/**
		 * 加一个 / 去一个之后的清单。**纯函数**，不碰 localStorage ——
		 * 存盘那一下没法在 node 里测，集合算术可以。
		 * @param current - 现在的集合
		 * @param key - 节点 key
		 * @param on - true 收藏、false 取消
		 * @returns 新集合（不改原来那个）
		 */
		function nextFavorites(current, key, on) {
			const next = new Set(current || [])
			if (typeof key !== 'string' || key.length === 0) return next
			if (on) next.add(key)
			else next.delete(key)
			return next
		}

		/**
		 * 收藏 / 取消收藏并存盘。
		 * @param key - 节点 key
		 * @param on - true 收藏、false 取消
		 * @returns 新集合
		 */
		function writeFavorite(key, on) {
			const next = nextFavorites(readFavorites(), key, on)
			setItem(FAVORITES_KEY, [...next])
			push({ favorites: { [key]: on === true } })
			return next
		}

		// ===== 收藏用哪个图标 =====
		//
		// 和收藏清单**分开存**，理由和当初把收藏从 labels 里拆出来一样：
		// 清单是个集合，图标是张字典，混在一起迟早要判类型。
		// 而且取消收藏时**故意不删图标** —— 取消再收藏回来，还是上次那个图标，
		// 不用重挑一遍。一个字符串的代价，换掉一次"我刚才选的呢"。

		/** 收藏图标存哪。值是形状值：预设 id / `char:<字>` / `img:<id>`。 */
		const FAVICONS_KEY = 'dsh-session-forest.favicons'

		/**
		 * 每个收藏点自己挑的图标。
		 * @returns {Record<string,string>} 节点 key → 形状值；没挑过的不在里面
		 */
		function readFavIcons() {
			try {
				const raw = JSON.parse(localStorage.getItem(FAVICONS_KEY) || '{}')
				if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
				const out = {}
				for (const [key, value] of Object.entries(raw)) {
					if (typeof value === 'string' && value.length > 0 && !isLegacyRoot(key)) out[key] = value
				}
				return out
			} catch {
				return {}
			}
		}

		/**
		 * 挑一个 / 恢复默认之后的字典。**纯函数**，不碰 localStorage。
		 * @param current - 现在的字典
		 * @param key - 节点 key
		 * @param value - 形状值；空串 / `star` = 恢复默认，直接把这一条删掉
		 * @returns 新字典（不改原来那个）
		 */
		function nextFavIcons(current, key, value) {
			const next = Object.assign({}, current || {})
			if (typeof key !== 'string' || key.length === 0) return next
			const want = typeof value === 'string' ? value.trim() : ''
			// ⚠️ 恢复默认是**删掉这一条**，不是存一个 'star'。存进去的话，哪天默认记号
			//    换了样子，所有"没改过"的点会被这条陈年记录钉在旧样子上。
			if (want === '') delete next[key]
			else next[key] = want
			return next
		}

		/**
		 * 挑图标并存盘。
		 * @param key - 节点 key
		 * @param value - 形状值；空串 = 恢复默认
		 * @returns 新字典
		 */
		function writeFavIcon(key, value) {
			const next = nextFavIcons(readFavIcons(), key, value)
			setItem(FAVICONS_KEY, next)
			push({ favIcons: { [key]: typeof value === 'string' ? value : '' } })
			return next
		}

		// ===== 收藏用什么颜色 =====
		//
		// ⚠️ 这条推翻了原来"收藏恒为那个黄"的硬规矩。当初的理由是"颜色一旦可配，
		//    '哪个是收藏'这件一眼能扫出来的事就失效了"，现在仍然成立 —— 所以
		//    **默认还是那个黄**，这里存的只是用户显式改过的那几个。没改过的不在字典里。
		//
		// 和图标分开存，理由和图标当初从收藏清单里拆出来一样：一张字典存一件事。
		// 取消收藏同样**不删颜色**，收藏回来还是上次那个。

		/** 收藏颜色存哪。值是 `#rrggbb`。 */
		const FAVCOLORS_KEY = 'dsh-session-forest.favcolors'

		/** 认不认这个颜色。只收六位十六进制 —— 它要直接进 CSS，认宽了等于开个注入口子。 */
		function isColor(value) {
			return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
		}

		/**
		 * 每个收藏点自己挑的颜色。
		 * @returns {Record<string,string>} 节点 key → `#rrggbb`；没改过的不在里面
		 */
		function readFavColors() {
			try {
				const raw = JSON.parse(localStorage.getItem(FAVCOLORS_KEY) || '{}')
				if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
				const out = {}
				for (const [key, value] of Object.entries(raw)) {
					if (isColor(value) && !isLegacyRoot(key)) out[key] = value.toLowerCase()
				}
				return out
			} catch {
				return {}
			}
		}

		/**
		 * 改一个 / 恢复默认之后的字典。**纯函数**，不碰 localStorage。
		 * @param current - 现在的字典
		 * @param key - 节点 key
		 * @param value - `#rrggbb`；空串 / 认不得的值 = 恢复默认，把这一条删掉
		 * @returns 新字典（不改原来那个）
		 */
		function nextFavColors(current, key, value) {
			const next = Object.assign({}, current || {})
			if (typeof key !== 'string' || key.length === 0) return next
			// ⚠️ 恢复默认是**删掉这一条**，不是存一个黄色。存进去的话，哪天默认色换了，
			//    所有"没改过"的点会被这条陈年记录钉在旧颜色上（和 nextFavIcons 同一条）。
			if (!isColor(value)) delete next[key]
			else next[key] = value.toLowerCase()
			return next
		}

		/**
		 * 挑颜色并存盘。
		 * @param key - 节点 key
		 * @param value - `#rrggbb`；空串 = 恢复默认
		 * @returns 新字典
		 */
		function writeFavColor(key, value) {
			const next = nextFavColors(readFavColors(), key, value)
			setItem(FAVCOLORS_KEY, next)
			push({ favColors: { [key]: typeof value === 'string' ? value : '' } })
			return next
		}

		// ===== 树级标注 =====
		//
		// 树图标和收藏图标是两件事：取消标记后树图标还要在。键是树归属键
		//（见 tree.js 的 treeKeyOf），不是节点 key；但值、候选、上传都复用节点那一套。

		/** 树图标存哪。值是形状值：预设 id / `char:<字>` / `img:<id>`。 */
		const TREEICONS_KEY = 'dsh-session-forest.treeicons'

		/**
		 * 每棵树自己挑的图标。
		 * @returns {Record<string,string>} 树归属键 → 形状值；没挑过的不在里面
		 */
		function readTreeIcons() {
			try {
				const raw = JSON.parse(localStorage.getItem(TREEICONS_KEY) || '{}')
				if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
				const out = {}
				for (const [key, value] of Object.entries(raw)) {
					if (typeof value === 'string' && value.length > 0 && !isLegacyRoot(key)) out[key] = value
				}
				return out
			} catch {
				return {}
			}
		}

		/**
		 * 挑一个 / 恢复默认之后的树图标字典。纯函数。
		 * @param current - 现在的字典
		 * @param key - 树归属键
		 * @param value - 形状值；空串 = 恢复默认
		 * @returns 新字典
		 */
		function nextTreeIcons(current, key, value) {
			return nextFavIcons(current, key, value)
		}

		/**
		 * 挑树图标并存盘。
		 * @param key - 树归属键
		 * @param value - 形状值；空串 = 恢复默认
		 * @returns 新字典
		 */
		function writeTreeIcon(key, value) {
			const next = nextTreeIcons(readTreeIcons(), key, value)
			setItem(TREEICONS_KEY, next)
			push({ treeIcons: { [key]: typeof value === 'string' ? value : '' } })
			return next
		}

		/** 最近打开的树。只存本地：它是显示顺序，不是用户资产。 */
		const TREE_RECENTS_KEY = 'dsh-session-forest.tree-recents'

		/** 最近树最多留几条；森林条最多显示 5 个。 */
		const TREE_RECENTS_MAX = 8

		/**
		 * 算一条新的最近树列表：新的在前、去重、最多 max 个。纯函数。
		 * @param current - 现在的列表
		 * @param key - 刚打开的树归属键
		 * @param max - 最多留几个
		 * @returns 新数组
		 */
		function nextRecentTrees(current, key, max = TREE_RECENTS_MAX) {
			const limit = Number.isFinite(max) && max > 0 ? Math.trunc(max) : TREE_RECENTS_MAX
			const list = Array.isArray(current) ? current : []
			const text = typeof key === 'string' ? key.trim() : ''
			if (text === '') return list.filter((item) => typeof item === 'string' && item !== '').slice(0, limit)
			const out = [text]
			for (const item of list) {
				if (out.length >= limit) break
				if (typeof item === 'string' && item !== '' && item !== text && !out.includes(item)) out.push(item)
			}
			return out
		}

		/**
		 * 读最近树列表。坏 JSON / 不是数组都退回空。
		 * @returns {string[]}
		 */
		function readRecentTrees() {
			try {
				const raw = JSON.parse(localStorage.getItem(TREE_RECENTS_KEY) || '[]')
				return nextRecentTrees(raw, '')
			} catch {
				return []
			}
		}

		/**
		 * 记一棵树刚被打开。
		 * @param key - 树归属键
		 * @returns 新列表
		 */
		function writeRecentTree(key) {
			const next = nextRecentTrees(readRecentTrees(), key)
			try {
				localStorage.setItem(TREE_RECENTS_KEY, JSON.stringify(next))
			} catch {
				/* 存不下就算了 */
			}
			return next
		}

		/** 最近访问工作区（cwd）的 localStorage 键；设置卡补全最近工作区时读它。 */
		const WORKSPACE_RECENTS_KEY = 'dsh-session-forest.workspace-recents'

		/**
		 * 算一条新的最近工作区列表：新的在前、去重、最多 max 个。纯函数。
		 * @param current - 现在的列表
		 * @param cwd - 刚访问的工作区
		 * @param max - 最多留几个
		 * @returns 新数组
		 */
		function nextRecentWorkspaces(current, cwd, max = WORKSPACE_RECENT_MAX) {
			const limit = Number.isFinite(max) && max > 0 ? Math.trunc(max) : WORKSPACE_RECENT_MAX
			const list = Array.isArray(current) ? current : []
			const text = typeof cwd === 'string' ? cwd.trim() : ''
			if (text === '') return list.filter((item) => typeof item === 'string' && item !== '').slice(0, limit)
			const out = [text]
			for (const item of list) {
				if (out.length >= limit) break
				if (typeof item === 'string' && item !== '' && item !== text && !out.includes(item)) out.push(item)
			}
			return out
		}

		/**
		 * 读最近工作区列表。坏 JSON / 不是数组都退回空。
		 * @returns {string[]}
		 */
		function readRecentWorkspaces() {
			try {
				const raw = JSON.parse(localStorage.getItem(WORKSPACE_RECENTS_KEY) || '[]')
				return nextRecentWorkspaces(raw, '')
			} catch {
				return []
			}
		}

		/**
		 * 记一个工作区刚被访问。
		 * @param cwd - 工作目录
		 * @returns 新列表
		 */
		function writeRecentWorkspace(cwd) {
			const current = readRecentWorkspaces()
			const next = nextRecentWorkspaces(current, cwd)
			if (next.join('\u0000') === current.join('\u0000')) return next
			try {
				localStorage.setItem(WORKSPACE_RECENTS_KEY, JSON.stringify(next))
			} catch {
				/* 存不下就算了 */
			}
			return next
		}

		/** 每棵树最后一次打开的是哪条会话。切树时优先回到它。 */
		const TREE_SESSIONS_KEY = 'dsh-session-forest.tree-sessions'

		/**
		 * 读“树 → 上次打开的会话”表。
		 * @returns {Record<string,string>}
		 */
		function readTreeSessions() {
			try {
				const raw = JSON.parse(localStorage.getItem(TREE_SESSIONS_KEY) || '{}')
				if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
				const out = {}
				for (const [key, value] of Object.entries(raw)) {
					if (typeof value === 'string' && value.length > 0) out[key] = value
				}
				return out
			} catch {
				return {}
			}
		}

		/**
		 * 记下某棵树最后打开的会话。
		 * @param treeKey - 树归属键
		 * @param sessionId - 会话编号
		 */
		function writeTreeSession(treeKey, sessionId) {
			if (typeof treeKey !== 'string' || treeKey === '' || typeof sessionId !== 'string' || sessionId === '') return
			try {
				const all = readTreeSessions()
				all[treeKey] = sessionId
				localStorage.setItem(TREE_SESSIONS_KEY, JSON.stringify(all))
			} catch {
				/* 存不下就算了 */
			}
		}

		/**
		 * 从旧插件名复制 localStorage 缓存。旧插件可能还装着，只复制、不删除。
		 * 在模块加载时做一次；localStorage 不在（Node 测试）就跳过。
		 */
		const LEGACY_KEYS = {
			'dsh-session-forest.labels': 'dsh-chat-tree.labels',
			'dsh-session-forest.favorites': 'dsh-chat-tree.favorites',
			'dsh-session-forest.favicons': 'dsh-chat-tree.favicons',
			'dsh-session-forest.favcolors': 'dsh-chat-tree.favcolors',
		}

		try {
			if (typeof localStorage !== 'undefined') {
				for (const [next, old] of Object.entries(LEGACY_KEYS)) {
					if (localStorage.getItem(next) === null) {
						const value = localStorage.getItem(old)
						if (value !== null) localStorage.setItem(next, value)
					}
				}
			}
		} catch {
			/* 浏览器禁了 localStorage 就按没有处理 */
		}

		// ===== tree.js =================================================

		/**
		 * 一棵树由哪些会话组成 —— 过滤、归组、以及节点上能做什么。
		 *
		 * 这里全是**纯函数**，不碰 react、不碰 fetch，离线测试直接 import 就能跑。
		 * 数据流：host 的 /outlines → visibleTree（扣归档）→ conversationOf（只留当前那棵树）
		 * → 交给 graph.js 摊成节点。
		 */

		// ===== 节点 key：全插件唯一的"一个节点"的写法 =====
		//
		// 一个节点 = (会话, 该会话自己的第几轮)，写成 `<sessionId>:<turn>`；树根那个空节点
		// 没有轮次，写成 `root:<树根会话 id>`。localStorage 的改名表、shape.json 的 detached 清单、
		// buildGraph 的 nodeOf 索引用的都是它，所以**只准从这几个函数里出**，
		// 别再有别处手拼 `${id}:${turn}`。
		//
		// ⚠️ 树根 key 曾经是常量 `root`，所有树共用 —— 给一棵树的空节点改名 / 收藏，
		//    别的树的空节点全跟着变（用户 2026-10-04 报的）。现在按树区分，`ROOT_KEY` 只剩前缀的用处。

		/** 树根 key 的前缀。**不是**任何一个节点的 key —— 判"是不是树根"用 `isRootKey`。 */
		const ROOT_KEY = 'root'

		/**
		 * 某棵树的树根空节点 key。
		 * @param sessionId - 这棵树的树根会话 id（合并过的树用被并进去那棵的，即 `treeOf` 给的编号）
		 * @returns `root:<sessionId>`
		 */
		function rootKeyOf(sessionId) {
			return `${ROOT_KEY}:${sessionId}`
		}

		/**
		 * 是不是树根空节点的 key。
		 * @param key - 节点 key
		 * @returns 是 `rootKeyOf` 造出来的就 true；老数据里的裸 `root` 也算（读标注时靠它扔掉）
		 */
		function isRootKey(key) {
			return typeof key === 'string' && (key === ROOT_KEY || key.startsWith(`${ROOT_KEY}:`))
		}

		/**
		 * 一棵显示树的树归属键。
		 *
		 * 树级改名 / 图标 / 标记 / 最近都按它存。它**不是会话编号**：没剪开的树就是
		 * 现有的 `root:<树根会话 id>`；剪开的树是 `root:<剪点会话 id>:<轮次>`。
		 * 两者不会撞，旧的老根标注（未剪开的树）也原样可读。
		 *
		 * 将来的方向是独立的结构编号；这个函数就是唯一允许把“归属节点”翻译成
		 * 存储 key 的地方，换编号时只改这里。
		 * @param ownerKey - 图里的归属节点 key：树根 key 或剪点节点 key
		 * @returns 树归属键；空值原样返回
		 */
		function treeKeyOf(ownerKey) {
			if (typeof ownerKey !== 'string' || ownerKey === '') return ownerKey
			return isRootKey(ownerKey) ? ownerKey : rootKeyOf(ownerKey)
		}

		// ===== 会话列表：两代宿主的差异在这儿抹平 =====
		//
		// `ctx.sessions.list` 的快照 `{ids, byId}` 两代都有，差的是两件事：
		//   · 当前会话：0.1.5 直接给 `current`；0.2 没有这个字段，改成列表项上的
		//     `retainedBy.mainView > 0`（宿主自己的 ui-session 也是这么判的）。
		//   · 跑完未读：0.1.5 在列表项的 `completed`；0.2 挪到 `uiSession.sessionStatus`
		//     那张 `Map<id, {running, completionUnread}>` 里。
		// 下面两个函数把这些揉回 0.1.5 的形状，别处（rail / sidebar / graph）一律按老形状读。

		/**
		 * 当前会话 id。
		 * @param listState - `ctx.sessions.list` 的快照
		 * @returns 会话 id；没有当前会话就 undefined
		 */
		function currentOf(listState) {
			if (!listState) return undefined
			if (typeof listState.current === 'string') return listState.current
			const byId = listState.byId || {}
			for (const id of listState.ids || []) {
				const kept = byId[id] && byId[id].retainedBy
				if (kept && typeof kept === 'object' && kept.mainView > 0) return id
			}
			return undefined
		}

		/**
		 * 当前会话 id：宿主直接给了主视图选择（0.2 的 `uiWorkspace.selection` / 0.3 的同一服务）就用它，
		 * 没有这个服务（0.1.5）才从列表推断。
		 *
		 * 为什么不总看列表：0.3 里选中一个还没进列表投影（或投影暂时缺那一项）的会话时，
		 * `selection.sessionId` 已经是它，而 `byId` 里找不到；只认列表会让整条导轨静默消失。
		 * 反过来，服务在但选择为空时就是真的没有当前会话，不许退回列表里的旧选择。
		 * @param selection - `uiWorkspace.selection` 快照；0.1.5 上是 undefined
		 * @param listState - `ctx.sessions.list` 的快照
		 * @returns 会话 id；没有当前会话就 undefined
		 */
		function currentFromSelection(selection, listState) {
			if (selection === undefined || selection === null) return currentOf(listState)
			return typeof selection.sessionId === 'string' && selection.sessionId !== '' ? selection.sessionId : undefined
		}

		/**
		 * 把 0.2 的状态表并进列表项：有表就按表填 `running` / `completed`，没有原样返回。
		 * @param listState - `ctx.sessions.list` 的快照
		 * @param statuses - `uiSession.sessionStatus` 的快照（Map），0.1.5 上是 undefined
		 * @returns 同形状的快照；没有状态表时**就是传进来的那个对象**（引用不变，别处的 memo 才不会白刷）
		 */
		function withStatus(listState, statuses) {
			if (!listState || !statuses || typeof statuses.get !== 'function' || statuses.size === 0) return listState
			const byId = Object.assign({}, listState.byId || {})
			let changed = false
			for (const [id, status] of statuses) {
				const item = byId[id]
				if (item === undefined || !status) continue
				// 宿主自己的写法是 `status.running ?? item.running`：状态表还没见过这条会话时不盖列表项
				const running = status.running === undefined ? item.running === true : status.running === true
				const completed = status.completionUnread === true
				if (item.running === running && (item.completed === true) === completed) continue
				byId[id] = Object.assign({}, item, { running }, completed ? { completed: true } : {})
				if (!completed) delete byId[id].completed
				changed = true
			}
			return changed ? Object.assign({}, listState, { byId }) : listState
		}

		/**
		 * 拼一个节点 key。
		 * @param sessionId - 会话 id
		 * @param turn - 会话内的轮次号
		 * @returns `<sessionId>:<turn>`
		 */
		function keyOf(sessionId, turn) {
			return `${sessionId}:${turn}`
		}

		// ===== 形状补丁：改树形只有这几种动作 =====
		//
		// host 的 `/shape` 收的是 `{session, group?, detach?, adopt?}`，其中 `session` 这个字段
		// **在不同动作里含义不同**（合并 / 认领时是会话 id，剪边时是节点 key）—— host 半刻意
		// 不解析它，好让 key 的格式将来能改。代价是调用方手拼补丁时很容易拼错，
		// 所以补丁一律由下面这张表造，Rail 里不许再出现字面量补丁。

		/** 改树形的几种动作。每一个都返回一个能直接喂给 `api.reshape` 的补丁。 */
		const shapeOps = {
			/**
			 * 把一棵树整个并进另一棵。
			 * @param treeRoot - 被合并那棵树的**树根会话 id**
			 * @param into - 目标树的编号
			 */
			merge: (treeRoot, into) => ({ session: treeRoot, group: into }),
			/**
			 * 把合进来的那棵树拆回独立的一棵。
			 * @param treeRoot - 它的树根会话 id
			 */
			unmerge: (treeRoot) => ({ session: treeRoot, group: '' }),
			/**
			 * 剪断一个节点和它父亲的连接，自成一棵树。
			 * @param nodeKey - 剪点的节点 key（必须是 `cutPointOf` 算出来的那个）
			 */
			cut: (nodeKey) => ({ session: nodeKey, detach: true }),
			/**
			 * 把剪出去的支线接回来。
			 * @param nodeKey - 剪缝所在的节点 key
			 */
			heal: (nodeKey) => ({ session: nodeKey, detach: false }),
			/**
			 * 让一条**新会话**归到某棵拆出去的树。
			 *
			 * 拆出去的树里，根到剪点父亲那段前缀是**照抄**的 —— 那几个节点仍然属于旧会话。
			 * 在前缀上按 ＋ 开出来的分支，父亲是旧会话、岔路点在前缀段，按血缘算自然落回旧树
			 * （youli42 报的 issue #4）。所以新会话一出生就要登记"我归剪点那棵"。
			 * @param sessionId - 新会话 id
			 * @param cutKey - 那棵树的剪点节点 key（`buildGraph` 返回的 `owner`）
			 */
			adopt: (sessionId, cutKey) => ({ session: sessionId, adopt: cutKey }),
			/**
			 * 撤销认领：这条会话回到按血缘算的那棵树。
			 * @param sessionId - 会话 id
			 */
			disown: (sessionId) => ({ session: sessionId, adopt: '' }),
		}

		/**
		 * 按可见集过滤，并把"父亲被归档"的孤儿重接到最近的可见祖先。
		 *
		 * 小例子：A ← B ← C，B 被归档 → 剩 {A, C}，C 沿原链上溯到 A → 重接成 A ← C。
		 * 树仍是一棵，而不是裂成两棵。
		 * @param all - host 返回的全部分支（含已归档）
		 * @param visible - 可见 sessionId 集合
		 */
		function visibleTree(all, visible) {
			const byId = indexOf(all)
			return all
				.filter((item) => visible.has(item.id))
				.map((item) => {
					let parent = item.parentId
					const guard = new Set()
					while (parent !== undefined && !visible.has(parent) && byId.has(parent) && !guard.has(parent)) {
						guard.add(parent)
						parent = byId.get(parent).parentId
					}
					return Object.assign({}, item, { parentId: parent !== undefined && visible.has(parent) ? parent : undefined })
				})
		}

		/**
		 * 某条会话所在那棵树的编号。
		 *
		 * 先顺着 parentId 爬到树根（被"分离"的会话在 visibleTree 里已经断了父链，
		 * 自然就是自己的根），再看这个根有没有被登记进别人的组。
		 * @param byId - id → 会话
		 * @param groupOf - 登记表 `{sessionId: groupId}`
		 * @param id - 会话 id
		 * @returns 树编号；查不到返回 undefined
		 */
		function treeOf(byId, groupOf, id) {
			let root
			const seen = new Set()
			for (let node = byId.get(id); node !== undefined && !seen.has(node.id); node = byId.get(node.parentId)) {
				seen.add(node.id)
				root = node
			}
			if (root === undefined) return undefined
			return (groupOf && groupOf[root.id]) || root.id
		}

		/**
		 * 把会话列表变成 `treeOf` 要的那张索引表。
		 *
		 * 单独抽出来是因为它在四个地方各建了一遍，其中两处还是直接写在渲染里的
		 * `new Map(all.map((item) => [item.id, item]))` —— 一眼看不出那是张什么表。
		 * @param sessions - 会话列表
		 * @returns id → 会话
		 */
		function indexOf(sessions) {
			return new Map((sessions || []).map((item) => [item.id, item]))
		}

		/**
		 * `treeOf` 的顺手版：直接给会话列表，不用自己建索引。
		 * 一次只问一个会话时用它；要连问很多个就自己 `indexOf` 一次再反复调 `treeOf`。
		 * @param sessions - 会话列表
		 * @param groupOf - 登记表
		 * @param id - 会话 id
		 * @returns 树编号
		 */
		function treeOfSession(sessions, groupOf, id) {
			return treeOf(indexOf(sessions), groupOf, id)
		}

		/**
		 * 本 cwd 下**别的**对话，供「合并」挑。
		 *
		 * 合并是整棵树对整棵树的，所以这里按树归并，一棵树只出现一次。
		 * 合并结果不需要指定"接到哪个节点"：两棵树的节点互不相同，合完就是
		 * 各自的链并排挂在同一个空根下 —— 谁合进谁，结果都是确定的。
		 * @param sessions - 本 cwd 下全部可见分支（已过 visibleTree）
		 * @param currentId - 当前会话
		 * @param groupOf - 登记表
		 * @returns `[{tree, root, title, turns, joined, blocked}]`，按创建时间排
		 */
		function mergeTargets(sessions, currentId, groupOf) {
			const byId = indexOf(sessions)
			const mine = treeOf(byId, groupOf, currentId)
			const own = (item) => (item.turns || []).filter((entry) => !entry.inherited).length
			const trees = new Map()
			// 一棵树只要有**任何一条分支**在跑就不能合并。整棵树是一起并过来的，
			// 只看被点中那条分支的话，"跑着的那条"照样会被顺手带进来。
			const running = new Set()
			for (const item of sessions) {
				const tree = treeOf(byId, groupOf, item.id)
				if (tree === undefined) continue
				if (item.running === true) running.add(tree)
			}
			for (const item of sessions) {
				const tree = treeOf(byId, groupOf, item.id)
				if (tree === undefined || tree === mine) continue
				const seat = trees.get(tree)
				if (seat === undefined) trees.set(tree, { tree, root: item.id, title: item.title, turns: own(item), at: item.createdAt || 0 })
				else {
					seat.turns += own(item)
					if ((item.createdAt || 0) < seat.at) Object.assign(seat, { root: item.id, title: item.title, at: item.createdAt || 0 })
				}
			}
			// 已经合进来的那些：登记表里指着我这棵树的，拆得回去
			const joined = []
			for (const [key, value] of Object.entries(groupOf || {})) {
				if (value !== mine || !byId.has(key)) continue
				const item = byId.get(key)
				joined.push({ tree: key, root: key, title: item.title, turns: own(item), at: item.createdAt || 0, joined: true })
			}
			const mineBusy = running.has(mine)
			return [...joined, ...trees.values()]
				.map((one) => Object.assign(one, { blocked: blockedWhy(mineBusy, running.has(one.tree)) }))
				.sort((left, right) => left.at - right.at)
		}

		/**
		 * 不能合并的话，原因是什么人话。
		 *
		 * 现在只有一种：有一头还在跑。**合并本身不危险**（只写 shape.json，不碰对话），
		 * 但正在跑的那棵树形状算不准 —— 它的撤回记录这会儿读不了（见 src/host/rewind.js），
		 * 刚合进来就画错更难解释。等跑完再合，一切都是确定的。
		 * @param mineBusy - 当前这棵树在跑
		 * @param theirsBusy - 对方那棵树在跑
		 * @returns 原因；能合并就是空串
		 */
		function blockedWhy(mineBusy, theirsBusy) {
			if (theirsBusy && mineBusy) return '两边都还在运行，跑完再合'
			if (theirsBusy) return '这条对话还在运行，跑完再合'
			if (mineBusy) return '当前对话还在运行，跑完再合'
			return ''
		}

		/**
		 * 当前该画出来的那棵树。
		 *
		 * 同一棵树 = 树根相同，**或者**树根被显式登记进了同一组。
		 *
		 * ⚠️ 别改成"整个 cwd 全要"。那样 a/b/c 三条互不相干的对话会挤在一个空节点下面，
		 *    实测 16 条对话把导轨撑到 326px。分组必须是**主动登记**的：
		 *    只有在空节点上按 ＋ 开出来的新对话才登记进当前这棵树（见 onFork）。
		 * @param sessions - 本 cwd 下全部可见分支（已过 visibleTree）
		 * @param currentId - 当前会话
		 * @param groupOf - 登记表
		 * @returns 这棵树里的分支
		 */
		function conversationOf(sessions, currentId, groupOf) {
			const byId = indexOf(sessions)
			const mine = treeOf(byId, groupOf, currentId)
			if (mine === undefined) return []
			return sessions.filter((item) => treeOf(byId, groupOf, item.id) === mine)
		}

		/**
		 * 某个会话属于哪个工作区。
		 *
		 * 侧栏的分组按 `workspace.sessionIds` 这张显式成员表算，不是按 cwd。
		 * @param state - `ctx.workspaces` 的快照 `{items, archivedSessionIds}`
		 * @param sessionId - 会话 id
		 * @returns workspaceId，查不到就 undefined
		 */
		function workspaceOf(state, sessionId) {
			const hit = ((state && state.items) || []).find((item) => (item.sessionIds || []).includes(sessionId))
			return hit === undefined ? undefined : hit.workspaceId
		}

		/**
		 * 某个会话所属工作区的目录路径。
		 *
		 * 列表项偶尔还缺当前会话（见 `currentFromSelection`），但 `workspaces` 快照的成员表已经认得它；
		 * 这时用这里拿 cwd 去拉 `/outlines`，导轨不会因为列表滞后而空着。
		 * @param state - `ctx.workspaces` 的快照 `{items}`
		 * @param sessionId - 会话 id
		 * @returns 工作区路径；查不到或不是字符串就 undefined
		 */
		function workspacePathOf(state, sessionId) {
			const hit = ((state && state.items) || []).find((item) => (item.sessionIds || []).includes(sessionId))
			return hit !== undefined && typeof hit.path === 'string' && hit.path !== '' ? hit.path : undefined
		}

		/**
		 * 在某个节点上点"分离"，实际该剪在哪。
		 *
		 * **不是剪在你点的那个节点上。** 一路往上走，只要父亲只有这一个孩子就继续往上，
		 * 直到撞见一个有多个孩子的父亲 —— 剪点就是它底下的那个节点。
		 *
		 * 小例子：1 → 2 → {3 → 5, 4 → 6}，在 6 上点分离。
		 *   6 的父亲 4 只有一个孩子 → 上移；4 的父亲 2 有两个孩子 → 停，剪点是 **4**。
		 *   新树 = 1-2-4-6，旧树 = 1-2-3-5。
		 * ⚠️ 剪在 6 上的话，4 会留在旧树里，两棵树看起来"没同步"（踩过）。
		 * @param node - 被点的节点
		 * @returns 该剪的节点；一路到根都没岔路就 undefined（这时也不该给按钮）
		 */
		function cutPointOf(node) {
			let at = node
			while (at.parent !== undefined && at.parent.children.length === 1) at = at.parent
			return at.parent === undefined ? undefined : at
		}

		/**
		 * 把存盘的 `detached` 翻成一组**节点 key**。
		 *
		 * 现在剪的是图上的边，所以记的是 `<会话>:<轮次>`。早先记的是纯会话 id
		 * （那一版只会剪"fork 出来的新会话"），遇到就翻成它第一个自有轮次的节点，
		 * 免得你之前拆过的东西悄悄失效。
		 * @param detached - 存盘的清单
		 * @param sessions - 本树的分支，用来给老格式找落点
		 * @returns 节点 key 集合
		 */
		function cutSet(detached, sessions) {
			const out = new Set()
			for (const item of detached || []) {
				if (typeof item !== 'string' || item.length === 0) continue
				if (item.includes(':')) {
					out.add(item)
					continue
				}
				const session = (sessions || []).find((one) => one.id === item)
				const first = session && (session.turns || []).find((entry) => !entry.inherited)
				if (first !== undefined) out.add(keyOf(item, first.turn))
			}
			return out
		}

		/**
		 * 在某个节点上按 ＋ 该干什么。
		 * **叶子节点不画 ＋**：后面什么都没有，复制一份只会多出一条内容重复的会话；
		 * 而"就在本会话接着问"等于什么都不做 —— 一颗按了没反应的按钮比没有更让人发毛
		 * （youli42 报的 issue #3：叶子上那颗 ＋ 写着"新开分支"，按下去却毫无动静）。
		 * **撤回掉的节点也不给**：见函数体。
		 * @param node - 被点的节点
		 * @returns 'none' 什么都不该做（也不画按钮） | 'fresh' 开新对话 | 'fork' 真的开岔路
		 */
		function branchAction(node) {
			// 撤回掉的轮次：claude 那边连锚点都一起删了（planRewind），
			// 从这儿开分支只会开出一条没有上下文的失忆分支，不如不给按钮。
			if (node.rewound === true) return 'none'
			// 根部那个空节点：底下已经有分支了才谈得上"再开一条"。
			// ⚠️ 刚建的对话只有这一个空节点，它自己就是"一条空对话"，
			//    再 fresh 一条只是多出一条一模一样的空会话（和叶子节点同一条道理）。
			if (node.entry === undefined) return node.children.length === 0 ? 'none' : 'fresh'
			return node.children.length === 0 ? 'none' : 'fork'
		}

		/**
		 * 从某一轮开岔路时，交给宿主 `fork({atSeq})` 的那个 seq —— **这一轮的 turn/end**，
		 * 不是 turn/start。
		 *
		 * 两代宿主对 `atSeq` 的解释不一样（NATIVE-BASELINE.md 末尾「fork 的 atSeq」）：
		 *   · 0.1.5：取"第一个 seq ≥ atSeq 的 turn/end"做边界，再一直抄到下一个 turn/start 之前。
		 *     传 turn/start 和传 turn/end 结果一样，都是整轮抄过去。
		 *   · 0.2（桌面版起）：atSeq 就是**精确的包含式切点**，切在哪就到哪为止；切进一轮中间
		 *     就补一条 `forked` 的 turn/end 把它合上。传 turn/start 的话，新分支只抄到这一轮的
		 *     turn/start —— 提问和回答都不在，模型只记得到上一轮。用户 报的"分叉就失忆"
		 *     （deepseek 整轮丢、claude 少一轮）就是它；盘上 2026-10-01 的 TEST 桶里那条
		 *     `session-054a5154` 就长这样：继承段只有 turn/start，接着就是 end-seed 和 forked。
		 * 传 turn/end 两代都对：0.1.5 下"≥ 它的第一个 turn/end"就是它自己。
		 *
		 * 没有 turn/end（这一轮还在跑）就退回 turn/start —— 0.2 会把它切成空壳、0.1.5 会报
		 * fork-unavailable，两边都不会多抄一轮；`branchAction` 本来也不该在这种节点上给出 ＋。
		 * @param entry - 大纲里的一轮（host 半 foldOutline 的产物）
		 * @returns 交给 `fork` 的 atSeq
		 */
		function forkCutSeq(entry) {
			if (!entry) return undefined
			return Number.isFinite(entry.endSeq) ? entry.endSeq : entry.seq
		}

		/**
		 * 这个 ＋ 现在为什么按不了。**按不了就说清楚，别开出一条看着正常其实失忆的分支。**
		 *
		 * 只有一种情况：从一条**托管给外部引擎**（claude 这类）的会话上真的开岔路，
		 * 而它正在跑。新分支要继承上下文就得读它的记录，而读那个文件会打断它正在跑的那一轮
		 * （见 src/host/rewind.js 顶上的说明）—— 所以我们不读，也就接不上。
		 *
		 * 为什么不是"照开，只是没上下文"：那条分支看起来和别的一模一样，你发现不了它失忆，
		 * 直到它答得驴唇不对马嘴。为什么不是"先开着、等跑完再补"：那几秒里你看到的仍然是
		 * 一条看着正常的分支，而且你会以为卡住了去瞎点。
		 *
		 * 另外两种动作都不需要读它的记录，所以一律不拦：
		 *   · `fresh` —— 空节点上开一条全新对话，本来就没有上下文可继承；
		 *   · 普通 provider —— 对话原文就在 dsh 日志里，原生 fork 抄过去就够了。
		 * @param node - 被点的节点
		 * @returns 原因；能开就是空串
		 */
		function forkBlockedWhy(node) {
			if (branchAction(node) !== 'fork') return ''
			if (node.session.claude !== true || node.session.running !== true) return ''
			return '这条对话正在运行，现在读它的记录会打断那一轮，所以开不了分支 —— 跑完再开'
		}

		/**
		 * 这个节点是不是一条分支的头一个自有轮次。
		 *
		 * 「没继承到上下文」这件事是**整条分支**的属性，但挂在每个节点上会刷屏，
		 * 挂在岔路口那一个上最贴合"从这儿往后它就不记得前面了"。
		 *
		 * ⚠️ 已知边界：判据取的是**大纲里**第一个非继承轮次，不看那一轮在图上建没建节点。
		 *    第一个自有轮若被撤回（`rewound`），图上不画它，这个函数就永远返回 false ——
		 *    挂在它上面的两个记号会一起丢：「无上下文」牌，以及子代理支线的 `Ⓢ`
		 *    （见 shapes.js 的 `subagentShapeOf` 与 BACKLOG T12）。要修得改成"第一个真正画出来的
		 *    自有轮次"，那会同时改这里所有调用方的语义，别只为一个记号动它。
		 * @param node - 节点
		 * @returns 是不是分支头
		 */
		function isBranchHead(node) {
			if (node.entry === undefined) return false
			const first = (node.session.turns || []).find((entry) => !entry.inherited)
			return first !== undefined && first.turn === node.entry.turn
		}

		/**
		 * 点一个节点时该在哪个会话里跳过去。**尽量不换路径**：节点若在当前路径上，
		 * 就留在当前会话里滚过去（fork 抄日志时 seq 没变，同一个 seq 就是同一轮）。
		 *
		 * ⚠️ 无脑切到"节点所属的会话"会把整条高亮路径换掉（DESIGN.md §5）。
		 * @param node - 被点的节点
		 * @param currentId - 当前会话
		 * @returns 要跳进去的会话 id
		 */
		function jumpTarget(node, currentId) {
			return node.active ? currentId : node.session.id
		}

		/**
		 * 该填实心蓝的是不是这一个。判据只有两条：在当前路径上 + 轮次号对得上
		 * （轮次号在一条路径上不重复，所以最多亮一个）。
		 *
		 * ⚠️ 别再加 `node.session.id === current`：继承来的那几轮画的是**父会话的节点**，
		 *    加了它往上滑到继承段就一个点都不亮。
		 * @param node - 节点
		 * @param activeTurn - 当前滑到的轮次
		 * @returns 是否该填实心蓝
		 */
		function isFocusedNode(node, activeTurn) {
			return node.entry !== undefined && node.active === true && node.entry.turn === activeTurn
		}

		/**
		 * 这一轮的压缩 / 摘要状态。形状只认这个结果，颜色 / 线型另算。
		 *
		 * 原生压缩优先；CA-slim L2 轮摘要优先于 L1 操作摘要；空节点单独一档。
		 * @param node - 图节点
		 * @returns empty / compact / l2 / l1 / normal
		 */
		function compressionStateOf(node) {
			if (node === undefined || node === null) return 'normal'
			if (node.kind === 'empty') return 'empty'
			if (node.kind === 'compact') return 'compact'
			const entry = node.entry
			if (entry !== undefined && entry !== null && (entry.compact === true || (entry.compacted !== undefined && entry.compacted !== null && entry.compacted !== false))) return 'compact'
			const level = entry && entry.folded && entry.folded.level
			if (level === 'l2') return 'l2'
			if (level === 'l1' || (entry !== undefined && entry !== null && entry.l1Folds > 0)) return 'l1'
			return 'normal'
		}

		/**
		 * 这一轮是不是话题切割后的第一轮。
		 *
		 * 导轨在这里**不画它和上一轮之间的连线**：话题已经切开，再留一条竖线会把两段
		 * 又接回去。横向的虚线折痕仍画，用来标出切口；只断节点之间的连接。
		 * @param node - 节点
		 * @returns 话题边界后的第一轮 → true
		 */
		function breaksTopic(node) {
			return node !== undefined && node !== null && node.entry !== undefined &&
				node.entry.topicStart !== undefined && node.entry.topicStart !== null
		}

		// ===== 删除 = 归档整条支线 =====
		//
		// dsh 的会话日志**只追加**，没有"删一轮"的原语；宿主给的是**归档**（可逆，归档的会话树上已经不画）。
		// 所以"删一个节点"定义成：把它所在的整条支线 —— 它自己的会话，加上图上挂在它底下的全部子孙会话 ——
		// 一起归档。能删的只有**支线的头一个节点**：删它就是删整条会话；会话中间 / 末尾的一轮删不了半截，
		// 那是撤回的活（消息行上有）。整张表见 DESIGN.md「删除 = 归档整条支线」。

		/**
		 * 这个节点是不是它所在会话在图上的头一个节点。
		 *
		 * 判的是**图上的父亲**：父亲是树根空节点，或者属于别的会话，就是头。同一条会话的节点
		 * 串成一条链（撤回的那段除外），所以只有链头满足。和 `isBranchHead`（按大纲里第一个自有轮次判）
		 * 几乎总是一致，差别在"头一轮答到一半被撤回、节点没画"那种会话：大纲上的头一轮没有节点，
		 * 按 isBranchHead 这条会话就永远删不了，按图上的父亲仍然删得了。
		 * @param node - 节点
		 * @returns 是不是链头
		 */
		function isChainHead(node) {
			const parent = node.parent
			return parent === undefined || parent.entry === undefined || parent.session.id !== node.session.id
		}

		/**
		 * 在某个节点上按「删除」会归档哪些会话。
		 *
		 * 子孙按**图上**算（`node.children` 一路往下），不按 `parentId`：从继承段岔出去的分支在图上
		 * 挂在祖先那一轮底下、和这条支线并排，看着就不在它底下，自然不该跟着没；被拆到别的树上的子树
		 * 已经不在这张图里，同理。**所见即所删。**
		 *
		 * 轮数和"有没有在跑"按名单里的会话在**整张图**上数，不只数这棵子树：同一条会话撤回掉的那段
		 * 在图上是旁边一条废弃支线，归档时一样跟着没，确认文案里得把它算进去。
		 *
		 * 小例子：A 1-2-3-4，B 从 A:2 岔出自有 3-4，C 从 B:3 岔出自有 4-5，D 从 B 的第 2 轮（继承自 A）岔出。
		 *   删 B:3 → 归档 B、C（4 轮）；D 挂在 A:2 底下，不动。删 A:2 → 不行，那是 A 的中间一轮。
		 * @param node - 被点的节点
		 * @returns `{sessions, turns, running}`：要归档的会话 id（点的那条排头）、它们合起来有几轮、
		 *   有没有正在跑的；删不了就是 `{blocked: 原因}`
		 */
		function deletePlan(node) {
			if (!node || node.entry === undefined) return { blocked: '根节点不是哪一轮，删不了；要清掉整棵树，逐条删它底下的分支' }
			if (!isChainHead(node)) return { blocked: '只能删整条支线（从分支头那一轮起），日志删不了半截；要撤掉这几轮，用消息行上的撤回' }
			const sessions = []
			const seen = new Set()
			const collect = (at) => {
				if (!seen.has(at.session.id)) {
					seen.add(at.session.id)
					sessions.push(at.session.id)
				}
				for (const kid of at.children || []) collect(kid)
			}
			collect(node)
			let top = node
			while (top.parent !== undefined) top = top.parent
			let turns = 0
			let running = false
			const count = (at) => {
				if (at.entry !== undefined && seen.has(at.session.id)) {
					turns += 1
					if (at.session.running === true) running = true
				}
				for (const kid of at.children || []) count(kid)
			}
			count(top)
			return { sessions, turns, running }
		}

		/**
		 * 这个「删除」现在为什么按不了。和 `forkBlockedWhy` 同一套："按不了就说清楚"。
		 * @param node - 被点的节点
		 * @returns 原因；能删就是空串
		 */
		function deleteBlockedWhy(node) {
			const plan = deletePlan(node)
			return typeof plan.blocked === 'string' ? plan.blocked : ''
		}

		/**
		 * 删的名单里有正在看的那条会话时，归档前先切到哪儿去。
		 *
		 * 宿主的当前会话一归档就没了（主视图空掉），所以**先走再删**。先沿图往上找：父亲那一轮
		 * 所在的会话（分支头的父亲就是岔出来的那条）；一路到树根都在名单里（删的是树根底下最早的
		 * 那条，树根空节点挂的会话就是它）就从 `others` 里挑第一个不在名单里的。
		 * @param node - 被点的节点
		 * @param plan - `deletePlan` 的结果
		 * @param others - 备选会话 id（Rail 给的是可见会话列表）
		 * @returns 该先打开的会话 id；实在没有就 undefined（交给宿主自己处理）
		 */
		function escapeFrom(node, plan, others) {
			const gone = new Set((plan && plan.sessions) || [])
			for (let at = node === undefined || node === null ? undefined : node.parent; at !== undefined; at = at.parent) {
				if (at.session !== undefined && !gone.has(at.session.id)) return at.session.id
			}
			for (const id of others || []) if (!gone.has(id)) return id
			return undefined
		}

		// ===== fold.js =================================================

		/**
		 * 左侧会话列表怎么折：一棵树只占一行，分支收在它底下。
		 *
		 * 【导读】
		 * 宿主的侧栏把每条会话（fork 出来的分支也算）各画一行，树一多左边就是十几条
		 * 标题几乎一样的记录。这里算的是"哪几行该归到哪一行底下"：
		 *   ① foldHeads —— 每条会话归哪棵树（树的编号 = 树头那条会话的 id）
		 *   ② foldRows  —— 给侧栏里**实际画出来的那几行**排座位：树头留在原位，分支紧跟其后
		 *   ③ nextOpen  —— 哪几棵树是摊开的（存 localStorage，纯函数只算下一份清单）
		 *
		 * 全是**纯函数**，不碰 DOM。真正往宿主的行上贴记号的在 sidebar.js。
		 *
		 * 【树的边界怎么定】和导轨那边一致，但只到**会话粒度**：
		 *   · 血缘：顺着 parentId 爬到根；
		 *   · 拆（detached）：剪点所在的那条会话自己当树头，它底下的血缘跟着它走；
		 *   · 认领（adopted）：登记过"我归剪点那棵"的会话，归到剪点那条会话的树；
		 *   · 合并（groupOf）：根被登记进别人的组，就归到那个组（组号本身就是一条会话 id）。
		 * 剪在一条会话**中间**的情况（前半截在旧树、后半截在新树），侧栏上一行就是一行，
		 * 按"后半截"算 —— 这条会话整行挪到新树底下。
		 */

		/** 摊开清单存在 localStorage 的键。 */
		const OPEN_KEY = 'dsh-session-forest.sidebar-open'

		/**
		 * 节点 key（`<会话>:<轮次>`）里的会话 id。纯会话 id（老格式的 detached）原样返回。
		 * @param key - 节点 key 或会话 id
		 * @returns 会话 id；不是字符串就 undefined
		 */
		function sessionOfKey(key) {
			if (typeof key !== 'string' || key === '') return undefined
			const at = key.lastIndexOf(':')
			return at === -1 ? key : key.slice(0, at)
		}

		/**
		 * 每条会话归哪棵树。
		 *
		 * 小例子：A ← B ← C，再把 C 的剪点剪断，D 是在 C 那棵树的前缀上开出来的、认领给了 C：
		 *   A → A，B → A，C → C（自己是剪点），D → C（认领）。
		 * 再把另一棵树 E 合进 A：E → A。
		 *
		 * 子代理（origin = 'subagent'）不折：宿主对它们有自己的一套展示，别抢。
		 * @param sessions - 会话列表，每条至少有 `id`，可有 `parentId` / `origin`
		 * @param shape - `shape.json`：`{groupOf, detached, adopted}`，缺哪项都行
		 * @returns id → 树头的会话 id
		 */
		function foldHeads(sessions, shape) {
			const byId = indexOf(sessions)
			const groupOf = shape && shape.groupOf && typeof shape.groupOf === 'object' ? shape.groupOf : {}
			const adopted = shape && shape.adopted && typeof shape.adopted === 'object' ? shape.adopted : {}
			const cut = new Set()
			for (const key of (shape && Array.isArray(shape.detached) ? shape.detached : [])) {
				const owner = sessionOfKey(key)
				if (owner !== undefined) cut.add(owner)
			}
			const memo = new Map()
			const headOf = (id, seen) => {
				const hit = memo.get(id)
				if (hit !== undefined) return hit
				const item = byId.get(id)
				if (item === undefined) return id
				// 手改坏的 shape.json / 环状血缘不许把这里挂死：转回来就地停
				const guard = seen || new Set()
				if (guard.has(id)) return id
				guard.add(id)
				let out
				const claimed = sessionOfKey(adopted[id])
				const group = groupOf[id]
				if (cut.has(id)) out = id
				else if (claimed !== undefined && claimed !== id && byId.has(claimed)) out = headOf(claimed, guard)
				else if (typeof item.parentId === 'string' && item.parentId !== id && byId.has(item.parentId)) out = headOf(item.parentId, guard)
				else if (typeof group === 'string' && group !== id && byId.has(group)) out = headOf(group, guard)
				else out = id
				memo.set(id, out)
				return out
			}
			const heads = new Map()
			for (const item of sessions || []) {
				if (!item || typeof item.id !== 'string') continue
				heads.set(item.id, item.origin === 'subagent' ? item.id : headOf(item.id))
			}
			return heads
		}

		/**
		 * 给侧栏里画出来的那几行排座位。
		 *
		 * 输入是一个容器里**按 DOM 顺序**的全部孩子：会话行给 id，别的（工作区标题行、
		 * "还有 n 条"按钮）给 undefined —— 它们也要占座，否则一挪座位它们就跑到别处去了。
		 *
		 * 规矩：
		 *   · 一棵树在这个容器里只有一行 → 什么都不折（`plain`），没有箭头没有缩进；
		 *   · 有两行以上 → 树头那行留在**这棵树最靠前那行**的位置上（列表按最近更新排，
		 *     刚发过消息的分支在哪，整棵树就在哪，不会被沉底的老树根拖下去），
		 *     其余各行紧跟其后、保持原有先后；
		 *   · 树头优先用 foldHeads 算出来的那条；它不在这个容器里（被宿主的"还有 n 条"
		 *     藏掉了）就让最靠前那行代班 —— 摊开与否照样按树的编号（`tree`）记。
		 *
		 * 座位号 `order` 直接喂给 CSS 的 `order`：容器里的**每个**孩子都拿到一个，
		 * 没被挪动的孩子拿 `index * stride`，挪动的挤在树头后面。
		 *
		 * 小例子：ids = [标题(undefined), b, a, x, c]，a 是 b、c 的树头：
		 *   标题 → 0；b（树最靠前，位置 1）；树头 a 坐 1×6，b 坐 1×6+1，c 坐 1×6+2；x 坐 3×6。
		 *   视觉顺序：标题, a, b, c, x。
		 * @param ids - 容器孩子按 DOM 顺序的会话 id（非会话行是 undefined）
		 * @param heads - `foldHeads` 的结果；缺就当每行各成一树
		 * @returns 和 ids 一一对应：`{id, index, order, role: 'other'|'plain'|'head'|'branch', tree, count}`
		 */
		function foldRows(ids, heads) {
			const list = Array.isArray(ids) ? ids : []
			const stride = list.length + 1
			const trees = new Map()
			list.forEach((id, index) => {
				if (typeof id !== 'string') return
				const tree = (heads && heads.get(id)) || id
				const seat = trees.get(tree)
				if (seat === undefined) trees.set(tree, { anchor: index, members: [index] })
				else seat.members.push(index)
			})
			const out = list.map((id, index) => ({
				id: typeof id === 'string' ? id : undefined,
				index,
				order: index * stride,
				role: typeof id === 'string' ? 'plain' : 'other',
				tree: undefined,
				count: 0,
			}))
			for (const [tree, seat] of trees) {
				if (seat.members.length < 2) continue
				const own = seat.members.find((index) => list[index] === tree)
				const headIndex = own === undefined ? seat.anchor : own
				Object.assign(out[headIndex], { role: 'head', tree, order: seat.anchor * stride, count: seat.members.length - 1 })
				let slot = 1
				for (const index of seat.members) {
					if (index === headIndex) continue
					Object.assign(out[index], { role: 'branch', tree, order: seat.anchor * stride + slot })
					slot += 1
				}
			}
			return out
		}

		/**
		 * 摊开 / 收起一棵树之后的清单。**纯函数**，不碰 localStorage。
		 * @param list - 现在摊开着的树
		 * @param tree - 树的编号
		 * @param open - 要摊开还是收起
		 * @returns 新清单（顺序保持，不重复）
		 */
		function nextOpen(list, tree, open) {
			const now = (Array.isArray(list) ? list : []).filter((one) => typeof one === 'string' && one !== tree)
			return open ? now.concat([tree]) : now
		}

		/**
		 * 读摊开清单。存坏了就当空的。
		 * @returns 树编号数组
		 */
		function readOpenTrees() {
			try {
				const raw = JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')
				return Array.isArray(raw) ? raw.filter((one) => typeof one === 'string') : []
			} catch {
				return []
			}
		}

		/**
		 * 存摊开清单。存不下就算了 —— 只是下次打开页面全部收起而已。
		 * @param list - 树编号数组
		 */
		function writeOpenTrees(list) {
			try {
				localStorage.setItem(OPEN_KEY, JSON.stringify(list))
			} catch {
				/* 存不下就算了 */
			}
		}

		// 旧插件名留下的摊开清单：只复制到新 key，旧插件还装着时不破坏它。
		try {
			if (typeof localStorage !== 'undefined' && localStorage.getItem(OPEN_KEY) === null) {
				const legacy = localStorage.getItem('dsh-chat-tree.sidebar-open')
				if (legacy !== null) localStorage.setItem(OPEN_KEY, legacy)
			}
		} catch {
			/* 浏览器禁了 localStorage 就按没有处理 */
		}

		// ===== graph.js ================================================

		/**
		 * 把一棵会话森林摊成带 (column, depth) 坐标的节点图。
		 *
		 * 整个插件最核心的一步，也是唯一一处"图的形状"的定义。改之前先看 DESIGN.md §5，
		 * 尤其是"右缘是焦点继承链、其余分支往左排"这一条。
		 */

		// 只有 4 个以上连续隐藏节点才折成省略段；1–3 个直接画出来。
		const GAP_MIN = 4

		/**
		 * 从根到某个节点的路径。折叠只认"当前链"，所以先把链标出来。
		 * @param node - 末端节点
		 * @param into - 收结果的集合
		 */
		function addPath(node, into) {
			for (let at = node; at !== undefined && !into.has(at); at = at.parent) into.add(at)
		}

		/**
		 * 横向折叠：把当前路径压成“窗口 + 关键节点 + …n…”，把侧分支按关键性展开或折成分支标识。
		 *
		 * 输入是已经连好节点、剪过边、算过 tree 的图。这里只改**显示模型**：
		 * - 当前路径保留最后提问前 5 个节点；显式点选时再加焦点前后 3 个节点；
		 * - 其余只保留关键节点（未读 / 运行 / 收藏 / 标注 / 足迹 / 提问）；
		 * - 连续被隐藏 4 轮以上才折成数字省略段；1–3 轮直接显示，分支内部不再整条铺开；
		 * - 未展开的侧分支只留连接线上的分支标识；展开中的分支可在拐角处折回。
		 *
		 * 省略节点也是图节点，所以后面的紧凑树分列会把它当普通行排，不会留下空列。
		 * @param nodes - 图节点数组（原地改）
		 * @param root - 树根空节点
		 * @param options - {focus, currentId, maxBranches, favorites, focusMode}
		 */
		function foldBranches(nodes, root, options) {
			const favorites = options.favorites instanceof Set ? options.favorites : new Set()
			const focus = options.focus !== undefined && options.focus !== null ? options.focus : undefined
			const tail = nodes
				.filter((node) => node.entry !== undefined && node.entry.inherited !== true && node.session.id === options.currentId)
				.reduce((best, node) => (best === undefined || node.entry.turn > best.entry.turn ? node : best), undefined)
			const anchor = focus !== undefined ? focus : tail
			if (anchor === undefined) return
			// 先记下**折叠前**的每个分叉。压到最后，很多分叉只剩一个孩子还在图上；
			// 再看 children.length 就认不出它原本是分叉，二级分支也就没有折回热区。
			const forkHeads = []
			const forkHeadOf = new Map()
			for (const node of nodes) {
				const kids = (node.children || []).filter((kid) => kid.synthetic === undefined)
				if (kids.length <= 1) continue
				forkHeadOf.set(node, new Set(kids))
				for (const kid of kids) forkHeads.push([node, kid])
			}

			// 当前链 = 焦点祖先 + 当前会话尾部祖先 + 本树最后一次提问的祖先链。
			// 最后一次提问可能落在当前会话的子分支里，那条链才是“当前路径”。
			const path = new Set()
			addPath(anchor, path)
			if (tail !== undefined) addPath(tail, path)
			const question = nodes.find((node) => Array.isArray(node.keyReasons) && node.keyReasons.includes('question'))
			if (question !== undefined) addPath(question, path)
			for (let node = anchor; node !== undefined;) {
				// 同一会话的延续优先；没有同会话延续但只有一个真实孩子时，跨会话继续追。
				// 分支节点被点中时，下面的几个节点常常已经在 fork 出来的子会话里；
				// 不跨过去，焦点窗口就只剩焦点本身。
				let next = node.children.find((kid) => kid.session.id === node.session.id && kid.rewound !== true)
				if (next === undefined) {
					const real = node.children.filter((kid) => kid.synthetic === undefined && kid.rewound !== true)
					if (real.length === 1) next = real[0]
				}
				if (next === undefined || path.has(next)) break
				path.add(next)
				node = next
			}

			// 显式点中一个分叉节点时，除了同会话的延续，也把它直接分出的几条分支各向下带 3 个节点。
			// 这些节点本来会被当成侧分支折成标识；但用户已经点中了这个分叉，说明他在看这里。
			if (options.focusMode === true && anchor !== undefined) {
				const realKids = anchor.children.filter((kid) => kid.synthetic === undefined && kid.rewound !== true)
				if (realKids.length > 1) {
					for (const kid of realKids) {
						let node = kid
						for (let step = 0; step < 3 && node !== undefined; step += 1) {
							path.add(node)
							const real = node.children.filter((one) => one.synthetic === undefined && one.rewound !== true)
							const same = real.find((one) => one.session.id === node.session.id)
							node = same !== undefined ? same : (real.length === 1 ? real[0] : undefined)
						}
					}
				}
			}
			const keyNodes = options.keyNodes instanceof Set ? options.keyNodes : new Set()
			const expanded = options.expanded instanceof Set ? options.expanded : new Set()
			let collapsed = options.collapsed instanceof Set ? options.collapsed : new Set()
			const collapseAll = options.collapseAll === true
			// 「双击摘要列表展开全部节点」：不折分支，也不折当前链上的轮次。
			// 分支预算、手动折回和省略段都要让路；这是显示层的临时总展开，不写 shape。
			const expandAllNodes = options.expandAllNodes === true
			// 完全收起：所有不在当前路径上的分叉孩子都当作用户折回，二级 / 更深的也一样。
			if (collapseAll && !expandAllNodes) {
				collapsed = new Set(collapsed)
				for (const [, kid] of forkHeads) if (!path.has(kid)) collapsed.add(kid.key)
			}
			// 一个分叉下的“主继续”：优先当前路径上的孩子，其次同会话中没被撤回的那个。
			// 根节点展开全部分支时，主继续仍是这条分支自己的链，不再算新的分支头。
			const primaryOf = (node) => {
				const kids = (node.children || []).filter((kid) => kid.synthetic === undefined)
				return kids.find((kid) => path.has(kid)) || kids.find((kid) => kid.session.id === node.session.id && kid.rewound !== true) || kids.find((kid) => kid.session.id === node.session.id) || kids[0]
			}
			// 根节点“展开所有分支”和手动逐条展开共用同一个 expanded 集合：
			// 这里收集每个分叉下除主继续以外的分支头，rail 一次性写入。
			const allBranchKeys = []
			for (const [parent, kid] of forkHeads) if (kid !== primaryOf(parent)) allBranchKeys.push(kid.key)
			root.allBranchKeys = allBranchKeys
			const navSessions = options.navSessions instanceof Set ? options.navSessions : new Set()
			/** 这一轮是不是导航关键节点（最后一次回答 / 点过 / 最后点开的）。 */
			// 分支节点 / 分叉点也算关键节点，但它们不自动把侧枝展开；
			// 只有用户标记、未读 / 运行中这类"需要看内容"的关键节点才参与折叠预算；
			// 导航足迹只负责画标记，不能把侧分支重新撑开，否则来回切换后折叠会失效。
			const strongKey = new Set(['mainline', 'favorite', 'marked', 'unread', 'running'])
			// 导航足迹只画标记；只有被手动展开 / 已展开的分支才把足迹节点当作保留点。
			const signalKey = new Set([...strongKey, 'navigation', 'question'])
			const isKey = (node) => node.keyNode === true && (node.keyReasons || []).some((reason) => strongKey.has(reason))
			const isSignal = (node) => node.keyNode === true && (node.keyReasons || []).some((reason) => signalKey.has(reason))
			/** 这条子树里有没有必须留着的信号。 */
			const strong = (start) => {
				const stack = [start]
				while (stack.length > 0) {
					const node = stack.pop()
					if (node === undefined) continue
					if (isKey(node)) return true
					if (Array.isArray(node.children)) stack.push(...node.children)
				}
				return false
			}

			// 收集所有从当前链岔出去的侧分支。
			const branches = []
			for (const node of path) {
				for (const kid of node.children.slice()) {
					if (path.has(kid) || kid.synthetic !== undefined) continue
					const distance = Math.abs(anchor.depth - node.depth)
					branches.push({ root: kid, parent: node, distance, strong: strong(kid), nav: navSessions.has(kid.session.id), time: kid.entry === undefined ? 0 : (kid.entry.time || 0) })
				}
			}
			const removed = new Set()
			// 展开分支内部的叉点和它们的主继续：
			// 1. 叉点必须有节点承接下一级的 N；
			// 2. 主继续不能在同一条展开分支里被 compactPath 折成数字，否则分支会断在叉点。
			const innerKeep = new Set()
			// 当前路径自己从分叉点岔出的孩子也是“可见的分支头”。它们不像侧分支那样
			// 参与预算 / 自动展开，但必须和侧分支一样能折回：否则 rail 上同样是 ┌ / ┬，
			// 有的能点、有的点不动。折回后整条子树收进分叉点的分支标识，点 N 再展开。
			for (const node of path) {
				const heads = (node.children || []).filter((kid) => !removed.has(kid) && kid.synthetic === undefined && path.has(kid))
				if (heads.length <= 1) continue
				for (const kid of heads) {
					branches.push({ root: kid, parent: node, distance: Math.abs(anchor.depth - node.depth), strong: strong(kid), nav: navSessions.has(kid.session.id), time: kid.entry === undefined ? 0 : (kid.entry.time || 0), onPath: true })
				}
			}

			const limit = Number.isFinite(options.maxBranches) && options.maxBranches >= 0
				? (options.maxBranches === 0 ? Infinity : options.maxBranches)
				: 5
			const ranked = branches.slice().sort((left, right) => {
				if (left.nav !== right.nav) return left.nav ? -1 : 1
				if (left.strong !== right.strong) return left.strong ? -1 : 1
				if (left.distance !== right.distance) return left.distance - right.distance
				return right.time - left.time
			})
			const keep = new Set()
			// 没有关键节点的分支不自动画节点，只在分叉点留分支标识；
			// 有关键节点的分支才进入预算，用户手动展开的也保留。
			let used = 0
			for (const branch of ranked) {
				// 总展开：所有分支（含二级 / 更深）都进图，不再看预算和 collapsed。
				if (expandAllNodes) { keep.add(branch); continue }
				// 当前路径上的分支头默认展开；用户折回后 collapsed 优先，整条收进分支标识。
				if (branch.onPath === true) {
					if (!collapsed.has(branch.root.key)) keep.add(branch)
					continue
				}
				// 根节点总开关：收起时所有侧分支都不展开。
				if (collapseAll) continue
				// 用户点“折回”后，collapsed 优先于自动强信号；展开集合也以它为否定。
				if (collapsed.has(branch.root.key)) continue
				if (expanded.has(branch.root.key)) { keep.add(branch); continue }
				if (!branch.strong) continue
				if (used >= limit) continue
				keep.add(branch)
				used += 1
			}

			// 展开中的分支在父节点上留一张表，rail 用它画“折回分支”的点击区。
			for (const branch of branches) {
				if (!keep.has(branch)) continue
				const list = branch.parent.openBranches || []
				list.push({ root: branch.root, manual: expanded.has(branch.root.key), strong: branch.strong, distance: branch.distance, time: branch.time })
				branch.parent.openBranches = list
			}

			// 被折掉的分支不画节点，只在分叉节点的连接线上挂一个分支标识。
			for (const branch of branches) {
				if (keep.has(branch)) continue
				const list = branch.parent.branchRoots || []
				list.push(branch.root)
				branch.parent.branchRoots = list
			}

			const collect = (start, out) => {
				const stack = [start]
				while (stack.length > 0) {
					const node = stack.pop()
					if (node === undefined || out.has(node)) continue
					out.add(node)
					if (Array.isArray(node.children)) stack.push(...node.children)
				}
			}
			// 二级 / 更深的折回：collapsed 里存的 key 不一定挂在当前路径的分叉点上，
			// 还可能藏在已展开分支的内部。先统一处理，删掉整条子树并在它父亲上留 N；
			// 否则只有一级分支能折，里面的二级分支点不动。
			if (!expandAllNodes) for (const node of nodes.slice()) {
				for (const kid of (node.children || []).slice()) {
					if (kid.synthetic !== undefined || !collapsed.has(kid.key)) continue
					const roots = node.branchRoots || []
					if (!roots.some((one) => one.key === kid.key)) roots.push(kid)
					node.branchRoots = roots
					collect(kid, removed)
				}
			}
			// 把节点从旧父亲的 children 里摘掉。省略段会把 tail / 分支头重新挂到 gap 下，
			// 只改 parent 指针不摘旧数组，同一个节点会同时挂在两条边下面，
			// rail 就会从左边的旧父链拿到一列、从 gap 拿到另一列，画出横向回折线。
			const detach = (kid) => {
				const old = kid.parent
				if (old !== undefined) old.children = old.children.filter((one) => one !== kid)
			}
			/** 在一个保留节点下补一个纯数字省略段。 */
			const gapUnder = (parent, hidden, next) => {
				const count = hidden.filter((node) => node.entry !== undefined).length
				if (count === 0 && (next === undefined || next.length === 0)) return false
				if (count > 0 && count < GAP_MIN) return false
				const gap = {
					key: 'fold:' + parent.key + ':gap:' + (hidden[0] === undefined ? 'tail' : hidden[0].key), kind: 'summary', synthetic: 'gap', label: count > 99 ? 'n' : String(count),
					session: parent.session, entry: undefined, parent, children: next || [], depth: parent.depth + 1,
					hiddenNodes: hidden.filter((node) => node.entry !== undefined), count, tree: parent.tree,
				}
				for (const kid of gap.children) { detach(kid); kid.parent = gap }
				parent.children.push(gap)
				nodes.push(gap)
			}

			for (const branch of branches) {
				// 总展开时不要再套「只留关键节点 / 把尾巴折成 n」的压缩。
				if (expandAllNodes) continue
				if (!keep.has(branch)) { collect(branch.root, removed); continue }
				// 当前路径上的分支只登记折回热区，子树交给 compactPath 的正常窗口处理；
				// 不能套用侧分支“只留关键节点”的压缩，否则焦点窗口会整段消失。
				if (branch.onPath === true) continue
				// 展开分支：没有关键节点时只留第一个节点，后面全折成数字；
				// 有关键节点时保留关键节点及其祖先链，其余侧枝 / 尾段各自折成数字。
				const signals = []
				const stack = [branch.root]
				while (stack.length > 0) {
					const node = stack.pop()
					if (node === undefined) continue
					if (isSignal(node)) signals.push(node)
					if (Array.isArray(node.children)) stack.push(...node.children)
				}
				// 只展开用户点开的那一层。下一级分叉仍是 N，不能因为父分支展开
				// 就把里面的二级分支一并撑开；只有它自己也在 expanded 里才保留。
				const inside = new Set()
				collect(branch.root, inside)
				const extraHeads = forkHeads.filter(([, kid]) => expanded.has(kid.key) && !collapsed.has(kid.key) && inside.has(kid)).map(([, kid]) => kid)
				// 展开分支内部的分叉点本身必须留下：它下面可能还有要展开 / 折回的次级分支。
				// 只留分叉点到不了 rail —— 它会被当成普通隐藏轮次折进数字省略段，
				// 分支标识就挂到那个数字上，看起来像“从数字里长出来”。
				const innerForks = [...new Set(forkHeads.map(([parent]) => parent).filter((parent) => inside.has(parent)))]
				// 没有任何信号、也没有下一级手动展开时，给内部叉点留一条主继续，
				// 展开的分支不至于停在叉点。已经有关键节点 / 展开头时，主将继续由
				// 正常的 keepSet + 省略段处理，不能把中间的每一轮都铺开。
				const innerMains = signals.length === 0 && extraHeads.length === 0
					? innerForks.map(primaryOf).filter((node) => node !== undefined && inside.has(node))
					: []
				for (const one of innerForks) innerKeep.add(one)
				for (const one of innerMains) innerKeep.add(one)
				// 分支内部没有任何关键节点、也没有叉时，才允许整条折成一个数字。
				if (signals.length === 0 && extraHeads.length === 0 && innerForks.length === 0) {
					const hidden = []
					for (const kid of branch.root.children.slice()) { const one = new Set(); collect(kid, one); hidden.push(...one) }
					// 只有 4 个以上才折；1–3 个直接保留在原分支下，不制造 n。
					if (hidden.length >= GAP_MIN) {
						for (const kid of branch.root.children.slice()) collect(kid, removed)
						branch.root.children = []
						gapUnder(branch.root, hidden, [])
					}
					continue
				}
				// 只保留根 + 关键节点；内部叉点和它们的主继续也保留，根到关键节点之间的
				// 普通轮次折成数字。主继续留着，展开的分支才不会在叉点处直接断掉。
				const keepSet = new Set([branch.root, ...signals, ...extraHeads, ...innerForks, ...innerMains])
				const visit = (node) => {
					for (const kid of node.children.slice()) {
						// 已经被“折回”收走的子树不能再走 keepSet，否则会在不存在的父节点下
						// 生成一个悬空省略段，最后落到 rail 最下方。
						if (removed.has(kid)) continue
						if (keepSet.has(kid)) { visit(kid); continue }
						// 下一个分叉头没被展开：留 N，不要折成 …n…。
						// 这样父分支展开时只多一层；要点开这一层的 N 才继续往下。
						if ((forkHeadOf.get(node) || new Set()).has(kid)) {
							// 分叉头本身没展开，但它的子树里有展开分支的尾巴（关键节点）：
							// 不能整支收进 N，否则尾巴也会被一起收掉；让下面的省略段逻辑
							// 只藏中间轮次，把尾巴接回来。
							const below = new Set()
							collect(kid, below)
							if (![...below].some((one) => keepSet.has(one))) {
								const roots = node.branchRoots || []
								if (!roots.some((one) => one.key === kid.key)) roots.push(kid)
								node.branchRoots = roots
								collect(kid, removed)
								continue
							}
						}
						const hidden = new Set()
						collect(kid, hidden)
						const all = [...hidden]
						// 只把“从这个分叉点直接露出来的 kept 子树”接管过来。
						// 如果 one 上面还有另一个 kept 祖先（它属于外层已展开分支的尾巴），
						// 不能再挂到当前 gap 下，否则同一个节点会被两条父链同时排进。
						const hasKeptAncestor = (one) => {
							for (let p = one.parent; p !== undefined && p !== node; p = p.parent) if (keepSet.has(p)) return true
							return false
						}
						const next = all.filter((one) => keepSet.has(one) && !keepSet.has(one.parent) && !hasKeptAncestor(one))
						const tail = new Set()
						for (const one of next) collect(one, tail)
						const omitted = all.filter((one) => !keepSet.has(one) && !tail.has(one))
						if (omitted.length >= GAP_MIN) {
							for (const one of omitted) removed.add(one)
							gapUnder(node, omitted, next)
						} else {
							// 1–3 个节点直接露出来；把它们记进 keepSet，末尾的 children 过滤才不会被删。
							for (const one of omitted) keepSet.add(one)
						}
						for (const one of next) visit(one)
					}
					node.children = node.children.filter((kid) => keepSet.has(kid) || kid.synthetic === 'gap')
				}
				visit(branch.root)
			}


			const activeKids = (node) => (node.children || []).filter((kid) => !removed.has(kid) && kid.synthetic === undefined && path.has(kid))
			const rootChain = (node) => {
				const chain = []
				for (let at = node; at !== undefined; at = at.parent) chain.unshift(at)
				return chain
			}
			const focusChainOf = (node) => {
				const chain = rootChain(node)
				let at = node
				while (true) {
					const next = activeKids(at)
					if (next.length !== 1) break
					at = next[0]
					chain.push(at)
				}
				return chain
			}
			// 折叠后的可见窗口：本树最后一次提问前 5 个节点、当前会话最后一轮前 5 个节点、
			// 显式焦点的前后 3 个节点，加上仍然有信息价值的 keyNode。其余连续轮次用 …n… 折起来。
			const pathKeep = new Set([root])
			for (const node of innerKeep) pathKeep.add(node)
			if (question !== undefined) for (const node of rootChain(question).slice(-5)) pathKeep.add(node)
			if (tail !== undefined) for (const node of rootChain(tail).slice(-5)) pathKeep.add(node)
			if (options.focusMode === true && anchor !== undefined) {
				const chain = focusChainOf(anchor)
				const at = chain.indexOf(anchor)
				for (let i = Math.max(0, at - 3); i <= Math.min(chain.length - 1, at + 3); i += 1) pathKeep.add(chain[i])
				// 分叉节点显式展开：每条直接分支各带 3 个节点（path 里已经一并加过）。
				const realKids = anchor.children.filter((kid) => kid.synthetic === undefined && kid.rewound !== true)
				if (realKids.length > 1) {
					for (const kid of realKids) {
						let node = kid
						for (let step = 0; step < 3 && node !== undefined; step += 1) {
							pathKeep.add(node)
							const real = node.children.filter((one) => one.synthetic === undefined && one.rewound !== true)
							const same = real.find((one) => one.session.id === node.session.id)
							node = same !== undefined ? same : (real.length === 1 ? real[0] : undefined)
						}
					}
				}
				// 旁支首节点保留，这样从当前会话还能看出它接在哪条历史分叉上。
				let branchRoot = anchor
				for (let node = anchor.parent; node !== undefined && node.session.id === anchor.session.id; node = node.parent) branchRoot = node
				pathKeep.add(branchRoot)
			}
			const keepReasons = new Set(['favorite', 'marked', 'navigation', 'unread', 'running', 'question'])
			for (const node of nodes) {
				if (node.keyNode === true && (node.keyReasons || []).some((reason) => keepReasons.has(reason))) pathKeep.add(node)
				// 有侧枝 / 已有省略段 / 分支标识的节点必须留下，否则这些结构信息会丢。
				if ((node.branchRoots || []).length > 0 || (node.openBranches || []).length > 0 || (node.children || []).some((kid) => kid.synthetic !== undefined)) pathKeep.add(node)
			}
			// 当前活动路径上的分叉点本身要留下，否则两条路径会接不上。
			for (const node of path) if (activeKids(node).length > 1) pathKeep.add(node)
			// 分叉后沿当前路径走的第一节也要留下。只留分叉点不够：compactPath 会从
			// 分叉点直接接一条 …n…，把真正的分支头（以及分支后的第一个节点）折掉，
			// rail 上就既没有 ┌ / ┬ 可画，也点不到折回。
			for (const node of path) {
				const heads = activeKids(node)
				if (heads.length > 1) for (const kid of heads) pathKeep.add(kid)
			}
			// 展开中的分支头必须留下：父节点留在 pathKeep 只保证“分叉点”还在，
			// 分支头自己不是关键节点时仍可能被 compactPath 折成 …n…，rail 就没有
			// ┌ / ┬ 可画，也无从在拐角挂“折叠分支”点击区。
			for (const node of nodes) for (const open of node.openBranches || []) pathKeep.add(open.root)
			// 手动展开的分支内部还有分叉时，分叉的直接孩子就是下一级分支头。
			// 它们必须在这里进 pathKeep：等 compactPath 把它们折成 …n… 之后，
			// 末尾补 openBranches 也救不回来，rail 上自然点不到二级折回。
			for (const [parent, kid] of forkHeads) if (expanded.has(parent.key)) pathKeep.add(kid)
			const gapPath = (parent, hidden, next) => {
				const count = hidden.filter((node) => node.entry !== undefined).length
				if (count === 0 && next === undefined) return false
				// 1–3 个节点直接显示，不折成 …n…；4 个以上才值得用省略段换行。
				if (count > 0 && count < GAP_MIN) return false
				const gap = {
					key: 'fold:' + parent.key + ':path:' + (hidden[0] === undefined ? 'tail' : hidden[0].key), kind: 'summary', synthetic: 'gap', label: count > 99 ? 'n' : String(count),
					session: parent.session, entry: undefined, parent, children: next === undefined ? [] : [next], depth: parent.depth + 1,
					hiddenNodes: hidden.filter((node) => node.entry !== undefined), count, tree: parent.tree,
				}
				if (next !== undefined) { detach(next); next.parent = gap }
				if (hidden[0] !== undefined) parent.children = parent.children.filter((kid) => kid !== hidden[0])
				for (const one of hidden) removed.add(one)
				parent.children.push(gap)
				nodes.push(gap)
				return true
			}
			const compactPath = (parent) => {
				for (const kid of activeKids(parent)) {
					if (pathKeep.has(kid)) { compactPath(kid); continue }
					const hidden = [kid]
					let at = kid
					let next
					while (true) {
						const kids = activeKids(at)
						if (kids.length === 0) break
						if (kids.length > 1) { pathKeep.add(at); hidden.pop(); next = at; break }
						if (pathKeep.has(kids[0])) { next = kids[0]; break }
						hidden.push(kids[0])
						at = kids[0]
					}
					const folded = gapPath(parent, hidden, next)
					if (folded === false) for (const one of hidden) pathKeep.add(one)
					if (next !== undefined) compactPath(next)
				}
			}
			if (!expandAllNodes) compactPath(root)

		// 把折掉的子树从 children 里摘掉。
			for (const node of nodes) node.children = node.children.filter((kid) => !removed.has(kid))
			for (let i = nodes.length - 1; i >= 0; i -= 1) if (removed.has(nodes[i])) nodes.splice(i, 1)
			// 同一个节点可能被 gap 重新挂走，但旧父亲的 children 数组里还留着一个引用。
			// 统一按 parent 指针归一化，避免一个节点被两条父链同时排进（4c:48→…→50 的回折线）。
			for (const node of nodes) node.children = (node.children || []).filter((kid) => kid.parent === node)
			// 折叠会改变行数：重新按父子关系压一遍 depth。
			const walk = (node, depth) => {
				node.depth = depth
				for (const kid of node.children) walk(kid, depth + 1)
			}
			walk(root, 0)
			// 省略段把 tail 挂到 gap 下面时，tail 可能还留着旧的 depth（旧父链已不在图上），
			// 递归 walk 走不到它，rail 就会把同一个分支的头和尾画在同一行。
			// 这里按 parent 指针再压一遍，直到没有节点的 depth 与父节点不一致。
			for (let pass = 0; pass < nodes.length; pass += 1) {
				let changed = false
				for (const node of nodes) {
					if (node.parent === undefined) continue
					const want = node.parent.depth + 1
					if (node.depth !== want) { node.depth = want; changed = true }
				}
				if (!changed) break
			}

			// 最后一遍：给所有还看得见的分支头补折回热区。一级分支在上面已登记；
			// 这里用折叠前的 forkHeads，而不是看最后的 children.length —— 二级分支
			// 压到最后往往只剩自己一个孩子可见，单看当前 children 已经认不出它是分叉。
			const shown = new Set(nodes)
			const addOpen = (node, kid) => {
				if (node === undefined || kid === undefined || node.synthetic !== undefined) return
				if (!shown.has(node) || !shown.has(kid)) return
				const list = (node.openBranches || []).filter((open) => shown.has(open.root))
				if (!list.some((open) => open.root === kid)) {
					list.push({ root: kid, manual: expanded.has(kid.key), strong: strong(kid), distance: Math.abs((anchor === undefined ? 0 : anchor.depth) - node.depth), time: kid.entry === undefined ? 0 : (kid.entry.time || 0) })
				}
				node.openBranches = list
			}
			for (const [node, kid] of forkHeads) addOpen(node, kid)
			for (const node of nodes) {
				const kids = (node.children || []).filter((kid) => kid.synthetic === undefined)
				if (kids.length > 1) for (const kid of kids) addOpen(node, kid)
			}
		}

		/**
		 * 把一棵会话森林摊成带 (column, depth) 坐标的节点图。一个节点 = (会话, 自有轮次)。
		 *
		 * 四步：① 连节点 ② 算 depth ③ 定高亮范围 ④ 算 column。
		 *
		 * 小例子（父有 1-2-3-4，子从第 2 轮岔出、自有 3'-4'）：
		 *     column  1        0
		 *     depth2           2
		 *     depth3   3'      3      ← 同高度，这就是"两个 3 该并排"
		 *     depth4   4'      4
		 *   切到子分支时只有颜色变，列不动。
		 * @param sessions - 本对话的分支（已过滤）
		 * @param currentId - 当前会话
		 * @param cuts - 被"分离"的节点 key 集合（`cutSet` 的结果）
		 * @param adopted - 认领表 `{会话 id: 剪点 key}`：在拆出去那棵树的前缀上开出来的会话归哪棵
		 * @param tree - 这棵树的编号（`treeOf` 的结果，合并过的树就是被并进去那棵的树根会话 id）；
		 *   不给就取最早建的那条无父会话
		 * @param focusKey - 焦点节点 key；它的祖先链占 column 0。不给就退回当前会话最深的节点
		 * @param foldOptions - 横向折叠：{maxBranchColumns, favorites, focusMode, collapsed}
		 * @returns {nodes, maxDepth, maxColumn, owner}；`owner` 是现在站着的这棵树的剪点 key，没拆过就是树根 key
		 */
		function buildGraph(sessions, currentId, cuts, adopted, tree, focusKey, foldOptions) {
			const byId = indexOf(sessions)
			const ownTurns = (session) => (session.turns || []).filter((entry) => !entry.inherited)

			// 父在前、子在后，保证接线时父节点已经建好
			const ordered = []
			const emitted = new Set()
			const emit = (session) => {
				if (emitted.has(session.id)) return
				if (session.parentId !== undefined && byId.has(session.parentId)) emit(byId.get(session.parentId))
				emitted.add(session.id)
				ordered.push(session)
			}
			for (const session of sessions) emit(session)

			// 树根空节点的 key 按树区分（改名 / 收藏都按 key 存，共用一个 key 就是一改全改）。
			// 两条不变式：同一棵树站在哪条分支上看都一样；两棵不同的树不一样。
			// 所以认的是"这棵树是谁"，不是 ordered[0] —— 后者跟着传进来的顺序走；
			// 而且合并后要认**被并进去**的那棵（groupOf 的目标），否则把一棵更早的树并进来，
			// 原来给空节点起的名字就丢了。groupOf 只有调用方有，所以由它传 `tree`；
			// 没传就退到"最早建的那条无父会话"，单棵树上两者一致。
			const heads = ordered.filter((session) => session.parentId === undefined || !byId.has(session.parentId))
			const eldest = heads.reduce((best, session) => (best === undefined || (session.createdAt || 0) < (best.createdAt || 0) ? session : best), undefined)
			const treeId = typeof tree === 'string' && tree.length > 0 ? tree : eldest && eldest.id
			const root = { key: rootKeyOf(treeId), kind: 'empty', root: true, session: ordered[0], entry: undefined, parent: undefined, children: [], depth: 0 }
			let nodes = [root]
			const nodeOf = new Map()
			const attachOf = new Map() // 会话 → 它挂在哪个节点下
			const liveKeyOf = new Map() // 会话 → 最后一个还在对话里的节点 key

			// ① 连节点 + ② 算 depth
			for (const session of ordered) {
				let anchor = root
				if (session.parentId !== undefined && byId.has(session.parentId)) {
					const hit = nodeOf.get(keyOf(session.parentId, session.forkTurn))
					// forkTurn 落在父分支的继承段里（爷爷辈岔出来的）→ 退到父分支自己的挂载点
					anchor = hit || attachOf.get(session.parentId) || root
				}
				attachOf.set(session.id, anchor)

				// 撤回过的轮次不能当"下一轮的父亲"：它已经不在对话里了。
				// previous = 上一个画出来的节点（含撤回的），live = 上一个**还在对话里**的节点。
				// 于是撤回的那一段自己串成一条支线，撤回之后新发的轮次接回 live —— 也就是
				// 1-2-3-4（撤回）-5 画成 1-2-3-4 和 1-2-3-5 两条，而不是一条 1-2-3-4-5。
				let previous = anchor
				let live = anchor
				for (const entry of ownTurns(session)) {
					const rewound = entry.rewound === true
					// 答到一半被中止、然后撤回 —— 这一轮什么都没留下，节点直接不画。
					// key 仍指到最近还活着的祖先，免得有分支正好从这一轮岔出去、找不到挂载点。
					if (rewound && entry.done !== true) {
						nodeOf.set(keyOf(session.id, entry.turn), live)
						continue
					}
					const parent = rewound ? previous : live
					const node = {
						// 原生压缩区间里的旧轮也画成压缩角色：它们已经不在模型原文里了。
						// compact 是"这一轮执行了压缩"，compacted 是"这一轮被压缩覆盖"。
						key: keyOf(session.id, entry.turn), kind: entry.compact || entry.compacted ? 'compact' : 'normal',
						session, entry, rewound, parent, children: [], depth: parent.depth + 1,
					}
					parent.children.push(node)
					nodes.push(node)
					nodeOf.set(node.key, node)
					previous = node
					if (!rewound) { live = node; liveKeyOf.set(session.id, node.key) }
				}
				// 【未读】这条会话跑完了、而你当时没在看它（宿主会话列表里的 `completed`）：
				// 它最后一轮标成未读，树上是个绿点。打开这条会话宿主就清掉 completed，
				// 节点自然变回普通 —— "读过"的判据交给宿主，两边一致。压缩节点不盖：它自己的记号更要紧。
				if (session.completed === true && live !== anchor && live.kind === 'normal') live.kind = 'unread'
			}

			// ③ 剪边：被"分离"的节点断开与父亲的连接，自成一棵树。
			//
			// 判据是**图上的分叉**，不是会话边界 —— "会话自己的下一轮"和"fork 出来的新会话"
			// 在图上都只是某个节点的一个孩子，凭什么只准剪后者？
			//
			// 剪在 N：新树 = 根到 N 父亲那段路径（前缀，照抄）+ N 的整棵子树；
			//         旧树 = 原树扣掉 N 的子树。
			// 所以每个节点归属于"它头顶最近的那个被剪节点"，没有就归 root。
			const cutAt = cuts instanceof Set ? cuts : new Set(cuts || [])
			// 标出剪缝本身：分离完新树里照抄了根到剪点父亲的前缀，所以剪缝**看得见**，
			// 接回去接到哪一目了然 —— 这个标记就是给那个「接回去」按钮用的
			for (const node of nodes) if (node !== root) node.cut = cutAt.has(node.key)

			// 【认领】拆出去的树里，前缀那几个节点仍然属于旧会话。在前缀上按 ＋ 开出来的分支，
			// 父亲是旧会话、岔路点落在前缀段，按血缘算就掉回旧树 —— 用户在新树里开的分支，
			// 一按下去整棵树换成了旧的（youli42 报的 issue #4）。
			// 所以 shape.json 多记一张 `adopted`：{新会话: 剪点 key}。新会话的**头一个自有节点**
			// 归到剪点所在的那棵树，后面的节点照常跟着父亲走。
			//
			// ⚠️ 归的是"剪点所在的那棵"（`owner(剪点)`），不是剪点本身：剪缝要是后来又接回去了，
			//    剪点自己也归回旧树，认领的那条会话就该一起回去 —— 不然它会凭空消失。
			//    再拆一次，两边又一起出来。认领记录本身不用改。
			const adoptedBy = adopted !== null && typeof adopted === 'object' ? adopted : {}
			const headOf = new Map() // 会话 → 它画出来的头一个自有节点
			for (const node of nodes) if (node !== root && !headOf.has(node.session.id)) headOf.set(node.session.id, node)
			const ownerOf = new Map([[root, root]])
			/** 一个节点归哪棵树：头顶最近的那个剪点；认领过的会话头节点改看剪点那边。 */
			const owner = (node, seen) => {
				const hit = ownerOf.get(node)
				if (hit !== undefined) return hit
				const guard = seen || new Set()
				if (node === undefined || guard.has(node)) return root // 手改坏的 shape.json 不许把建图挂死
				guard.add(node)
				let out
				if (node.cut) out = node
				else {
					const want = adoptedBy[node.session.id]
					const target = typeof want === 'string' && headOf.get(node.session.id) === node ? nodeOf.get(want) : undefined
					out = target !== undefined && target !== node ? owner(target, guard) : owner(node.parent, guard)
				}
				ownerOf.set(node, out)
				return out
			}
			for (const node of nodes) owner(node)

			// 全森林的树级描述：按归属节点分组，给森林选择器用。
			// 这里必须算在**过滤之前** —— 过滤之后只剩当前树，别的树就没了。
			// 前缀节点（拆出去的树照抄的那段根到剪点父亲）不算某棵树的归属会话；
			// 它们只是显示时借用，树级名字 / 默认分支只看真正归这棵树的节点。
			const treeInfo = new Map()
			// 每条会话最后一次落到哪个树归属：用来判断这棵树还能不能打开。
			// 剪开之后旧树可能只剩前缀，任何会话的尾巴都归剪开树；这种树只保留标注，
			// 不放进森林列表，否则点它只会打开另一棵树（看起来像点错了）。
			const sessionTips = new Map()
			// 同一个 root 下面可能挂着好几条无父会话：它们是**各自的树**，不是一个空节点的
			// 几个分支。森林层要按"最上面那条无父会话"分树，不能被共用的 root 并成一棵。
			const rootBranchOf = (node) => {
				let top = node
				while (top !== undefined && top !== root && top.parent !== undefined && top.parent !== root) top = top.parent
				return top !== undefined && top !== root && top.parent === root ? top : undefined
			}
			const noteTree = (node) => {
				const ownerNode = node === root ? root : ownerOf.get(node) || root
				const top = ownerNode === root ? rootBranchOf(node) : undefined
				const key = ownerNode === root ? rootKeyOf((top && top.session && top.session.id) || (root.session && root.session.id) || treeId) : treeKeyOf(ownerNode.key)
				let info = treeInfo.get(key)
				if (info === undefined) {
					info = {
						key,
						ownerKey: ownerNode === root ? (top ? top.key : root.key) : ownerNode.key,
						rootSessionId: ownerNode === root ? ((top && top.session && top.session.id) || (root.session && root.session.id)) : ownerNode.session.id,
						sessions: new Set(),
						lastSessionId: undefined,
						lastAt: 0,
					}
					treeInfo.set(key, info)
				}
				const session = node.session
				if (session !== undefined && session !== null && typeof session.id === 'string') info.sessions.add(session.id)
				const entry = node.entry
				const at = entry !== undefined && entry !== null && Number.isFinite(entry.time) ? entry.time : 0
				if (entry !== undefined && entry !== null && entry.rewound !== true) {
					if (info.lastSessionId === undefined || at > info.lastAt) {
						info.lastSessionId = session !== undefined && session !== null ? session.id : info.rootSessionId
						info.lastAt = at
					}
				}
				if (session !== undefined && session !== null && typeof session.id === 'string' && entry !== undefined && entry !== null && entry.rewound !== true) {
					const tip = sessionTips.get(session.id)
					if (tip === undefined || at > tip.at) sessionTips.set(session.id, { key, at })
				}
				return info
			}
			noteTree(root)
			for (const node of nodes) if (node !== root) noteTree(node)
			const allTrees = [...treeInfo.values()].map((info) => {
				// 只有“尾巴真的落在这棵树里”的会话才能把这棵树打开。剪开后的旧树
				// 可能只剩前缀，任何会话的尾巴都归剪开树；这种树不放进森林列表。
				const navigableSessions = [...info.sessions].filter((id) => {
					const tip = sessionTips.get(id)
					return tip !== undefined && tip.key === info.key
				})
				let defaultSessionId = info.rootSessionId
				let bestAt = -1
				for (const id of navigableSessions) {
					const tip = sessionTips.get(id)
					if (tip !== undefined && tip.at > bestAt) {
						bestAt = tip.at
						defaultSessionId = id
					}
				}
				return {
					key: info.key,
					ownerKey: info.ownerKey,
					rootSessionId: info.rootSessionId,
					sessions: [...info.sessions],
					navigableSessions,
					navigable: navigableSessions.length > 0,
					defaultSessionId,
					lastAt: info.lastAt,
				}
			})

			// 站在哪棵上：取当前会话最深的那个节点所属的那棵。
			// 这条会话一轮都还没有（刚 fork / 刚新建）就站在它**将要挂上去**的地方：
			// 认领过的看剪点，否则看挂载点 —— 不然刚开的分支在说第一句话之前会先显示成旧树。
			let here
			for (const node of nodes) if (node !== root && node.session.id === currentId && (here === undefined || node.depth > here.depth)) here = node
			let mine
			if (here !== undefined) mine = owner(here)
			else {
				const want = adoptedBy[currentId]
				const target = typeof want === 'string' ? nodeOf.get(want) : undefined
				mine = target !== undefined ? owner(target) : owner(attachOf.get(currentId) || root)
			}

			if (mine !== root || cutAt.size > 0) {
				const keep = new Set()
				for (const node of nodes) if (ownerOf.get(node) === mine) keep.add(node)
				// 前缀：从被剪点的父亲一路抄到根（只抄这条链，不带它身上挂的别的岔路）
				for (let node = mine.parent; node !== undefined; node = node.parent) keep.add(node)
				nodes = nodes.filter((node) => keep.has(node))
				for (const node of nodes) node.children = node.children.filter((kid) => keep.has(kid))
			}
			// 每个节点归哪棵（剪点 key；没拆过就是树根 key）。前缀节点的 `tree` 和整张图的 `owner`
			// 不一样 —— Rail 靠这个判断"在前缀上开的分支要不要认领"。
			for (const node of nodes) node.tree = (ownerOf.get(node) || root).key

			// ③.5 横向折叠：当前路径也只显示窗口 + 关键节点，其余折成数字省略段。
			//     折叠发生在分列之前 —— 省略节点也要占一行 / 参与紧凑树排布，不能等画完再遮挡。
			// 全局编号按时间排：每条分支各自从 1 数会撞车（父的 #3 和子的 #3 是两个节点）
			const timed = nodes.filter((node) => node.entry !== undefined).sort((left, right) => (left.entry.time || 0) - (right.entry.time || 0))
			timed.forEach((node, index) => {
				node.no = index + 1
			})

			// 关键节点是图节点的一个字段，不是渲染时按类别临时判断。
			// 分支折叠、显示标记都只认这个字段，避免各类节点各写一套条件。
			let latestQuestion
			{
				const nav = foldOptions && foldOptions.keyNodes instanceof Set ? foldOptions.keyNodes : new Set()
				// 手动展开的分支头也算导航关键节点：它现在在树上，下一帧不能被路径压缩折掉；
				// 用户折回时 expanded 里没有这个 key，这里自然恢复成普通节点。
				const expandedKeys = foldOptions && foldOptions.expanded instanceof Set ? foldOptions.expanded : new Set()
				const collapsedKeys = foldOptions && foldOptions.collapsed instanceof Set ? foldOptions.collapsed : new Set()
				// 展开分支的最后一个节点也当导航关键节点：分支头在，尾巴也要在；
				// 折回时 expanded 里没有这个 key，尾巴自然退出清单。
				const branchTails = new Set()
				for (const key of expandedKeys) {
					if (collapsedKeys.has(key)) continue
					const head = nodeOf.get(key)
					if (head === undefined) continue
					const last = liveKeyOf.get(head.session.id)
					if (last !== undefined) branchTails.add(last)
				}
				const marked = foldOptions && foldOptions.markedKeys instanceof Set ? foldOptions.markedKeys : new Set()
				const keyFavorites = foldOptions && foldOptions.favorites instanceof Set ? foldOptions.favorites : new Set()
				// 当前主干：树里最后一次**提问**，从它往树根回溯的整条链。
				// 用提问而不是回答：发送后新节点立刻成为主干末端，不必等回答回来再改标记。
				for (const node of nodes) {
					if (node.entry === undefined || node.entry.inherited === true || node.entry.rewound === true) continue
					// 不看 prompt：新节点可能只有 turn/start，问题正文还没落盘；
					// 它仍然必须是「最后提问」，否则标记会停在上一个节点。
					// ⚠️ seq 只在**同一个会话**里可比。fork 出来的子会话从自己的 seq 1 开始，
					//    拿子会话的 seq 和父会话的 seq 比，会把旧父分支永久判成“最后提问”。
					//    跨会话只能看墙钟时间；同一时间再优先当前会话 / 更晚的轮次。
					const at = Number.isFinite(node.entry.time) ? node.entry.time : 0
					const was = latestQuestion === undefined ? -1 : (Number.isFinite(latestQuestion.entry.time) ? latestQuestion.entry.time : 0)
					if (latestQuestion === undefined || at > was) {
						latestQuestion = node
					} else if (at === was) {
						const sameSession = node.session.id === latestQuestion.session.id
						const nodeCurrent = node.session.id === currentId
						const wasCurrent = latestQuestion.session.id === currentId
						if ((nodeCurrent && !wasCurrent) || (sameSession && node.entry.turn > latestQuestion.entry.turn)) latestQuestion = node
					}
				}
				const mainline = new Set()
				for (let node = latestQuestion; node !== undefined; node = node.parent) mainline.add(node)
				for (const node of nodes) {
					const reasons = []
					if (mainline.has(node)) reasons.push('mainline')
					if (node === latestQuestion) reasons.push('question')
					if (node.entry !== undefined) {
						if (nav.has(node.key) || expandedKeys.has(node.key) || branchTails.has(node.key)) reasons.push('navigation')
						if (keyFavorites.has(node.key)) reasons.push('favorite')
						if (marked.has(node.key)) reasons.push('marked')
						if (node.kind === 'unread') reasons.push('unread')
						// running 只标这条会话最后还活着的节点；整条会话的每一轮都标，会让
						// 一个正在跑的长分支全部变成关键节点，折叠直接失效。
						if (node.session.running === true && liveKeyOf.get(node.session.id) === node.key) reasons.push('running')
					}
					node.keyReasons = reasons
					node.keyNode = reasons.length > 0
				}
			}

			if (foldOptions !== undefined && foldOptions !== null) {
				foldBranches(nodes, root, {
					focus: typeof focusKey === 'string' ? nodeOf.get(focusKey) : undefined,
					currentId,
					maxBranches: foldOptions.maxBranchColumns,
					favorites: foldOptions.favorites,
					keyNodes: foldOptions.keyNodes,
					navSessions: foldOptions.navSessions,
					expanded: foldOptions.expanded,
					collapsed: foldOptions.collapsed,
					collapseAll: foldOptions.collapseAll,
					expandAllNodes: foldOptions.expandAllNodes,
					focusMode: foldOptions.focusMode,
				})
			}

			// ④ 高亮范围：给血缘链上每个会话记一个"轮次上限"，
			//    从当前会话往祖先走，上限取一路上岔路点的**最小值**。
			//    （A→B→C→D 时 D 只继承 C 的前 2 轮而 C 继承 B 的前 3 轮，
			//     那么 B 的第 3 轮不在 D 的对话里 —— 只看相邻一层会多算。）
			// ⚠️ 别改回"沿 node.parent 往上爬"，会跳过节点（DESIGN.md §5）。
			//    岔路点缺失时不设限，宁可多亮不要少亮。
			const limitOf = new Map()
			let running = Infinity
			for (let item = byId.get(currentId); item !== undefined && !limitOf.has(item.id); item = byId.get(item.parentId)) {
				limitOf.set(item.id, running) // 当前会话拿到 Infinity = 自有轮次全要
				if (item.forkTurn !== undefined) running = Math.min(running, item.forkTurn)
			}

			// ⑤ 算 column —— 右缘固定给焦点继承链（focusKey），其余分支往左排。
			//    焦点变化会重排；导轨本来就按焦点事件重画，这是有意的。
			//    必须排在剪边**之后**：剪掉的子树不该再占着列宽。
			//
			// 【为什么不是"来一条新分支就发一个新列号"】那是最早的写法：深度优先走一遍，
			// 遇到岔路就 `nextColumn += 1`，发出去的号永不回收。它保证了一件要紧的事 ——
			// **一棵子树占一段连续的列**，于是连线永远不会从别的节点头顶压过去。
			// 但它从不回收，所以深处才出现的分支会先占掉小列号，把浅处那条挤到更外面，
			// 中间空出一整列。用户 报的就是这个：
			//
			//     主干 1-2-3-4，5 从 1 岔出；然后在 3 后面再开一个 6
			//       col2 col1 col0            col1 col0
			//   d1     ·    ·    1        d1     ·    1
			//   d2     5    ·    2   →    d2     5    2     ← 5 不该被挤出去，
			//   d3     ·    ·    3        d3     ·    3        col1 那个洞底下还横穿着
			//   d4     ·    6    4        d4     6    4        一条 3→6 的线，很难看
			//
			// 【换成什么】Reingold–Tilford 那套**紧凑树**（tidy tree，1981 年那篇，
			// d3.tree / graphviz 用的都是它的后裔）。换掉的只是"往外挪多少"这一步：
			// 每棵子树先各自排好，再让兄弟子树**按轮廓**互相贴紧 —— 一条只有一行的短支线，
			// 可以整个嵌进旁边那棵子树空着的那几行里，而不是白占一整列。
			//
			// ⚠️ 试过 git 提交图那套泳道复用（`git log --graph` / GitKraken）。洞是没了，
			//    但它是给 **DAG** 用的，允许连线交叉；我们这儿有一条"连线不许压过任何节点"的
			//    硬约束（test.mjs 断言 5b），压测里它当场画出从别人头顶压过去的横线。
			//    树就该用树的算法。

			// 当前路径链：本树最后一次提问一路到根。分列时把这条链固定当主干（column 0），
			// 其余展开的分支一律往左排。最后一次提问可能落在当前会话的子分支里，
			// 那条链才是当前路径；不能只取 currentId 自己的最后一轮。
			// 没有提问节点时退回 focusKey（旧数据 / 空树保护）。
			const pinPath = !(foldOptions && foldOptions.pinCurrentPath === false)
			const spine = new Set()
			// 设置关掉时回到旧规则：有焦点用焦点链，否则按同会话延续选主干。
			let spineAt = pinPath
				? (latestQuestion !== undefined ? latestQuestion : (typeof focusKey === 'string' ? nodeOf.get(focusKey) : undefined))
				: (typeof focusKey === 'string' ? nodeOf.get(focusKey) : undefined)
			for (let node = spineAt; node !== undefined; node = node.parent) spine.add(node)

			/** 兄弟分支的固定顺序：首节点全局编号小的靠右，其次用会话创建时间。 */
			const orderOf = (one) => (Number.isFinite(one.no) ? one.no : (one.entry === undefined || !Number.isFinite(one.entry.time) ? (one.session.createdAt || 0) : one.entry.time))

			/**
			 * 一棵子树的**轮廓**：行 → 这一行用到的最外侧那一列（相对子树根那一列）。
			 *
			 * 这就是 Reingold–Tilford 紧凑树的核心数据。有了它，兄弟子树才能"贴着彼此的
			 * 凹凸互相嵌进去"，而不是各占一整段互不相让的列。
			 */
			const layoutColumns = () => {
				const outline = (node) => {
					const edge = new Map([[node.depth, 0]])
					// 兄弟分支按「分支首节点的全局编号」从小到大排；编号相同再用会话创建时间兜底。
					// 分列时 trunk 先钉在 col0，其余按这个顺序依次获得 col1、col2……，
					// 所以编号小的分支固定更靠右，不会随重绘 / 点击顺序抖动。
					const branchOrder = (one) => (Number.isFinite(one.no) ? one.no : (one.entry === undefined || !Number.isFinite(one.entry.time) ? (one.session.createdAt || 0) : one.entry.time))
					const kids = node.children.slice().sort((left, right) => branchOrder(left) - branchOrder(right) || (left.session.createdAt || 0) - (right.session.createdAt || 0))
					if (kids.length === 0) return edge
					// ⚠️ 撤回掉的那一轮虽然也是"本会话的延续"，但它是条废弃支线，
					//    让它占住主列的话，还活着的下一轮反而被挤到旁边去了。
					const same = (kid) => kid.session.id === node.session.id
					// 焦点链优先当主干；链外节点仍按「同会话延续优先、其次最早孩子」选 trunk。
					const trunk = kids.find((kid) => spine.has(kid)) || kids.find((kid) => same(kid) && kid.rewound !== true) || kids.find(same) || kids[0]

					const shape = new Map()
					for (const kid of kids) shape.set(kid, outline(kid))
					const paste = (from, shift) => {
						for (const [row, at] of from) edge.set(row, Math.max(edge.get(row) ?? -1, at + shift))
					}

					trunk.column = 0 // 延续那条继承本列，主干天然是直线
					paste(shape.get(trunk), 0)
					for (const kid of kids) {
						if (kid === trunk) continue
						// 挪到刚好躲开已经放好的那些兄弟：它子树用到的每一行都要让开，
						// **外加父节点那一行** —— 拐进来的那一下会占住那一格（先横后竖）。
						let shift = (edge.get(node.depth) ?? -1) + 1
						for (const [row] of shape.get(kid)) shift = Math.max(shift, (edge.get(row) ?? -1) + 1)
						kid.column = Math.max(shift, 1) // 岔路只许往外长，不许压回主干那一列
						paste(shape.get(kid), kid.column)
						edge.set(node.depth, Math.max(edge.get(node.depth) ?? -1, kid.column)) // 拐弯那一格也占着
					}
					return edge
				}
				outline(root)

				// 上面算的是**相对父亲**的列，从根往下累加成绝对列
				root.column = 0
				const settle = (node) => {
					for (const kid of node.children) {
						kid.column += node.column
						settle(kid)
					}
				}
				settle(root)
				let most = 0
				for (const node of nodes) most = Math.max(most, node.column || 0)
				return most
			}
			let maxColumn = layoutColumns()
			// 列预算：上面按“分支条数”初选之后，再用真实列数收一次口。
			// 只折自动展开的分支；用户手动展开的允许超预算，当前链自身超预算也不折。
			// “展开所有分支”是一次性手动展开，不能再被列预算折掉任何一条。
			const columnBudget = foldOptions && Number.isFinite(foldOptions.maxBranchColumns) ? foldOptions.maxBranchColumns : 0
			// 只要存在用户显式展开的分支，列预算就不收口：否则一折回某条，
			// 别的已展开分支会被自动折掉，看起来就像“直接收起所有分支”。
			const skipBudget = foldOptions && (foldOptions.expandAll === true || foldOptions.expandAllNodes === true || (foldOptions.expanded instanceof Set && foldOptions.expanded.size > 0))
			if (skipBudget !== true && columnBudget > 0 && maxColumn > columnBudget) {
				while (maxColumn > columnBudget) {
					let pick
					for (const node of nodes) {
						for (const open of node.openBranches || []) {
							if (open.manual === true) continue
							if (pick === undefined || open.distance > pick.distance || (open.distance === pick.distance && open.time < pick.time)) pick = { node, open }
						}
					}
					if (pick === undefined) break
					const parent = pick.node
					const branchRoot = pick.open.root
					parent.openBranches = (parent.openBranches || []).filter((one) => one !== pick.open)
					const list = parent.branchRoots || []
					list.push(branchRoot)
					parent.branchRoots = list
					parent.children = parent.children.filter((kid) => kid !== branchRoot)
					const dropped = new Set()
					const stack = [branchRoot]
					while (stack.length > 0) {
						const at = stack.pop()
						if (at === undefined || dropped.has(at)) continue
						dropped.add(at)
						if (Array.isArray(at.children)) stack.push(...at.children)
					}
					nodes = nodes.filter((node) => !dropped.has(node))
					maxColumn = layoutColumns()
				}
			}



			let maxDepth = 0
			for (const node of nodes) {
				// 根部那个空节点永远算在路径上
				// 撤回掉的轮次恒不在路径上——它就在当前会话里，limitOf 是 Infinity，
				// 不挡一下的话整条废弃支线会跟着亮成"当前路径"。
				node.active =
					node.synthetic !== undefined
						? false
						: node.entry === undefined
							? true
							: node.rewound !== true && node.entry.turn <= (limitOf.has(node.session.id) ? limitOf.get(node.session.id) : -1)
				// 能不能分离：一路往上只要有哪个祖先有多个孩子就能。
				// 父在前子在后遍历，所以这里可以直接吃父亲算好的结果 —— O(1)，
				// 不用点击时再回溯，也不会因为别处新增/分离而过期。
				node.canDetach = node.synthetic === undefined && node.parent !== undefined && (node.parent.children.length > 1 || node.parent.canDetach === true)
				maxDepth = Math.max(maxDepth, node.depth)
				maxColumn = Math.max(maxColumn, node.column || 0)
			}
			// 当前这棵树的树归属键。剪开的树用树自己的 key，不再和旧树共用 `root:<会话>`；
			// allTrees 已经在过滤前算好，不需要跟着改。
			root.key = treeKeyOf(mine.key)
			return {
				nodes,
				maxDepth,
				maxColumn,
				owner: mine.key,
				treeKey: root.key,
				allTrees,
				allBranchKeys: root.allBranchKeys || [],
				// 当前脊柱（根 → 本树最后一次提问）落在哪条会话上。根节点点击生成分支摘要时
				// 会把它排在最前；rail 也用它把脊柱分支的名字挂到根节点的提示上。
				spineKey: spineAt === undefined ? undefined : spineAt.key,
				spineSessionId: spineAt === undefined ? undefined : spineAt.session.id,
			}
		}

		/**
		 * 全森林的树级描述（不建图，只按树归属键分组）。
		 *
		 * Rail 只把**当前树**的会话喂给 buildGraph；别的树不能混进当前树的图里，
		 * 否则它们会变成当前根节点下的隐藏分支，点一下还会跳到别的会话。
		 * 这里给森林选择器提供"还有哪些树"，当前树仍以 buildGraph 的 allTrees 为准
		 * （那里才有剪开树 / 前缀 / 认领的完整信息）。
		 * @param sessions - 本 cwd 下全部可见会话
		 * @param groupOf - 合并登记表
		 * @returns {Array<{key,rootSessionId,sessions,navigableSessions,navigable,defaultSessionId,lastAt}>}
		 */
		function forestTrees(sessions, groupOf) {
			const byId = indexOf(sessions)
			const groups = new Map()
			for (const session of sessions) {
				if (session === undefined || session === null || typeof session.id !== 'string') continue
				const treeId = treeOf(byId, groupOf, session.id)
				if (typeof treeId !== 'string' || treeId === '') continue
				let group = groups.get(treeId)
				if (group === undefined) {
					group = { treeId, sessions: [], defaultSessionId: treeId, lastAt: 0 }
					groups.set(treeId, group)
				}
				group.sessions.push(session.id)
				let latest = -1
				for (const entry of session.turns || []) {
					if (entry === undefined || entry === null || entry.inherited === true || entry.rewound === true) continue
					const at = Number.isFinite(entry.time) ? entry.time : 0
					if (at > latest) latest = at
				}
				if (latest >= 0 && latest >= group.lastAt) {
					group.lastAt = latest
					group.defaultSessionId = session.id
				}
			}
			return [...groups.values()].map((group) => {
				const navigableSessions = group.sessions.filter((id) => {
					const session = byId.get(id)
					return (session.turns || []).some((entry) => entry !== undefined && entry !== null && entry.inherited !== true && entry.rewound !== true)
				})
				return {
					key: rootKeyOf(group.treeId),
					rootSessionId: group.treeId,
					sessions: group.sessions,
					navigableSessions,
					navigable: navigableSessions.length > 0,
					defaultSessionId: navigableSessions.includes(group.defaultSessionId) ? group.defaultSessionId : (navigableSessions[0] || group.treeId),
					lastAt: group.lastAt,
				}
			})
		}

		/**
		 * 顶部快捷树图标的固定顺序。
		 *
		 * 和 dsh-wide-dock 的 rail 快捷键同一套规则：槽位是**本 boot 第一次看到这棵树**
		 * 的顺序，活动 / 切树 / 收藏都不改变槽位；当前树只保证在列表里，不置顶。
		 * 超过上限时按最后活动时间淘汰最久没动的那棵，当前树永远保留。
		 * @param trees - 全部可打开树（带 key / lastAt）
		 * @param membership - 除当前树外要常驻的树键（收藏、最近打开）
		 * @param currentKey - 当前树键；为空时不特殊照顾
		 * @param max - 常驻上限
		 * @param slots - 跨渲染共享的槽位表；函数只给没见过的树补槽位
		 * @returns 已排序的树对象，最多 max 个
		 */
		function orderForestQuick(trees, membership, currentKey, max, slots) {
			const list = Array.isArray(trees) ? trees.filter((tree) => tree !== undefined && tree !== null && typeof tree.key === 'string') : []
			const byKey = new Map(list.map((tree) => [tree.key, tree]))
			const seen = slots instanceof Map ? slots : new Map()
			let next = 0
			for (const value of seen.values()) if (Number.isFinite(value) && value >= next) next = value + 1
			for (const tree of list) if (!seen.has(tree.key)) seen.set(tree.key, next++)
			const rows = []
			const add = (key) => {
				const tree = byKey.get(key)
				if (tree !== undefined && !rows.includes(tree)) rows.push(tree)
			}
			add(currentKey)
			for (const key of Array.isArray(membership) ? membership : []) add(key)
			const slotOf = (tree) => {
				const slot = seen.get(tree.key)
				return Number.isFinite(slot) ? slot : Number.MAX_SAFE_INTEGER
			}
			const bySlot = (left, right) => slotOf(left) - slotOf(right) || (left.key < right.key ? -1 : 1)
			rows.sort(bySlot)
			const limit = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : 1
			if (rows.length > limit) {
				const current = rows.find((tree) => tree.key === currentKey)
				const others = rows.filter((tree) => tree !== current)
				// 最久没活动的最先淘汰；时间相同按 key，结果不随输入顺序抖。
				others.sort((left, right) => (left.lastAt || 0) - (right.lastAt || 0) || (left.key < right.key ? -1 : 1))
				const keep = current === undefined ? limit : limit - 1
				const survivors = others.slice(-keep)
				rows.length = 0
				if (current !== undefined) rows.push(current)
				rows.push(...survivors)
				rows.sort(bySlot)
			}
			return rows
		}

		/**
		 * 一个节点的**整棵子树**占了哪几列（含节点自己）。列号从右往左长，所以 `min` 是最右列，
		 * `max` 是最左列。紧凑树保证子树占一段连续列，因此话题切割线只画这一段就不会横穿
		 * 旁边并行的支线。
		 *
		 * 只用于布局，不改图；迭代遍历，深树也不会把调用栈压炸。
		 * @param node - 图节点
		 * @returns `{min, max}`，空节点退回 0..0
		 */
		function branchSpanOf(node) {
			if (node === undefined || node === null) return { min: 0, max: 0 }
			let min = Number.isFinite(node.column) ? node.column : 0
			let max = min
			const stack = Array.isArray(node.children) ? node.children.slice() : []
			while (stack.length > 0) {
				const one = stack.pop()
				if (one === undefined || one === null) continue
				const column = Number.isFinite(one.column) ? one.column : min
				if (column < min) min = column
				if (column > max) max = column
				if (Array.isArray(one.children)) stack.push(...one.children)
			}
			return { min, max }
		}

		// ===== elide.js ================================================

		/**
		 * 省略：只画离你正在看的那一轮足够近的节点，最外两圈鱼眼淡出。
		 *
		 * 「足够近」有两种量法，二选一（设置里那一排左右两半）：
		 *   · `'depth'` 按**层高差**：|自己的 depth − 基准点的 depth| ≤ N。一横排要么整排都在，
		 *     要么整排都不在。这是默认。
		 *   · `'step'`  按**树上无向步数**：父节点 1 步，父节点的另一个孩子 2 步。
		 */

		/**
		 * 鱼眼淡出：最外 `rings` 圈越画越小、越画越淡，到边界正好消失。
		 *
		 * 这是给"省略"收尾用的。以前是在剪断处画一个「⋯」，两个毛病：`⋯` 是**文字**，
		 * 和整张图的几何语言（点＋线）不是一套，糊在一堆小圆点里很扎眼；而且它只说"这里断了"，
		 * 不说断得有多软。现在换成不硬切 —— 树自己淡下去，边界处没有任何新元素。
		 *
		 * ⚠️ 淡出圈吃的是**半径自己的最外层**，不是额外往外多画两圈。
		 *    「12 步」说的就是最远画到 12 步：第 10 步以内正常，第 11 / 12 步淡出。
		 *    反过来（radius + rings）会让设置说谎，还凭空多占两行 —— 导轨本来就在压行高。
		 *
		 * 代价说清楚：一棵正好长到第 12 步就到头的树，末端也会淡，看着像"后面还有"。
		 *    换成"只有真被砍了才淡"的话，同一行里会出现一个亮叶子挨着一个淡节点，更怪。
		 *    按距离淡是鱼眼的本义（远＝不重要），不是"外面还有东西"的信号。
		 */
		const FADE = { rings: 2, scale: [1, 0.74, 0.52], alpha: [1, 0.66, 0.4] }

		/**
		 * 第 level 圈画多小、多淡。
		 * @param level - 0 = 正常，往外每圈 +1；超出 rings 的一律按最外圈算
		 * @returns `{scale, alpha}`，两者都 ∈ (0, 1]
		 */
		function fisheye(level) {
			const at = Math.min(Math.max(Math.trunc(level) || 0, 0), FADE.rings)
			return { scale: FADE.scale[at], alpha: FADE.alpha[at] }
		}

		/**
		 * 量法一：树上的无向步数，BFS 到 `limit` 为止。
		 * @param nodes - 全部节点（只用来兜底，真正走的是 parent/children）
		 * @param anchor - 起点
		 * @param limit - 最远走几步
		 * @returns Map<node, 步数>
		 */
		function stepsAway(nodes, anchor, limit) {
			const step = new Map([[anchor, 0]])
			const queue = [anchor]
			for (let head = 0; head < queue.length; head += 1) {
				const node = queue[head]
				const walked = step.get(node)
				if (walked >= limit) continue
				for (const near of [node.parent].concat(node.children)) {
					if (near === undefined || step.has(near)) continue
					step.set(near, walked + 1)
					queue.push(near)
				}
			}
			return step
		}

		/**
		 * 量法二：层高差。不看连通性 —— 同一层的节点整排一起去留，这正是这一档的意义。
		 * @param nodes - 全部节点
		 * @param anchor - 起点
		 * @param limit - 最多差几层
		 * @returns Map<node, 层高差>
		 */
		function layersAway(nodes, anchor, limit) {
			const out = new Map()
			for (const node of nodes) {
				const away = Math.abs(node.depth - anchor.depth)
				if (away <= limit) out.set(node, away)
			}
			return out
		}

		/**
		 * 按「离你正在看的那一轮多远」把太远的节点省略掉。
		 *
		 * 藏掉的行不留空档 —— depth 重新压实成连续的 row，否则省略了也腾不出地方。
		 *
		 * 小例子（线性 1..20，站在 10，limit 5）：两种量法在**一条直线**上是一样的 ——
		 *   留下 5..15；其中 7..13 正常画，6 和 14 缩到 74%、淡到 66%，5 和 15 缩到 52%、淡到 40%。
		 *   有岔路时才分家：B 分支上和你同层的那个节点，按层数算 0 层差（在），按步数可能差 20 步（不在）。
		 *
		 * @param nodes - buildGraph 出来的全部节点
		 * @param anchor - 从哪个节点量距离
		 * @param limit - 上限（步数 / 层高差）；<=0 表示不省略
		 * @param mode - `'depth'` 按层高差，其余（含省略不传）按步数
		 * @returns {shown, rowOf, dimOf, rows, hidden}
		 */
		function elide(nodes, anchor, limit, mode) {
			const shown = new Set()
			// 每个留下来的节点在第几圈淡出。0 = 正常画
			const dimOf = new Map()
			if (!(limit > 0) || anchor === undefined) {
				for (const node of nodes) {
					shown.add(node)
					dimOf.set(node, 0)
				}
			} else {
				for (const [node, away] of (mode === 'depth' ? layersAway(nodes, anchor, limit) : stepsAway(nodes, anchor, limit))) {
					shown.add(node)
					// 再套一层 min(away, …)：上限比 rings 还小时（配置文件里手改出来的），
					// 不加这层连基准点自己都会被淡掉 —— 你正看着的那一轮必须永远是实的。
					dimOf.set(node, Math.min(away, Math.max(0, FADE.rings - (limit - away))))
				}
			}

			const depths = [...new Set([...shown].map((node) => node.depth))].sort((left, right) => left - right)
			const rowOf = new Map(depths.map((depth, index) => [depth, index]))
			return { shown, rowOf, dimOf, rows: depths.length, hidden: nodes.length - shown.size }
		}

		/**
		 * 量距离的基准点：优先用正在看的那一轮，没有就退到当前路径最深的那个节点。
		 * @param nodes - 全部节点
		 * @param activeTurn - 现在滑到第几轮
		 */
		function anchorNode(nodes, activeTurn) {
			const focused = nodes.find((node) => isFocusedNode(node, activeTurn))
			if (focused !== undefined) return focused
			let deepest
			for (const node of nodes) if (node.active === true && (deepest === undefined || node.depth > deepest.depth)) deepest = node
			return deepest || nodes[0]
		}

		// ===== window.js ===============================================

		/**
		 * 纵向行窗口：固定行高之后，屏幕能放几行、窗口从第几行开始、滚到哪。
		 *
		 * 这是 P1「固定行高 + 行窗口」的纯算术部分，不碰 React / DOM / 设置。
		 * 目标语义（DESIGN.md「纵向：固定行高 + 行窗口」）：
		 *
		 *   · `visibleRows` 是窗口总行数（旧 `visibleDepth` 的新语义），0 = 不限；
		 *   · 窗口以焦点行为中心，头尾夹紧；
		 *   · 窗口比屏幕容量小：整块在可用高度里居中，不滚动；
		 *   · 窗口比屏幕容量大：占满容量，只在窗口内部滚动；
		 *   · `scrollRow` 是用户在窗口内部滚了多少行，不是全局滚动位置。
		 *
		 * 这里只算行号，不乘行高；像素换算留给 geometry.js。窗口只裁行，
		 * 不再对节点做鱼眼缩放或淡化。
		 *
		 * 小例子（容量 10、窗口 18、总行数 100、焦点第 50 行）：
		 *   requested = 18，start = 50 − floor(18/2) = 41，viewportRows = 10，
		 *   scrollMax = 8；scrollRow = 0 时看到 41..50，滚到底看到 49..58。
		 */

		/**
		 * 屏幕能放几行。至少 1 行，避免除零 / 空图。
		 * @param available - 可用高度（像素）
		 * @param rowHeight - 固定行高（像素）
		 * @returns 容量行数
		 */
		function rowCapacity(available, rowHeight) {
			const height = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : 24
			const room = Number.isFinite(available) && available > 0 ? available : 0
			return Math.max(1, Math.floor(room / height))
		}

		/**
		 * 算一帧的行窗口。
		 *
		 * @param {object} input
		 * @param {number} input.totalRows - 折叠后图里一共几行
		 * @param {number} input.capacity - 屏幕容量，通常来自 `rowCapacity`
		 * @param {number} input.visibleRows - 窗口总行数；0 = 不限
		 * @param {number} input.focusRow - 焦点行（0 起）
		 * @param {number} [input.scrollRow] - 窗口内部已经滚了几行；省略 = 0
		 * @returns {object} 窗口范围、滚动上限、居中偏移
		 */
		function windowPlan(input) {
			const source = input || {}
			const totalRows = Math.max(0, Math.trunc(Number(source.totalRows)) || 0)
			const capacity = Math.max(1, Math.trunc(Number(source.capacity)) || 1)
			const focusRow = Math.min(Math.max(0, Math.trunc(Number(source.focusRow)) || 0), Math.max(0, totalRows - 1))

			if (totalRows === 0) {
				return {
					totalRows: 0, capacity, requested: 0, viewportRows: 0,
					start: 0, viewportStart: 0, viewportEnd: 0, scrollRow: 0, scrollMax: 0,
					offsetRows: Math.floor(capacity / 2), centered: true,
				}
			}

			const want = Number.isFinite(source.visibleRows) ? Math.trunc(source.visibleRows) : 18
			const requested = want <= 0 ? totalRows : Math.min(want, totalRows)
			const viewportRows = Math.min(requested, capacity)
			const start = Math.min(Math.max(0, focusRow - Math.floor(requested / 2)), totalRows - requested)
			const scrollMax = Math.max(0, requested - viewportRows)
			const rawScroll = Number.isFinite(source.scrollRow) ? Math.trunc(source.scrollRow) : 0
			const scrollRow = Math.min(Math.max(0, rawScroll), scrollMax)
			const viewportStart = start + scrollRow
			const offsetRows = viewportRows < capacity ? Math.floor((capacity - viewportRows) / 2) : 0

			return {
				totalRows,
				capacity,
				requested,
				viewportRows,
				start,
				viewportStart,
				viewportEnd: viewportStart + viewportRows,
				scrollRow,
				scrollMax,
				offsetRows,
				centered: viewportRows < capacity,
			}
		}

		/**
		 * 窗口顶部优先露出“分支头”。
		 *
		 * 行窗口只按 depth 切，切点很容易落在分支头的下一行：分支头被挡在窗口外，
		 * 屏幕上只剩它下面的 …n…，看起来像分支凭空从省略段开始（用户 报的）。
		 * 这里从窗口顶行往上补父行，直到分支头（以及它的分叉点）都进来；
		 * 只对“从连接线岔出去”的节点和省略段生效，当前链的普通行不额外顶窗口。
		 *
		 * @param list - 全部图节点
		 * @param depthRow - depth → 行号
		 * @param start - 初始窗口顶行
		 * @param viewportRows - 窗口行数
		 * @returns 上提后的窗口顶行
		 */
		function liftStartForHeads(list, depthRow, start, viewportRows) {
			let at = start
			let changed = true
			let guard = 0
			while (changed && at > 0 && guard < 16) {
				guard += 1
				changed = false
				for (const node of list) {
					const row = depthRow.get(node.depth)
					if (row === undefined || row < at || row >= at + viewportRows) continue
					const parent = node.parent
					if (parent === undefined || parent === null) continue
					const parentRow = depthRow.get(parent.depth)
					if (parentRow === undefined || parentRow >= at) continue
					// 省略段：把父节点带上，下一轮才可能继续带上分支头 / 分叉点。
					// 普通节点：只处理从连接线岔出去的那一行（同一列继续的是当前链）。
					if (node.synthetic !== 'gap' && node.column === parent.column) continue
					at = parentRow
					changed = true
				}
			}
			return Math.max(0, at)
		}

		/**
		 * 把节点集合套进纵向行窗口。
		 *
		 * 输入是 buildGraph 的节点（每个都有 depth），输出是这一帧真正要画的节点、
		 * 每个可见 depth 对应第几行，以及上 / 下各藏了几行。
		 *
		 * 窗口按 **depth 行**移动，不按节点移动：同一层的兄弟节点必须同进同出，
		 * 否则一横排会缺一块。
		 *
		 * @param {Array} nodes - 全部图节点
		 * @param {object} anchor - 焦点节点（用于决定窗口中心）；没有就取第一行
		 * @param {object} options
		 * @param {number} options.visibleRows - 窗口最多几行；0 = 全部
		 * @param {number} options.capacity - 屏幕容量
		 * @param {number} [options.scrollRow] - 窗口内滚了几行
		 * @returns {object} plan + shown / rowOf / topHidden / bottomHidden
		 */
		function indexView(nodes, anchor, options) {
			const list = Array.isArray(nodes) ? nodes : []
			const source = options || {}
			const depths = [...new Set(list.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
			const totalRows = depths.length
			const capacity = Math.max(1, Math.trunc(Number(source.capacity)) || 1)
			const want = Number.isFinite(source.rows) ? Math.trunc(source.rows) : 18
			const requested = want <= 0 ? totalRows : Math.min(want, totalRows)
			const viewportRows = Math.min(requested, capacity)
			const maxStart = Math.max(0, totalRows - requested)
			const depthRow = new Map(depths.map((depth, at) => [depth, at]))
			const focusRow = anchor !== undefined && anchor !== null && depthRow.has(anchor.depth) ? depthRow.get(anchor.depth) : 0
			const fallback = Math.min(Math.max(0, focusRow - Math.floor(requested / 2)), maxStart)
			const raw = Number.isFinite(source.start) ? Math.trunc(source.start) : fallback
			const anchored = Math.min(Math.max(0, raw), maxStart)
			// 滚轮已经在移动窗口时不要再把顶行往上提：分支头补位只服务于"刚打开窗口"，
			// 否则展开全部节点后每一行都能把窗口拉回分支头，滚轮看起来完全不动。
			const start = source.lift === false ? anchored : liftStartForHeads(list, depthRow, anchored, viewportRows)
			const rowOf = new Map()
			const shown = new Set()
			for (const node of list) {
				const at = depthRow.get(node.depth)
				if (at === undefined || at < start || at >= start + viewportRows) continue
				shown.add(node)
				rowOf.set(node.depth, at - start)
			}
			return {
				totalRows, capacity, requested, viewportRows, start, viewportStart: start, viewportEnd: start + viewportRows,
				scrollRow: start, scrollMax: maxStart, offsetRows: viewportRows < capacity ? Math.floor((capacity - viewportRows) / 2) : 0,
				centered: viewportRows < capacity, shown, rowOf, rows: viewportRows, topHidden: start,
				bottomHidden: Math.max(0, totalRows - start - viewportRows),
			}
		}

		function windowView(nodes, anchor, options) {
			const list = Array.isArray(nodes) ? nodes : []
			const depths = [...new Set(list.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
			const depthRow = new Map(depths.map((depth, at) => [depth, at]))
			const focusRow = anchor !== undefined && anchor !== null && depthRow.has(anchor.depth) ? depthRow.get(anchor.depth) : 0
			const plan = windowPlan(Object.assign({}, options || {}, { totalRows: depths.length, focusRow }))
			const start = options && options.lift === false ? plan.viewportStart : liftStartForHeads(list, depthRow, plan.viewportStart, plan.viewportRows)
			const rowOf = new Map()
			const shown = new Set()
			for (const node of list) {
				const at = depthRow.get(node.depth)
				if (at === undefined || at < start || at >= start + plan.viewportRows) continue
				shown.add(node)
				rowOf.set(node.depth, at - start)
			}
			return Object.assign({}, plan, {
				shown,
				rowOf,
				rows: plan.viewportRows,
				start,
				viewportStart: start,
				viewportEnd: start + plan.viewportRows,
				scrollRow: Math.max(0, start - plan.start),
				topHidden: start,
				bottomHidden: Math.max(0, depths.length - start - plan.viewportRows),
			})
		}

		// ===== shapes.js ===============================================

		/**
		 * 节点长什么样：形状、颜色、描边、填充。
		 *
		 * 形状归压缩 / 摘要状态，颜色和线型归原插件那几行（普通 / 当前 / 压缩 / 未读 / 空 / 收藏）。
		 * 两维**正交** —— 别把颜色塞进形状，也别把形状塞回 kind 里。
		 */
		// 只有一个符号的判定用得上它（`subagentShapeOf`）。tree.js 自己不 import 任何东西，
		// 所以这条依赖不会绕回来成环。

		/** 自定义形状的两个前缀：`char:★` = 画那个字；`img:<id>` = 画上传的那张图。 */
		const CUSTOM = 'char:'
		const PICTURE = 'img:'

		/**
		 * 两行字框的值前缀：`char2:动词|名词`，`|` 分行，每行最多 `GLYPH_LINE_MAX` 个字。
		 *
		 * 只给**树根**用（T15）：普通节点仍是单行 `char:`，行为一个字都不改。
		 * 渲染上和 `char:` 平行：同一个圆角框，只是框里排两行字。
		 */
		const TWO_LINE = 'char2:'

		/** 两行字框每行最多几个字。 */
		const GLYPH_LINE_MAX = 2

		/** 上传的图落在 host 半，这是取它的路径（前缀另算，见 `iconUrl`）。 */
		const ICON_URL = `${API}/icon`

		/**
		 * 上传的图统一缩成 96×96 再存。
		 *
		 * 为什么是 96：点最大 `Z.dot(11) × 缩放 250% = 27.5px`，悬停再放大 1.4 倍 ≈ 38.5px，
		 * 二倍屏上 77 个物理像素 —— 96 够用且有余，再大纯属白存。
		 * （基准尺寸上调前这里是 64。改 Z.dot 时记得回来看一眼。）
		 */
		const ICON_EDGE = 96

		/**
		 * 自定义字**存**多少个字符封顶（按码点数，emoji 算一个）。
		 *
		 * ⚠️ 这不是给用户看的限制，是条**存储护栏** —— 设置值要进 JSON、进 URL、
		 *    每帧参与排版，不设上界等于允许往里粘一整篇文章。64 个码点谁也够不着。
		 *    真正决定"画出来几个字"的是 `glyphFit`（画不下就截断加省略号），
		 *    和这个数没关系：**能打多少和能画多少是两件事**，别再合成一件。
		 *    （以前合成一件，上限 5 个 —— 用户 要求去掉，就是去掉这条。）
		 */
		const GLYPH_STORE_MAX = 64

		/**
		 * 字最多摊到点的几倍宽（**只算字，不含外面那圈框**）。
		 *
		 * 以前封在 3 em，因为列距按画出来最宽的形状留（geometry.js 的 railLayout），不封的话一个
		 * 5 字标签会把整棵树的列距撑开。2026-10-05 起列距**不再**按字框全宽留（rail.js 的 widestOf
		 * 只算字框缩成方块的宽），字框的宽度由它那一行的空位决定（rowSlots），这个封顶就只剩
		 * "再长也别离谱"的兜底，放到 10 em。
		 */
		const GLYPH_SPAN = 10

		/**
		 * 字最多缩到基准字号的多少倍。
		 *
		 * 只有 `GLYPH_SPAN` 封顶、没有这条下限的话，字数一多就是"框不变、字越缩越小"，
		 * 二十个字挤进三个汉字宽 —— 画得出来，但没人认得出那是什么。所以缩到这儿为止，
		 * 剩下的交给 `glyphFit` 截断。
		 */
		const GLYPH_MIN_SCALE = 0.6

		/**
		 * 在那个字号下限上，一个框最多装得下几个全角宽。超出的由 `glyphFit` 截掉。
		 */
		const GLYPH_FIT_EM = GLYPH_SPAN / GLYPH_MIN_SCALE

		/**
		 * 字左右两边各留多少空，单位是点直径的倍数（也就是一个方块字的宽）。
		 *
		 * ⚠️ 这是个**定值**，不是比例 —— 这正是"框看起来统一"的全部来源：
		 *    不管框里是一个汉字、一个字母还是三个字，边上那圈空白一样宽。
		 *
		 * 两边加起来正好一个字符宽。**没做成"每边整整一个字符"**：高度这边被行高卡死
		 * （见 `GLYPH_PAD_Y`），横向再翻一倍的话，单字节点就成了一颗三倍宽的扁药丸，
		 * 横竖比例很难看。嫌窄就把这个数调大，别的全自动跟着走。
		 */
		const GLYPH_PAD_X = 0.5

		/**
		 * 字上下两边各留多少空。
		 *
		 * ⚠️ 比左右小，是因为竖向**被行高卡死**：一行只有 `Z.row`（24）那么高，
		 *    节点和连到下一行的那截线在里面分。给到这个数，节点连框一共 1.7 倍点直径 ——
		 *    正好和五角星（`grow` ≈ 1.67）一样高，也就是说树上早就有这么大的节点了，
		 *    行距不会被它撑到一个新的量级，只是线短了一截。
		 */
		const GLYPH_PAD_Y = 0.35

		/** 带框的字竖向占点直径的几倍。所有带框的字**高度一律相同**，一排看过去才齐。 */
		const GLYPH_BOX = 1 + 2 * GLYPH_PAD_Y

		/**
		 * 两行字框的高（点径的倍数）＝ `GLYPH_LINE_MAX` 行字 + 上下各一圈 `GLYPH_PAD_Y`。
		 *
		 * 和单行 `GLYPH_BOX = 1 + 2·PAD_Y` 是同一个算法，只是字从 1 行变 2 行 —— 所以是 2.7em。
		 */
		const GLYPH_BOX2 = GLYPH_LINE_MAX + 2 * GLYPH_PAD_Y

		/**
		 * 两行字框的字号放大倍数（T17）：点径 11 → 14px。
		 *
		 * 11px 下两行字挤成一团（用户 2026-12-13 装机反馈「字偏小 / 挤」），所以两行框单独抬一档；
		 * **单行 `char:` 的字号算法一个字都不动**（它一直就是点径那么大）。
		 * 用户显式设了 `treeRootIconSize` 时调用方把 `scale` 传 1：显式值优先，不再抬。
		 */
		const ROOT_FONT_SCALE = 1.25

		/** 两行徽章的行高倍数（T18）：1.15 —— 1 会把两行贴在一起。 */
		const ROOT_LINE_HEIGHT = 1.15

		/** 两行徽章的上下内边距（em）：和单行字框同一个比例。 */
		const ROOT_PAD_Y = 0.35

		/** 两行徽章默认字号（像素）：设置里 `rootLabelSize` 的默认值，档位 8 / 10 / 12（settings-model.js 的 steps）。 */
		const ROOT_LABEL_FONT = 10

		/** 两行徽章的换行分隔符（和 `char2:` 值里的一致）。 */
		const ROOT_LINE_BREAK = '|'

		/**
		 * 浮层的**像素外框**：字框四周各留 2px 呼吸位（`pad`）。
		 *
		 * ⚠️ 这**不是可点区域**。T18 时徽章还接鼠标，那圈 2px 是可点容差；T21 起浮层整块
		 *    `pointer-events: none`（见 `rootBadgeStyleOf`），它底下的东西照常接鼠标 ——
		 *    所以这个外框只剩两个用途：给 `rootBadgeStyleOf` 定像素宽高 + padding，
		 *    以及给渲染算左上角（`left/top` 都要减去 `pad`，视觉位置才和 T18 一致）。
		 *    要判断"点中了没有"，看根节点那个点自己的命中区，**不要**看这里。
		 * @param badge - `rootBadgeOf` 的结果
		 * @returns `{pad, width, height}`：外框尺寸；没有徽章时是 4×4
		 */
		function rootBadgeHit(badge) {
			const pad = 2
			const width = (badge === undefined ? 0 : badge.width) + 2 * pad
			const height = (badge === undefined ? 0 : badge.height) + 2 * pad
			return { pad, width, height }
		}

		/**
		 * 根节点的两行徽章（T18）：**不再当节点画**，而是一块浮层。
		 *
		 * 与 `shapeSpec('char2:…')` 的区别只有一个，但要紧：**这里绝不截断**。
		 * 节点那条路会按列宽做 `glyphFit`，17px 的列宽装不下 41px 的框，于是变成「…」——
		 * 用户 2026-12-13 装机看到的就是这个。徽章自己不参与列预算，所以每行原样给，
		 * 太长就按每行 2 个字硬切（不加省略号，`任何位置出现「…」都算 bug`）。
		 * @param icon - 根节点图标值（只认 `char2:动词|名词`，其它给 undefined）
		 * @param font - 字号（像素），rail 传设置里的 `rootLabelSize`
		 * @returns `{lines, font, width, height, lineGap}`；不是两行图标给 undefined
		 */
		function rootBadgeOf(icon, font) {
			const text = typeof icon === 'string' && icon.startsWith(TWO_LINE) ? icon.slice(TWO_LINE.length).trim() : ''
			if (text === '') return undefined
			const px = Number.isFinite(font) && font > 0 ? font : ROOT_LABEL_FONT
			const lines = text.split(ROOT_LINE_BREAK).map((one) => clustersOf(one).slice(0, GLYPH_LINE_MAX).join(''))
			const em = Math.max(1, ...lines.map((one) => clustersOf(one).length))
			return {
				value: icon,
				lines,
				font: px,
				width: em * px + 2 * ROOT_PAD_Y * px,
				height: (2 * ROOT_LINE_HEIGHT + 2 * ROOT_PAD_Y) * px,
				lineGap: ROOT_LINE_HEIGHT * px,
			}
		}

		/**
		 * 两行字框最终的**像素字号**：`round(尺寸 × scale)`。
		 *
		 * 尺寸是点径（或用户显式设的根节点图标字号）；scale 缺省就是 `ROOT_FONT_SCALE`。
		 * 点径 11 → round(13.75) = 14px，框高 2.7 × 14 ≈ 37.8px。
		 * @param shape - shapeSpec 的结果（读 `shape.scale`）
		 * @param size - 点径（像素）
		 * @returns 字号（像素）
		 */
		function stackedFontOf(shape, size) {
			// 显式字号（徽章那条路）优先；否则按 scale（节点预览那条路）
			const explicit = Number.isFinite(shape === undefined || shape === null ? undefined : shape.font) ? shape.font : undefined
			if (explicit !== undefined && explicit > 0) return Math.round(explicit)
			const scale = Number.isFinite(shape === undefined || shape === null ? undefined : shape.scale) ? shape.scale : ROOT_FONT_SCALE
			return Math.max(1, Math.round((Number.isFinite(size) ? size : 0) * scale))
		}

		/**
		 * 框的圆角占框高的几分之几。
		 *
		 * ⚠️ 别跟着描边宽度走。那样算出来的圆角在默认尺寸下只有 3px，放在一个十几像素
		 *    的框上几乎看不出是圆的 —— 远看就是个方框。跟着框高走才能一直圆得明显。
		 */
		const GLYPH_RADIUS = 0.3

		/**
		 * 一个码点横向占几个 em。
		 *
		 * 【为什么要分宽窄】以前一律按汉字算（一个码点 = 一个 em）。没有框的时候看不出来，
		 * 加了框之后立刻露馅：`A` 实际只有半个 em 宽，框却按一个 em 画，于是字两边空出一大片，
		 * 整个框又窄又长；而汉字的框就是贴着的。**同样是一个字，框的松紧差一倍** —— 用户
		 * 报的"有的空白特别多、不统一"就是这条。
		 *
		 * 判据只分两档，够用了：CJK / 全角 / emoji 这些是**方块字**，一个 em；
		 * 拉丁字母、数字、半角标点是**窄字**，按 0.6 em 算（常见无衬线字体里大写字母约
		 * 0.67、小写约 0.55、数字 0.56，取中间偏上，宁可框略松也不要字糊出去）。
		 * @param code - 码点
		 * @returns em 数
		 */
		function emWidth(code) {
			if (code === undefined) return 0
			// ASCII 可打印字符 + 拉丁扩展 + 音标：窄
			if (code >= 0x20 && code <= 0x2ff) return 0.6
			// 希腊 / 西里尔：也是窄字
			if (code >= 0x370 && code <= 0x4ff) return 0.6
			// 半角片假名 / 半角符号
			if (code >= 0xff61 && code <= 0xffdc) return 0.6
			// 其余（CJK、假名、全角、emoji、各种符号）一律按方块字算
			return 1
		}

		/**
		 * 一串字横向一共占几个 em。
		 * @param glyph - 那几个字
		 * @returns em 数；空串按 1 算（别把除法炸掉）
		 *
		 * ⚠️ 别写成 `Math.max(sum, 1)`。那样一个 `A` 会被当成一个汉字那么宽，
		 *    这个函数存在的唯一理由当场作废。兜底只该兜**空串**。
		 */
		function glyphEm(glyph) {
			// 两行字框（`char2:`）的 `glyph` 是 '\n' 连起来的两行：横向只看**最宽那一行**，
			// 竖直方向由 `shapeHeight` 按行数算 —— 混在一起算会得到一个谁都对不上的数。
			let widest = 0
			for (const line of String(glyph).split('\n')) {
				let sum = 0
				for (const ch of line) sum += emWidth(ch.codePointAt(0))
				if (sum > widest) widest = sum
			}
			return widest > 0 ? widest : 1
		}

		/**
		 * 这几个字该用多大的字号。
		 *
		 * 先按点的直径给满，**只有摊不下的时候才缩** —— 缩的判据是 `GLYPH_SPAN` 那个封顶，
		 * 所以一个字母和一个汉字用的是同一个字号（它俩只是占宽不同），不会出现"字母显得小一号"。
		 *
		 * 小例子（点直径 10，封顶 3 倍）：
		 *   `甲` → em 1，字号 10；`甲乙丙` → em 3，字号 10（正好顶到封顶）；
		 *   `一二三四五` → em 5，字号 10×3/5 = 6；
		 *   `Hello` → em 3，字号 10（五个字母才占三个汉字宽，不用缩）。
		 * @param glyph - 那几个字
		 * @param size - 点的直径
		 * @param span - 字最多摊到点的几倍宽；缺省 `GLYPH_SPAN`，给它的缝比字窄时给小一点（见 `glyphSpanFor`）
		 * @returns 字号（像素）
		 */
		function glyphFont(glyph, size, span) {
			return size * Math.min(1, spanOf(span) / glyphEm(glyph))
		}

		/**
		 * 把 `span` 收拾成一个能用的数：没给 / 不是数 → `GLYPH_SPAN`；给了就夹在
		 * `[GLYPH_BOX - 2·GLYPH_PAD_X, GLYPH_SPAN]` 之间 —— 下限是"框缩成一个正方块"时
		 * 字还剩多少地方（0.7 em），再小框也不会更窄了，压了也白压。
		 * @param span - 想要的倍数
		 * @returns 夹好的倍数
		 */
		function spanOf(span) {
			if (!Number.isFinite(span)) return GLYPH_SPAN
			return Math.max(GLYPH_BOX - 2 * GLYPH_PAD_X, Math.min(GLYPH_SPAN, span))
		}

		/**
		 * 给一条缝，带框的字最多还能摊多宽（点直径的倍数）。
		 *
		 * 【为什么要有这个】字框宽度按"给它那条缝"截：框宽 ≤ 缝 − 间隙，字装不下就少画几个加
		 * 省略号 —— 和"字太多"是同一条处理。
		 *
		 * 【现在是哪条路在用】列距从 2026-12-13 起**不再被压**（`railLayout` 的 `lane` 恒为
		 * 「列间距 + 最宽形状」，超宽只裁宽度），所以按列距算这一档恒为"够用"。真正在用的：
		 *   · `rowSlots` 分给字框的那块**行内地盘**（`spanFor` 走 `glyphSpanFor(slot.left+right, 0, size)`）；
		 *   · 不在 `slotOf` 里的节点（合成节点 / 极端兜底）退回按列距算。
		 * 以前它是 issue #1 的修法（youli42：「内容2」压在旁边的「1」上），那段历史见 DESIGN「横向落位」。
		 *
		 * 小例子（点 11px、间隙 5px）：
		 *   缝 44.6 → (44.6−5)/11 − 1 = 2.6 → 夹到 [0.7, 3] 还是 2.6，`甲乙丙` 3 em 略缩；
		 *   缝 25   → (25−5)/11 − 1 ≈ 0.82 → 只剩不到一个字的地方，`内容2` 画成 `…`
		 *             再缩到 0.6 倍字号，框 = 20px ≤ 缝 25，不叠上隔壁。
		 * @param lane - 给字框的缝（像素；导轨上是列距，行内是那块地盘）
		 * @param gap - 两边各让多少（像素，通常 `Z.laneGap`）
		 * @param size - 点的直径（像素）
		 * @returns 倍数，已夹好
		 */
		function glyphSpanFor(lane, gap, size) {
			if (!Number.isFinite(lane) || !(size > 0)) return GLYPH_SPAN
			return spanOf((lane - (Number.isFinite(gap) ? gap : 0)) / size - 2 * GLYPH_PAD_X)
		}

		/**
		 * 带框的字横向占点直径的几倍（`shapeSpec` 把它塞进 `grow`，列距和连线让位自动跟着走）。
		 *
		 * = 字本身的宽 + 左右各一圈 `GLYPH_PAD_X`，**并且不许比高还窄**：
		 * 一个 `i` 只有 0.3 em，不兜底的话会画成一个瘦条；兜住之后它就是个圆角方块，
		 * 和预设里的"圆角方"一模一样 —— 这也是统一。
		 * @param glyph - 那几个字
		 * @returns 倍数
		 */
		/**
		 * 截到画得下为止，截了就加省略号。
		 *
		 * 【为什么是截断而不是"避免碰撞"】
		 * 横向正常不会碰撞 —— `glyphGrow` 的宽度被 `GLYPH_SPAN` 焊死在 3 em 以内，
		 * 而列距按"这棵树上画得最宽的那个形状"留（geometry.js 的 railLayout），
		 * 所以框再多字也只有那么宽，列距自动让开。纵向同理：框高恒为 `GLYPH_BOX`
		 * 倍点直径，而点直径本来就卡在 `rowH - dotPad` 以内。
		 * 唯一会叠的是**给字框的缝比框还窄**的时候（行内地盘被邻居分薄、或者极端兜底），
		 * 那也走同一条路：按那条缝给一个更小的 `fitEm`（见 `glyphSpanFor`），多截几个字，框就窄回去了。
		 * 所以真正的问题从来不是"要避让"，而是"缩到看不清"。
		 *
		 * 业界对"格子里塞不下的文本"就这一条成熟做法：**截断 + 省略号，全文放在
		 * 悬停出来的那张卡片里**（IDE 的面包屑、git 客户端的提交行、文件管理器的
		 * 长文件名，全是这么干的）。标签避让那一套是给地图用的 —— 那里标签可以挪，
		 * 这里标签就是节点本身，挪不了。
		 *
		 * 小例子（FIT_EM = 5）：
		 *   `甲乙丙` → 3 em，原样；
		 *   `甲乙丙丁戊己` → 6 em 放不下，留出省略号那 1 em → `甲乙丙丁…`；
		 *   `abcdefghij` → 6 em（字母各 0.6）→ `abcdefg…`。
		 * @param glyph - 原文
		 * @param fitEm - 最多装几个全角宽；缺省 `GLYPH_FIT_EM`（= 全宽下限字号能装的数）
		 * @returns 画出来的那几个字
		 */
		function glyphFit(glyph, fitEm) {
			const limit = Number.isFinite(fitEm) && fitEm > 0 ? fitEm : GLYPH_FIT_EM
			const text = String(glyph === undefined || glyph === null ? '' : glyph)
			// 两行字框**按行**截断（T15 坑②）：一行截成「森…」不该牵连另一行
			if (text.includes('\n')) return text.split('\n').map((line) => fitOneLine(line, limit)).join('\n')
			return fitOneLine(text, limit)
		}

		/**
		 * 一行的截断逻辑（原来 `glyphFit` 的实现原样搬进来，单行行为不变）。
		 * @param text - 一行字
		 * @param limit - 最多装几个全角宽
		 * @returns 画出来的那几个字
		 */
		function fitOneLine(text, limit) {
			const chars = [...text]
			const wide = (ch) => emWidth(ch.codePointAt(0))
			let sum = 0
			for (let at = 0; at < chars.length; at += 1) {
				if (sum + wide(chars[at]) <= limit + 1e-9) {
					sum += wide(chars[at])
					continue
				}
				// 放不下了：省略号自己也要占一格，所以往回吐到腾得出位置为止
				const kept = chars.slice(0, at)
				let width = sum
				while (kept.length > 0 && width + wide('…') > limit + 1e-9) {
					width -= wide(kept[kept.length - 1])
					kept.pop()
				}
				return `${kept.join('')}…`
			}
			return chars.join('')
		}

		function glyphGrow(glyph, span) {
			const em = glyphEm(glyph)
			const wide = (glyphFont(glyph, 1, span) * em) + 2 * GLYPH_PAD_X
			return Math.max(wide, GLYPH_BOX)
		}

		/**
		 * 预设形状。三种画法：
		 *   · `radius` + `spin` —— border-radius 画方/圆，`spin` 再转 45° 成菱形
		 *   · `poly` —— 单位框里的顶点，交给一个 `<svg><polygon>` 画。描边和填充和别的形状
		 *     **同一套**（同样的 ink / fill / 线宽），所以质感一致
		 *   · 表外的 `char:<字>` / `img:<id>` —— 见 shapeSpec
		 * 表里**不写中文名**：选择器上直接画出形状本身，不需要"圆形""菱形"这种字。
		 *
		 * ⚠️ 三角别用 `clip-path` 剪。剪出来的东西**斜边上没有描边**（border 被一起剪掉），
		 *    box-shadow 也整圈剪没 —— 只能整块填实，摆在一排空心圆里一眼就看得出格格不入。
		 *
		 * `grow` = 画多大。三角按**面积**配齐：底 1 高 0.87 的三角占单位框 0.435，
		 * 而正圆占 π/4 ≈ 0.785，所以要放大 √(0.785/0.435) ≈ 1.34 倍看着才一样大。
		 */
		const SHAPES = [
			{ value: 'circle', radius: '50%', spin: false },
			{ value: 'rounded', radius: '30%', spin: false },
			{ value: 'square', radius: 'px', spin: false },
			{ value: 'diamond', radius: 'px', spin: true },
			poly('triangle', [[0, 0.1], [1, 0.1], [0.5, 0.97]]),
			// 倒三角：和三角共用一套坐标上下翻过来。至今为止"压缩"用正三角，
			// 倒三角留给用户自己指派 —— 一正一倒在 11px 上也分得清，这是小尺寸下
			// 少数几对真的看得出区别的形状。
			poly('triangle-down', [[0, 0.9], [1, 0.9], [0.5, 0.03]]),
			poly('chevron', [[0.08, 0.05], [0.95, 0.5], [0.08, 0.95], [0.32, 0.5]]),
			poly('pentagon', regularPoly(5)),
			// 六边形取**平顶**那一版（转 30°）。尖顶六边形在 11px 上和圆几乎一样，
			// 平顶那条横边才是它在小尺寸下唯一的辨识点。
			poly('hexagon', regularPoly(6, Math.PI / 6)),
			poly('cross', crossPoly(0.4)),
			// 四角星。五角星留给"收藏"那层记号，这里用四角的，免得两件事撞脸。
			poly('sparkle', starPoly(4, 0.34)),
			// 沙漏。⚠️ 别写成"左上→右下→左下→右上"那个自交四边形：画出来是对的，
			// 但鞋带公式对自交图形给的是**带符号面积的净值**，上下两个三角朝向相反、
			// 正好抵成 0，`growOf` 于是除出一个天文数字（实测 2.4 亿倍）。
			// 老老实实带个腰画成简单多边形。
			poly('bowtie', [[0, 0.02], [1, 0.02], [0.58, 0.5], [1, 0.98], [0, 0.98], [0.42, 0.5]]),
		]

		/**
		 * 画得出来、但**不摆进选择器**的那几个。
		 *
		 * 它们仍然在 `SHAPES` 里 —— 存量设置、手填的值都照画，只是不占选择器的格子。
		 * 选择器是一排横着的小方块，格子一多就换行，而换行之后"一种节点一行"就散了。
		 * 判据是**小尺寸下认不认得出**：右箭头在 11px 上就是个歪三角，五边形和六边形
		 * 跟圆几乎没区别 —— 摆上去只是让人多扫三格。
		 *
		 * ⚠️ 加形状时想清楚要不要进这张单子；别反过来从 `SHAPES` 里删，删了存量设置会退回圆点。
		 */
		const RARE_SHAPES = ['chevron', 'pentagon', 'hexagon']

		/** 选择器里真正摆出来的那些。 */
		const PICK_SHAPES = SHAPES.filter((one) => !RARE_SHAPES.includes(one.value))

		/**
		 * 一个多边形形状的条目。`grow` 一律**算出来**，不手抄小数。
		 *
		 * ⚠️ 以前 `grow` 是注释里算一遍、代码里抄一个两位小数（三角 1.34、星星 1.67）。
		 *    加一个新形状就得再手算一次面积比，而算错的那个"看着小一圈"没有任何断言会响。
		 * @param value - 形状 id（存进设置里的就是它）
		 * @param points - 单位框（0..1）里的顶点
		 * @returns SHAPES 的一条
		 */
		function poly(value, points) {
			return { value, radius: 'px', spin: false, grow: growOf(points), poly: points }
		}

		/**
		 * 多边形面积（鞋带公式）。
		 *
		 * ⚠️ **只对简单多边形有效**。自交图形给的是带符号面积的**净值** —— 朝向相反的两块
		 *    会互相抵消。沙漏画成"左上→右下→左下→右上"的自交四边形时，这里算出来是 0
		 *    （浮点残渣 1.6e-17），`growOf` 除一下就是 2.4 亿倍。所以 SHAPES 里的顶点
		 *    必须首尾不交叉，test-highlight 用例 24 有一条专门盯着"每个形状面积都 > 0"。
		 * @param points - 单位框里的顶点
		 * @returns 面积，恒非负
		 */
		function polyArea(points) {
			let sum = 0
			for (let i = 0; i < points.length; i += 1) {
				const [x1, y1] = points[i]
				const [x2, y2] = points[(i + 1) % points.length]
				sum += x1 * y2 - x2 * y1
			}
			return Math.abs(sum) / 2
		}

		/**
		 * 这个多边形要放大多少，才和同边长的正圆**看着一样大**。
		 *
		 * ⚠️ 配的是**面积**不是边长。底 1 高 0.87 的三角只占单位框的 0.435，
		 *    正圆占 π/4 ≈ 0.785 —— 同边长画出来，三角明显小一号。
		 * @param points - 单位框里的顶点
		 * @returns 放大倍数，恒 >= 1（面积算不出来时退回 1）
		 */
		function growOf(points) {
			const area = polyArea(points)
			// ⚠️ 判的是"小到不像话"，不是 `<= 0`。自交图形抵消之后剩的是 1.6e-17 这种
			//    浮点残渣，它**大于 0** —— 放行的话 grow 会变成两亿多，那个点会占满整块屏。
			//    单位框里任何画得出来的形状面积都远大于 1e-6。
			return area <= 1e-6 ? 1 : Math.sqrt(Math.PI / 4 / area)
		}

		/**
		 * 正 n 边形的顶点，外接圆半径 0.5（顶格）。
		 *
		 * 和 `starPoly` 一个道理：算出来而不是抄一串小数，改边数只要改一个整数。
		 * @param sides - 几条边，至少 3
		 * @param turn - 整体再转多少弧度（六边形要转 30° 才是平顶）
		 * @returns 单位框（0..1）里的顶点
		 */
		function regularPoly(sides, turn) {
			const n = Math.max(3, Math.round(sides))
			const spin = turn === undefined ? 0 : turn
			const out = []
			for (let i = 0; i < n; i += 1) {
				// 从正上方开始（-90°），顺时针排
				const angle = (2 * Math.PI * i) / n - Math.PI / 2 + spin
				out.push([0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)])
			}
			return out
		}

		/**
		 * 十字（加号）的十二个顶点。
		 * @param thick - 横竖两臂占单位框的比例，0..1
		 * @returns 单位框（0..1）里的顶点
		 */
		function crossPoly(thick) {
			const t = Math.min(0.98, Math.max(0.02, thick === undefined ? 0.4 : thick))
			const lo = (1 - t) / 2
			const hi = 1 - lo
			return [
				[lo, 0], [hi, 0], [hi, lo], [1, lo], [1, hi], [hi, hi],
				[hi, 1], [lo, 1], [lo, hi], [0, hi], [0, lo], [lo, lo],
			]
		}

		/**
		 * 多边形顶点换算成 SVG 的 `points`。
		 *
		 * ⚠️ 要往里缩 `inset`（= 半条描边）。SVG 的描边是**骑在**路径上的，顶点落在画布
		 *    边缘的话外侧那半条会被切掉，三个角看着厚薄不均。
		 * @param points - 单位框（0..1）里的顶点
		 * @param edge - 画布边长（像素）
		 * @param inset - 四周留多少
		 * @returns `"x,y x,y …"`
		 */
		function polyPoints(points, edge, inset) {
			const span = Math.max(0, edge - inset * 2)
			return points.map(([x, y]) => `${(inset + x * span).toFixed(2)},${(inset + y * span).toFixed(2)}`).join(' ')
		}

		/**
		 * 一个形状画出来占多大。`grow` 是为了让不同形状的**面积**看齐，不是边长。
		 * @param shape - shapeSpec 的结果
		 * @param size - 点的直径
		 * @returns 边长（像素）
		 */
		function shapeBox(shape, size) {
			return size * (shape.grow === undefined ? 1 : shape.grow)
		}

		/**
		 * 一个形状在**屏幕上横向实际占多宽**。列距要按它来留，不能按 `shapeBox`。
		 *
		 * ⚠️ 和 `shapeBox` 的差别在菱形这类 `spin` 形状上：它是个正方形转了 45°，
		 *    边长还是 `shapeBox`，但**外接宽度是对角线**，多出 41%。
		 *    按边长留列距的话，两列菱形的尖角会正好戳到一起。
		 *    （`reachFor` 里那个 `size * 0.71` 就是这条的一半，两处是同一个事实。）
		 * @param shape - shapeSpec 的结果
		 * @param size - 点的直径
		 * @returns 横向占宽（像素）
		 */
		function drawnWidth(shape, size) {
			if (shape.glyph !== undefined && shape.icon === true) return size
			const edge = shapeBox(shape, size)
			return shape.spin ? edge * Math.SQRT2 : edge
		}

		/**
		 * 这个字符串是不是"一个图标"：按 grapheme cluster 数，单个 Unicode 字符 / emoji
		 * 直接画成图标，不套圆角字框；两个以上才是文字标签，继续走字框。
		 *
		 * 用 `Intl.Segmenter` 是为了把 ZWJ 组合 emoji、带变体选择符的符号都算成一个。
		 * 老环境没有 Segmenter 就退回码点数，至少单字符是准的。
		 * @param text - 用户填的原文
		 * @returns 单个 grapheme → true
		 */
		function isIconGlyph(text) {
			const raw = String(text === undefined || text === null ? '' : text)
			if (raw === '') return false
			return clustersOf(raw).length === 1
		}

		/**
		 * 切成"用户眼里的一个字"（grapheme cluster）。
		 *
		 * 两行字框要按行截断、按行算宽，都得先按 grapheme 切；ZWJ 组合 emoji 按码点切会剩半个。
		 * 老环境没有 `Intl.Segmenter` 就退回码点。
		 * @param text - 原文
		 * @returns grapheme 数组
		 */
		function clustersOf(text) {
			const raw = String(text === undefined || text === null ? '' : text)
			if (raw === '') return []
			try {
				if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
					// Segmenter 给的是 `{segment, index, input}`，只要字本身
					return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(raw)].map((one) => one.segment)
				}
			} catch {
				/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
			}
			return [...raw]
		}

		/**
		 * 一个形状在**屏幕上竖向实际占多高**。连线在两端让位要按它来留。
		 *
		 * ⚠️ 只有自定义字和 `drawnWidth` 不对称：字是**横着摊开**的，`grow` 描述的是
		 *    它横向占几倍宽，竖直方向永远只有一个字那么高。按 `shapeBox` 让位的话，
		 *    挂了个 3 字标签的点上下会凭空空出两倍的缝。
		 * @param shape - shapeSpec 的结果
		 * @param size - 点的直径
		 * @returns 竖向占高（像素）
		 */
		function shapeHeight(shape, size) {
			// 单个 Unicode / emoji 直接当图标画，没有字框，竖向就是一个 size。
			if (shape.glyph !== undefined && shape.icon === true) return size
			// 多字标签是横着摊开的：`grow` 说的是横向几倍宽，竖直方向永远只有一个字那么高，
			// 再加上外面那圈框 —— 所以是 `GLYPH_PAD_X / GLYPH_PAD_Y` 算出的 `GLYPH_BOX`，不是 `grow`。
			// 两行字框：高 = 两行字 + 上下 padding（≈2.7em），宽仍由 `grow` 决定
			// 两行字框：高 = 放大后的字号 × 2.7（点径 11 → 14 × 2.7 ≈ 37.8px）
			if (shape.lines !== undefined) return stackedFontOf(shape, size) * GLYPH_BOX2
			if (shape.glyph !== undefined) return size * GLYPH_BOX
			return shapeBox(shape, size)
		}

		/**
		 * 上传的图的地址。
		 * @param id - 图片 id（内容哈希）
		 * @returns URL
		 */
		function iconUrl(id) {
			// ⚠️ 要带上 net.js 试出来的前缀：局域网页面走的是 /remote 通道，
			//    而这是 CSS background 里的 url()，被围栏拒了不会重试，图就那么空着了。
			return `${apiPrefix()}${ICON_URL}?id=${encodeURIComponent(id)}`
		}

		/**
		 * 收藏的黄。**全局只有这一个色值**，明暗两边都从它算出来。
		 *
		 * 【为什么不再手写两版】原来是 `{dark:'#e3b341', light:'#b8860b'}`。亮色那版是把
		 * 同一个黄压深到能在白底上读出来（对白底 3.25:1），代价是它**已经不像黄了** ——
		 * 深金 `#b8860b` 的相对亮度只有 0.27，摆在白底上眼睛读成的是"一圈黑线"
		 * （用户 报的"浅色模式下特别黑"）。
		 *
		 * 【为什么是这个值】这是 Open Color 的 yellow-4。挑它的判据是可以量的：
		 *   · 亮度 0.69 —— 够亮，深底上 13.3:1，一眼是黄的
		 *   · 色相 47°  —— 暖金，不是 58° 那种发酸的柠檬黄
		 *   · 由它算出的描边 `#b88f00` 在白底上 3.01:1，对星身 2.11:1，两头都描得出边
		 * （老的 `#e3b341` 亮度只有 0.49，算出来的描边对星身才 1.54:1，边几乎看不见。）
		 *
		 * 【它怎么落到两种底色上】不靠"星身一个色、描边另一个色"那套分工了 —— 那正是
		 * "同一个色号，普通节点和收藏节点看起来不一样"的来源。现在和别的颜色走同一条路：
		 * 上屏前过一遍 `readable`，暗底上它自己就够亮（13.3:1，一个像素不变），
		 * 亮底上整体压深到 3:1。**描边和填充永远是这同一个颜色**，只差一个透明度。
		 */
		const STAR_COLOR = '#ffd43b'

		/** 树根节点的默认收藏色：普通收藏仍是黄色，树根单独用绿色。 */
		const TREE_ROOT_FAVORITE = '#3fb950'

		/**
		 * 算对比度用的参考底色。
		 *
		 * ⚠️ 真实底色是宿主的 CSS 变量（`--dsw-alias-bg-layer-1`），JS 读不到也算不了，
		 *    所以拿这两个当代表。偏一点无所谓：`fitContrast` 只用它定"往亮调还是往暗调、调到哪"。
		 */
		const BACKDROP = { dark: '#0d1117', light: '#ffffff' }

		/** 图形类元素的对比度下限（WCAG 1.4.11 非文本对比度就是 3:1）。 */
		const CONTRAST_MIN = 3

		/**
		 * 普通态下填充的不透明度。
		 *
		 * **全局只有这一个数**。以前四个角色各写一个（普通=不填、当前=0.18、压缩=0.3、
		 * 空=0.15），于是同一个色号挂到不同角色上深浅差一倍，谁都说不清"我设的颜色"
		 * 到底应该长什么样 —— 用户 报的"看起来有色差"就是这条。
		 */
		const FILL_ALPHA = 0.24

		/**
		 * 把一个颜色推到对当前底色**至少 3:1**，方向按明暗定。
		 *
		 * 【为什么要有这一步】用户挑的色号是个绝对值，而它要落在两种底色上。亮黄
		 * `#ffd43b` 对深底 13:1（好看），对白底只有 1.4:1（基本看不见）。业界的做法是
		 * **令牌随主题解析**（Material 的 tonal palette、Primer 的 functional color）：
		 * 同一个语义色在亮暗两套里本来就是两个不同的明度，而不是画的时候临时补救。
		 * 这里就是那一步 —— 一个颜色上屏前先过它，之后描边和填充都从结果派生。
		 *
		 * ⚠️ 只推明度，色相和饱和度不动（`fitContrast` 保证）。推的是"刚好够"的那一档，
		 *    不是推到底 —— 调过头只会离用户挑的那个颜色越来越远。
		 * @param hex - 用户挑的颜色 `#rrggbb`
		 * @param dark - 是不是暗色主题；省略按暗色算（`THEME` 就是暗色版）
		 * @returns `#rrggbb`
		 */
		function readable(hex, dark) {
			const light = dark === false
			const page = light ? BACKDROP.light : BACKDROP.dark
			if (contrastRatio(hex, page) >= CONTRAST_MIN - 1e-9) return hex
			// 亮底上往深里推，深底上往亮里推 —— 反过来推只会撞进底色里
			return fitContrast(hex, page, CONTRAST_MIN, light ? 'darker' : 'lighter')
		}

		/**
		 * 实心底上放什么颜色的内容（自定义的那个字）。
		 *
		 * 就是业界说的 on-color：底色实了之后，压在上面的字必须换成和底色对比最大的那个，
		 * 不然字会糊进底色里 —— **而且恰好是"正看着的这一轮"最糊**，因为它填得最实。
		 * @param hex - 底下那块实色
		 * @returns `#ffffff` 或 `#0d1117`
		 */
		function onAccent(hex) {
			return contrastRatio(hex, BACKDROP.light) >= contrastRatio(hex, BACKDROP.dark) ? BACKDROP.light : BACKDROP.dark
		}

		// ===== 配色：一套，亮色和暗色各一版 =====
		//
		// 为什么要分明暗两版：同一个色号在白底和深底上**观感完全不同**。亮蓝 `#58a6ff`
		// 在深底上清亮，糊到白底上就发飘、和灰的区分度掉一半。所以亮色版整体压了明度、
		// 提了饱和度（深一点才压得住白底），暗色版则相反。
		//
		// 只有这些"角色色"是真实色值，因为它们要参与 `rgba()` 运算（路径垫色、外发光）；
		// 其余中性色全走宿主的 `--dsw-alias-*` 变量（见 const.js 的 C）。
		//
		// ⚠️ 改色值的时候**两版一起看**：亮版要压得住白底，暗版要在深底上亮得起来，
		//    只改一边必然有一个模式变难看。test-highlight 的用例 16 盯着这件事。

		/**
		 * 唯一那套配色。
		 *
		 * 空节点跟当前路径同色：它本来就永远在当前路径上，不该长得像另一种东西。
		 * 空节点的线型默认是虚线，但和别的角色一样可以在设置里改（emptyLine）。
		 */
		const PALETTE = {
			normalColor: '#6e7681', currentColor: '#58a6ff', compactColor: '#ffa657',
			emptyColor: '#58a6ff', unreadColor: '#3fb950', favoriteColor: STAR_COLOR,
		}

		/**
		 * 形状默认值。**形状只表达压缩 / 摘要状态**，不再和颜色、已阅状态绑在一起。
		 *
		 * 普通轮 = 大方形，L2 = 菱形，L1 = 折两角，原生压缩 = 三角，空节点 = 圆。
		 * 用户可以在设置里给每一档换任意形状（包括自定义字 / 图片）。
		 */
		const SHAPE_DEFAULTS = {
			plainShape: 'square',
			l2Shape: 'diamond',
			l1Shape: 'fold2',
			nativeShape: 'triangle',
			emptyShape: 'circle',
			treeRootShape: 'hexagon',
			favoriteShape: 'star',
		}

		/**
		 * 线型默认值。**线型只表达已阅 / 未阅状态**，和形状正交。
		 *
		 * 已阅 = 实线，未阅 = 虚线；当前路径和空节点各自留一份，用户能单独改。
		 */
		const LINE_DEFAULTS = {
			normalLine: 'solid',
			currentLine: 'solid',
			compactLine: 'solid',
			unreadLine: 'dashed',
			emptyLine: 'dashed',
			favoriteLine: 'solid',
		}

		/**
		 * 出厂默认的颜色 + 形状。
		 *
		 * ⚠️ **不分明暗，只有这一套。** 以前是 `{dark, light}` 两版，切主题时整棵树换色。
		 *    用户 的原话："不需要明暗不一样了，全调成一样的" —— 起因是同一个收藏，暗色下量到
		 *    #ffd43b、浅色下量到 #b88f00，他要的是"一个颜色就是一个颜色"。
		 *    代价写明白：浅色主题下这几个色的对比度不再有人担保（当前色 #58a6ff 对白底只有
		 *    2.4:1）。这是**他明确要的取舍**，别哪天"顺手修一下"又给改回两版。
		 *
		 * @returns 颜色 + 形状 + 线型
		 */
		function paletteOf() {
			return Object.assign({}, SHAPE_DEFAULTS, LINE_DEFAULTS, PALETTE)
		}

		/**
		 * 默认主题。
		 *
		 * 留着它是因为一堆地方要一个"没有设置时也能画"的兜底（`shapeOf(kind, active)`
		 * 不传 theme 时用的就是它）。
		 */
		const THEME = paletteOf()


		// ===== 收藏：五角星 =====
		//
		// 收藏和「角色」（普通/当前/压缩/空）**正交** —— 它不是第五种节点，而是盖在任何一种
		// 节点上的一层记号，所以它既不进 ROLES，也不进 THEME / 设置卡。
		// （进了 THEME 就得在设置里给它配颜色和形状，而"收藏"的意思本来就钉死在
		//  "黄色五角星"这四个字上，可配等于可改坏。唯一的例外是树根节点：它没有
		//  父路径，默认用绿色，和普通轮区分开；普通收藏仍是黄色。
		//  test-highlight 用例 15 那条「THEME 的每个键都要在设置里露面」的不变式也就自然保住了。）

		/**
		 * 五角星的顶点。外接圆半径 0.5（顶格），内角半径按正五角星的 1/φ² ≈ 0.382 收进去。
		 *
		 * 算出来而不是抄一串小数：改成六角星只要把 `points` 换成 6，
		 * 而一串手抄的坐标改错一个小数点是看不出来的。
		 * @param points - 几个角
		 * @param inner - 内角半径占外角的比例
		 * @returns 单位框（0..1）里的顶点，可直接交给 polyPoints
		 */
		function starPoly(points, inner) {
			const tips = points === undefined ? 5 : points
			const ratio = inner === undefined ? 0.382 : inner
			const out = []
			for (let i = 0; i < tips * 2; i += 1) {
				// 从正上方开始（-90°），外角内角交替
				const angle = (Math.PI / tips) * i - Math.PI / 2
				const r = 0.5 * (i % 2 === 0 ? 1 : ratio)
				out.push([0.5 + r * Math.cos(angle), 0.5 + r * Math.sin(angle)])
			}
			return out
		}

		/**
		 * 收藏节点的**默认**形状。
		 *
		 * `grow` 和别的多边形一样交给 `growOf` 算：正五角星（R=0.5, r=0.191）占单位框
		 * 约 0.281，正圆占 π/4 ≈ 0.785，所以放大 √(0.785/0.281) ≈ 1.67 倍看着才一样大。
		 * 直接和圆同边长的话，星星的五个角把面积摊开，看着会小一圈。
		 *
		 * ⚠️ 它**不在 `SHAPES` 里**，所以 `shapeSpec('star')` 认不得它（会退回圆）。
		 *    这是故意的：五角星是"收藏"这层记号的专属，进了 SHAPES 就会出现在四个角色的
		 *    形状选择器里，于是"哪个是收藏"当场失效。收藏自己那条路走 `favShape`。
		 */
		const STAR = poly('star', starPoly())

		/**
		 * 方形折两角：L1 操作折叠的记号。
		 *
		 * 现在是一等形状：在 SHAPES / PICK_SHAPES 里，任何压缩状态都能选它。
		 *
		 * 轮廓是一个被切掉右上 / 左下两个角的方形；两条短折痕给折过这件事补一点
		 * 小尺寸下也能看见的证据。grow 和别的多边形一样由 poly() 按面积算。
		 */
		const FOLD2 = Object.assign(
			poly('fold2', [[0, 0], [0.74, 0], [1, 0.26], [1, 1], [0.26, 1], [0, 0.74]]),
			{
				folds: [
					[[0.74, 0], [0.74, 0.26]],
					[[0.26, 1], [0, 0.74]],
				],
			},
		)

		// 折两角现在是一等形状：用户可以把它指派给任何压缩 / 摘要状态，也可以在详情卡里
		// 当收藏图标。以前它不在 SHAPES 里，只有折纸模式内部能用 —— 那种"内部形状"正是
		// 配置界面不该有的东西。
		SHAPES.push(FOLD2)
		PICK_SHAPES.push(FOLD2)

		/**
		 * 一个收藏节点该用哪个形状。
		 *
		 * 收藏**可以换图标**（详情卡里那一排）。颜色**默认**恒为那个黄 ——
		 * 那是"一眼能扫出来"的全部依据，所以不改的话谁都是黄的；
		 * 真要按点分色（比如红=待办、绿=已验证）也给得出，见 `want`。
		 * @param want - 用户挑的形状值：预设 id / `char:<字>` / `img:<id>`；空 = 默认
		 * @param span - 自定义字最多摊几倍宽（给它的缝比字窄时给小一点，见 `glyphSpanFor`）；缺省全宽
		 * @returns 画法；空或认不得一律退回五角星
		 */
		function favShape(want, span, opts) {
			const text = typeof want === 'string' ? want.trim() : ''
			if (text === '' || text === STAR.value) return STAR
			const spec = shapeSpec(text, span, opts)
			// ⚠️ `shapeSpec` 认不得的东西退回的是**圆**，而收藏的默认不是圆是星。
			//    不拦这一下的话，手改配置写错一个字，一屏收藏全变成普通圆点。
			return spec.value === text ? spec : STAR
		}


		/**
		 * WCAG 相对亮度。
		 * @param hex - `#rrggbb`
		 * @returns 0..1；认不出来的返回 0
		 */
		function relLuminance(hex) {
			const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
			if (matched === null) return 0
			const parts = [0, 2, 4].map((at) => {
				const channel = Number.parseInt(matched[1].slice(at, at + 2), 16) / 255
				return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
			})
			return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
		}

		/**
		 * 两个颜色的对比度，1..21。
		 * @param one - `#rrggbb`
		 * @param other - `#rrggbb`
		 * @returns 比值，恒 >= 1
		 */
		function contrastRatio(one, other) {
			const a = relLuminance(one)
			const b = relLuminance(other)
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
		}

		/**
		 * `#rrggbb` → HSL（h 0..360，s/l 0..1）。
		 * @param hex - `#rrggbb`
		 * @returns `{h, s, l}`
		 */
		function hexToHsl(hex) {
			const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
			if (matched === null) return { h: 0, s: 0, l: 0 }
			const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(matched[1].slice(at, at + 2), 16) / 255)
			const high = Math.max(r, g, b)
			const low = Math.min(r, g, b)
			const span = high - low
			const l = (high + low) / 2
			if (span === 0) return { h: 0, s: 0, l }
			const s = span / (1 - Math.abs(2 * l - 1))
			const h = high === r
				? ((g - b) / span + (g < b ? 6 : 0))
				: high === g
					? (b - r) / span + 2
					: (r - g) / span + 4
			return { h: h * 60, s, l }
		}

		/**
		 * HSL → `#rrggbb`。
		 * @param hsl - `{h, s, l}`
		 * @returns `#rrggbb`
		 */
		function hslToHex(hsl) {
			const h = ((hsl.h % 360) + 360) % 360
			const s = Math.min(1, Math.max(0, hsl.s))
			const l = Math.min(1, Math.max(0, hsl.l))
			const c = (1 - Math.abs(2 * l - 1)) * s
			const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
			const m = l - c / 2
			const slot = Math.floor(h / 60) % 6
			const rgb = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][slot]
			return `#${rgb.map((one) => Math.round((one + m) * 255).toString(16).padStart(2, '0')).join('')}`
		}

		/**
		 * 把一个颜色**只调明度**，直到它对指定底色够 `target` 倍对比度。
		 *
		 * 色相和饱和度一个都不动 —— 所以调出来的还是"同一个颜色"，只是深浅换了。
		 * 已经够了就原样返回（暗色模式下那个黄走的就是这条：对深底 9.7:1，一个像素不变）。
		 * 那个提前返回只是**省一次二分**，不是行为保证 —— 二分本来也会收敛回原色。
		 *
		 * 往哪边调：缺省由底色决定（底色亮就往深里调，底色深就往亮里调）。
		 * `dir` 给 `'darker'` / `'lighter'` 可以钉死方向 —— `readable` 就钉死：
		 * 亮底往深里调、深底往亮里调，反过来只会撞进底色里。
		 * 调到 0 或 1 还够不着就交回能拿到的最好的那个 —— 纯黑纯白都够不着的目标不存在，
		 * 但传进来一个奇怪的 target 时不该死循环。
		 *
		 * 小例子（`#e3b341` 对白底，目标 3）：
		 *   原色亮度 0.49，对白底才 1.95:1 → 往深里二分，明度从 0.57 一路压到约 0.42，
		 *   得到一个更深的金色，对白底 3.0:1；色相仍是 42°、饱和度仍是 73%。
		 * @param hex - `#rrggbb`
		 * @param backdrop - 底色 `#rrggbb`
		 * @param target - 对比度目标，缺省 `CONTRAST_MIN`
		 * @param dir - `'darker'` / `'lighter'` 钉死方向；缺省看底色
		 * @returns `#rrggbb`；认不出来的原样返回
		 */
		function fitContrast(hex, backdrop, target, dir) {
			const want = Number.isFinite(target) && target > 1 ? target : CONTRAST_MIN
			if (!/^#[0-9a-fA-F]{6}$/.test(String(hex || ''))) return hex
			if (contrastRatio(hex, backdrop) >= want) return hex
			const hsl = hexToHsl(hex)
			// 缺省：底色亮 → 往深里调；底色深 → 往亮里调
			const down = dir === 'darker' ? true : dir === 'lighter' ? false : relLuminance(backdrop) > 0.5
			let lo = down ? 0 : hsl.l
			let hi = down ? hsl.l : 1
			let best = down ? hslToHex({ h: hsl.h, s: hsl.s, l: 0 }) : hslToHex({ h: hsl.h, s: hsl.s, l: 1 })
			// 二分 24 次，明度精度到 1e-7 —— 远超 8 位色深分得出的粒度
			for (let step = 0; step < 24; step += 1) {
				const mid = (lo + hi) / 2
				const tried = hslToHex({ h: hsl.h, s: hsl.s, l: mid })
				if (contrastRatio(tried, backdrop) >= want) {
					// 够了就往回收一点，取**刚好够**的那个（调过头只会更暗/更白，更不像原色）
					best = tried
					if (down) lo = mid
					else hi = mid
				} else if (down) hi = mid
				else lo = mid
			}
			return best
		}


		/**
		 * 收藏节点的颜色。
		 *
		 * **和普通节点同一条规则** —— 这正是它存在的全部意义：收藏只换「用哪个色号」和
		 * 「画成什么形状」，怎么上色一个字都不改。所以一个普通节点和一个收藏节点配同一个
		 * 色号时，它俩长得一模一样（只差形状），不会再出现 用户 报的那种"同一个颜色，
		 * 看起来却有色差"。
		 *
		 * ⚠️ 别再给收藏开小灶。以前它是"星身填亮黄 + 描边另算一个压深的同色"，于是
		 *    同一个 `#ffd43b`，普通节点是"空心黄边"、收藏是"实心黄 + 暗黄边"——
		 *    三个颜色，用户设的只有一个，哪个都对不上。
		 * @param focused - 正看着这一轮（= 当前点）
		 * @param icon - 这个点自己挑的图标；空 = 跟着默认走
		 * @param want - 这个点自己挑的颜色；空 / 认不得 = 跟着默认走
		 * @param theme - 当前主题；收藏的默认色和默认图标在设置里可改，从这儿取
		 * @param span - 自定义字最多摊几倍宽（给它的缝比字窄时给小一点）；缺省全宽
		 * @returns 和 `inkOf` 一模一样的 `{accent, ink, fill, solid}`，外加一个 `shape`
		 */
		function starSkin(focused, icon, want, theme, span) {
			const skin = theme || paletteOf()
			// 用户改过这个点就用他挑的；没改过就用设置里的默认；设置也认不得就退回出厂那个黄。
			// 认得严一点：这个字符串要直接进 CSS。
			const ok = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
			const seed = (ok(want) ? want : ok(skin.favoriteColor) ? skin.favoriteColor : STAR_COLOR).toLowerCase()
			return Object.assign(paint(seed, focused), {
				shape: favShape(icon === undefined || icon === null || icon === '' ? skin.favoriteShape : icon, span),
			})
		}

		// ===== 角色表：一个节点长什么样，全从这里查 =====
		//
		// 四个角色，**不是**四种 kind：`normal` 这一种 kind 站在当前路径上时算 `current`。
		// 形状归 kind/active（角色），状态归 focused（实心填充 + 外发光），两者**正交** ——
		// 以前是 `kind = focused ? 'current' : node.kind`，压缩节点一滑到就变回蓝圆点，
		// "一眼看出是压缩节点"恰好在最该看清的时候失效。别再把状态塞回 kind 里。
		//
		// 这是**兼容旧调用方**的角色表。新的绘制路径分两维：形状看 compressionShapeOf，
		// 颜色 / 线型看 inkFor / lineOf。加原插件那种角色要动这张表 + THEME 的默认值 +
		// settings-model.js 的 INK_ROWS + host 的 SETTINGS_SCHEMA。

		/**
		 * 角色表。
		 *   · `color` / `shape` —— 到主题里查哪两个字段（字段名必须和 host 的 schema 对得上）
		 *   · `own`  —— 自带颜色，不随"在不在当前路径上"变（靠颜色表明**自己是什么**，
		 *               而不是表明**自己在哪**）
		 *   · `dashed` —— 虚线边，"还没说话"的记号；不跟着配置走
		 *
		 * ⚠️ **这里不许再出现"描边多透明""填充多透明"这类数字。** 原来四个角色各写一份
		 *    （普通=不填、当前=0.18、压缩=0.3、空=0.15，描边还有 1 和 0.9 之分），
		 *    于是同一个色号挂到不同角色上深浅差一倍。深浅归 `paint`，那儿只有一个 `FILL_ALPHA`。
		 */
		const ROLES = {
			normal: { color: 'normalColor', shape: 'plainShape' },
			current: { color: 'currentColor', shape: 'plainShape' },
			// 颜色 / 线型仍按原插件那几行走（普通 / 当前 / 压缩 / 未读 / 空 / 收藏）；
			// 形状另走压缩状态那一维。
			compact: { color: 'compactColor', shape: 'nativeShape', own: true },
			empty: { color: 'emptyColor', shape: 'emptyShape', own: true, dashed: true, plus: 2 },
			unread: { color: 'unreadColor', shape: 'plainShape', own: true },
		}

		/**
		 * 压缩 / 摘要状态 → 形状字段。**形状只从这里查**。
		 */
		const SHAPE_FIELDS = {
			normal: 'plainShape',
			l2: 'l2Shape',
			l1: 'l1Shape',
			compact: 'nativeShape',
		}

		/** 不是压缩状态、但仍然要能挑形状的两个特殊节点。 */
		const SPECIAL_SHAPE_FIELDS = {
			empty: 'emptyShape',
			treeRoot: 'treeRootShape',
			favorite: 'favoriteShape',
		}

		/**
		 * 已阅状态 → 颜色字段。**颜色只从这里查**。
		 * 当前路径算一个位置状态，空节点单独一份，收藏是可覆盖两者的记号。
		 */
		const INK_FIELDS = {
			normal: 'normalColor',
			current: 'currentColor',
			compact: 'compactColor',
			unread: 'unreadColor',
			empty: 'emptyColor',
			favorite: 'favoriteColor',
		}

		/** 已阅状态 → 线型字段。线型和颜色同源，都是"状态"这一维。 */
		const LINE_FIELDS = {
			normal: 'normalLine',
			current: 'currentLine',
			compact: 'compactLine',
			unread: 'unreadLine',
			empty: 'emptyLine',
			favorite: 'favoriteLine',
		}

		/** 设置里能选的线型。目前两档就够把已阅 / 未阅分开。 */
		const LINES = [
			{ value: 'solid', label: '实线' },
			{ value: 'dashed', label: '虚线' },
		]

		/** 线型认的值。 */
		function isLine(value) {
			return LINES.some((one) => one.value === value)
		}

		/**
		 * 某个压缩 / 摘要状态该用什么形状。没给 / 认不得都退回普通轮。
		 * @param state - normal / l2 / l1 / compact / empty
		 * @param theme - 设置算出来的主题
		 * @param span - 自定义字最多摊几倍宽
		 * @returns 画法
		 */
		function compressionShapeOf(state, theme, span) {
			const field = SHAPE_FIELDS[state] || SHAPE_FIELDS.normal
			return shapeSpec((theme || THEME)[field], span)
		}

		/**
		 * 空节点 / 收藏这种不是压缩状态的节点，也有自己的形状字段。
		 * @param state - empty / favorite
		 * @param theme - 设置算出来的主题
		 * @param span - 自定义字最多摊几倍宽
		 * @returns 画法
		 */
		function specialShapeOf(state, theme, span) {
			const field = SPECIAL_SHAPE_FIELDS[state]
			if (field === undefined) return undefined
			const want = (theme || THEME)[field]
			return state === 'favorite' ? favShape(want, span) : shapeSpec(want, span)
		}

		/**
		 * 子代理支线头上那个符号。改它等于改契约：前端一处画、测试一处钉。
		 *
		 * 挑 `Ⓢ`（U+24C8 CIRCLED LATIN CAPITAL LETTER S）的理由：圆圈里一个 S = **sub**agent，
		 * 一看就是"一个被圈起来的、独立的执行体"。它是**自成一体的形状**，不借方向说话 ——
		 * 箭头那种符号在导轨上会被读成"往哪儿走"，和满屏的分支连线 / 拐角抢同一个含义，
		 * 小尺寸下更容易和连线混成一片。圈起来反而让它在一排点里立刻跳出来。
		 */
		const SUBAGENT_GLYPH = 'Ⓢ'

		/**
		 * 子代理支线的记号：一个固定的 Unicode 圆圈 S。
		 *
		 * 【为什么要它】子代理跑出来的支线和用户自己开的 fork，在树上以前长得**一模一样**
		 * —— 两者的区别只在会话日志头的 `origin` 字段里，而那个字段压根没传到前端。
		 * 现在 host 把 `origin: 'subagent'` 发出来了，这里把它画成一个符号。
		 *
		 * 【为什么是一个字，不是一种形状】形状这一维已经归"压没压缩"（DESIGN.md §节点形态）。
		 * 再往枚举里塞一个"子代理形"会把那一维搅成两件事。符号走的是**自定义字**那条
		 * 早已存在的路（`char:` 前缀），不新增形状、不加设置项、不动 ROLES / INK_FIELDS /
		 * LINE_FIELDS —— 颜色照旧由该节点 state 的 `inkFor` 决定，线型照旧由 `lineOf` 决定
		 * （状态那一维的**输入**没动：没加角色、没改色板）。
		 *
		 * ⚠️ 但**线型画不出来**，别把上面那句读成"虚线还在"：`Ⓢ` 是 `icon: true` 的
		 *    单字符字形，`dotStyle` 的 drawn 分支把 `borderWidth` 设成 0，`glyphIconStyle` 也不
		 *    收 dashed —— 所以「未读」那圈虚线在这个字形上**画不出来**（颜色还在，绿的还是绿）。
		 *    用户自填的单个 Unicode 图标一直如此，这不是本符号引入的；要连虚线一起保住就得换成
		 *    带框的多字字形（`glyphBoxStyle` 收 dashed），代价是这个节点变成 1.7 倍点高的字框。
		 *    **没修**：这要先把"虚线画在字形外面算不算加边框"在两维契约里定下来，见 BACKLOG T13。
		 *
		 * 【为什么挂在支线的头一个自有轮次上】和「无上下文」牌同一处（ui-detail.js）：
		 * 支线的身份是整条支线的属性，挂在岔路口那一个节点上最贴合"从这儿起它是子代理"，
		 * 每轮都挂就刷屏了。
		 *
		 * ⚠️ 已知边界（**本次不改判据**）：判据是 `isBranchHead`，也就是"大纲里第一个**非继承**轮次"。
		 *    要是那个轮次被撤回、图上根本不建这个节点，这条支线就永远拿不到 `Ⓢ` —— 一眼看过去
		 *    它和用户自己开的 fork 又混在一起了。要修得改成"第一个真正画出来的自有轮次"，
		 *    那要动 tree.js 的判据（`fold.js` / 详情卡的「无上下文」牌共用它），不在这一版里做。
		 *
		 * @param node - 图节点（`node.session` 是整条会话对象，见 graph.js）
		 * @returns 画法；不是子代理支线的头就返回 undefined（调用方照原样走压缩形状）
		 *
		 * ⚠️ **没有 theme 参数**（和 `compressionShapeOf` / `specialShapeOf` 不一样）：那两个要
		 *    按主题查"用哪个形状字段"，而这里画的是一个**写死的**符号；配色归 `inkFor`，也不关它。
		 *    硬加一个用不上的 theme 只会让人以为"改主题能改这个符号"。
		 *    `span` 同理：单字符字形用不上它（`grow` 恒为 1，字号按 `iconSize` 走），所以直接不收。
		 */
		function subagentShapeOf(node) {
			if (node === undefined || node === null) return undefined
			const session = node.session
			if (session === undefined || session === null || session.origin !== 'subagent') return undefined
			if (!isBranchHead(node)) return undefined
			// 单字符走 `char:` 那条路：`shapeSpec` 认出它只有一个字，按图标画（不套字框），
			// 于是 `drawnWidth` / `shapeHeight` 都是一个点那么大，列距和连线不用为它让位。
			return shapeSpec(CUSTOM + SUBAGENT_GLYPH)
		}

		/**
		 * 某个已阅状态的皮肤（颜色 + 填充）。focused 只影响填充实不实，不换色。
		 * @param state - normal / current / unread / empty
		 * @param focused - 正看着这一轮
		 * @param theme - 设置算出来的主题
		 * @returns `{accent, ink, fill, solid}`
		 */
		function inkFor(state, focused, theme) {
			const field = INK_FIELDS[state] || INK_FIELDS.normal
			return paint((theme || THEME)[field], focused)
		}

		/**
		 * 某个已阅状态该画什么线型。空节点 / 未阅默认虚线，已阅和当前默认实线。
		 * @param state - normal / current / unread / empty
		 * @param theme - 设置算出来的主题
		 * @returns 'solid' | 'dashed'
		 */
		function lineOf(state, theme) {
			const field = LINE_FIELDS[state] || LINE_FIELDS.normal
			const value = (theme || THEME)[field]
			return value === 'dashed' ? 'dashed' : 'solid'
		}

		/**
		 * 一个节点此刻算哪个角色。
		 * @param kind - 节点形态（normal / compact / empty）
		 * @param active - 在当前路径上
		 * @returns ROLES 的键
		 */
		function roleOf(kind, active) {
			if (ROLES[kind] !== undefined && ROLES[kind].own === true) return kind
			return active ? 'current' : 'normal'
		}

		/**
		 * 这个角色画成虚线边吗。
		 * @param kind - 节点形态
		 * @returns 是否虚线
		 */
		function dashedOf(kind) {
			return ROLES[kind] !== undefined && ROLES[kind].dashed === true
		}

		/**
		 * 一个点实际画多大。
		 *
		 * 空节点比别人大 2px —— 它是个占位，和普通节点一样大就看不出"这儿还能开一条"。
		 * ⚠️ **两拨人要用同一个答案**：真正画点的 Rail，和算连线该在哪儿停的 `reachFor`。
		 *    以前各写一遍 `kind === 'empty' ? dotSize + 2 : dotSize`，改一处线就戳进点里。
		 * @param kind - 节点形态
		 * @param dotSize - 基准直径
		 * @param grow - 额外等比缩放（列距不够时用），缺省 1
		 * @returns 直径（像素）
		 */
		function dotSizeOf(kind, dotSize, grow, scale) {
			const role = ROLES[kind]
			const plus = role !== undefined && role.plus !== undefined ? role.plus : 0
			const factor = scale === undefined ? 1 : scale
			return (dotSize + plus) * (grow === undefined ? 1 : grow) * factor
		}


		/**
		 * 给颜色加透明度。主题色是 `#rrggbb`，但路径垫色 / 外发光 / 连线都要半透明，
		 * 所以统一在这里转成 rgba —— 用户换了主色，这些派生色自动跟着换。
		 * @param hex - `#rrggbb`
		 * @param alpha - 0..1
		 * @returns rgba() 字符串；认不出来就原样返回
		 */
		function fade(hex, alpha) {
			const matched = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ''))
			if (matched === null) return hex
			const value = Number.parseInt(matched[1], 16)
			return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`
		}

		/**
		 * 一个形状值解析成画法。认不得的一律退回圆形 —— 存进设置的是任意字符串，
		 * 手改配置文件写错了不该把树画成空白。
		 * @param want - 预设 id，或 `char:<字>`
		 * @returns `{value, radius, spin, clip?, glyph?}`
		 */
		function shapeSpec(want, span, opts) {
			const text = typeof want === 'string' ? want : ''
			if (text.startsWith(CUSTOM)) {
				const raw = text.slice(CUSTOM.length).trim()
				// ⚠️ `value` 一律是**原文**，不是截断后的那几个字 —— 它是存进设置里的那个值，
				//    截了就存不回去、`isShape` 也会当场认不得自己。截断只发生在 `glyph` 上。
				if (raw !== '' && [...raw].length <= GLYPH_STORE_MAX) {
					// `span` = 字最多摊几倍宽。不给就是全宽 `GLYPH_SPAN`；缝比字窄时 Rail 会给小一点
					// （`glyphSpanFor`），那就多截几个字 —— 框跟着窄回去，不再叠到隔壁列上。
					const fit = spanOf(span)
					const icon = isIconGlyph(raw)
					// 单字符 / emoji 直接当图标，不截断、不套框；多字标签才截断并算框宽。
					const glyph = icon ? raw : glyphFit(raw, fit / GLYPH_MIN_SCALE)
					// grow = 横向占几倍宽。图标就是一个 size；多字标签连框在内，
					// `glyphGrow` 已经把那圈 `GLYPH_PAD_X / GLYPH_PAD_Y` 算进去了。
					return { value: text, radius: 'px', spin: false, glyph, icon, grow: icon ? 1 : glyphGrow(glyph, fit), span: fit }
				}
			}
			if (text.startsWith(TWO_LINE)) {
				const raw = text.slice(TWO_LINE.length).trim()
				// 两行框单独放大（T17）：传 1 表示"用户自己设了字号，别抬"
				const scale = Number.isFinite(opts === undefined || opts === null ? undefined : opts.scale) ? opts.scale : ROOT_FONT_SCALE
				if (raw !== '' && [...raw].length <= GLYPH_STORE_MAX) {
					// 每行最多 GLYPH_LINE_MAX 个字；多出来的行忽略（值只会由自动标签生成）
					const lines = raw.split('|').map((one) => one.trim()).filter((one) => one !== '').slice(0, GLYPH_LINE_MAX)
					if (lines.length >= 1) {
						// 字号放大后，同样的缝里装得下的 em 变少：fit 先按倍数折一次
						const fit = spanOf(span) / scale
						// 按行截断：每一行各自有自己的省略号
						const drawn = lines.map((one) => glyphFit(clustersOf(one).slice(0, GLYPH_LINE_MAX).join(''), fit / GLYPH_MIN_SCALE))
						const glyph = drawn.join('\n')
						// 宽 = 最宽那行 + 左右 padding；高由 shapeHeight 按两行算
						const em = glyphEm(glyph)
						// 宽 = 放大后的那行字 + 两侧 padding（padding 按字号算，所以一起乘 scale）
						const grow = Math.max(scale * (glyphFont(glyph, 1, fit) * em + 2 * GLYPH_PAD_X), GLYPH_BOX)
						return { value: text, radius: 'px', spin: false, glyph, icon: false, lines: drawn, grow, span: fit, scale }
					}
				}
			}
			if (text.startsWith(PICTURE)) {
				// id 是内容哈希，样子固定。不肯宽松认是因为它要拼进 URL —— 认宽了等于
				// 把一个用户可控的字符串塞进 src，越界读文件就是这么来的
				const id = text.slice(PICTURE.length)
				if (/^[0-9a-f]{32}$/.test(id)) return { value: text, radius: 'px', spin: false, image: id }
			}
			return SHAPES.find((one) => one.value === text) || SHAPES[0]
		}

		/**
		 * 设置里那颗小预览：按形状值画出形状本身。和树上的点共用 shapeSpec，
		 * 所以选择器上看到的就是节点将来长的样子 —— 不需要"圆形""菱形"这些字。
		 * @param want - 形状值
		 * @param color - 用什么颜色画
		 * @param size - 边长
		 * @param dashed - 画成虚线（空节点那一行用）
		 * @param override - 已经解析好的画法。收藏那排要用 `favShape` 解（`'star'` 在
		 *                   `shapeSpec` 眼里是认不得的，会退回圆），所以给个口子让调用方
		 *                   把解析权拿走 —— 而不是在这里再塞一个"是不是收藏"的开关。
		 * @returns 一个 <span>
		 */
		function preview(want, color, size, dashed, override, iconScale, iconPx) {
			const spec = override === undefined || override === null ? shapeSpec(want) : override
			// ⚠️ 选择器里看到的必须是**节点平时的样子**，所以走同一个 `paint`（非实心那一档）。
			//    以前这里写死 0.3、树上普通节点又是不填 —— 于是选择器里挑的和树上画出来的
			//    深浅对不上；收藏那排更离谱，选择器是半透明、树上是实心。
			const skin = paint(color, false)
			const drawn = spec.poly !== undefined || spec.glyph !== undefined || spec.image !== undefined
			return h('span', {
				style: {
					position: 'relative', display: 'inline-block', boxSizing: 'border-box',
					width: `${size}px`, height: `${size}px`,
					borderRadius: spec.radius === 'px' ? '2px' : spec.radius,
					borderWidth: drawn ? '0px' : '1.5px', borderStyle: dashed === true ? 'dashed' : 'solid', borderColor: color,
					background: spec.image !== undefined ? `center center / contain no-repeat url("${iconUrl(spec.image)}")` : drawn ? 'none' : skin.fill,
					color, fontSize: `${size}px`, lineHeight: `${size}px`, textAlign: 'center',
					transform: spec.spin ? 'rotate(45deg) scale(.78)' : 'none',
				},
				// ⚠️ 字要按 `size / GLYPH_BOX` 画：这里的外框是固定的 size×size 小方块，
				//    而带框的字占 `size × GLYPH_BOX`，照原尺寸画会从选择器按钮里溢出来。
				//    缩回去之后单字正好填满这颗预览，和别的形状一样齐。
			}, dotInside(spec, spec.glyph === undefined ? size : size / GLYPH_BOX, skin, 1.5, dashed, iconScale, iconPx))
		}

		/**
		 * **兼容旧调用方**的形状查询：按角色表取形状。
		 *
		 * 新的绘制路径不靠它：`rail.js` 直接用 `compressionShapeOf` 选压缩形状、用
		 * `inkFor` / `lineOf` 选颜色和线型。这里保留给详情卡 / 旧测试，别把新语义塞回来。
		 * 传了 `shape`（已解析的画法）就原样用它，收藏那层也是这么绕开角色表的。
		 * @param kind - 节点形态（normal / compact / empty）
		 * @param active - 在当前路径上
		 * @param theme - 主题
		 * @param span - 自定义字最多摊几倍宽
		 * @param shape - 已解析的形状画法；给了就不查角色表
		 * @returns 画法
		 */
		function shapeOf(kind, active, theme, span, shape) {
			if (shape !== undefined && shape !== null) return shape
			const role = ROLES[roleOf(kind, active)]
			return shapeSpec((theme || THEME)[role.shape], span)
		}

		/**
		 * **全树唯一的上色规则。** 一个颜色进来，描边和填充出去。
		 *
		 * ```
		 * 普通态：描边 = 这个色        填充 = 这个色 @ FILL_ALPHA
		 * 实心态：描边 = 这个色        填充 = 这个色（不透明）
		 * ```
		 *
		 * 描边和填充**永远是同一个颜色**，差别只有一个透明度 —— 所以"我设的那个颜色"
		 * 指的就是它，不存在第二个答案。这是 Material / Primer / Ant Design 这些成熟
		 * 设计系统的通行写法（一个 accent 令牌，填充是它的低透明度版，选中时填实）。
		 *
		 * 实心态**只有一个含义：正看着这一轮**。别再往里塞第二个含义 —— 收藏、压缩、
		 * 空节点靠颜色和形状表达自己，不靠填不填实。
		 * @param color - 用来画的颜色 `#rrggbb`，**原样使用**
		 * @param focused - 正看着这一轮
		 * @returns `{accent, ink, fill, solid}`
		 */
		function paint(color, focused) {
			// ⚠️ **颜色原样用，一个像素不动。** 这里一度会先过一遍 `readable`（对底色不足
			//    3:1 就推深/推亮），结果是用户在设置里挑了 `#fff833`、树上画出来却是
			//    `#9e9800` —— 设置卡和屏幕上两个色号对不上，用户 当场就拿取色器抓到了。
			//    那违反了 `themeFrom` 早就立下的规矩：**没改过的跟着明暗走，改过的钉死。**
			//    明暗自适应属于"默认值"那一层（`PALETTE` 分两版），不属于"画"这一层。
			const ink = color
			const solid = focused === true
			// accent（外发光）就用同一个色。以前它另取"这个 kind 在当前路径上的颜色"，
			// 于是一个配成绿色的普通节点，滚到它那一轮时会发蓝光 —— 又一个对不上的颜色。
			return { accent: ink, ink, fill: solid ? ink : fade(ink, FILL_ALPHA), solid }
		}

		/**
		 * 一个节点该用哪个颜色，然后交给 `paint` 上色。
		 * @param kind - normal / compact / empty
		 * @param active - 在当前路径上
		 * @param focused - 正看着这一轮
		 * @param theme - 颜色与形状；设置里改过的从这儿来（见 `themeFrom`）
		 * @returns `{accent, ink, fill, solid}`
		 */
		function inkOf(kind, active, focused, theme) {
			const skin = theme || paletteOf()
			return paint(skin[ROLES[roleOf(kind, active)].color], focused)
		}

		/**
		 * 一个节点长什么样。
		 *
		 * ⚠️ 所有分支必须返回**相同的 key 集合**，边框只用 longhand，不许写 `border` 简写。
		 *    React 会把"上一帧有、这一帧没有"的属性置空，简写和 longhand 混用时
		 *    切回普通态会掉成白边框 —— 滑过一个点白一个（DESIGN.md §5）。
		 *
		 * ⚠️ 形状归 `kind`/`active`，状态归 `active`/`focused`，两者**正交**。
		 *    以前是 `kind = focused ? 'current' : node.kind`，压缩节点一滑到就变回蓝圆点 ——
		 *    "一眼看出是压缩节点"恰好在最该看清的时候失效。别再把状态塞回 kind 里。
		 * 描边和外发光都按直径同比例走，否则点放大后边框细得看不见。
		 * @param kind - normal / compact / empty
		 * @param active - 在当前路径上
		 * @param hover - 鼠标停在它上面
		 * @param size - 直径
		 * @param focused - 正看着这一轮
		 * @param theme - 颜色与形状，缺省用 THEME
		 * @param alpha - 额外透明度，缺省 1；乘在原有透明度上，不是覆盖
		 * @param star - `starSkin()` 的结果；给了就整个换成五角星（收藏），不给就照角色画
		 * @param shapeOverride - 已解析的形状画法；新绘制路径用它，不再走角色表
		 * @param line - 'solid' / 'dashed'；新绘制路径从已阅状态查
		 * @param ink - 已解析的皮肤；新绘制路径从已阅状态查
		 * @param hotspot - 刚点过的那一个节点（最后一次点击）
		 * @returns 内联样式
		 */
		function dotStyle(kind, active, hover, size, focused, theme, alpha, star, shapeOverride, line, ink, hotspot) {
			const k = size / Z.dot
			// 收藏过的点整个换成五角星：形状和颜色都由 `star` 说了算，角色那一套全部让位。
			// 之所以传进来一个**算好的 skin** 而不是一个 `starred` 布尔，是因为星星的黄
			// 要分明暗两版，而 dotStyle 手里只有 theme、不知道现在是明是暗。
			// 收藏的形状由 `starSkin` 一起带过来（用户能在详情卡里换图标）；
			// 老调用方只传 `{accent, ink, fill}` 的话退回五角星。
			const shape = star === undefined ? shapeOf(kind, active, theme, undefined, shapeOverride) : star.keepShape === true ? shapeOf(kind, active, theme, undefined, shapeOverride) : star.shape || STAR
			const skin = star === undefined ? (ink || inkOf(kind, active, focused, theme)) : star
			const { accent, ink: inkColor, fill } = skin
			// 多边形 / 字 / 图片都不靠这个 <span> 的 border+background 成形：
			// 方框会在图形外面套一圈，所以这三类一律把方框关掉，由里面的内容自己画。
			// 外发光也得换 —— box-shadow 画的是**方框**的光晕，套在三角外面就是个方的光。
			const drawn = shape.poly !== undefined || shape.glyph !== undefined || shape.image !== undefined
			// 热点用当前路径色，不跟节点自己的颜色走：收藏、压缩、空节点上也能一眼认出来。
			const hotColor = theme !== undefined && theme !== null && theme.currentColor !== undefined ? theme.currentColor : accent
			return {
				width: `${size}px`, height: `${size}px`,
				borderRadius: shape.radius === 'px' ? `${1.5 * k}px` : shape.radius,
				borderWidth: drawn ? '0px' : `${1.5 * k}px`,
				// 线型归已阅状态；旧调用方没传 line 时才退回空节点的 dashedOf
				borderStyle: line === 'dashed' || (line === undefined && star === undefined && dashedOf(kind)) ? 'dashed' : 'solid',
				borderColor: inkColor,
				background: shape.image !== undefined ? `center center / contain no-repeat url("${iconUrl(shape.image)}")` : drawn ? 'none' : fill,
				color: inkColor,
				fontSize: `${size}px`,
				lineHeight: `${size}px`,
				textAlign: 'center',
				boxShadow: [
					focused && !drawn ? `0 0 0 ${3 * k}px ${fade(accent, 0.22)}` : '',
					hotspot === true && !drawn ? `0 0 0 ${2 * k}px ${fade(hotColor, 0.9)}` : '',
				].filter(Boolean).join(', ') || 'none',
				filter: [
					focused && drawn ? `drop-shadow(0 0 ${2 * k}px ${fade(accent, 0.75)})` : '',
					hotspot === true && drawn ? `drop-shadow(0 0 ${2.5 * k}px ${fade(hotColor, 0.95)})` : '',
				].filter(Boolean).join(' ') || 'none',
				boxSizing: 'border-box',
				// 额外透明度是**乘**上去的：路径外的点本来就只有 0.4，再乘一次才是"更远更淡"。
				// 直接赋值的话最外圈反而比路径外的普通点更亮，越远越显眼，正好反了。
				// 收藏过的点**不跟着路径外那一档淡**（0.4 → 0.85）：收藏的意思就是"待会儿
				// 我要回来找它"，而它多半不在当前路径上 —— 淡到看不见就白收藏了。
				opacity: (focused || active ? 1 : star === undefined ? 0.4 : 0.85) * (alpha === undefined ? 1 : alpha),
				transition: 'transform .12s ease, opacity .12s ease',
				transform: `${hover ? 'scale(1.4)' : 'scale(1)'}${shape.spin ? ' rotate(45deg)' : ''}`,
			}
		}

		/**
		 * 方框画不出来的那部分内容：多边形交给 `<svg><polygon>`，自定义字就是那个字。
		 * 圆/方/菱/图片靠 `dotStyle` 的 border+background 就够了，这里返回 null。
		 *
		 * ⚠️ polygon 的描边宽度、描边色、填充色和别的形状**用同一套**（`inkOf` + `1.5k`），
		 *    不然一排空心圆里混一个实心三角，一眼就看得出是两拨人画的。
		 * @param shape - shapeSpec 的结果
		 * @param size - 点的直径
		 * @param skin - `inkOf` 的结果
		 * @param stroke - 描边宽度，和同尺寸下方框类形状的边框一样粗
		 * @returns 子节点，或 null
		 */
		function dotInside(shape, size, skin, stroke, dashed, iconScale, iconPx) {
			// 单个 Unicode / emoji：直接画图标，没有字框。
			if (shape.glyph !== undefined && shape.icon === true) return h('span', { style: glyphIconStyle(shape, size, skin, iconScale, iconPx) }, shape.glyph)
			// ⚠️ 多字标签**不能**直接当 <span> 的文本内容返回。那个 span 是 size×size 的方框，
			//    两个字以上就会从右边糊出去（不是居中溢出）—— 这就是"超过 2 个字就不对劲"的
			//    另一半。和多边形一样绝对居中，字号按字数自己缩，横向往两边等量溢出。
			if (shape.glyph !== undefined) return h('span', { style: glyphBoxStyle(shape, size, skin, stroke, dashed) }, shape.glyph)
			if (shape.poly === undefined) return null
			const edge = shapeBox(shape, size)
			const children = [h('polygon', { key: 'polygon', ...polyProps(shape, size, skin, stroke, dashed) })]
			for (const [index, line] of foldLineProps(shape, size, skin, stroke).entries()) {
				children.push(h('line', { key: `fold${index}`, ...line }))
			}
			return h(
				'svg',
				{
					width: edge, height: edge, 'aria-hidden': true,
					// 比 <span> 大一圈，所以绝对定位居中，别把自己挤进方框里
					style: { position: 'absolute', left: '50%', top: '50%', marginLeft: `${-edge / 2}px`, marginTop: `${-edge / 2}px`, overflow: 'visible', pointerEvents: 'none' },
				},
				children,
			)
		}

		/**
		 * "折两角"那两条短折痕的 SVG 属性。
		 *
		 * 和多边形共用同一套坐标换算（`shapeBox` + 半条描边内缩），所以折痕不会画到轮廓外。
		 * 单独抽出来是为了能测：哪天有人把折痕去掉，至少有一断言会响。
		 * @param shape - 带 `folds` 的形状 spec
		 * @param size - 点的直径
		 * @param skin - `inkOf` 的结果
		 * @param stroke - 描边宽度
		 * @returns `<line>` 的属性数组
		 */
		function foldLineProps(shape, size, skin, stroke) {
			const folds = Array.isArray(shape && shape.folds) ? shape.folds : []
			const edge = shapeBox(shape, size)
			const inset = stroke / 2
			const span = Math.max(0, edge - inset * 2)
			const at = (point) => [inset + point[0] * span, inset + point[1] * span]
			return folds.map(([from, to]) => {
				const [x1, y1] = at(from)
				const [x2, y2] = at(to)
				return {
					x1, y1, x2, y2,
					stroke: skin.ink,
					strokeWidth: stroke,
					strokeLinecap: 'round',
				}
			})
		}

		/**
		 * 单个 Unicode / emoji 图标的内联样式：没有边框、没有底色、没有字框。
		 *
		 * 字号固定为节点直径，不按 em 宽缩 —— `👨‍👩‍👧` 这种 ZWJ 组合按码点算会很宽，
		 * 缩下去反而看不清；图标就是要和点差不多大。
		 * @param shape - shapeSpec 的结果，要有 `glyph` 和 `icon: true`
		 * @param size - 点的直径
		 * @param skin - `paint` / `inkFor` 的结果
		 * @returns 内联样式
		 */
		function glyphIconStyle(shape, size, skin, iconScale, iconPx) {
			const shift = Number.isFinite(shape.shift) ? shape.shift : 0
			const scale = Number.isFinite(iconScale) ? Math.max(50, Math.min(200, iconScale)) : 120
			const fontPx = Number.isFinite(iconPx) && iconPx > 0 ? iconPx : size * scale / 100
			return {
				position: 'absolute', left: shift === 0 ? '50%' : `calc(50% + ${shift}px)`, top: '50%',
				transform: 'translate(-50%, -50%)',
				width: `${drawnWidth(shape, size)}px`, height: `${shapeHeight(shape, size)}px`,
				display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
				borderWidth: 0, background: 'none', whiteSpace: 'nowrap', pointerEvents: 'none',
				fontSize: `${fontPx}px`, lineHeight: 1, textAlign: 'center',
				color: skin.ink,
			}
		}

		/**
		 * 自定义字外面那个框的内联样式。
		 *
		 * 单独抽出来是为了**能测**（和 `polyProps` 同一个理由）：描边色、填充色、线宽
		 * 必须和方框类形状同源，藏在渲染函数里的话，哪天有人把边去掉或者换个颜色，
		 * 一条断言都不会响 —— 而一排节点里混一个"没有边、直接浮着的字"，一眼就看得出
		 * 是两拨人画的。
		 *
		 * ⚠️ 盒子的大小必须正好是布局给它留的那块（`drawnWidth` × `shapeHeight`）。
		 *    画小了框和字之间空一圈，画大了就糊到隔壁列上 —— 两边都只会在真机上才看见。
		 * @param shape - shapeSpec 的结果，要有 `glyph`
		 * @param size - 点的直径
		 * @param skin - `inkOf` 的结果
		 * @param stroke - 描边宽度，和同尺寸下方框类形状的边框一样粗
		 * @param dashed - 画成虚线（空节点的记号）
		 * @returns 内联样式
		 */
		function glyphBoxStyle(shape, size, skin, stroke, dashed) {
			// `shift`：框在它那一行分到的地盘里不一定居中（贴着导轨右缘、或者被邻居挤了一边），
			// Rail 算好往哪边挪多少（geometry.js 的 boxShift）塞在 spec 上。没有就是居中。
			const shift = Number.isFinite(shape.shift) ? shape.shift : 0
			return {
				position: 'absolute', left: shift === 0 ? '50%' : `calc(50% + ${shift}px)`, top: '50%', transform: 'translate(-50%, -50%)',
				width: `${drawnWidth(shape, size)}px`, height: `${shapeHeight(shape, size)}px`,
				display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
				borderWidth: `${stroke}px`, borderStyle: dashed === true ? 'dashed' : 'solid', borderColor: skin.ink,
				borderRadius: `${shapeHeight(shape, size) * GLYPH_RADIUS}px`,
				// 填充和别的形状同一条规则（`paint`）：平时是主色的 18%，压不住字；
				// 实心时才填满，而那时字会换成 `onAccent` 的对比色，见下面那行。
				background: skin.fill,
				// 两行字框的 glyph 里是 '\n'：必须 pre-line，否则换行被吞成空格
				whiteSpace: shape.lines !== undefined ? 'pre-line' : 'nowrap', pointerEvents: 'none',
				// ⚠️ 两行时两行长度常常不等（`迁|宿主`、`验收|口`）：`justify-content` 只把**整个文本块**
				//    居中，行内对齐还得 `text-align` —— 少了它，短的那一行贴着框左沿。
				//    单行 `char:` 是 nowrap，flex 已经把那一行居中，这一条对它没有可见影响。
				textAlign: 'center',
				// ⚠️ 实心底上必须换对比色。不换的话字和底同色 —— 而**恰好是"正看着的这一轮"
				//    最看不清**，因为它填得最实。这就是设计系统里的 on-color。
				// 字号按这个 spec 自己的 `span` 算：缝窄时 spec 是按更小的 span 造的，字号要跟上
				fontSize: `${shape.lines !== undefined ? stackedFontOf(shape, size) : glyphFont(shape.glyph, size, shape.span)}px`,
				// T18：两行字框的行高是 1.15（1 会把两行贴在一起）；单行字框仍是 1
				lineHeight: 1,
				color: skin.solid === true ? onAccent(skin.ink) : skin.ink,
			}
		}

		/**
		 * `<polygon>` 上挂的那堆属性。
		 *
		 * 单独抽出来是为了**能测**：描边色、填充色、线宽必须和方框类形状同源，
		 * 藏在渲染函数里的话，哪天有人把 `fill` 改成 `skin.ink`（= 整块填实）
		 * 一条断言都不会响 —— 而那正是 用户 说的"质感明显和其他图案不一样"。
		 * @param shape - shapeSpec 的结果，要有 `poly`
		 * @param size - 点的直径
		 * @param skin - `inkOf` 的结果
		 * @param stroke - 描边宽度
		 * @param dashed - 画成虚线（空节点的记号）
		 * @returns polygon 的属性
		 */
		function polyProps(shape, size, skin, stroke, dashed) {
			return {
				points: polyPoints(shape.poly, shapeBox(shape, size), stroke / 2),
				fill: skin.fill,
				stroke: skin.ink,
				strokeWidth: stroke,
				strokeLinejoin: 'round',
				// 虚线是空节点的记号。方框类靠 borderStyle: dashed，多边形只能自己描
				strokeDasharray: dashed === true ? `${(stroke * 2).toFixed(2)} ${(stroke * 1.5).toFixed(2)}` : 'none',
			}
		}

		// ===== geometry.js =============================================

		/**
		 * 导轨上的几何：连线怎么拐、线在哪儿停、鼠标压着哪个点。
		 *
		 * 全是纯函数，坐标系一律是"导轨内"（左上角为原点）。
		 */

		/**
		 * 导轨的一整套尺寸：行高、列宽、点多大、(列,行) 怎么换算成像素。
		 *
		 * 从渲染里抽出来是因为它**全是纯算术**，却是最容易出"差半个像素"那类毛病的地方；
		 * 留在组件里的话，只能靠人眼在浏览器里比对。
		 *
		 * 小例子（聊天区高 600、缩放 100%、12 行、最宽 2 列、全是圆点、列间距 6）：
		 *   available = 600 - 16×2 = 568；rowH = min(24, 568/12) = 24；树高 288；
		 *   dotSize = min(11, 24-6) = 11；最宽形状就是圆点本身 11，
		 *   lane = 6 + 11 = 17；edge = max(22, 17) = 22；
		 *   railWidth = 22 + 2×17 = 56；第 0 列的圆心 x = 56 - 11 = 45。
		 *
		 * 同一棵树，把其中一个点收藏成五角星（1.67 倍）之后：
		 *   最宽形状 = 11 × 1.67 = 18.4；lane = 6 + 18.4 = 24.4；edge = max(22, 24.4) = 24.4；
		 *   railWidth = 24.4 + 2×24.4 = 73.2 —— 列跟着最宽形状撑开，星星不再和隔壁贴脸。
		 *
		 * 横向**不压列距**（2026-12-13 用户定的原则）：列距恒为「列间距 + 最宽形状」；
		 * 横向放不下时裁的是**宽度**（见下面的 `room`），超出的列被切开，行距一个像素都不动。
		 *
		 * @param box - 聊天区的位置和大小
		 * @param scale - 节点缩放百分比
		 * @param rows - 省略之后实际要画几行
		 * @param maxColumn - 图上最宽到第几列（**不是可见列** —— 省略随滚动变，导轨宽度不该跟着跳）
		 * @param widestOf - `(dotSize) => 这棵树上画得最宽的那个形状占多少像素`；
		 *                   省略就按"最宽的就是点本身"算（退回老几何）
		 * @param room - 横向最多能占多宽的**上限**（`railRoom` 算的）。省略 / 不设限 = 不裁宽度。
		 *               它只决定 `railWidth = min(自然宽, room)`，**不参与列距**
		 * @param sizes - 覆盖 `Z` 的尺寸；`sizes.lane` 是**列间距**，实际列距由它加最宽形状算出
		 * @returns 尺寸表 + 两个换算函数
		 */
		function railLayout(box, scale, rows, maxColumn, widestOf, room, rowHeight, sizes) {
			const z = sizes !== undefined && sizes !== null ? Object.assign({}, Z, sizes) : scaleZ(scale)
			const available = box.height - z.pad * 2
			// 固定行高：不再由 available / rows 反算。没给 rowHeight 时保留老算法，
			// 给旧测试和别的调用方留一条明确的路。
			const fixed = Number.isFinite(rowHeight) && rowHeight > 0
			const rowH = fixed ? rowHeight : Math.max(z.rowMin, Math.min(z.row, available / Math.max(1, rows)))
			// 行高很小时，上下留白也要跟着夹：否则 8px 行高 + 6px pad 会把点算得比行还高。
			const padY = Math.min(z.dotPad, rowH * 0.25)
			// 行高 = 行间距 + 节点直径；给了固定行高时点径不再被行高二次压缩。
			const dotSize = fixed && Number.isFinite(z.dot) && rowH >= z.dot + 2 ? z.dot : Math.max(Math.min(z.dotMin, rowH * 0.8), Math.min(z.dot, rowH - padY))
			// ⚠️ 列距 = **列间距 + 这棵树上真画出来最宽的那个形状**，不能只按下限留。
			//    `Z.lane` 是设置里的列间距（默认 6px），收藏的五角星画出来 18.4px、
			//    四角星（sparkle）更要 19.9px —— 按形状宽度加上间距，相邻两列才留得下空白。
			//    这里只认"画多宽"，所以以后再加什么形状、用户传什么图标都自动跟着让。
			//    ⚠️ 形状宽度是加在间距上的，不是 max 出来的；否则把列间距调小会被形状宽度吃掉，
			//    设置看起来完全失效（2026-11 修的就是这条）。
			const widest = Math.max(dotSize, typeof widestOf === 'function' ? widestOf(dotSize) : 0)
			const spacing = Number.isFinite(z.lane) ? Math.max(0, z.lane) : 0
			// 第 0 列靠着导轨右缘，留的宽度同理要够它自己画完，否则星星的右半边会探到导轨外面
			const edge = Math.max(z.hit, widest + spacing)
			// ⚠️ 列距**恒为**「列间距 + 最宽形状」，`room` 一概不参与（2026-12-13 用户定的原则：
			//    "就不应该在行间距上压缩……如果小于设定最大宽度就采用小值，如果大于最大宽度就用最大宽度"）。
			//    以前横向放不下就压列距，压到 6 / 12 / 40 三个列间距算出来是同一个数 —— 设置整个失效。
			const lane = widest + spacing
			// 树**自然**画出来多宽（不设任何上限时的宽度）。
			const naturalWidth = edge + maxColumn * lane
			// 宽度上限。`room` 就是它：量不出来 / `railBand = 0`（不预留带子）都算**不设上限**，
			// 那时候树就该伸到正文上方去 —— 这是用户明确要的语义，不是漏判。
			const cap = Number.isFinite(room) && room > 0 ? room : Infinity
			// 超宽只裁宽度：右边那列钉死在右缘不动，多出来的列从左边被切掉（导轨容器 overflow: hidden）。
			const railWidth = Math.min(naturalWidth, cap)
			return {
				z,
				available,
				rowH,
				treeHeight: rows * rowH,
				railWidth,
				naturalWidth,
				cap,
				capped: naturalWidth > cap,
				lane,
				edge,
				dotSize,
				/** 第 column 列的圆心 x。列号从右往左长，所以是减。 */
				xOf: (column) => railWidth - edge / 2 - column * lane,
				/** 第 row 行的圆心 y。 */
				yOf: (row) => row * rowH + rowH / 2,
			}
		}

		/**
		 * 一个形状塞不进给它的那条缝时，该等比缩到几分之几。
		 *
		 * ⚠️ 列的缝现在**不会再变窄**：`railLayout` 的列距恒为「列间距 + 最宽形状」（2026-12-13 起
		 * 超宽只裁宽度、不压列距），所以在导轨上按列距算这一步恒为 1。它还在两处真的会用上：
		 *   · 字框走 `rowSlots` 分到的那块地盘（地盘可能比框窄）；
		 *   · 极窄的退化场面（列距给得比形状还小）兜底 —— 宁可缩成圆点那么大，也别叠到隔壁列。
		 * 留下的另一个理由：`rail.js` 的 `fitOf` / `reachOf` 都从这里拿倍数，删了得改一串调用点。
		 *
		 * 规矩：塞得进就 1；塞不进就缩到塞得进，但**最小缩到一个圆点那么大**（再小就认不出来了）。
		 *
		 * 小例子（点 11px、间隙 5px）：
		 *   星星 18.4px、缝 24.4 → 房间 max(11, 18.4) = 18.4 → 1，原样；
		 *   星星 18.4px、缝 13 → 房间 max(11, 8) = 11 → 11/18.4 = 0.6，星星画成 11px。
		 * @param wide - 这个形状按当前点直径画出来多宽（`drawnWidth`）
		 * @param lane - 给它的缝（导轨上是列距，字框是那一行的地盘宽）
		 * @param gap - 两边各让多少（`Z.laneGap`）
		 * @param dotSize - 点的直径 —— 缩的下限
		 * @returns 0..1 的倍数
		 */
		function shrinkToLane(wide, lane, gap, dotSize) {
			if (!(wide > 0) || !Number.isFinite(lane)) return 1
			const room = Math.max(dotSize > 0 ? dotSize : 0, lane - (Number.isFinite(gap) ? gap : 0))
			return room > 0 ? Math.min(1, room / wide) : 1
		}

		/**
		 * 同一行上每个节点能摊多宽：自定义字的框向**这一行**的空位借地方（BACKLOG T2）。
		 *
		 * 【为什么】老规则按列距一刀切：列距一压，每个字框都只剩"列距 − 间隙"那么宽，
		 * 2~4 个字的名字全画成「…」。可同一行上往往只有一两格有东西 —— 左右的空位白空着。
		 * 这里把一行当成一条线段来分：每个节点圈一块地盘 `[x − left, x + right]`，
		 * 相邻两块之间留 `gap`，字框就画在自己的地盘里（不一定居中，见 `boxShift`）。
		 *
		 * 规矩：
		 *   · 每块地盘至少盖住自己的**核心** `[x − coreL, x + coreR]`。圆点 / 星星的核心就是
		 *     它自己（半个画宽）；字框的核心是"线从框的平边进出、不戳在圆角上"那么宽。
		 *     核心可以不对称：一个节点自己的岔路拐角（横段拐下去的那一列）也算进它的核心 ——
		 *     自己的字框可以盖住自己的拐角（线从框底下出去），邻居借不过来。
		 *   · 两边都要不够时**公平分**（按宽度对半，谁要的少谁先满足）；一边有富余就让给另一边。
		 *     来回扫几遍，富余会顺着一行传过去 —— 夹在中间的那个不会被两头挤成「…」。
		 *   · 两边都够时分界线尽量落在"两个框都居中"的位置，空间够的场面一个像素都不挪。
		 *   · 连线**不算**占位（别人的拐角除外，见上）。
		 *
		 * 小例子（三列全是字、每个想要 44px、导轨 [0, 100]、间隙 5、列在 x = 24.5 / 50 / 75.5）：
		 *   一刀切的老规则：每个框 ≤ 列距 25.5 − 5 = 20.5px → 只剩「…」；
		 *   这里：先按"居中"分出 34.75 / 20.5 / 34.75，再来回扫：两头分给中间，收敛到约 30 / 30 / 30。
		 *
		 * @param items - 这一行的节点（任意顺序），形如 `{x, coreL, coreR, want}`；
		 *                `want` = 它最多想要多宽（字框 = 全宽，圆点 = 自己的宽）
		 * @param lo - 左边最远借到哪（导轨坐标，可以是负数 = 借到导轨外的空当里）
		 * @param hi - 右边最远借到哪
		 * @param gap - 相邻两块地盘之间留多少
		 * @returns 和 `items` 同序的 `{left, right}`：地盘从 x 往左 / 往右各多远（恒非负）
		 */
		function rowSlots(items, lo, hi, gap) {
			const g = Number.isFinite(gap) ? gap : 0
			const num = (value) => (Number.isFinite(value) ? value : 0)
			const order = items.map((item, at) => ({ item, at })).sort((a, b) => a.item.x - b.item.x)
			const n = order.length
			const x = (k) => order[k].item.x
			const want = (k) => num(order[k].item.want)
			const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
			// 第 k 条分界线（夹在第 k 和第 k+1 个之间）能落的范围：两边的核心都得留住
			const lowOf = (k) => x(k) + num(order[k].item.coreR) + g / 2
			const highOf = (k) => x(k + 1) - num(order[k + 1].item.coreL) - g / 2
			const cut = []
			const stuck = []
			for (let k = 0; k + 1 < n; k += 1) {
				// 两个核心已经挤在一起了（列距压到底）：分界线钉在中间，谁也别借
				stuck[k] = lowOf(k) > highOf(k)
				// 起点：两个框都居中时，它们外缘的中点
				const natural = (x(k) + want(k) / 2 + x(k + 1) - want(k + 1) / 2) / 2
				cut[k] = stuck[k] ? (lowOf(k) + highOf(k)) / 2 : clamp(natural, lowOf(k), highOf(k))
			}
			const from = (k) => (k === 0 ? lo : cut[k - 1] + g / 2)
			const to = (k) => (k === n - 1 ? hi : cut[k] - g / 2)
			// 来回扫：每次只动一条分界线，看它两边那两块地盘该怎么分。
			// 扫的遍数和节点数同阶就够让富余从一头传到另一头。
			for (let sweep = 0; sweep < 2 * n + 2; sweep += 1) {
				for (let step = 0; step + 1 < n; step += 1) {
					const k = sweep % 2 === 0 ? step : n - 2 - step
					if (stuck[k]) continue
					const a = from(k)
					const b = to(k + 1)
					const total = b - a - g
					let next
					// 两个都够：分界线别动，除非动了才能两个都装下
					if (want(k) + want(k + 1) <= total) next = clamp(cut[k], a + want(k) + g / 2, b - want(k + 1) - g / 2)
					// 不够：对半分，谁要的少谁先满足、剩下的归另一个
					else next = a + Math.min(want(k), Math.max(total - want(k + 1), total / 2)) + g / 2
					cut[k] = clamp(next, lowOf(k), highOf(k))
				}
			}
			const out = new Array(n)
			for (let k = 0; k < n; k += 1) out[order[k].at] = { left: Math.max(0, x(k) - from(k)), right: Math.max(0, to(k) - x(k)) }
			return out
		}

		/**
		 * 一个宽 `width` 的框在地盘 `[x − left, x + right]` 里该往哪边挪多少（正 = 往右）。
		 *
		 * 能居中就居中（返回 0）；居中会出界就贴着那一边，往另一边挪。
		 * 比地盘还宽（只在压到底时发生）就居中在地盘里。
		 *
		 * 小例子（框 44、地盘往左 60、往右 12 —— 第 0 列贴着导轨右缘）：
		 *   居中的话右边要 22 > 12 → 往左挪 10，框 = [x − 32, x + 12]。
		 * @param width - 框宽
		 * @param left - 地盘从 x 往左多远
		 * @param right - 地盘从 x 往右多远
		 * @returns 框中心相对 x 的偏移
		 */
		function boxShift(width, left, right) {
			if (width >= left + right) return (right - left) / 2
			return Math.min(Math.max(0, width / 2 - left), right - width / 2)
		}

		/**
		 * 单字符 Unicode / emoji 是**点**，不是字框：它必须钉在列心，旁支把一行的
		 * 地盘分窄了也不许借位。以前这里和普通字框共用 `boxShift`，结果有旁支的行
		 * 字符被往右/往左挪 1–2px，看着就是"字符标记没在中心"（2026-11-22 报告）。
		 *
		 * 多字标签才需要按行内空位借位，避免压到隔壁列。
		 * @param shape - 已解析的形状
		 * @param width - 画出来的宽
		 * @param left - 地盘往左多远
		 * @param right - 地盘往右多远
		 * @returns 相对圆心的横向偏移
		 */
		function glyphShift(shape, width, left, right) {
			if (shape !== undefined && shape !== null && shape.glyph !== undefined && shape.icon === true) return 0
			return boxShift(width, left, right)
		}

		/**
		 * 给树留的带子实际多宽：设置里要多少就多少，但不许超过聊天区的一半，也不许是负的 / 认不得的值。
		 *
		 * 小例子：设置 240、聊天区 1200 宽 → 240；设置 600、聊天区 900 宽 → 450；设置 'x' → 默认 BAND.fallback。
		 * @param want - 设置或拖动给的宽度
		 * @param boxWidth - 聊天区宽度；不知道就只按 BAND.max 夹
		 * @returns 像素，恒在 [0, min(BAND.max, boxWidth/2)] 内
		 */
		function bandWidth(want, boxWidth) {
			const value = Number.isFinite(want) ? want : BAND.fallback
			const cap = Number.isFinite(boxWidth) && boxWidth > 0 ? Math.min(BAND.max, boxWidth / 2) : BAND.max
			return Math.max(0, Math.min(cap, value))
		}

		/**
		 * 导轨离视口右缘多远（CSS 的 `right`，**值越大越靠左**）。
		 *
		 * **就是贴着聊天区右缘**，一个像素都不挪。
		 *
		 * ⚠️ 中间试过"在空当里居中"，用户 试完说还是靠右好，撤回了。别再改回去：
		 *    居中会让树的横坐标随树宽（岔路数、有没有宽图标）浮动，眼睛得重新找一遍它在哪；
		 *    靠右则是钉死的，扫一眼就知道往哪看。空间不够是**裁掉左边的列**解决的
		 *    （见 railLayout 的 `cap` 与 railRoom），不是靠挪位置、也不是靠压列距。
		 *
		 * 参数留着 `railWidth` 没用上，是为了调用方不用记"这个函数现在不需要宽度了"——
		 * 将来真要按宽度调整位置，签名不用再动一次。
		 *
		 * @param box - 聊天区的位置和大小
		 * @param railWidth - 导轨宽度（当前不参与计算）
		 * @param viewWidth - 视口宽度
		 * @param gap - 树和聊天区右缘之间留多少，缺省 `Z.gap`
		 * @returns CSS 的 `right`，像素
		 */
		function railRight(box, railWidth, viewWidth, gap) {
			const pad = Number.isFinite(gap) ? gap : Z.gap
			return Math.max(0, viewWidth - box.right) + pad
		}

		/**
		 * 浮层（详情卡 / 折叠列表）和触发点之间留多少空白（px）。
		 *
		 * 规则：**小于一个列距**（默认 17px），但不要贴着点放。
		 * 留 10px，比原来再往左一点，提高下方行情的可见量；仍然小于一个列距。
		 * 进入左邻命中区靠 `restMs`（250ms）和浮层自己的 `onMouseEnter` 兜住。
		 */
		const CARD_GAP = 10

		/**
		 * 浮层的 `right`（离导轨**右**缘多远，值越大越靠左）。
		 *
		 * 规矩：**锚在触发点边缘，不锚在命中区外缘。**
		 *
		 * 命中区比点本身宽（`Z.hit` 22px，点直径 11px）。按命中区留白时，卡片会退到
		 * 左邻节点的命中区后面；鼠标从点走向卡片，先压到左边那个节点，`restMs` 一到
		 * 卡片就被换成邻居的 —— 用户 报的"tip 离鼠标太远，永远点不到前一个节点的 tip"。
		 * 现在从点的边缘直接开卡片，中间只留 `CARD_GAP`；鼠标在邻居命中区边缘就
		 * 进入卡片，卡片上的 `onMouseEnter` 会把切换计时器撤掉。
		 *
		 * 卡片会盖住左边的岔路线，这是图形界面 hover 卡片的常规代价；走开就还回去。
		 *
		 * @param railWidth - 导轨宽
		 * @param x - 点的圆心 x（导轨内坐标系，左缘为 0）
		 * @param edge - 触发点到圆心的水平半径（圆点用 `dotSize / 2`）
		 * @returns CSS `right` 的像素值
		 */
		function cardAnchor(railWidth, x, edge) {
			const half = Number.isFinite(edge) ? Math.max(0, edge) : 0
			return railWidth - x + half + CARD_GAP
		}

		/**
		 * 折叠列表（…n…）的 fixed `right`：同样锚在标记边缘，而不是整条导轨左边。
		 *
		 * 以前列表固定甩在导轨左侧 `railWidth + 8` 处，标记在第 0 列时要横穿整棵树，
		 * 路上每压到一个节点都可能把列表换掉。现在列表紧贴标记打开，鼠标向左一步就进去。
		 *
		 * @param railRightPx - 导轨右缘离视口右缘的距离
		 * @param railWidth - 导轨宽
		 * @param x - 标记的圆心 x（导轨内坐标系）
		 * @param edge - 标记到圆心的水平半径
		 * @returns CSS `right` 的像素值
		 */
		function foldAnchor(railRightPx, railWidth, x, edge) {
			const half = Number.isFinite(edge) ? Math.max(0, edge) : 0
			return railRightPx + railWidth - x + half + CARD_GAP
		}

		/**
		 * 带子实际宽度：不超过用户设置，也不超过树自己画出来需要的宽度。
		 *
		 * 树很窄时继续占 240px 只会白空一条；树变宽时再跟着长。滚轮和 hover 不改树宽，
		 * 所以带子不会因为浏览而抖；只有 agent 回答完 / 焦点换分支导致 graph 变了才重算。
		 *
		 * @param want - 设置里的上限（像素）
		 * @param naturalWidth - 树自然画出来的宽度（railLayout 不传 room 时的 railWidth）
		 * @param gap - 两侧各留多少
		 * @returns 实际带子宽度；不想留或没有树就是 0
		 */
		function fitBand(want, naturalWidth, gap) {
			if (!(Number.isFinite(want) && want > 0)) return 0
			const pad = Number.isFinite(gap) ? gap : Z.gap
			if (!(Number.isFinite(naturalWidth) && naturalWidth > 0)) return 0
			return Math.min(want, Math.ceil(naturalWidth + 2 * pad))
		}

		/**
		 * 「聊天正文右缘 ～ 聊天区右缘」那条空当有多宽 —— 导轨横向能用多少地方。
		 *
		 * ⚠️ 2026-12-13 起 `rail.js` **不再调它**：留了带子时上限是 `railBand - 2·gap`，没留
		 *    （`railBand = 0`）时是"不设上限"，两种情况都轮不到这条空当（用户要的就是
		 *    "不留带子时树可以伸到正文上方"）。留着它的理由：这是那条空当唯一的算法，`contentRight`
		 *    也还在量（hooks.js），将来若要回到"没留带子就限在正文旁边"，只有这一处要接回去。
		 * 它的语义仍然是**宽度上限**：长过这个数就从左边被裁掉，列距一个像素都不变
		 * （见 railLayout 的 `cap`；2026-12-13 之前这里是"压列距"）。
		 *
		 * ⚠️ 量不到正文右缘时**不能当作"随便长"**，要退回"到聊天区左缘为止"
		 *    （`content = 0`）—— 那至少挡住了"从屏幕左边长出去"这一半。
		 *
		 * 小例子（聊天区右缘 1600、正文右缘 1100、gap 20）：
		 *   room = 1600 - 20 - 1100 - 20 = 460，树自然宽超过 460 的部分从左边裁掉。
		 * @param box - 聊天区的位置和大小，`contentRight` = 正文栏右缘
		 * @param gap - 两头各让多少，缺省 `Z.gap`
		 * @returns 像素，恒非负
		 */
		function railRoom(box, gap) {
			const pad = Number.isFinite(gap) ? gap : Z.gap
			const content = Number.isFinite(box.contentRight) ? box.contentRight : 0
			return Math.max(0, box.right - pad - content - pad)
		}

		/**
		 * 一个节点在竖直方向要让开多少。
		 *
		 * ⚠️ 线必须在节点**边缘**停住，不能画到圆心：节点填充是半透明的（路径上垫一层淡色），
		 *    画到圆心的话线会从圆环 / 菱形正中间透出来，很难看。
		 *    菱形是正方形转 45°，半高是半边长的 √2 倍，得多让一点。
		 * @param kind - 节点形态
		 * @param active - 在当前路径上（形状可能和路径外不同）
		 * @param dotSize - 当前点的直径
		 * @param theme - 主题（形状会影响让开量）
		 * @param grow - 额外等比缩放（列距不够时用），缺省 1；形状缩小后线按实际大小让位
		 * @param starred - 这个点被收藏了。`true` = 默认的五角星；也可以直接给一个算好的
		 *                  shapeSpec（用户在详情卡里换过收藏图标）
		 * @param shapeOverride - 已解析的形状画法；给了就不按角色表查
		 * @returns 像素，恒大于 0
		 */
		function reachFor(kind, active, dotSize, theme, grow, starred, shapeOverride) {
			const size = dotSizeOf(kind, dotSize, grow, shapeOverride === undefined || shapeOverride === null ? undefined : shapeOverride.scale)
			// ⚠️ 收藏的点也得按**它实际画多大**让，不然收藏一个点，连线立刻戳进它下面那两个角里。
			//    收藏图标可换，所以这里认两种写法：true（默认星）和一个具体的 shapeSpec。
			const shape = starred === true
				? STAR
				: starred !== undefined && starred !== null && starred !== false && starred.value !== undefined
					? starred
					: shapeOf(kind, active, theme, undefined, shapeOverride)
			// 多边形按它实际画多大让（三角放大了 1.34 倍），不然尖角会戳到线上。
			// 走 shapeHeight 而不是 shapeBox：自定义字横着摊开，竖直方向还是一个字高。
			return (shape.spin ? size * 0.71 : shapeHeight(shape, size) / 2) + 1
		}

		/**
		 * 一条折线拆成几段矩形（导轨内坐标系）。
		 *
		 * 走法是**先横后竖**：先在父节点那一行横向挪到自己那一列，再往下走。
		 * ⚠️ 反过来（先竖后横）的话，从节点 2 岔到节点 4 的竖线会一路压过节点 3 再拐弯，
		 *    看着像"经过 3 之后转个弯到 4"。
		 *
		 * 两端各让开 gapFrom / gapTo；折角处不让（那里没有节点）。
		 *
		 * ⚠️ 线是 1px 宽的方块，**要把它的中心压在节点中心上**，所以 left/top 各减半个线宽。
		 *    不减的话线占的是 [x, x+1)，中心在 x+0.5，而点的中心在 x —— 整条线整体偏右
		 *    半个像素，线性的树看着就是"一段线一个点"左右不对称（用户 报的）。
		 * @param xFrom - 父节点圆心 x
		 * @param xTo - 子节点圆心 x
		 * @param yFrom - 父节点圆心 y
		 * @param yTo - 子节点圆心 y
		 * @param gapFrom - 父这端让开多少
		 * @param gapTo - 子这端让开多少
		 * @param sideFrom - 父这端**横向**让开多少（朝孩子那一侧）。缺省 = `gapFrom`。
		 *                   父节点是个横着摊开的字框时，横段得从框边起，不然线从字中间穿过去；
		 *                   框一直盖到孩子那一列的话横段整个不画，竖段从框的下沿起。
		 * @returns 若干段 `{tag, left, top, width, height}`，长度为 0 的段不返回
		 */
		function segments(xFrom, xTo, yFrom, yTo, gapFrom, gapTo, sideFrom) {
			const out = []
			const half = 0.5 // 线宽的一半：把线的中心对齐到节点中心
			const side = Number.isFinite(sideFrom) ? sideFrom : gapFrom
			// 孩子那一列被父节点的框盖住了：当成"不拐弯"，竖段从框的下沿直接下去
			const bent = xTo !== xFrom && side < Math.abs(xTo - xFrom)
			if (bent) {
				const near = xFrom + (xTo > xFrom ? side : -side)
				// 横段往折角那头多伸半个线宽，好和竖段的笔画严丝合缝（否则拐角缺个小口）
				const width = Math.abs(near - xTo)
				if (width > 0) out.push({ tag: 'hz', left: Math.min(xTo, near) - half, top: yFrom - half, width: width + 2 * half, height: 1 })
			}
			const down = yTo > yFrom
			const top = yFrom + (bent ? 0 : down ? gapFrom : -gapFrom)
			const bottom = yTo + (down ? -gapTo : gapTo)
			const height = Math.abs(bottom - top)
			if (height > 0) out.push({ tag: 'v', left: xTo - half, top: Math.min(top, bottom), width: 1, height })
			return out
		}

		/**
		 * 分叉支线离开竖连接线的位置：靠近顶端，节点圆点下沿只留 `stub` 像素，最晚半行。
		 * 只看圆点半径、不看节点形状，折叠标识、展开分支和各层级因此同高；
		 * 大形状（星 / 字框）会盖住线段，但不会再让某个层级的横线掉回半行。
		 */
		function branchTop(y, dotRadius, rowH, stub) {
			const keep = Number.isFinite(stub) ? Math.max(0, stub) : 2
			return Math.min(y + rowH / 2, y + dotRadius + keep)
		}

		/**
		 * 展开分支的支线：从父节点下方的竖向连接线拐出，但拐点靠近连接线**顶端**，
		 * 只在节点下沿留一小截竖茎。左侧分支画出来是 `┤`，右侧是 `├`。
		 *
		 * 三段各自返回：父节点圆点下沿到拐点的短竖茎、拐点处的横段、再到子节点上沿的
		 * 竖段。拐点默认在父节点圆点下沿 + `stub` 像素，最晚不超过半行；只看圆点半径，
		 * 各层级分支因此同高。
		 * @param xFrom - 父节点列心
		 * @param xTo - 子节点列心
		 * @param yFrom - 父节点行心
		 * @param yTo - 子节点行心
		 * @param parentReach - 父节点圆点半径（不按星形 / 字框放大）
		 * @param childReach - 子节点形状让出的半径
		 * @param rowH - 固定行高
		 * @param stub - 顶端保留多长一截竖茎，默认 2px
		 * @returns `{ branchY, stem, hz, down }`，没有的那段为 undefined
		 */
		function branchBus(xFrom, xTo, yFrom, yTo, parentReach, childReach, rowH, stub) {
			const half = 0.5
			const branchY = branchTop(yFrom, parentReach, rowH, stub)
			const stemTop = yFrom + parentReach
			const childTop = yTo - childReach
			const stem = branchY > stemTop
				? { tag: 'v', left: xFrom - half, top: stemTop, width: 1, height: branchY - stemTop }
				: undefined
			const hz = xTo !== xFrom
				? { tag: 'hz', left: Math.min(xFrom, xTo) - half, top: branchY - half, width: Math.abs(xTo - xFrom) + 1, height: 1 }
				: undefined
			const down = childTop > branchY
				? { tag: 'v', left: xTo - half, top: branchY, width: 1, height: childTop - branchY }
				: undefined
			return { branchY, stem, hz, down }
		}

		/** 短到这个地步的残段直接丢掉：浮点减法留下的渣，画出来只是一个更黑的像素。 */
		const MIN_RUN = 0.5

		/**
		 * 同一行上重复画的横段，**一像素只许画一次**。
		 *
		 * 【症状】一个父节点有好几个孩子时，横线一会儿粗一会儿细、还上下起伏（用户 报的）。
		 *
		 * 【为什么】走法是先横后竖，于是同一个父节点的每个孩子**各画一条横段**，
		 * 它们都贴在父节点那一行、右端都停在父节点边上，只是往左伸的长度不同 ——
		 * 换句话说是一组**同心嵌套**的线段。靠父节点那一截于是被画了 N 遍：
		 *   · 每条 span 带着自己的 `opacity`（额外透明度用的），叠 N 层就比别处黑一截 → 忽粗忽细
		 *   · `top` 是 `yFrom - 0.5`，通常是小数，浏览器把这 1px 抹到**两行**物理像素上；
		 *     叠几层之后那两行都被填实 → 看着就是上下起伏
		 *
		 * 【怎么修】不靠"谁后画谁赢"，直接让这些横段**互不重叠**：
		 * 按优先级挨个来，每条只画还没被占掉的那截，画完把自己占的区间记下。
		 * 嵌套的那几条里，第一条占完，剩下的整条都被盖住，自然一条都不画。
		 *
		 * 优先级：**蓝的（当前路径）先占**，同色里**长的先占**。
		 * 蓝的先占 = 靠父节点那一截归蓝线，和原来"蓝线压在最上面"看到的是同一个结果；
		 * 区别是现在每个像素只被画一次，所以既不依赖 DOM 顺序，也不会叠出更黑的一段。
		 *
		 * @param runs - 横段，形如 `{left, top, width, active, ...}`，其余字段原样带过去
		 * @returns 互不重叠的横段；被完全盖住的那些不出现。多出一个 `part` 字段用来配 key
		 */
		function trimRuns(runs) {
			const claimed = new Map()
			const out = []
			// 稳定排序：优先级一样时保持原来的先后，免得同一棵树每次重画挑中的是不同那条
			const ranked = runs.map((run, seat) => ({ run, seat })).sort((a, b) => {
				if (a.run.active !== b.run.active) return a.run.active === true ? -1 : 1
				if (b.run.width !== a.run.width) return b.run.width - a.run.width
				return a.seat - b.seat
			})
			for (const { run } of ranked) {
				// 同一行（= 同一个树深度）的横段才会撞上。父节点不同也照样撞，所以按 top 分组，
				// 不是按父节点分组。
				const lane = run.top.toFixed(2)
				const taken = claimed.get(lane) || []
				let pieces = [[run.left, run.left + run.width]]
				for (const [from, to] of taken) {
					const next = []
					for (const [a, b] of pieces) {
						if (to <= a || from >= b) { next.push([a, b]); continue } // 不相交
						if (a < from) next.push([a, from]) // 左边露出来的一截
						if (to < b) next.push([to, b]) // 右边露出来的一截
					}
					pieces = next
				}
				let part = 0
				for (const [a, b] of pieces) {
					if (b - a < MIN_RUN) continue
					out.push(Object.assign({}, run, { left: a, width: b - a, part }))
					part += 1
				}
				// ⚠️ 记下的是**原来那整条**，不是画出来的那几截。被当成残渣丢掉的那点宽度
				//    也得算占过，否则后面每一条都会在同一个位置再补一根发丝线。
				taken.push([run.left, run.left + run.width])
				claimed.set(lane, taken)
			}
			return out
		}

		/**
		 * 连线的绘制顺序：灰的在前，蓝的在后。
		 *
		 * 横段的压盖关系现在归 `trimRuns` 管（它让那些线压根不重叠），这里只剩两件事：
		 * 给 `trimRuns` 一个稳定的输入顺序，以及决定竖段的 DOM 先后 —— 竖段各在各的列上，
		 * 本来就不会互相盖，所以先后无所谓。
		 * @param nodes - 图上全部节点
		 * @returns 有父节点的那些，灰的在前蓝的在后
		 */
		function edgeOrder(nodes) {
			const linked = nodes.filter((node) => node.parent !== undefined)
			return [...linked.filter((node) => !node.active), ...linked.filter((node) => node.active)]
		}

		/**
		 * hover intent 的决策：鼠标现在压着 `at`，卡片当前停在 `hover`，该怎么办？
		 *
		 * ⚠️ 这是 ＋ 够不够得着的**唯一**关键。卡片开着时换目标一律返回 'rest'
		 *    （= 等鼠标停下来），绝不能图省事返回 'now'：从点走到卡片上的 ＋ 要横穿
		 *    左边每一列（列挨着列，命中区还互相重叠），沿途每个点都会抢走卡片，
		 *    ＋ 就永远够不着。改成 'now' 等于退回挂 onMouseEnter 的老做法。
		 * @param hover - 当前停着的点，null = 还没开卡片
		 * @param at - 鼠标正压着的点，undefined = 没压着
		 * @returns 'keep' 不动 / 'now' 立刻换 / 'rest' 等停下来再换
		 */
		function hoverNext(hover, at) {
			if (at === undefined || at === hover) return 'keep'
			// 连第一张卡也要停够 restMs 才开：鼠标只是横扫过去时，任何节点都不弹 tip。
			return 'rest'
		}

		/**
		 * 鼠标正压着哪个点（导轨内坐标系）。
		 *
		 * 命中区是每个点周围的一个矩形；重叠时取圆心最近的那个。
		 * @param seats - 可见的点，形如 {x, y, node}
		 * @param x - 鼠标横坐标
		 * @param y - 鼠标纵坐标
		 * @param w - 命中区宽
		 * @param hgt - 命中区高
		 * @returns 压着的点，没压着就 undefined
		 */
		function nodeAt(seats, x, y, w, hgt) {
			let best
			for (const seat of seats) {
				const dx = Math.abs(seat.x - x)
				const dy = Math.abs(seat.y - y)
				if (dx > w / 2 || dy > hgt / 2) continue
				const far = dx * dx + dy * dy
				if (best === undefined || far < best.far) best = { far, node: seat.node }
			}
			return best === undefined ? undefined : best.node
		}

		// ===== rail-bottom.js ==========================================

		/**
		 * 「回到底部」按钮给导轨让出来的下缘空白。
		 *
		 * 宿主的聊天区右下角有一个浮动的圆形按钮（`aria-label` 是 `chat.toBottom`，画一个向下箭头），
		 * 用户不贴在底部时才出现。导轨以前一路画到聊天区底边，最后一两轮会被这个按钮压住 ——
		 * 现在把它的高度从导轨的可用高度里扣掉，导轨下缘正好齐着按钮上缘。
		 *
		 * 两个数都得从**输入区的实时位置**来，不能写死：
		 *   · 字体 / 缩放 / 移动端会让按钮尺寸变；
		 *   · 按钮在贴底时根本不渲染，这时只能退回一个常量（见 JUMP_RESERVE）。
		 *
		 * ⚠️ 不能直接量「滚动容器底边 − 按钮上边」：滚动容器的底边在视口底部，而按钮
		 * 浮在输入区上方（槽的 bottom = 输入区高度 + 16px），两者相减会把整段输入区高度
		 * 也扣进导轨。那个值只在按钮可见时出现，于是每滚一下按钮一显一隐，导轨就缩放并
		 * 重新居中，整棵树上下跳一百多像素。按钮上边恒定在「输入区顶边 − JUMP_RESERVE」，
		 * 所以以输入区顶边为锚、无论按钮是否渲染都用同一个值。
		 *
		 * @module rail-bottom
		 */

		/**
		 * 拿不到按钮时预留的高度（像素）。
		 *
		 * 宿主的槽 `[class*="_toBottomSlot"]` 是 `position: sticky; bottom: 输入区高度 + 16px`，
		 * 按钮本身 `margin-top:-34px`、高约 34px —— 16 + 34 就是按钮上缘到输入区顶边的距离。
		 * 改宿主版本时先量一遍再改这个数。
		 */
		const JUMP_RESERVE = 50

		/**
		 * 量出「聊天容器底边 → 回到底部按钮上边」应当扣掉的高度。
		 *
		 * 以输入区（`[data-composer-seat]`）的顶边为锚：`容器底边 − 输入区顶边 + JUMP_RESERVE`。
		 * 这个值在按钮显隐之间不变，所以按钮出现不会让导轨跳动；输入区变高时按钮本身也会
		 * 跟着上移，导轨下缘跟着让位。
		 *
		 * 拿不到输入区时退回旧办法（量按钮上边）；连按钮也没有 / 量出非有限值 / 抛异常就退回
		 * {@link JUMP_RESERVE}：这条链上任何一环缺席都不该把树画歪。
		 *
		 * @param doc - 宿主文档（浏览器里传 `document`；测试里传假对象）
		 * @returns 要预留的像素数，永远是正数
		 */
		function measureJumpReserve(doc) {
			try {
				if (doc === undefined || doc === null || typeof doc.querySelector !== 'function') return JUMP_RESERVE
				const scroll = doc.querySelector('[data-conversation-scroll]')
				if (scroll === null || scroll === undefined || typeof scroll.querySelector !== 'function') return JUMP_RESERVE
				if (typeof scroll.getBoundingClientRect !== 'function') return JUMP_RESERVE
				const bottom = scroll.getBoundingClientRect().bottom
				if (!Number.isFinite(bottom)) return JUMP_RESERVE
				const composer = scroll.querySelector('[data-composer-seat]')
				if (composer !== null && composer !== undefined && typeof composer.getBoundingClientRect === 'function') {
					const seatTop = composer.getBoundingClientRect().top
					const fromSeat = bottom - seatTop + JUMP_RESERVE
					if (Number.isFinite(fromSeat) && fromSeat >= JUMP_RESERVE) return fromSeat
				}
				// 类名带哈希前缀（V4vHZW_toBottom），只能按子串找；槽 toBottomSlot 不匹配这个选择器。
				const button = scroll.querySelector('button[class*="_toBottom"]')
				if (button === null || button === undefined || typeof button.getBoundingClientRect !== 'function') return JUMP_RESERVE
				const reserve = bottom - button.getBoundingClientRect().top
				if (!Number.isFinite(reserve) || reserve <= 0) return JUMP_RESERVE
				return reserve
			} catch (error) {
				return JUMP_RESERVE
			}
		}

		/**
		 * 把盒子的高度扣掉一块，给下缘留白。**返回新对象，不改入参** —— 调用方还拿原 box 算带子和右缘。
		 *
		 * @param box - 聊天区的 `{top, height, right, width}`；undefined 原样返回
		 * @param reserve - 要扣掉的像素；非有限数当 0
		 * @returns 扣过高度的新盒子
		 */
		function withBottomReserve(box, reserve) {
			if (box === undefined || box === null) return box
			const drop = Number.isFinite(reserve) ? Math.max(0, reserve) : 0
			return Object.assign({}, box, { height: Math.max(0, box.height - drop) })
		}

		// ===== icon-upload.js ==========================================

		/**
		 * 自定义节点图片：浏览器里先光栅化成 PNG，再交给 host 存。
		 *
		 * ⚠️ 绝不能把用户原文件直接传上去（SVG 里能写脚本）—— 过一遍 canvas 就只剩像素了。
		 */

		/** 上传前的原图最大多少字节。太大的图光解码就能卡一下。 */
		const ICON_SOURCE_MAX = 4 * 1024 * 1024

		/**
		 * 把任意图片文件**光栅化**成 `ICON_EDGE` 见方的 PNG。
		 *
		 * 为什么不原样存用户的文件：
		 *   · SVG 里可以写脚本。把它原样挂到同源地址上再当图片引，等于给自己开了个后门 ——
		 *     过一遍 canvas 就只剩像素了。
		 *   · 节点最大也就 32px 左右，存张 4000×3000 的原图纯属拿内存换零收益。
		 * 尺寸**不限制，自动换算**：等比缩放塞进方框（contain），空出来的地方透明补齐，
		 * 所以竖图横图都不会被拉变形。
		 * @param file - 用户选的文件
		 * @param edge - 目标边长
		 * @returns PNG 的 base64（不带 `data:` 前缀）
		 */
		function shrink(file, edge) {
			return new Promise((resolve, reject) => {
				if (file.size > ICON_SOURCE_MAX) {
					reject(new Error(`图太大了（${Math.round(file.size / 1024 / 1024)}MB），换张 ${ICON_SOURCE_MAX / 1024 / 1024}MB 以内的`))
					return
				}
				const source = URL.createObjectURL(file)
				const image = new Image()
				image.onload = () => {
					URL.revokeObjectURL(source)
					try {
						const canvas = document.createElement('canvas')
						canvas.width = edge
						canvas.height = edge
						const pen = canvas.getContext('2d')
						const zoom = Math.min(edge / image.width, edge / image.height)
						const w = Math.max(1, Math.round(image.width * zoom))
						const hgt = Math.max(1, Math.round(image.height * zoom))
						pen.drawImage(image, Math.round((edge - w) / 2), Math.round((edge - hgt) / 2), w, hgt)
						resolve(canvas.toDataURL('image/png').slice('data:image/png;base64,'.length))
					} catch (error) {
						reject(error)
					}
				}
				image.onerror = () => {
					URL.revokeObjectURL(source)
					reject(new Error('这个文件浏览器读不出来，换个 png / jpg / svg 试试'))
				}
				image.src = source
			})
		}

		/**
		 * 把一张图传给 host 半存起来。
		 * @param file - 用户选的文件
		 * @returns 形状值 `img:<id>`
		 */
		async function upload(file) {
			const data = await shrink(file, ICON_EDGE)
			// 这里**故意不吞异常**：传图是用户按下去的动作，失败了要在卡片上说一句
			// （SettingsCard 的 write() 会把 message 显示出来），而不是悄悄没反应。
			const body = await postJson('/icon', { data })
			if (body === undefined || typeof body.id !== 'string') throw new Error('host 没给回图片 id')
			return PICTURE + body.id
		}

		// ===== diagnose.js =============================================

		/**
		 * 自诊断：在浏览器控制台敲 `__dshTree()`，把这一帧的真实状态倒出来。
		 *
		 * 【为什么值得留着】"某些点莫名变白""这条分支怎么不见了"这类症状，光看代码猜不出来，
		 * 而每猜错一轮都要重启一次 dsh。把当时的真实数据一次性打出来，通常一眼就能定位。
		 *
		 * 【为什么单独一个文件】它是**调试设施**，不是功能。塞在 Rail 里的时候，
		 * 一坨中文字段名夹在渲染逻辑中间，读渲染的人得先跳过它。
		 */

		/**
		 * 挂上 `window.__dshTree`。每帧覆盖一次，所以敲出来的永远是最新那一帧。
		 *
		 * ⚠️ 这里存的是**闭包**不是快照：敲下去那一刻才求值，拿到的是最后一次渲染的数据。
		 * @param facts - 这一帧的各路状态，见下面的字段名
		 */
		function installDiagnostics(facts) {
			if (typeof window === 'undefined') return
			window.__dshTree = () => {
				const { current, cwd, activeTurn, radiusText, view, dotBase, laneSpacing, tuned, settings, picked, nodes, archived, sessionCount, sidebar, browse, browseKey, scrollRow, expanded, collapsed, wheelMode, windowRows } = facts
				return {
					当前会话: current,
					// 侧栏一棵都没折时先看这行：认出 0 行 = 宿主的行结构变了（sidebar.js 的 sessionIdOf 认不出来）
					侧栏折叠: typeof sidebar === 'function' ? sidebar() : sidebar,
					工作目录: cwd,
					滑到第几轮: activeTurn,
					显示范围: radiusText,
					浏览态: browse === true ? `是，焦点 ${browseKey || '无'}，窗口滚 ${scrollRow || 0}` : '否（跟聊天当前轮）',
					滚轮态: `${wheelMode === true ? '是' : '否'} / 窗口 ${windowRows} 行 / 起 ${view.viewportStart} / 总 ${view.totalRows}`, 
					藏起几行: `上 ${view.topHidden} / 下 ${view.bottomHidden}`,
					尺寸: `点 ${dotBase}px / 列间距 ${laneSpacing}px（实际列距 = 列间距 + 最宽形状）`,
					设置: `行间距=${tuned.rowSpacing} 行数=${tuned.visibleDepth} 点=${tuned.dotSize} 列间距=${tuned.laneSpacing} 图标=${tuned.iconSize} 可写=${settings.writable} 状态=${settings.status} 模式=${settings.mode}`,
					分支: picked.map(
						(item) =>
							`${shortId(item.id)} ← ${item.parentId ? shortId(item.parentId) : '根'} 岔路点=${item.forkTurn} 自有轮=${(item.turns || [])
								.filter((entry) => !entry.inherited)
								.map((entry) => entry.turn)
								.join(',')}`,
					),
					节点: nodes
						.filter((node) => node.entry !== undefined)
						.map((node) => `#${node.no} ${shortId(node.session.id)}轮${node.entry.turn} ${node.active ? '蓝' : '白'} 列${node.column}深${node.depth}`),
					展开分支: expanded instanceof Set ? [...expanded] : [],
					收起分支: collapsed instanceof Set ? [...collapsed] : [],
					归档: [...archived].map(shortId),
					列表里有几条会话: sessionCount,
				}
			}
		}

		/**
		 * 会话 id 只取中间六位 —— 全写出来一行放不下三条分支，而这六位在一个 cwd 里够认人了。
		 * @param id - 会话 id
		 */
		function shortId(id) {
			return String(id).slice(8, 14)
		}

		// ===== hooks.js ================================================

		/**
		 * 副作用钩子：量聊天区、跟踪当前轮次、订阅宿主快照、拉大纲。
		 *
		 * 这里是插件与"宿主 DOM / 宿主服务"的全部接触面。宿主改了版式，先来这儿找。
		 */

		/**
		 * 每个工作区最近一次成功的大纲。切换工作区时先拿它画，再后台重拉。
		 *
		 * 只缓存成功结果、不缓存 error；LRU 上限防止长时间开很多工作区把内存吃满。
		 * 这里缓存的是**整份 /outlines**，不是图：图仍按当前会话 / 焦点 / 设置现建，
		 * 这样切回来不会先空一屏等日志重读。
		 */
		const OUTLINES_CACHE_LIMIT = WORKSPACE_RECENT_MAX
		const outlinesCache = new Map()

		/**
		 * 记住一个工作区的大纲。
		 * @param cwd - 工作目录
		 * @param body - `/outlines` 的成功响应
		 * @returns 盖好 cwd 的副本；不缓存时 undefined
		 */
		function rememberOutlines(cwd, body) {
			if (typeof cwd !== 'string' || cwd === '' || body === null || typeof body !== 'object' || body.error !== undefined) return undefined
			const tagged = tagOutlines(body, cwd)
			outlinesCache.delete(cwd)
			outlinesCache.set(cwd, tagged)
			while (outlinesCache.size > OUTLINES_CACHE_LIMIT) {
				const oldest = outlinesCache.keys().next().value
				if (oldest === undefined) break
				outlinesCache.delete(oldest)
			}
			return tagged
		}

		/**
		 * 取一个工作区上次成功的大纲；命中时把它移到 LRU 末尾。
		 * @param cwd - 工作目录
		 * @returns 大纲或 undefined
		 */
		function cachedOutlines(cwd) {
			if (typeof cwd !== 'string' || cwd === '') return undefined
			const hit = outlinesCache.get(cwd)
			if (hit === undefined) return undefined
			outlinesCache.delete(cwd)
			outlinesCache.set(cwd, hit)
			return hit
		}

		/**
		 * 缓存里有哪些工作区，最近的在前。
		 * 设置卡的「重构最近工作区」和 LRU 共用同一份顺序。
		 * @returns {string[]}
		 */
		function cachedOutlinesCwds() {
			return [...outlinesCache.keys()].reverse()
		}

		/** 清空大纲缓存（测试用；正常流程靠 LRU）。 */
		function clearOutlinesCache() {
			outlinesCache.clear()
		}

		/**
		 * 重建最近访问过的若干工作区：逐个重拉 `/outlines`，再按 cwd 补分支摘要。
		 *
		 * 按 cwd 分批是因为 `/branch-summaries` 单次最多 200 条，且父子分支必须在同一批里
		 * 才能算出原生标题。一个工作区通常远小于 200，天然满足。
		 *
		 * 不并发：这些请求会一起读日志 / 打模型，排着队反而不会把 host 和模型端同时压死。
		 * @param options - {model, cwds, onProgress, get, post}；get/post 只给测试注入
		 * @returns {{workspaces, sessions, updated, failed, failedWorkspaces}}
		 */
		async function backfillRecentWorkspaces(options = {}) {
			const model = typeof options.model === 'string' ? options.model : ''
			const get = typeof options.get === 'function' ? options.get : getJson
			const post = typeof options.post === 'function' ? options.post : postJson
			const onProgress = typeof options.onProgress === 'function' ? options.onProgress : undefined
			const explicit = Array.isArray(options.cwds)
			const supplied = explicit ? options.cwds.filter((cwd) => typeof cwd === 'string' && cwd !== '') : []
			let cwds = (explicit ? supplied : [...new Set([...cachedOutlinesCwds(), ...readRecentWorkspaces()])]).slice(0, WORKSPACE_RECENT_MAX)
			const result = { workspaces: 0, sessions: 0, updated: 0, failed: 0, failedWorkspaces: 0, aborted: false }
			// 记录不足 15 个时，用一次全量大纲按最近活动补足。只在按钮触发时做，别放进渲染路径。
			if (!explicit && cwds.length < WORKSPACE_RECENT_MAX) {
				try {
					if (onProgress !== undefined) onProgress({ stage: 'discover', cwd: '', index: 0, total: 1 })
					const body = await get('/outlines', { cwd: '' }, { timeoutMs: 120000 })
					const latest = new Map()
					for (const session of (body && body.sessions) || []) {
						if (session === null || typeof session !== 'object' || typeof session.cwd !== 'string' || session.cwd === '') continue
						const turns = Array.isArray(session.turns) ? session.turns : []
						let at = Number.isFinite(session.createdAt) ? session.createdAt : 0
						for (const turn of turns) if (turn !== null && Number.isFinite(turn.time) && turn.time > at) at = turn.time
						if (!latest.has(session.cwd) || at > latest.get(session.cwd)) latest.set(session.cwd, at)
					}
					const discovered = [...latest.entries()].sort((left, right) => right[1] - left[1]).map(([cwd]) => cwd)
					for (const cwd of discovered) {
						if (cwds.length >= WORKSPACE_RECENT_MAX) break
						if (!cwds.includes(cwd)) cwds.push(cwd)
					}
				} catch (error) {
					warn('发现最近工作区失败，只补已有记录', error)
				}
			}
			const completed = []
			for (let i = 0; i < cwds.length; i += 1) {
				const cwd = cwds[i]
				try {
					if (onProgress !== undefined) onProgress({ stage: 'outlines', cwd, index: i, total: cwds.length })
					const body = await get('/outlines', { cwd }, { timeoutMs: 60000 })
					rememberOutlines(cwd, body)
					completed.push(cwd)
					const ids = ((body && body.sessions) || []).map((item) => item.id).filter((id) => typeof id === 'string' && id !== '')
					result.workspaces += 1
					result.sessions += ids.length
					if (ids.length > 0) {
						if (onProgress !== undefined) onProgress({ stage: 'summaries', cwd, index: i, total: cwds.length, count: ids.length })
						const out = await post('/branch-summaries', { sessions: ids, model, warm: true, maxFailures: 3 }, { timeoutMs: 180000 })
						result.updated += Array.isArray(out.updated) ? out.updated.length : 0
						result.failed += Array.isArray(out.failed) ? out.failed.length : 0
						// host 连续失败提前收尾：别再拿同一个挂掉的模型去试后面的工作区。
						if (out.aborted === true) {
							result.aborted = true
							result.abortReason = typeof out.reason === 'string' ? out.reason : '模型连续失败'
							break
						}
					}
				} catch (error) {
					result.failedWorkspaces += 1
					// 客户端请求超时说明 host 或模型已经卡住；别再把剩下的工作区挨个试一遍。
					if (String((error && error.message) || error).includes('请求超时')) {
						result.aborted = true
						result.abortReason = '请求超时'
						warn(`重构工作区超时，提前停止：${cwd}`, error)
						break
					}
					warn(`重构工作区失败：${cwd}`, error)
				}
			}
			// 补全过的工作区也算“已记录”，否则设置卡会一直停在旧数字（比如只访问过 3 个）。
			// 按旧→新写回，让最终列表仍是最近→旧。
			for (const cwd of [...completed].reverse()) writeRecentWorkspace(cwd)
			// 上面逐个 remember 会把 LRU 顺序搅成“处理顺序”；按旧→新的顺序再 touch 一遍，
			// 让最近的仍排在最后。这样设置卡统计的“最近访问”和真正的访问顺序一致。
			for (const cwd of [...cwds].reverse()) cachedOutlines(cwd)
			if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
				window.dispatchEvent(new Event(OUTLINES_REFRESH_EVENT))
			}
			return result
		}

		/**
		 * 从宿主轮次导轨（TurnNavigator）的 CSS 文本里认出它带哈希的类名前缀。
		 *
		 * 0.3.0-rc.2 起宿主内置样式表改用 `data-path` 挂载，不再是 `data-plugin-css`；
		 * 而且类名本身仍是构建哈希。认 `--turn-rail-band` 这个只属于轮次导轨的自定义属性，
		 * 既不依赖样式标签属性，也不依赖哈希值。
		 * @param cssText - 样式表文本
		 * @returns 类名前缀（如 `SNx2jG`）；不是轮次导轨或读不到就空串
		 */
		function nativeRailCssOf(cssText) {
			const text = String(cssText === undefined || cssText === null ? '' : cssText)
			if (!text.includes('--turn-rail-band')) return ''
			const matched = /\.([A-Za-z0-9_-]+)_slot\b/.exec(text)
			return matched === null ? '' : matched[1]
		}

		/**
		 * 藏掉宿主自带的轮次导轨（否则两条叠一起谁也看不清）。
		 *
		 * 宿主的样式表可能比 Rail 挂得晚（尤其是按需加载的聊天页），所以第一次找不到时
		 * 盯着 `<head>`，等它注入后再补上隐藏规则；卸载时把观察器和自己注入的样式一起摘掉。
		 * @returns 卸载函数
		 */
		function hideNativeRail() {
			try {
				let injected
				let observer
				const attach = () => {
					if (injected !== undefined) return
					let prefix = ''
					for (const source of document.querySelectorAll('style')) {
						prefix = nativeRailCssOf(source.textContent || '')
						if (prefix !== '') break
					}
					if (prefix === '') return
					if (observer !== undefined) {
						observer.disconnect()
						observer = undefined
					}
					injected = document.createElement('style')
					injected.dataset.dshTree = 'hide-native-rail'
					injected.textContent = `.${prefix}_slot{display:none !important}`
					document.head.appendChild(injected)
				}
				attach()
				if (injected === undefined && typeof MutationObserver !== 'undefined') {
					observer = new MutationObserver(attach)
					observer.observe(document.head, { childList: true, subtree: true, characterData: true })
				}
				return () => {
					if (observer !== undefined) observer.disconnect()
					if (injected !== undefined) injected.remove()
				}
			} catch {
				return () => {}
			}
		}

		/**
		 * 往聊天区右侧垫一条给树的带子：正文栏在剩下的宽度里重新居中，右边就空出整条带子。
		 *
		 * 【为什么这么做】宿主的正文栏是 `max-width + margin: 0 auto` 居中在滚动容器里的，
		 * 屏幕越宽两边空得越多，可树只能用右边那一条（railRoom）。把容器右侧 padding 掉 `px`，
		 * 居中算的是剩下的宽度，两边仍对称、正文不变窄，树那边却多出整条带子。
		 * ⚠️ **只垫滚动容器**。输入框那一格（`[data-composer-seat]`）是滚动容器里 `position: sticky` 的
		 *    孩子，已经在垫过的内容盒里居中了；再给它垫一次就是垫两遍 —— 2026-10-05 用户 截图里输入框
		 *    比正文还靠左一截就是这么来的。样式表摘掉就一切恢复，不碰宿主别的布局。
		 * @param px - 带子宽度
		 * @returns 卸载函数
		 */
		function installBand(px) {
			try {
				const tag = document.createElement('style')
				tag.dataset.dshTree = 'band'
				tag.textContent = `[data-conversation-scroll]{padding-right:${Math.round(px)}px !important;box-sizing:border-box}`
				document.head.appendChild(tag)
				return () => tag.remove()
			} catch {
				return () => {}
			}
		}

		/**
		 * 视口变了就重量一次 —— 但盯的是**视觉视口**，不是 `window.resize`。
		 *
		 * ⚠️ 这条只在 iOS / iPadOS 上看得出来，而那正是我们够不着的机器：
		 *    Safari 的地址栏会随滚动收起/展开，双指还能把页面整个放大。这两下都只动
		 *    **visual viewport**，`window` 的 `resize` 一声不吭，`innerWidth` 也纹丝不动。
		 *    导轨是 `position: fixed` + 按 `getBoundingClientRect()` 算出来的坐标，
		 *    于是它会悬在原地不动，直到 800ms / 400ms 那个轮询兜底才跟上来 ——
		 *    表现就是"手一松，树晚半拍才挪过去"。订上 visualViewport 就跟手了。
		 *
		 * 桌面浏览器上这两个事件基本不发，所以**对 Windows / macOS 没有任何影响**，
		 * 纯粹是给触摸设备补的一条。老浏览器没有 visualViewport，返回空函数即可。
		 * @param schedule - 重量一次（已经是 rAF 节流过的）
		 * @returns 退订函数
		 */
		function watchViewport(schedule) {
			const port = typeof window === 'undefined' ? undefined : window.visualViewport
			if (port === undefined || port === null || typeof port.addEventListener !== 'function') return () => {}
			port.addEventListener('resize', schedule)
			port.addEventListener('scroll', schedule)
			return () => {
				port.removeEventListener('resize', schedule)
				port.removeEventListener('scroll', schedule)
			}
		}

		/**
		 * 聊天**正文栏**的右缘在哪儿。
		 *
		 * 宿主把正文排成一根定宽的居中栏（`.column{max-width:var(--dsh-chat-content-width);margin:0 auto}`），
		 * 所以聊天区右缘和正文右缘之间有一条空当 —— 屏幕越宽越宽。导轨要落在那条空当里，
		 * 就得先知道正文到哪儿为止，光有滚动容器的 `right` 是不够的。
		 *
		 * 量法是取所有聊天行里**最靠右的那条**：行本身是正文栏的 flex 子元素，
		 * 撑满栏宽；万一有个宽代码块溢出去了，取 max 也能跟着让。
		 *
		 * ⚠️ 一行都量不到（空会话 / 刚切过去还没挂上）就返回 `undefined`，让调用方退回
		 *    "贴着聊天区右缘"的老位置。**别返回 0 或者容器左缘** —— 那会让树一头扎进正文里。
		 * @param el - 聊天区滚动容器
		 * @returns 正文右缘的视口坐标；量不到就 undefined
		 */
		function contentRightOf(el) {
			let most
			for (const row of el.querySelectorAll('[data-chat-turn]')) {
				const rect = row.getBoundingClientRect()
				if (rect.width < 1) continue
				if (most === undefined || rect.right > most) most = rect.right
			}
			return most
		}

		/** 导轨最外层那个 div 身上的记号。`isCovered` 靠它认出"这是我自己"。 */
		const RAIL_MARK = 'data-dsh-session-forest-rail'

		/**
		 * 聊天区是不是被别的东西整个盖住了。
		 *
		 * 【为什么要有这条】导轨是 `position: fixed` 的全局浮层，它只认聊天容器的
		 * `getBoundingClientRect()`。别的插件（`better-sidebar` 这类）把侧栏**盖**在聊天上面时，
		 * 聊天容器还老老实实待在原地、尺寸一点没变 —— 于是屏幕上已经看不见一句对话了，
		 * 却还有一棵树孤零零挂在那儿（用户 报的就是这个）。
		 *
		 * 判法不认任何具体插件，只问一句"**这块地方现在谁在最上面**"：
		 * 在聊天区里打几个点，`elementFromPoint` 回来的要么是聊天区自己（或它的子孙），
		 * 要么是它的祖先（= 点落在空白处，上面没人）。**两样都不是**就说明有个兄弟子树压在上面。
		 *
		 * ⚠️ 必须**每个点都被盖住**才算盖住。只挑一个点的话，一个气泡提示、一个下拉菜单
		 *    飘过去就会把整棵树闪掉。
		 * @param el - 聊天区滚动容器
		 * @param probe - `(x, y) => 那个位置最上面的元素`，一般就是 document.elementFromPoint
		 * @returns 是否被盖住
		 */
		function isCovered(el, probe) {
			const rect = el.getBoundingClientRect()
			if (rect.width < 1 || rect.height < 1) return true
			for (const fx of [0.35, 0.65]) {
				for (const fy of [0.3, 0.7]) {
					const hit = probe(rect.left + rect.width * fx, rect.top + rect.height * fy)
					if (hit === null || hit === undefined) continue // 点落到视口外了，这一枪不算数
					// 自己人不算遮挡：导轨可能正好压在探针上，那会来回闪
					if (typeof hit.closest === 'function' && hit.closest(`[${RAIL_MARK}]`) !== null) return false
					if (el.contains(hit) || hit.contains(el)) return false
				}
			}
			return true
		}

		/**
		 * 聊天区里现在挂的是不是**别的页签**（Trajectory 那类），而不是聊天。
		 *
		 * 【为什么要有这条】宿主把「聊天 / Trajectory」做成同一块滚动容器里的页签
		 * （`conversation.view` 插槽，同一时刻只挂一个）。滚动容器 `[data-conversation-scroll]`
		 * 是常驻的，切到 Trajectory 之后它还在、尺寸也没变 —— 于是"量得到聊天区"这条开关照样
		 * 是开的，一整屏 trajectory 上面还叠着一棵树（用户 提的）。
		 *
		 * 判法不认 Trajectory，只认聊天自己：聊天页签的正文栏带 `[data-chat-flow]`
		 * （ui-chat 的 ChatView，一轮都没有它也在）。容器里**找得到**它 → 聊天在，露着；
		 * 找不到、但容器里除了输入框（`[data-composer-seat]`）之外**还挂着别的东西** → 那是别的页签，收起。
		 *
		 * ⚠️ 两样都没有（只剩输入框）**不算别的页签**：那是空白会话的欢迎页，或者切会话时聊天子树
		 *    刚卸掉还没挂上 —— 这两种时候树都该照常在（新开的空分支就靠它认路）。
		 * @param el - 聊天区滚动容器
		 * @returns 是否挂着别的页签
		 */
		function otherViewShown(el) {
			if (el.querySelector('[data-chat-flow]') !== null) return false
			for (const child of el.children) {
				if (typeof child.hasAttribute === 'function' && child.hasAttribute('data-composer-seat')) continue
				return true
			}
			return false
		}

		/**
		 * 量聊天区滚动容器；量不到退回视口右缘。
		 *
		 * 返回 `{top, height, right, contentRight}`。`contentRight` 是**正文栏**的右缘，
		 * 导轨靠它算自己该落在空当的哪儿（见 geometry.js 的 railRight）。
		 * 返回 `undefined` 表示"现在不该露面"：不在会话界面，聊天被别的插件整个盖住了，
		 * 或者容器里挂的是别的页签（Trajectory）。
		 */
		function useChatBox() {
			const [box, setBox] = react.useState(undefined)
			react.useEffect(() => {
				let raf = 0
				let observed
				let observer
				let watched = []
				let mutant
				let goneAt = 0
				let graceTimer = 0
				const measure = () => {
					const el = document.querySelector('[data-conversation-scroll]')
					// ⚠️ 量不到**先别清空**。切会话时宿主会把聊天区卸了重挂，中间有几帧找不到容器；
					//    一清空导轨就掉到另一套几何、rowH 重算，整棵树跳一下再跳回来。
					//    但"一直找不到"是另一回事（用户开了设置页/全局面板），那时候得真的收起来。
					//    用 graceMs 区分这两种：短暂消失＝切会话，持续消失＝不在会话界面。
					if (el === null) {
						if (goneAt === 0) goneAt = Date.now()
						if (Date.now() - goneAt >= Z.graceMs) return setBox(undefined)
						clearTimeout(graceTimer)
						graceTimer = setTimeout(measure, Z.graceMs)
						return
					}
					goneAt = 0
					// ⚠️ 容器被换过就改盯新的：ResizeObserver 绑的是元素实例，旧元素卸载后它再也不会响，
					//    聊天区再变宽变高就只能等 800ms 的轮询兜底。
					if (observer !== undefined && el !== observed) {
						if (observed !== undefined) observer.unobserve(observed)
						observer.observe(el)
						observed = el
					}
					// 页签切换只是换掉容器里的子树，容器尺寸纹丝不动，ResizeObserver 不响，光靠 800ms
					// 轮询会让树在 trajectory 上多挂快一秒。所以盯着容器和它每个直接子代的 childList：
					// 页签本体挂在子代（viewArea）里面，一换就重量；空白页变成有页签是容器自己的子代变了。
					if (mutant !== undefined) {
						const targets = [el, ...el.children]
						if (targets.length !== watched.length || targets.some((item, index) => item !== watched[index])) {
							mutant.disconnect()
							for (const item of targets) mutant.observe(item, { childList: true })
							watched = targets
						}
					}
					// 容器还在，里面挂的却是别的页签（Trajectory）→ 整屏都是它，树收起来别挡着。
					// 判法见 otherViewShown，不认任何具体页签。
					if (otherViewShown(el)) return setBox(undefined)
					// 聊天被别的插件的浮层整个盖住了（侧栏全屏那种）→ 这时候树该收起来，
					// 不然屏幕上一句对话都没有，却还挂着一棵树。判法见 isCovered，不认任何具体插件。
					if (typeof document.elementFromPoint === 'function' && isCovered(el, (x, y) => document.elementFromPoint(x, y))) {
						return setBox(undefined)
					}
					const rect = el.getBoundingClientRect()
					const content = contentRightOf(el)
					setBox((prev) =>
						prev &&
						Math.abs(prev.top - rect.top) < 1 &&
						Math.abs(prev.height - rect.height) < 1 &&
						Math.abs(prev.right - rect.right) < 1 &&
						Math.abs(prev.width - rect.width) < 1 &&
						// ⚠️ 正文右缘用 4px 的迟滞，不是 1px。聊天行的宽度会被滚动条、
						//    一张图加载完这类事顶来顶去差个一两像素 —— 按 1px 比的话，
						//    整棵树会跟着做肉眼可见的左右微抖。
						Math.abs((prev.contentRight === undefined ? -1e9 : prev.contentRight) - (content === undefined ? -1e9 : content)) < 4
							? prev
							: { top: rect.top, height: rect.height, right: rect.right, width: rect.width, contentRight: content },
					)
				}
				const schedule = () => {
					cancelAnimationFrame(raf)
					raf = requestAnimationFrame(measure)
				}
				observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
				mutant = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(schedule)
				measure()
				window.addEventListener('resize', schedule)
				const offViewport = watchViewport(schedule)
				const timer = setInterval(measure, CHAT_BOX_POLL_MS)
				return () => {
					cancelAnimationFrame(raf)
					clearTimeout(graceTimer)
					if (observer) observer.disconnect()
					if (mutant) mutant.disconnect()
					window.removeEventListener('resize', schedule)
					offViewport()
					clearInterval(timer)
				}
			}, [])
			return box
		}

		/**
		 * 「你现在看到的是第几轮」怎么挑。**纯函数**，好把边界情形离线钉住。
		 *
		 * 两条规矩：
		 *   1. 取聊天区顶部往下 25%（最多 140px）的探针线，找最后一个顶边还在线以上的聊天行；
		 *      线以上一个都没有就拿第一个露头的。
		 *   2. **末尾那一轮整个都在屏幕里，就是它。** 不加这条的话，最后一轮只要比探针线以下那段短，
		 *      就永远轮不到它 —— 滚到底了树上还亮着倒数第二个点（用户 报的：线性 1-2-3-4，
		 *      4 很短，滑到底树上停在 3）。只对末尾那轮开这个口子：中间的轮次滚过去自然会碰到探针线。
		 *      整段对话都装得下一屏时，这条让它恒指最新一轮 —— 反正没得滚，最新的那轮就是注意力所在；
		 *      点了树上别的点想看哪轮就钉哪轮（见 pinActiveTurn）。
		 * @param rows - 聊天行，按 DOM 顺序：`{turn, top, bottom}`
		 * @param box - 聊天区：`{top, bottom}`
		 * @returns 轮次号；一行都没有就 undefined
		 */
		function pickActiveTurn(rows, box) {
			const probe = box.top + Math.min(140, (box.bottom - box.top) * 0.25)
			let best
			let tail
			for (const row of rows || []) {
				if (!row || !Number.isFinite(row.turn)) continue
				tail = row
				if (row.bottom < box.top) continue // 整行都滚过去了
				if (row.top <= probe) best = row.turn // 顶边还在线以上：候选，后面的会盖掉前面的
				else if (best === undefined) best = row.turn // 线以上一个都没有：拿第一个露头的
			}
			if (tail !== undefined && tail.bottom > box.top && tail.top < box.bottom && tail.bottom <= box.bottom + 2) best = tail.turn
			return best
		}

		// ===== 点击跳转之后"钉住"那一轮 =====
		//
		// 跳转把那一轮的提问滚到屏幕顶上。但末尾几轮都短的时候滚不到那么远（容器到底了），
		// 于是屏幕上同时露着 3 和 4：按上面第 2 条会判成 4，可你明明点的是 3。
		// 所以点过之后先**钉住**你点的那轮，直到你自己再滚动：
		//   · 钉上之后先等滚动停稳（平滑滚动要几百毫秒），记下那一行当时在屏幕上的位置；
		//   · 之后这一行的位置挪了超过 PIN_SLACK 像素 = 你自己滚了，解钉，回到按位置算。
		// 记的是**那一行在屏幕上的位置**而不是 scrollTop：不用管到底是哪个元素在滚，
		// 而且底下正在流式输出、往下长内容时那一行不动，钉着不松 —— 宿主要是自动滚到底了它才松。
		// 切会话也解钉（rail.js 里 current 一变就叫 unpinActiveTurn）。

		/** 钉住之后，多少毫秒没有 scroll 事件算"停稳了"。 */
		const PIN_SETTLE_MS = 250

		/** 停稳之后，那一行在屏幕上挪了几像素以上算"用户自己滚了"。 */
		const PIN_SLACK = 3

		/**
		 * 「当前看到哪一轮」的兜底轮询间隔（毫秒）。
		 *
		 * ⚠️ 这个轮询兜的**不是滚动**。滚动那条已经由 `document` 捕获阶段的 scroll 监听
		 *    + `schedule` 的 rAF 合并包住了，一帧最多量一次。它兜的是那些**不发 scroll 事件**
		 *    却会让"第几轮在视口里"变掉的情况：
		 *      · 宿主往当前会话追加 / 压缩一轮，行高变了但页面没滚；
		 *      · 切会话、切页签，聊天行整批换掉（scroll 不响）；
		 *      · 字体 / 图片 / 代码块异步渲染完，行位置整体挪了几像素；
		 *      · 导轨被别的插件盖住又露出来。
		 *    这几件事的观感都是"过一会儿对齐"就够了。以前是 400ms：滚动时它和 scroll 叠在
		 *    一起，每次都要 `querySelectorAll` + 每行一个 `getBoundingClientRect`（主代理用
		 *    Argus 量到滚动 30s 宿主 CPU 3.9% → 6.9%），所以降到 1500ms。
		 *
		 * ⚠️ 不许删：删掉之后上面那四种情况会一直停在旧的轮次上，直到用户自己滚一下。
		 */
		const ACTIVE_TURN_POLL_MS = 1500

		/**
		 * 「聊天容器在哪」的兜底轮询间隔（毫秒）。
		 *
		 * 和 `ACTIVE_TURN_POLL_MS` 是**两条不同的路**，别合并：这一条管的是**容器本身**
		 * （位置 / 宽高 / 正文右缘），配着 ResizeObserver + MutationObserver 一起用；
		 * 它兜的是"页签切了但容器尺寸没变、DOM 又没改到我们监视的那层"这种边角。
		 * 800ms 是给"切页签后导轨还停在旧高度"留的观感上限，比上面那条敏感。
		 */
		const CHAT_BOX_POLL_MS = 800

		/**
		 * 把"这一帧要跑一次"合并成**一帧最多一次**。纯函数（`request` / `cancel` 从外面传，
		 * 测试里换成假实现就能数调用）。
		 *
		 * 为什么需要：`document` 捕获阶段的 scroll 事件一秒能来几十个（触摸板 / 平滑滚动），
		 * 以前是 `cancelAnimationFrame(raf); raf = requestAnimationFrame(measure)` —— 每来一个
		 * 事件就排一次队，一帧里能排十次。现在第一次排上之后，同一个帧里的后续事件直接被吃掉。
		 * @param request - `(fn) => id`，一般是 `requestAnimationFrame`
		 * @param cancel - `(id) => void`，一般是 `cancelAnimationFrame`
		 * @returns `{schedule(run), reset(), isPending()}`
		 */
		function frameCoalescer(request, cancel) {
			let frame = 0
			let waiting = false
			return {
				/**
				 * 排一帧。已经排上就什么也不做。
				 * @param run - 这一帧要跑的那一次
				 * @returns 这次调用有没有真的去排（排上了 true，被合并掉 false）
				 */
				schedule(run) {
					if (waiting) return false
					waiting = true
					frame = request(() => {
						waiting = false
						frame = 0
						run()
					})
					return true
				},
				/** 取消还挂着的那一帧，并把状态归位（卸载时调）。 */
				reset() {
					if (waiting && typeof cancel === 'function') cancel(frame)
					waiting = false
					frame = 0
				},
				/** 现在有没有一帧排着（自诊断用）。 */
				isPending() {
					return waiting
				},
			}
		}

		/**
		 * 视口内容指纹：**选中的轮次 + 容器上下沿 + 可见节点集合**。
		 *
		 * 滚动中间帧里这三样绝大多数时候一个字都不变（同一轮还压在探针线上、容器没动），
		 * 拿它当 `setState` 的闸门，就不会把同样的值一帧一帧再写一遍。
		 * 容器坐标取到半像素：滚动条那种亚像素抖动不算"几何变了"。
		 * @param seen - `scan()` 的结果：`{rows, box}`；量不到时是 undefined
		 * @param best - 这一帧挑出来的轮次
		 * @returns 指纹字符串（量不到时是空串）
		 */
		function viewportKeyOf(seen, best) {
			if (seen === undefined || seen === null) return ''
			const box = seen.box === undefined || seen.box === null ? {} : seen.box
			const rows = Array.isArray(seen.rows) ? seen.rows : []
			let first
			let last
			let count = 0
			for (const row of rows) {
				if (row === undefined || row === null || !Number.isFinite(row.turn)) continue
				// 可见 = 这一行和容器在竖直方向上有交集
				if (!(row.bottom > box.top && row.top < box.bottom)) continue
				if (first === undefined) first = row.turn
				last = row.turn
				count += 1
			}
			const half = (value) => (Number.isFinite(value) ? Math.round(value * 2) / 2 : '')
			return `${best === undefined ? '' : best}|${half(box.top)}|${half(box.bottom)}|${first === undefined ? '' : first}-${last === undefined ? '' : last}/${count}`
		}

		/** 现在钉着的：`{turn, settled}`，`settled` 是停稳时那一行的 top（还没停稳是 undefined）。 */
		let pinned

		const pinWatchers = new Set()

		/**
		 * 订阅"钉住状态变了"：`pinActiveTurn` 与 `unpinActiveTurn` 都会通知。
		 *
		 * `useActiveTurn` 靠它立刻重量一遍；测试靠它钉住"切会话（没钉住）也必须通知"这条 ——
		 * 少了那次通知，"现在看到第几轮"会停在上一棵会话的轮次号上，直到兜底轮询才纠正。
		 * @param fn - 回调
		 * @returns 退订函数
		 */
		function subscribePin(fn) {
			pinWatchers.add(fn)
			return () => pinWatchers.delete(fn)
		}

		/**
		 * 钉住某一轮。`api.jump` 滚过去之后调。
		 * @param turn - 轮次号
		 */
		function pinActiveTurn(turn) {
			if (!Number.isFinite(turn)) return
			pinned = { turn, settled: undefined }
			for (const fn of pinWatchers) fn()
		}

		/**
		 * 解钉。切会话时调；用户自己滚了由 useActiveTurn 自己解。
		 *
		 * ⚠️ **没钉住也要通知**。切会话走的就是这条路，而绝大多数时候 `pinned` 是空的 ——
		 *    提前 return 的话 watcher 一次都不会被叫到，"现在看到第几轮"会停在**上一棵会话**
		 *    的轮次号上（两边都在顶部、scrollTop 不变、没有 scroll 事件），直到 1500ms 的兜底
		 *    轮询才纠正；用户看到的就是导轨按「B 的第 5 轮」聚焦、过一秒自己跳回去。
		 */
		function unpinActiveTurn() {
			if (pinned !== undefined) pinned = undefined
			for (const fn of pinWatchers) fn()
		}

		/**
		 * 现在钉着哪一轮（自诊断用）。
		 * @returns 轮次号；没钉就 undefined
		 */
		function pinnedTurn() {
			return pinned === undefined ? undefined : pinned.turn
		}

		/**
		 * 停稳了：记下那一行现在的位置。**纯函数**。
		 * @param pin - 现在钉着的
		 * @param top - 那一行现在的 top
		 * @returns 记好位置的钉
		 */
		function settlePin(pin, top) {
			if (pin === undefined) return undefined
			return { turn: pin.turn, settled: Number.isFinite(top) ? top : undefined }
		}

		/**
		 * 那一行挪到了 `top`，钉还钉不钉得住。**纯函数**。
		 * @param pin - 现在钉着的
		 * @param top - 那一行现在的 top
		 * @param slack - 容许挪几像素
		 * @returns 还钉着就原样返回；该解了就 undefined
		 */
		function nudgePin(pin, top, slack) {
			if (pin === undefined) return undefined
			if (pin.settled === undefined || !Number.isFinite(top)) return pin // 还没停稳，不算用户动的
			return Math.abs(top - pin.settled) > slack ? undefined : pin
		}

		/**
		 * 跟踪「你现在看到的是第几轮」。挑法见 pickActiveTurn，点击之后的钉住见上面那段。
		 * scroll 不冒泡，所以在 document 上用捕获阶段监听。
		 */
		function useActiveTurn() {
			const [turn, setTurn] = react.useState(undefined)
			react.useEffect(() => {
				// 一帧最多量一次（`frameCoalescer` 是可单测的那层，见 tests/test-hotpath.mjs）
				const frames = frameCoalescer((fn) => requestAnimationFrame(fn), (id) => cancelAnimationFrame(id))
				let settleTimer = 0
				/** 量一遍聊天行：`{turn, top, bottom}`，按 DOM 顺序。量不到容器就 undefined。 */
				const scan = () => {
					const el = document.querySelector('[data-conversation-scroll]')
					if (el === null) return undefined
					const box = el.getBoundingClientRect()
					const rows = []
					for (const row of el.querySelectorAll('[data-chat-turn]')) {
						const rect = row.getBoundingClientRect()
						rows.push({ turn: Number(row.getAttribute('data-chat-turn')), top: rect.top, bottom: rect.bottom })
					}
					return { rows, box: { top: box.top, bottom: box.bottom } }
				}
				// 上一次真正 setState 时的视口指纹（viewportKeyOf 的结果）
				let lastKey = ''
				const measure = () => {
					const seen = scan()
					if (seen === undefined) return
					if (pinned !== undefined) {
						const row = seen.rows.find((one) => one.turn === pinned.turn)
						if (row !== undefined) pinned = nudgePin(pinned, row.top, PIN_SLACK)
					}
					const best = pinned !== undefined ? pinned.turn : pickActiveTurn(seen.rows, seen.box)
					// ⚠️ 没量到任何一轮就保留上一次。切会话中间有几帧聊天行还没挂上，
					//    清成 undefined 的话 anchorNode 会退到“当前路径最深的点”，
					//    elide 的可视窗口跳到末端再跳回来 —— 又是一闪。
					if (best === undefined) return
					// ⚠️ 内容指纹没变就**不 setState**：滚动中间帧里"同一轮 / 容器没动 / 可见集合没变"
					//    是常态，把同样的值再写一遍只会白白穿一趟 React 调度。
					const key = viewportKeyOf(seen, best)
					if (key === lastKey) return
					lastKey = key
					setTurn((previous) => (previous === best ? previous : best))
				}
				// 同一个动画帧里来十个 scroll 事件（触摸板 / 平滑滚动就是这样）也只在下一帧量一遍。
				const schedule = () => frames.schedule(measure)
				// 钉上之后等滚动停稳再记位置；每来一个 scroll 事件就重新等
				const settle = () => {
					clearTimeout(settleTimer)
					if (pinned === undefined || pinned.settled !== undefined) return
					settleTimer = setTimeout(() => {
						const seen = scan()
						const row = seen === undefined ? undefined : seen.rows.find((one) => one.turn === (pinned || {}).turn)
						if (pinned !== undefined && pinned.settled === undefined && row !== undefined) pinned = settlePin(pinned, row.top)
					}, PIN_SETTLE_MS)
				}
				const onScroll = () => {
					settle()
					schedule()
				}
				const onPin = () => {
					settle()
					schedule()
				}
				const offPin = subscribePin(onPin)
				measure()
				document.addEventListener('scroll', onScroll, true)
				const offViewport = watchViewport(schedule)
				const timer = setInterval(measure, ACTIVE_TURN_POLL_MS)
				return () => {
					offPin()
					frames.reset()
					clearTimeout(settleTimer)
					document.removeEventListener('scroll', onScroll, true)
					offViewport()
					clearInterval(timer)
				}
			}, [])
			return turn
		}

		/** 订阅宿主 ObservableSnapshot。 */
		function useObservable(observable) {
			const valid = !!observable && typeof observable.getSnapshot === 'function' && typeof observable.subscribe === 'function'
			const [snapshot, setSnapshot] = react.useState(() => (valid ? observable.getSnapshot() : undefined))
			react.useEffect(() => {
				if (!valid) return undefined
				const update = () => setSnapshot(observable.getSnapshot())
				update()
				return observable.subscribe(update)
			}, [observable, valid])
			return snapshot
		}

		/**
		 * 拉大纲；拉取期间保留旧数据，图不会闪空。
		 *
		 * ⚠️ `nonce` 不能省。重拉的条件里只有 cwd 和会话列表，而**改树形（分组/分离）
		 *    不会动这两样** —— 没有它的话，分离要等到下一次发消息或切会话才顺带刷出来，
		 *    用起来就是"点了没反应，过几秒突然全生效"。
		 * @param cwd - 工作目录
		 * @param listState - 会话列表快照
		 * @param nonce - 手动催一次重拉
		 * @returns 大纲，还没到就是 undefined
		 */
		function useOutlines(cwd, listState, nonce) {
			const [data, setData] = react.useState(() => cachedOutlines(cwd))
			const [again, setAgain] = react.useState(0)
			const stamp = listStamp(listState)
			// 有会话从"在跑"变成"跑完"：跑完那一刻列表先变、日志后落盘，紧跟着的那次重拉可能
			// 还读到旧 revision；隔一会儿再拉一次兜底（settleDelay 的说明）。
			const runningNow = runningCount(listState)
			const runningBefore = react.useRef(runningNow)
			react.useEffect(() => {
				const wait = settleDelay(runningBefore.current, runningNow)
				runningBefore.current = runningNow
				if (wait === 0) return undefined
				const timer = setTimeout(() => setAgain((value) => value + 1), wait)
				return () => clearTimeout(timer)
			}, [runningNow])
			react.useEffect(() => {
				if (!cwd) return undefined
				// 切回来先拿上次的大纲画，别让用户盯着一屏空白等 host 重读日志。
				const cached = cachedOutlines(cwd)
				if (cached !== undefined) setData(cached)
				let alive = true
				const timer = setTimeout(() => {
					getJson('/outlines', { cwd })
						.then((body) => {
							if (!alive) return
							adoptLabels(body && body.labels) // 标注以宿主为准，本地只是缓存
							// 盖上"这是哪个目录的"：拉取期间保留旧数据，Rail 靠这个字段分清手里那份是不是当前目录的
							// （切目录后、新数据到之前拿旧目录的树顶着，就是"另一组对话了树还是原来的"）。
							writeRecentWorkspace(cwd)
							const next = rememberOutlines(cwd, body)
							if (next !== undefined) setData(next)
						})
						.catch((error) => {
							warn('拉大纲失败，树停在上一帧', error)
							// 有缓存就把上次的大纲留着，别用一份空树把可用画面盖掉；
							// 没有缓存时仍按老规矩把错误摊到界面上。
							if (!alive) return
							if (cachedOutlines(cwd) !== undefined) return
							setData((previous) => tagOutlines(Object.assign({}, previous || { sessions: [] }, { error: String((error && error.message) || error) }), cwd))
						})
				}, 120)
				return () => {
					alive = false
					clearTimeout(timer)
				}
			}, [cwd, stamp, nonce, again])

			// host 说"这条会话正在跑，这次没敢读它的撤回记录"（读旁车会打断那一轮，见 src/host/rewind.js）。
			// 撤回不写 dsh 日志，会话列表一点动静都没有，**不自己回来拉就永远等不到**：
			// 撤回完紧接着发的那一轮会一直画着撤回前的形状。跑完自然就读到了。
			react.useEffect(() => {
				const wait = rewindRetryDelay(data)
				if (wait === 0) return undefined
				const timer = setTimeout(() => setAgain((value) => value + 1), wait)
				return () => clearTimeout(timer)
			}, [data])
			return data
		}

		/**
		 * 会话列表的"指纹"：它一变就重拉大纲。**纯函数**。
		 *
		 * 【为什么要把 running 算进去】两代宿主的 `updatedAt` 含义不一样：
		 *   · 0.1.5 跟着日志走，一轮答完它就动，树自然跟着刷；
		 *   · 0.2 只在**用户发一条消息**时推进（`api-session/activity`，宿主注释原话：
		 *     "from one user-authored durable message"）。回答结束、标题生成、压缩完成
		 *     一概不动它 —— 于是桌面版上一轮答完了，树要等到你发下一句才补画
		 *     （用户 报的"树画出来有明显延迟"）。
		 * 0.2 把"在跑 / 跑完未读"放在另一张状态表里（tree.js 的 withStatus 已经并回列表项），
		 * 所以把每条会话的 `running` / `completed` 也算进指纹：一轮开始、一轮结束各刷一次。
		 * 0.1.5 上 `running` 本来就在列表项上，多算一遍无害。
		 * @param listState - `ctx.sessions.list` 的快照（已 withStatus）
		 * @returns 字符串；没有快照就空串
		 */
		function listStamp(listState) {
			if (!listState) return ''
			const ids = listState.ids || []
			const byId = listState.byId || {}
			const rows = ids.map((id) => {
				const item = byId[id] || {}
				return `${item.updatedAt}${item.running === true ? 'r' : ''}${item.completed === true ? 'c' : ''}`
			})
			return `${ids.length}:${listState.current}:${rows.join(',')}`
		}

		/**
		 * 列表里有几条会话正在跑。**纯函数**。
		 * @param listState - 会话列表快照
		 * @returns 条数
		 */
		function runningCount(listState) {
			if (!listState) return 0
			const byId = listState.byId || {}
			let count = 0
			for (const id of listState.ids || []) if ((byId[id] || {}).running === true) count += 1
			return count
		}

		/**
		 * 有会话刚跑完时，隔多久再补拉一次。**纯函数**。
		 *
		 * 跑完那一刻的顺序是：宿主先把状态表翻成"不在跑"（列表指纹变了，useOutlines 立刻重拉），
		 * 日志的 turn/end 可能还在往盘上落。host 半的大纲按文件 revision 缓存，这次重拉读到的
		 * 还是旧 revision 就还是旧大纲 —— 最后一轮的"答完了"标记、生成的标题要等下一次机会。
		 * 所以跑的条数**减少**时再补一拉。只看减少：开始跑那一下日志已经写了 turn/start，不用等。
		 * @param before - 上一帧在跑的条数
		 * @param after - 这一帧在跑的条数
		 * @returns 毫秒；0 = 不用补
		 */
		function settleDelay(before, after) {
			return Number.isFinite(before) && Number.isFinite(after) && after < before ? Z.settleMs : 0
		}

		/**
		 * 给一份大纲盖上"它是哪个目录的"。**纯函数**，不改传入的对象。
		 *
		 * 【为什么要盖】`useOutlines` 在拉取期间保留旧数据（图不闪空），而旧数据可能是**上一个目录**的。
		 * Rail 以前拿它当当前目录的数据用：当前会话在里面找不到 → 以为是"刚开的分支还没进大纲" →
		 * 拿上一棵树顶着 —— 于是切到另一组对话之后，旧目录的树一直挂着，直到新数据回来；
		 * 拉取慢或者出错，就一直是旧的。盖上目录之后 Rail 能分清"没数据"和"数据是别人的"。
		 * @param body - `/outlines` 的响应体（或拉失败时拼出来的那份）
		 * @param cwd - 这次是替哪个目录拉的
		 * @returns 带 `cwd` 字段的新对象；body 不是对象就原样返回
		 */
		function tagOutlines(body, cwd) {
			if (body === null || typeof body !== 'object') return body
			return Object.assign({}, body, { cwd })
		}

		/**
		 * 这次答复里有没有"撤回记录没读到"的会话。
		 * @param outlines - /outlines 的响应体
		 * @returns 是否还欠着
		 */
		function isRewindPending(outlines) {
			return ((outlines && outlines.sessions) || []).some((item) => item.rewindPending === true)
		}

		/**
		 * 隔多久回来再拉一次。
		 *
		 * 抽出来是为了能测：藏在 useEffect 里的话，改成"从不重拉"一条断言都不会响，
		 * 而症状（撤回完那一轮的形状一直不更正）要人肉点半天才看得出来。
		 * @param outlines - /outlines 的响应体
		 * @returns 毫秒；0 = 不用再拉
		 */
		function rewindRetryDelay(outlines) {
			return isRewindPending(outlines) ? Z.rewindMs : 0
		}

		// ===== 收藏那一下的动画 =====
		//
		// 为什么非得用 `@keyframes` 而不是 transition：收藏会把这个点**整个换一种形状**
		//（圆 → 五角星），而 transition 只能在同一个属性的两个值之间过渡，换形状那一下
		// 是个瞬变，补不出任何动画。所以用一次性的关键帧：形状瞬间换掉，星星自己转出来。
		//
		// ⚠️ 动画期间 `transform` 归关键帧管，inline 那个 `scale(1.4)`（悬停）和
		//    `rotate(45deg)`（菱形）会被压住 340ms。只影响**刚被点的那一个点**，
		//    播完立刻交还，比为了这 0.34 秒把 transform 拆成 CSS 变量划算。

		/** 动画播多久（毫秒）。Rail 用它决定什么时候把动画标记摘掉。 */
		const STAR_ANIM_MS = 340

		/** 关键帧的名字。收藏和取消各一条 —— 取消那下要"缩回去"，不是把收藏倒放。 */
		const STAR_ANIM = { on: 'dsh-session-forest-star-on', off: 'dsh-session-forest-star-off' }

		/**
		 * 把那两条关键帧塞进页面。整页只需要一份，Rail 挂载时调一次。
		 * @returns 卸载函数
		 */
		function installStarAnimation() {
			try {
				if (document.querySelector('style[data-dsh-session-forest="star-anim"]') !== null) return () => {}
				const tag = document.createElement('style')
				tag.dataset.dshTree = 'star-anim'
				tag.textContent =
					`@keyframes ${STAR_ANIM.on}{` +
					'0%{transform:scale(.3) rotate(-150deg);opacity:.15}' +
					'55%{transform:scale(1.5) rotate(10deg);opacity:1}' +
					'100%{transform:scale(1) rotate(0)}}' +
					`@keyframes ${STAR_ANIM.off}{` +
					'0%{transform:scale(1.45) rotate(0);opacity:.9}' +
					'45%{transform:scale(.75) rotate(-18deg);opacity:.5}' +
					'100%{transform:scale(1) rotate(0);opacity:1}}' +
					// 未读读过之后的"要变了"：鼓一下 + 一圈同色的涟漪散开（box-shadow 不写颜色就是 currentColor，
					// 跟用户配的未读色走）。菱形要保住 45° 的旋转；多边形 / 字 / 图片没有方框，只鼓不散圈。
					`@keyframes ${READ_ANIM.ring}{` +
					'0%{transform:scale(1);box-shadow:0 0 0 0 currentColor}' +
					'35%{transform:scale(1.3)}' +
					'100%{transform:scale(1);box-shadow:0 0 0 9px transparent}}' +
					`@keyframes ${READ_ANIM.spin}{` +
					'0%{transform:scale(1) rotate(45deg);box-shadow:0 0 0 0 currentColor}' +
					'35%{transform:scale(1.3) rotate(45deg)}' +
					'100%{transform:scale(1) rotate(45deg);box-shadow:0 0 0 9px transparent}}' +
					`@keyframes ${READ_ANIM.flat}{` +
					'0%{transform:scale(1)}' +
					'35%{transform:scale(1.3)}' +
					'100%{transform:scale(1)}}'
				document.head.appendChild(tag)
				return () => tag.remove()
			} catch {
				return () => {}
			}
		}

		/**
		 * 这一帧某个点该挂什么 `animation`。
		 *
		 * 抽成纯函数是为了能测：藏在渲染里的话，改成"永远 none"一条断言都不会响，
		 * 而症状（点了收藏，星星直接蹦出来没有动画）只有人眼盯着才看得出来。
		 * @param flash - `{key, on}`，刚被点的那个点；没有就是 null
		 * @param key - 当前这个点的 key
		 * @returns CSS 的 `animation` 值
		 */
		function starAnimation(flash, key) {
			if (flash === null || flash === undefined || flash.key !== key) return 'none'
			return `${flash.on ? STAR_ANIM.on : STAR_ANIM.off} ${STAR_ANIM_MS}ms cubic-bezier(.34,1.4,.64,1)`
		}

		// ===== 未读节点读过之后：先不动、再提示、再变普通 =====
		//
		// 宿主一打开那条会话就清掉 completed，节点按理当场变回普通 —— 但那样用户根本
		// 意识不到"我刚才看的就是那个新节点"（用户 提的）。所以分三段：
		//   hold  先原样绿着（READ_HOLD_MS）：让人看清"哦，我在看的就是它"；
		//   fade  鼓一下、散一圈涟漪（READ_FADE_MS）："这个点要变普通了哦"；
		//   melt  换成普通配色，但颜色用 transition 化过去（READ_MELT_MS），不是硬切；
		//   done  彻底和别的普通节点一样，记录也删掉。
		// 时刻由 Rail 自己记（谁从 unread 变成了 normal、什么时候），不落盘 —— 刷新页面就没了，
		// 而刷新之后本来也没什么"刚读过"可言。

		/** 读过之后先原样绿着多久。 */
		const READ_HOLD_MS = 1200

		/** "要变了"的提示动画播多久。 */
		const READ_FADE_MS = 800

		/** 换成普通配色之后颜色化过去要多久。 */
		const READ_MELT_MS = 400

		/** 三套关键帧：圆/方/菱形 → 鼓一下 + 散圈；菱形另配一套保住 45°；多边形/字/图片只鼓不散圈。 */
		const READ_ANIM = { ring: 'dsh-session-forest-read', spin: 'dsh-session-forest-read-spin', flat: 'dsh-session-forest-read-flat' }

		/**
		 * 读过之后走到哪一段了。**纯函数**。
		 * @param since - 变成"读过"的时刻（ms）
		 * @param now - 现在
		 * @returns 'hold' | 'fade' | 'melt' | 'done'
		 */
		function readPhase(since, now) {
			const gone = now - since
			if (!Number.isFinite(gone) || gone < 0) return 'done'
			if (gone < READ_HOLD_MS) return 'hold'
			if (gone < READ_HOLD_MS + READ_FADE_MS) return 'fade'
			if (gone < READ_HOLD_MS + READ_FADE_MS + READ_MELT_MS) return 'melt'
			return 'done'
		}

		/**
		 * 这一段该挂什么 `animation`。只有 fade 那一段有动画。
		 * @param phase - `readPhase` 的结果
		 * @param flat - 这个形状没有方框（多边形 / 字 / 图片），散圈会散成方的，所以只鼓不散
		 * @param spin - 这个形状是转了 45° 画的（菱形），关键帧里要保住
		 * @returns CSS 的 `animation` 值
		 */
		function readAnimation(phase, flat, spin) {
			if (phase !== 'fade') return 'none'
			const name = flat ? READ_ANIM.flat : spin ? READ_ANIM.spin : READ_ANIM.ring
			return `${name} ${READ_FADE_MS}ms cubic-bezier(.34,1.3,.64,1)`
		}

		/**
		 * 离下一次该重画还有多久：所有"读过"记录里最近的那个段落边界。**纯函数**，顺手把 done 的删掉。
		 * @param readAt - key → 变成"读过"的时刻
		 * @param now - 现在
		 * @returns 毫秒；没有待播的就 undefined
		 */
		function nextReadBoundary(readAt, now) {
			let soonest
			for (const [key, since] of readAt) {
				const gone = now - since
				if (!Number.isFinite(gone) || gone >= READ_HOLD_MS + READ_FADE_MS + READ_MELT_MS) {
					readAt.delete(key)
					continue
				}
				for (const edge of [READ_HOLD_MS, READ_HOLD_MS + READ_FADE_MS, READ_HOLD_MS + READ_FADE_MS + READ_MELT_MS]) {
					if (edge > gone) {
						const wait = edge - gone
						if (soonest === undefined || wait < soonest) soonest = wait
						break
					}
				}
			}
			return soonest
		}

		// ===== sidebar.js ==============================================

		/**
		 * 把左侧会话列表按会话森林折起来：一棵树一行，箭头一点摊开分支。
		 *
		 * 【为什么是往宿主 DOM 上贴记号】宿主的会话列表整块是 `sidebar.workspaces` 这一个
		 * slot（kind: single，ui-workspace 已经占了），**单行没有 slot，行上也没有
		 * `data-session-*`**。要么整块重画（搜索、拖拽排序、重命名、归档、工作区菜单……
		 * 全得自己再写一遍），要么在宿主画好的行上动手脚。选后者，而且**只动三样**：
		 *   · 容器改成 flex 列 + 每行一个 CSS `order` —— 分支行挪到树头后面，**DOM 一个字节不动**
		 *     （挪 DOM 会让 React 下次 insertBefore 找不到参照物直接抛错）；
		 *   · 行上贴 `data-dsht-*` 属性（React 只管它自己设过的属性，不会清掉）；
		 *   · 树头行里塞一颗 `<button>` 当箭头（插在第一个位置，React 增删它自己的孩子
		 *     用的是"插到某个已知兄弟前面"，多一个外人不碍事 —— dsh-claude 的撤回按钮同款路子）。
		 *
		 * 【行是哪条会话】从 React fiber 往上找到 SessionNodeItem 的 props（`node.id`）。
		 * 这是唯一一处碰 React 内部结构的地方，宿主改了就**认不出来、整个不折**（fail open），
		 * 不会画错。
		 *
		 * 【什么时候重贴】宿主每次重画侧栏（切会话、来消息、改名）都可能把行换掉，
		 * 所以挂一个 MutationObserver，一帧最多贴一次；贴完 `takeRecords()` 把自己造成的
		 * 变动吞掉，免得自己触发自己。
		 *
		 * 算座位的纯函数在 fold.js，这里只管贴。
		 */

		/** 容器上的记号：`group`（工作区分组视图，行间距 2px）/ `flat`（"放在一个列表里"视图）。 */
		const FOLD_ATTR = 'data-dsht-fold'

		/** 箭头按钮的类名。 */
		const FOLD_BUTTON = 'dsht-fold'

		/** 行上会贴的全部属性。清记号时按这张表扫，别漏。 */
		const ROW_ATTRS = [
			'data-dsht-role', // head / branch
			'data-dsht-open', // 树头：1 摊开 / 0 收起
			'data-dsht-count', // 树头：底下几条分支（收起时画成数字角标）
			'data-dsht-slot', // 树头：这一行有没有宿主那个 16px 的状态槽（没有的话箭头要自己腾地方）
			'data-dsht-dot', // 树头：状态槽里有没有东西（有的话整行右移，箭头和槽里的点并排都露着）
			'data-dsht-holds', // 树头：收起着、而当前会话就在里面
			'data-dsht-busy', // 树头：收起着、而里面有分支在跑（running）或刚跑完（completed）
			'data-dsht-hidden', // 分支：收起时藏掉（贴在座位上，见 unitOf；行上也顺手清）
			'data-dsht-last', // 分支：最后一条（连线画成 └ 而不是 ├）
		]

		/** 只有树头才有的那几项，分支行上要清掉。 */
		const HEAD_ATTRS = ROW_ATTRS.filter((name) => !['data-dsht-role', 'data-dsht-hidden', 'data-dsht-last'].includes(name))

		/**
		 * 一行在容器里占的那个"座位"元素。
		 *
		 * ⚠️ 宿主的会话行**不是**容器的直接孩子：每一行都被 HoverCard 包在一个
		 *    `<span style="display:block">` 里（悬停预览卡的锚点），工作区标题行也一样。
		 *    座位号（CSS `order`）和"藏起来"必须落在这个包装上 —— 落在行上的话，行藏了
		 *    包装还在，留一条 2px 的空缝；`order` 落在行上更是没用，它根本不是 flex 的孩子。
		 *    第一版就是这么栽的：每行的 parentElement 各不相同，于是"同一个容器里的两行"永远找不到。
		 *
		 * 判法不认 HoverCard 的类名：从行往上爬，爬到父元素是 `[role="tree"]`、或者父元素底下
		 * 有两个以上带 treeitem 的孩子为止 —— 那个父元素就是容器，爬到的就是座位。
		 * 宿主哪天不套那层 span 了，座位就是行本身，照样对。
		 * @param row - `[role="treeitem"]` 那个元素
		 * @returns 座位元素（可能就是行本身）
		 */
		function unitOf(row) {
			let unit = row
			for (let hop = 0; hop < 6; hop += 1) {
				const parent = unit.parentElement
				if (parent === null || parent === undefined) return unit
				if (parent.getAttribute('role') === 'tree') return unit
				let seats = 0
				for (const child of parent.children) {
					if (child.getAttribute('role') === 'treeitem' || child.querySelector('[role="treeitem"]') !== null) seats += 1
					if (seats >= 2) return unit
				}
				unit = parent
			}
			return unit
		}

		/**
		 * 座位里的那一行。
		 * @param unit - 座位元素
		 * @returns 行；这个座位不是会话行（工作区标题、"还有 n 条"按钮）就 null
		 */
		function rowIn(unit) {
			return unit.getAttribute('role') === 'treeitem' ? unit : unit.querySelector('[role="treeitem"]')
		}

		/** 分叉图标（三个点、一条弯线），当 CSS mask 用 —— 颜色由 background 给，跟主题走。 */
		const FORK_ICON = `url("data:image/svg+xml,${encodeURIComponent(
			"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='4' cy='3' r='2'/><circle cx='4' cy='13' r='2'/><circle cx='12' cy='5' r='2'/><path d='M4 5v6M12 7c0 3-8 2-8 4' fill='none' stroke='#000' stroke-width='1.6'/></svg>",
		)}")`

		/** 折角箭头。收起时朝右，摊开转 90°。 */
		const CHEVRON = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M4.5 2.5 8 6 4.5 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

		/**
		 * 样式表。颜色全是宿主的 `--dsw-alias-*` 变量，换主题跟着变。
		 *
		 * 几处要解释的：
		 *   · 容器 `>*{flex:none;margin-top:0}`：宿主分组视图靠 `>*+*{margin-top:2px}` 隔行，
		 *     换成 `order` 之后"前一个兄弟"是 DOM 顺序而不是视觉顺序，改用 `gap` 才对得齐；
		 *   · 树头的数字角标是 `::after`，靠 `order` 挤到时间之前：宿主那几个 span 都是 order 0，
		 *     把最后两个（时间、"…"菜单）推到 1，角标（0，源码顺序在最后）就落在标题之后；
		 *   · 分支行的 ├ / └ 用 `::before` / `::after` 画。宿主拖拽时的落点线也用这两个伪元素，
		 *     但它的选择器更具体（`.sessionRow.dropBefore:before`），拖的时候它赢，不冲突；
		 *   · 树头没有状态槽（"一个列表"视图里没在跑的行）就补 padding 给箭头腾地方；
		 *     槽里有东西（在跑的点、桌面版的 leading 插槽）也补，箭头和它并排，**不藏箭头**。
		 *     以前是箭头平时藏着、悬停才盖到点上，桌面版每行槽里都有东西，箭头就永远看不见（用户 提的）。
		 */
		const STYLE =
			`[${FOLD_ATTR}]{display:flex;flex-direction:column}` +
			`[${FOLD_ATTR}="group"]{gap:2px}` +
			`[${FOLD_ATTR}]>*{flex:none;margin-top:0!important}` +
			'[data-dsht-role]{position:relative}' +
			'[data-dsht-role="head"]:not([data-dsht-slot="1"]),[data-dsht-role="head"][data-dsht-dot="1"]{padding-left:26px}' +
			'[data-dsht-role="branch"]{padding-left:26px}' +
			'[data-dsht-role="branch"]::before{content:"";position:absolute;left:15px;top:-2px;bottom:0;width:1px;background:var(--dsw-alias-border-l4);pointer-events:none}' +
			'[data-dsht-role="branch"][data-dsht-last="1"]::before{bottom:50%}' +
			'[data-dsht-role="branch"]::after{content:"";position:absolute;left:15px;top:50%;width:7px;height:1px;background:var(--dsw-alias-border-l4);pointer-events:none}' +
			'[data-dsht-hidden="1"]{display:none!important}' +
			// 树头右边写"这棵树几条对话"：分叉图标 + 数字，灰的、没底色。带底色的数字角标看着像
			// "几条新消息"（用户 提的）；分叉图标说的是"几条分支"，误会不了。
			// 宿主那几个 span 先全推到 -1，再把最后两个（时间、"…"菜单）推到 1，
			// 图标（::before）和数字（::after）就落在标题和时间之间。
			'[data-dsht-role="head"]>span{order:-1}' +
			'[data-dsht-role="head"]>span:nth-last-of-type(-n+2){order:1}' +
			`[data-dsht-role="head"][data-dsht-open="0"]::before{content:"";order:0;flex:none;width:12px;height:12px;margin-left:6px;background:var(--dsw-alias-label-tertiary);-webkit-mask:${FORK_ICON} center/contain no-repeat;mask:${FORK_ICON} center/contain no-repeat}` +
			'[data-dsht-role="head"][data-dsht-open="0"]::after{content:attr(data-dsht-count);order:0;flex:none;margin:0 6px 0 3px;font-size:11px;line-height:18px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}' +
			// 折着的树里有分支在跑（蓝）/ 跑完了你还没看（绿）：箭头右上角一个小点。
			// 点在箭头上，说的就是"里面"—— 和树头自己的状态（宿主画在状态槽里）分得开。
			`.${FOLD_BUTTON}::after{content:"";position:absolute;right:0;top:0;width:6px;height:6px;border-radius:50%;background:transparent}` +
			`[data-dsht-busy="running"]>.${FOLD_BUTTON}::after{background:var(--dsw-alias-state-business-primary)}` +
			`[data-dsht-busy="completed"]>.${FOLD_BUTTON}::after{background:var(--dsw-alias-state-success-primary,#3fb950)}` +
			'[data-dsht-role="head"][data-dsht-holds="1"]:not(:hover){background:color-mix(in srgb,var(--dsw-alias-interactive-bg-hover) 55%,transparent)}' +
			`.${FOLD_BUTTON}{position:absolute;left:6px;top:50%;width:20px;height:20px;margin-top:-10px;padding:0;border:0;border-radius:6px;background:none;color:var(--dsw-alias-label-tertiary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;z-index:1}` +
			`.${FOLD_BUTTON}:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}` +
			`.${FOLD_BUTTON} svg{display:block;transition:transform .15s ease}` +
			`[data-dsht-open="1"]>.${FOLD_BUTTON} svg{transform:rotate(90deg)}`

		/**
		 * 把样式表塞进页面。整页只要一份。
		 * @returns 卸载函数
		 */
		function installSidebarStyle() {
			try {
				if (document.querySelector('style[data-dsh-tree="sidebar-fold"]') !== null) return () => {}
				const tag = document.createElement('style')
				tag.dataset.dshTree = 'sidebar-fold'
				tag.textContent = STYLE
				document.head.appendChild(tag)
				return () => tag.remove()
			} catch {
				return () => {}
			}
		}

		/** 行 → 会话 id 的缓存。同一个 DOM 元素一辈子对应同一条会话（宿主按 id 当 key）。 */
		const idCache = new WeakMap()

		/**
		 * 这一行是哪条会话。
		 *
		 * 从元素上的 `__reactFiber$…` 往上爬，找到 props 里带 `node.id` 和 `currentId` 的那个
		 * （SessionNodeItem）。搜索结果行的 props 是 `result`，工作区标题行是 `group`，都认不出来 ——
		 * 正好，那两种行本来就不该折。
		 * @param el - `[role="treeitem"]` 那个元素
		 * @returns 会话 id；认不出来就 undefined
		 */
		function sessionIdOf(el) {
			if (idCache.has(el)) return idCache.get(el)
			let found
			try {
				const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$'))
				let fiber = key === undefined ? undefined : el[key]
				for (let hop = 0; fiber && hop < 16; hop += 1, fiber = fiber.return) {
					const props = fiber.memoizedProps
					if (props && props.node && typeof props.node.id === 'string' && 'currentId' in props) {
						found = props.node.id
						break
					}
				}
			} catch {
				found = undefined
			}
			idCache.set(el, found)
			return found
		}

		/**
		 * 设 / 删一个属性，值没变就不碰（少制造无谓的 DOM 变动）。
		 * @param el - 元素
		 * @param name - 属性名
		 * @param value - 新值；null / undefined = 删掉
		 */
		function put(el, name, value) {
			if (value === null || value === undefined) {
				if (el.hasAttribute(name)) el.removeAttribute(name)
			} else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
		}

		/** 摘掉一行上的全部记号（不含座位号，那个在座位上）。 */
		function unmarkRow(el) {
			for (const name of ROW_ATTRS) put(el, name, null)
			const button = el.querySelector(`:scope > .${FOLD_BUTTON}`)
			if (button !== null) button.remove()
		}

		/** 摘掉一个座位（座位号、藏起来）和它里面那一行的记号。 */
		function unmarkUnit(unit) {
			put(unit, 'data-dsht-hidden', null)
			if (unit.style && unit.style.order !== '') unit.style.order = ''
			const row = rowIn(unit)
			if (row !== null) unmarkRow(row)
		}

		/** 摘掉一个容器和它所有座位上的记号。 */
		function unmarkContainer(el) {
			put(el, FOLD_ATTR, null)
			for (const child of el.children) unmarkUnit(child)
		}

		/** 把页面上所有记号全摘掉。停用 / 关掉设置时用。 */
		function clearFold() {
			if (typeof document === 'undefined') return
			for (const el of document.querySelectorAll(`[${FOLD_ATTR}]`)) unmarkContainer(el)
			for (const el of document.querySelectorAll('[data-dsht-hidden]')) unmarkUnit(el)
			for (const el of document.querySelectorAll('[data-dsht-role]')) unmarkRow(el)
			for (const el of document.querySelectorAll(`.${FOLD_BUTTON}`)) el.remove()
		}

		/**
		 * 给树头行装上箭头（已经有就只更新状态）。
		 *
		 * 点击要 `stopPropagation`：行本身的 onClick 是打开会话，React 17+ 把监听挂在根上，
		 * 原生事件在这儿拦住它就收不到。
		 * @param row - 树头那一行
		 * @param tree - 树的编号
		 * @param count - 底下几条分支
		 * @param open - 现在是摊开的吗
		 * @param onToggle - 点了之后叫谁
		 */
		function ensureButton(row, tree, count, open, onToggle) {
			let button = row.querySelector(`:scope > .${FOLD_BUTTON}`)
			if (button === null) {
				button = document.createElement('button')
				button.type = 'button'
				button.className = FOLD_BUTTON
				button.innerHTML = CHEVRON
				button.addEventListener('click', (event) => {
					event.preventDefault()
					event.stopPropagation()
					const fire = button.__dshtToggle
					if (typeof fire === 'function') fire(button.dataset.tree)
				})
				row.insertBefore(button, row.firstChild)
			}
			button.__dshtToggle = onToggle
			button.dataset.tree = tree
			const label = `${open ? '收起' : '展开'}这棵树（${count} 条对话）`
			put(button, 'aria-label', label)
			put(button, 'title', label)
			put(button, 'aria-expanded', open ? 'true' : 'false')
		}

		/**
		 * 收起的树里有没有在跑 / 刚跑完的分支。分支行藏着，这个状态得挪到树头上来。
		 * @param branches - 分支的会话 id
		 * @param byId - 会话列表快照的 byId
		 * @returns 'running' / 'completed' / null
		 */
		function busyOf(branches, byId) {
			let done = false
			for (const id of branches) {
				const item = byId[id]
				if (item === undefined) continue
				if (item.running === true) return 'running'
				if (item.completed === true) done = true
			}
			return done ? 'completed' : null
		}

		/** 最近一次贴完的账：几个容器、几行、认出几行、折了几棵。`__dshTree()` 里看。 */
		let lastFold = { containers: 0, rows: 0, known: 0, folded: 0 }

		/**
		 * 最近一次贴完的账，一句人话。自诊断用："一棵都没折"时先看认没认出会话 id。
		 * @returns 描述
		 */
		function foldReport() {
			const { containers, rows, known, folded } = lastFold
			return `容器 ${containers} 个，会话行 ${rows} 行，认出 ${known} 行，折了 ${folded} 棵`
		}

		/**
		 * 贴一遍。幂等：同样的输入贴两次，DOM 不再变。
		 * @param heads - `foldHeads` 的结果
		 * @param open - 摊开着的树（Set）
		 * @param byId - 会话列表快照的 byId
		 * @param current - 当前会话 id
		 * @param onToggle - 箭头点了叫谁
		 * @param trees - 树编号 → 全部成员的会话 id（按会话列表算，含被宿主收起的）；缺就按画出来的行算
		 * @param wantMore - 刚被用户摊开的树（Set）；成员被宿主收着的话替他按一下「还有 n 条」，按完划掉
		 * @returns 折了几棵树（自诊断 / 测试用）
		 */
		function applyFold(heads, open, byId, current, onToggle, trees, wantMore) {
			if (typeof document === 'undefined') return 0
			const parents = []
			for (const row of document.querySelectorAll('[role="treeitem"]')) {
				const parent = unitOf(row).parentElement
				if (parent !== null && parent !== undefined && !parents.includes(parent)) parents.push(parent)
			}
			const kept = new Set()
			let folded = 0
			const tally = { containers: parents.length, rows: 0, known: 0, folded: 0 }
			for (const parent of parents) {
				const children = Array.from(parent.children)
				const rows = children.map(rowIn)
				const ids = rows.map((el) => (el === null ? undefined : sessionIdOf(el)))
				tally.rows += rows.filter((el) => el !== null).length
				tally.known += ids.filter((id) => id !== undefined).length
				const plan = foldRows(ids, heads)
				if (!plan.some((row) => row.role === 'head')) {
					unmarkContainer(parent)
					continue
				}
				kept.add(parent)
				put(parent, FOLD_ATTR, parent.getAttribute('role') === 'tree' ? 'flat' : 'group')
				const branchesOf = new Map()
				for (const row of plan) {
					if (row.role !== 'branch') continue
					const list = branchesOf.get(row.tree) || []
					list.push(row.id)
					branchesOf.set(row.tree, list)
				}
				for (const row of plan) {
					const unit = children[row.index]
					const order = String(row.order)
					if (unit.style && unit.style.order !== order) unit.style.order = order
					const el = rows[row.index]
					if (el === null) {
						put(unit, 'data-dsht-hidden', null)
						continue
					}
					if (row.role === 'head') {
						const isOpen = open.has(row.tree)
						// 这棵树的全部成员按**会话列表**算，不按侧栏画出来的行算：宿主每个工作区只画
						// 最近 5 条、其余收进「还有 n 条」，被收进去的分支也要算进"几条"、也要算进"里面有没有在跑"
						const members = trees !== undefined && trees.get(row.tree) !== undefined ? trees.get(row.tree) : (branchesOf.get(row.tree) || []).concat([row.id])
						const others = members.filter((id) => id !== row.id)
						const slot = el.querySelector(':scope > span[class*="_slot"]')
						put(el, 'data-dsht-role', 'head')
						put(el, 'data-dsht-open', isOpen ? '1' : '0')
						put(el, 'data-dsht-count', String(members.length))
						put(el, 'data-dsht-slot', slot === null ? null : '1')
						put(el, 'data-dsht-dot', slot !== null && slot.childElementCount > 0 ? '1' : null)
						put(el, 'data-dsht-holds', !isOpen && others.includes(current) ? '1' : null)
						put(el, 'data-dsht-busy', isOpen ? null : busyOf(others, byId))
						put(el, 'data-dsht-last', null)
						put(unit, 'data-dsht-hidden', null)
						ensureButton(el, row.tree, members.length, isOpen, onToggle)
						// 刚摊开、而有成员被宿主收在「还有 n 条」里：替用户把宿主那个按钮按一下，
						// 否则摊开了也只露出画出来的那几条。只按一次（wantMore 里划掉），之后收不收随宿主。
						if (isOpen && wantMore !== undefined && wantMore.has(row.tree)) {
							wantMore.delete(row.tree)
							if (members.length > row.count + 1) {
								const more = parent.querySelector('button[class*="_sessionOverflowButton"][aria-expanded="false"]')
								if (more !== null && typeof more.click === 'function') more.click()
							}
						}
						folded += 1
					} else if (row.role === 'branch') {
						const isOpen = open.has(row.tree)
						const branches = branchesOf.get(row.tree) || []
						put(el, 'data-dsht-role', 'branch')
						put(el, 'data-dsht-last', branches[branches.length - 1] === row.id ? '1' : null)
						for (const name of HEAD_ATTRS) put(el, name, null)
						// 藏在座位上而不是行上：行藏了包装还在，会留一条 2px 的空缝
						put(unit, 'data-dsht-hidden', isOpen ? null : '1')
						const button = el.querySelector(`:scope > .${FOLD_BUTTON}`)
						if (button !== null) button.remove()
					} else {
						// 没折的行也要占座（order 已经设了），别的记号全清
						put(unit, 'data-dsht-hidden', null)
						unmarkRow(el)
					}
				}
			}
			for (const el of document.querySelectorAll(`[${FOLD_ATTR}]`)) if (!kept.has(el)) unmarkContainer(el)
			tally.folded = folded
			lastFold = tally
			return folded
		}

		/**
		 * 挂在 Rail 上的钩子：算好该折成什么样，盯着侧栏贴上去。
		 *
		 * Rail 是常驻组件（shell.overlay），所以侧栏折叠也跟着常驻 —— 不在会话界面时
		 * 左边的列表照样在，照样要折。
		 *
		 * **切会话不自动摊开**（用户 的原话：不然和直接全列着没什么区别）。当前会话折在
		 * 某棵树里时，树头带一层底色（`data-dsht-holds`）提示"你在里面"，想看就点箭头。
		 * @param listState - 会话列表快照（`ctx.sessions.list`）
		 * @param shape - Rail 手里的 `shape.json`（改树形的回显也在里面）；没有就自己拉
		 * @param enabled - 设置里开着吗
		 * @param archived - 归档集（`ctx.workspaces` 快照的 archivedSessionIds）：归档的不算树的成员
		 * @param selected - 宿主主视图选择给出的当前会话（0.3 的 `uiWorkspace.selection`）
		 * @param selectionKnown - 调用方已经拿到 selection（即便它是空的也不许退回列表推断）
		 */
		function useSidebarFold(listState, shape, enabled, archived, selected, selectionKnown) {
			const [own, setOwn] = react.useState(undefined)
			const [open, setOpen] = react.useState(readOpenTrees)
			const live = shape || own
			// 还没开任何会话时 Rail 手里没有 outlines，也就没有 shape —— 自己拉一次全局那份
			const missing = enabled && shape === undefined && own === undefined
			react.useEffect(() => {
				if (!missing) return undefined
				let alive = true
				getJson('/shape')
					.then((body) => {
						if (alive) setOwn(body && typeof body === 'object' ? body : {})
					})
					.catch((error) => {
						warn('拉树形失败，侧栏先只按血缘折', error)
						if (alive) setOwn({})
					})
				return () => {
					alive = false
				}
			}, [missing])

			const archivedKey = (archived || []).join(',')
			const sessions = react.useMemo(() => {
				const gone = new Set(archived || [])
				return listState ? (listState.ids || []).map((id) => listState.byId[id]).filter((item) => item !== undefined && !gone.has(item.id)) : []
			}, [listState, archivedKey]) // archived 按内容比（archivedKey），不按引用 —— 宿主每帧给的是新数组
			const heads = react.useMemo(() => foldHeads(sessions, live || {}), [sessions, live])
			// 树编号 → 全部成员（按会话列表算，含被宿主收进「还有 n 条」的那些）
			const trees = react.useMemo(() => {
				const out = new Map()
				for (const item of sessions) {
					const tree = heads.get(item.id) || item.id
					const list = out.get(tree) || []
					list.push(item.id)
					out.set(tree, list)
				}
				return out
			}, [sessions, heads])
			const current = selectionKnown === true ? selected : currentFromSelection(undefined, listState) // 两代宿主的"当前会话"都认（tree.js）
			const byId = (listState && listState.byId) || {}

			// 用户刚摊开的树：成员被宿主收着的话，applyFold 替他按一下「还有 n 条」（按完划掉）
			const wantMore = react.useRef(new Set())
			const toggle = react.useCallback((tree) => {
				setOpen((now) => {
					const opening = !now.includes(tree)
					if (opening) wantMore.current.add(tree)
					const next = nextOpen(now, tree, opening)
					writeOpenTrees(next)
					return next
				})
			}, [])

			react.useEffect(() => {
				if (!enabled) {
					clearFold()
					return undefined
				}
				const off = installSidebarStyle()
				return () => {
					off()
					clearFold()
				}
			}, [enabled])

			react.useEffect(() => {
				if (!enabled || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined
				const openSet = new Set(open)
				let frame = 0
				let observer
				const repaint = () => {
					frame = 0
					try {
						applyFold(heads, openSet, byId, current, toggle, trees, wantMore.current)
					} catch (error) {
						warn('侧栏折叠没贴上', error)
					}
					// 自己贴的那些变动别再触发自己
					if (observer !== undefined) observer.takeRecords()
				}
				observer = new MutationObserver(() => {
					if (frame === 0) frame = requestAnimationFrame(repaint)
				})
				observer.observe(document.body, { childList: true, subtree: true })
				repaint()
				return () => {
					if (frame !== 0) cancelAnimationFrame(frame)
					observer.disconnect()
				}
			}, [enabled, heads, trees, open, byId, current, toggle])
		}

		// ===== settings-model.js =======================================

		/**
		 * 设置项总表 + 设置 store。
		 *
		 * **加一项设置只动三个地方**：host 的 SETTINGS_SCHEMA、这里的 FIELDS、以及（外观类的）SHAPE_ROWS / INK_ROWS。
		 * 标量项还要在 `SETTING_SECTIONS` 里归组；卡片和 store 都按表渲染，不用改渲染代码。
		 */

		/** 占位带子的档位：0..600px，每档 20。 */
		const BANDS = Array.from({ length: (BAND.max - BAND.min) / BAND.step + 1 }, (_, i) => BAND.min + i * BAND.step)

		/**
		 * 占位宽度一档的人话。
		 * @param step - 像素
		 */
		function bandText(step) {
			return step === 0 ? '不占位' : `${step}px`
		}

		/** 行高读数。 */
		function rowText(step) {
			return `${step}px`
		}

		/** 显示行数读数。 */
		function rowsText(step) {
			return step === ROWS.off ? '不限制' : `${step} 行`
		}

		/** 固定行高的档位：8..48，每档 4。 */
		const ROW_STEPS = [...new Set([...Array.from({ length: (ROW.max - ROW.min) / 2 + 1 }, (_, i) => ROW.min + i * 2), ROW.fallback])].sort((left, right) => left - right)

		/** 显示行数的档位：6..80，最后一格是"不限制"。 */
		const ROW_COUNTS = Array.from({ length: ROWS.max - ROWS.min + 1 }, (_, i) => ROWS.min + i).concat([ROWS.off])

		/** 分叉年龄窗口的档位：0（全部）..200。 */

		/** 最大展开分支数的档位：0（不限）..10。 */
		const BRANCH_COLUMNS = Array.from({ length: 11 }, (_, i) => i)

		/** 滚轮步长档位：1..20。 */
		const WHEEL_STEPS = Array.from({ length: WHEEL.max - WHEEL.min + 1 }, (_, i) => WHEEL.min + i)

		/** 提示触发延时档位：50..1000ms，每档 50；默认 250 在档位里。 */
		const TIP_DELAY_STEPS = Array.from({ length: (TIP.delayMax - TIP.delayMin) / 50 + 1 }, (_, i) => TIP.delayMin + i * 50)

		/** 提示底色不透明度档位：20..100%，每档 10，另留默认 66%。 */
		const TIP_OPACITY_STEPS = [...new Set([66, ...Array.from({ length: 9 }, (_, i) => 20 + i * 10)])].sort((a, b) => a - b)

		/** 圆点直径的档位：6..20px，每档 1。 */
		const DOT_STEPS = Array.from({ length: DOT.max - DOT.min + 1 }, (_, i) => DOT.min + i)

		/** 列间距的档位：2..40px，每档 2；默认值 6 已经在档位里。 */
		const LANE_STEPS = [...new Set([...Array.from({ length: (LANE.max - LANE.min) / 2 + 1 }, (_, i) => LANE.min + i * 2), LANE.fallback])].sort((a, b) => a - b)

		/** 图标字号的档位：8..32px。 */
		const ICON_STEPS = [8, 10, 12, 13, 14, 16, 18, 20, 24, 28, 32]

		/**
		 * 可以单独覆盖图标字号的状态。顺序就是设置卡里的顺序。
		 * `0` = 跟随全局 `iconSize`；没有这个状态时也跟随全局。
		 */
		const ICON_OVERRIDES = [
			{ key: 'normal', field: 'plainIconSize', label: '普通轮', shape: 'plainShape' },
			{ key: 'l2', field: 'l2IconSize', label: 'L2 摘要', shape: 'l2Shape' },
			{ key: 'l1', field: 'l1IconSize', label: 'L1 操作', shape: 'l1Shape' },
			{ key: 'compact', field: 'nativeIconSize', label: '原生压缩', shape: 'nativeShape' },
			{ key: 'empty', field: 'emptyIconSize', label: '空节点', shape: 'emptyShape' },
			{ key: 'treeRoot', field: 'treeRootIconSize', label: '根节点', shape: 'treeRootShape' },
			{ key: 'favorite', field: 'favoriteIconSize', label: '收藏', shape: 'favoriteShape' },
		]

		/** 圆点直径：缺省 / 脏值都回到 11px。 */
		function dotPxOf(values) {
			const raw = values === undefined || values === null ? undefined : values.dotSize
			return Math.max(DOT.min, Math.min(DOT.max, Number.isFinite(raw) ? raw : DOT.fallback))
		}

		/** 列间距：缺省 / 脏值都回到 6px。实际列距 = 列间距 + 最宽形状的宽度。 */
		function laneSpacingOf(values) {
			const raw = values === undefined || values === null ? undefined : values.laneSpacing
			return Math.max(LANE.min, Math.min(LANE.max, Number.isFinite(raw) ? raw : LANE.fallback))
		}

		/**
		 * 实际列距：列间距 + 最宽形状的宽度。
		 * 和 `rowPitchOf` 对称；不传 `widest` 时按节点直径算（全是圆点的树）。
		 * @param values - 设置里存的值
		 * @param widest - 这棵树上画得最宽的形状占多少像素
		 * @returns 相邻两列圆心的距离（像素）
		 */
		function lanePitchOf(values, widest) {
			const wide = Number.isFinite(widest) && widest > 0 ? widest : dotPxOf(values)
			return laneSpacingOf(values) + wide
		}

		/**
		 * 单个 Unicode / emoji 图标的绝对字号（像素）。0 / 脏值都回落到全局 13px。
		 * 只影响图标本身，不影响多字标签和几何形状。
		 * @param values - 设置里存的值
		 * @param state - 节点状态；给了就查这个状态的覆盖项
		 * @returns 8..32 的像素值
		 */
		function iconSizeOf(values, state) {
			const raw = values === undefined || values === null ? undefined : values.iconSize
			const base = Math.max(ICON.min, Math.min(ICON.max, Number.isFinite(raw) ? raw : ICON.fallback))
			if (state === undefined || state === null) return base
			const one = ICON_OVERRIDES.find((row) => row.key === state)
			if (one === undefined) return base
			const override = values[one.field]
			return Number.isFinite(override) && override > 0 ? Math.max(ICON.min, Math.min(ICON.max, override)) : base
		}

		/** 图标字号读数：0 不是"0px"，是"跟随全局"。 */
		function iconSizeText(step) {
			return step === 0 ? '跟随全局' : `${step}px`
		}

		/** 固定行高：缺省 / 脏值都回到 24px。 */
		function rowSpacingOf(values) {
			const raw = values === undefined || values === null ? undefined : values.rowSpacing
			return Math.max(ROW.min, Math.min(ROW.max, Number.isFinite(raw) ? raw : ROW.fallback))
		}

		/** 实际行高：行间距 + 节点直径。 */
		function rowPitchOf(values) {
			return rowSpacingOf(values) + dotPxOf(values)
		}

		/** 提示触发延时：缺省 / 脏值都回到 250ms，夹在 50..1000。 */
		function tipDelayOf(values) {
			const raw = values === undefined || values === null ? undefined : values.tipDelay
			return Math.max(TIP.delayMin, Math.min(TIP.delayMax, Number.isFinite(raw) ? Math.trunc(raw) : TIP.delayFallback))
		}

		/** 提示底色不透明度：缺省 / 脏值都回到 66%，夹在 20..100。 */
		function tipOpacityOf(values) {
			const raw = values === undefined || values === null ? undefined : values.tipOpacity
			return Math.max(TIP.opacityMin, Math.min(TIP.opacityMax, Number.isFinite(raw) ? Math.trunc(raw) : TIP.opacityFallback))
		}

		/** 提示底色：不透明度由设置决定，仍走主题变量。 */
		function tipBackgroundOf(values) {
			return `color-mix(in srgb, var(--dsw-alias-bg-layer-2) ${tipOpacityOf(values)}%, transparent)`
		}

		/**
		 * 字号解析：显式档位优先，0 / 缺省 / 脏值一律落到「对话正文小一号」。
		 * 提示和列表两个设置项算法相同，只是读的字段不同，所以合成一个。
		 * @param values - 设置值对象
		 * @param field - `'tipFontSize'` 或 `'listFontSize'`
		 * @param chatPx - 对话正文字号（像素）；量不到时调用方传 undefined
		 * @returns 整数像素字号，最小 10
		 */
		function fontSizeOf(values, field, chatPx) {
			const raw = values === undefined || values === null ? undefined : values[field]
			if (Number.isFinite(raw) && raw >= TIP_FONT.min && raw <= TIP_FONT.max) return Math.round(raw)
			// 自动：正文量不到（宿主改版 / 测试环境）时按 13px 算，落到 12px。
			const body = Number.isFinite(chatPx) ? chatPx : 13
			return Math.max(TIP_FONT.min, Math.round(body) - 1)
		}

		/** 编号提示 / 动作提示的字号（像素）。 */
		function tipFontOf(values, chatPx) {
			return fontSizeOf(values, 'tipFontSize', chatPx)
		}

		/** 折叠列表 / 森林面板的字号（像素）。 */
		function listFontOf(values, chatPx) {
			return fontSizeOf(values, 'listFontSize', chatPx)
		}

		/** 字号档位读数：0 = 自动，其余显示像素。 */
		function tipFontText(step) {
			return step === TIP_FONT.auto ? '自动' : `${step}px`
		}

		/** 窗口行数：缺省 / 脏值都回到 18 行；0 = 不限制。 */
		function visibleRows(values) {
			const raw = values === undefined || values === null ? undefined : values.visibleDepth
			const value = Number.isFinite(raw) ? Math.trunc(raw) : ROWS.fallback
			return value <= 0 ? 0 : Math.min(ROWS.max, value)
		}

		const isHex = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)

		/**
		 * 把人手敲的色值归一成 `#rrggbb`，敲不成样子就 `undefined`。
		 *
		 * 比 `isHex` 宽的地方只有三处，全是"人会那么打"：前面的 `#` 可有可无、
		 * 大小写不论、两头允许有空格（从别处复制过来几乎必带）。
		 * 位数**不放宽** —— 三位缩写（#fd3）不收：收了就得替用户猜 `#ffdd33`，
		 * 而他可能是打到一半。宁可不动，也不要自作主张填一个他没打的颜色。
		 *
		 * @param text - 输入框里的原文
		 * @returns `#rrggbb`（小写），认不得就 undefined
		 */
		const hexOf = (text) => {
			const raw = String(text === undefined || text === null ? '' : text).trim().replace(/^#/, '')
			return /^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw.toLowerCase()}` : undefined
		}

		const isShape = (value) => typeof value === 'string' && shapeSpec(value).value === value

		/**
		 * 收藏图标认的值比节点形状多一个 `'star'`。
		 *
		 * ⚠️ 别图省事用 `isShape`：`shapeSpec('star')` 认不得五角星（它**故意**不在 SHAPES 里，
		 *    免得五角星出现在所有形状选择器里，"哪个是收藏"当场失效），会退回圆 ——
		 *    于是"收藏默认形状"存成 star 之后读出来不合法，设置里改了跟没改一样。
		 */
		const isFavShape = (value) => typeof value === 'string' && favShape(value).value === value

		/** 默认收藏图标：图片 > Unicode > CSS 形状。空 / 认不得就退回五角星。 */
		function favoriteStyleOf(values) {
			const raw = values === undefined || values === null ? {} : values
			const image = raw.favoriteImage
			if (isImageValue(image) && image !== '') return image
			const char = raw.favoriteChar
			if (isCharValue(char)) return CUSTOM + char
			const shape = raw.favoriteShape
			if (typeof shape === 'string') {
				if (shape.startsWith(CUSTOM) && isCharValue(shape.slice(CUSTOM.length))) return shape
				if (shape.startsWith(PICTURE) && isImageValue(shape)) return shape
				if (isFavShape(shape)) return shape
			}
			return 'star'
		}

		/**
		 * 每种节点类型给 5 个符合语境的收藏 CSS 候选。
		 *
		 * 只列 CSS 形状；Unicode / 图片候选在卡片里另算（最多 5 个 Unicode，图片有才列）。
		 * “favorite” 是已经收藏的节点，候选围绕收藏联想（星、闪光）。
		 */
		const FAVORITE_CSS_BY_TYPE = {
			normal: ['circle', 'rounded', 'square', 'diamond', 'sparkle'],
			l2: ['rounded', 'hexagon', 'diamond', 'sparkle', 'bowtie'],
			l1: ['square', 'cross', 'bowtie', 'triangle', 'triangle-down'],
			compact: ['triangle', 'triangle-down', 'chevron', 'diamond', 'hexagon'],
			empty: ['circle', 'rounded', 'square', 'diamond', 'hexagon'],
			treeRoot: ['hexagon', 'pentagon', 'diamond', 'triangle', 'sparkle'],
			favorite: ['star', 'sparkle', 'diamond', 'circle', 'hexagon'],
		}

		/** 某类节点的 5 个 CSS 收藏候选；认不得的类型退回普通轮。 */
		function favoriteCssCandidates(type) {
			return (FAVORITE_CSS_BY_TYPE[type] || FAVORITE_CSS_BY_TYPE.normal).slice(0, 5)
		}

		/** 一个值是不是"底座"的 CSS 形状：排除旧的 `char:` / `img:` 覆盖值。 */
		const isBaseShape = (row, value) => {
		if (typeof value !== 'string' || value.startsWith(CUSTOM) || value.startsWith(PICTURE)) return false
		return row.key === 'favorite' ? value === 'star' || isShape(value) : isShape(value)
		}

		const isCharValue = (value) => typeof value === 'string' && value.trim() !== '' && [...value].length <= GLYPH_STORE_MAX

		const isImageValue = (value) => typeof value === 'string' && (value === '' || /^img:[0-9a-f]{32}$/.test(value))

		/** 话题边界默认显示；只有用户明确关掉才不画。 */
		const topicBoundaryOn = (values) => (values || {}).showTopicBoundary !== false

		/**
		 * 省略段 / 分支标识的字号。它们不是真实轮次，没有状态覆盖，跟全局图标字号走。
		 *
		 * 以前写死 10/11/12px —— 用户把图标字号调到 8 之后，数字仍比节点大一截。
		 * 数值比图标字号再大一档（沿用设置里的字号档位）：同高时数字笔画少，看着会比节点小。
		 * 20px 是上限：合成标识的横向地盘只有 20–26px，再大就会压到隔壁列。
		 * @param values - 设置值
		 * @returns 8..20 的像素值
		 */
		function summaryFontOf(values) {
			const raw = iconSizeOf(values)
			const base = Math.max(8, Math.min(20, Number.isFinite(raw) ? raw : 13))
			return ICON_STEPS.find((step) => step > base && step <= 20) || base
		}

		/**
		 * 分支标识的数字：超过 9 条写大写 `N`。横线由 rail.js 单独画，不再拼进文字。
		 * 省略段的 `n` 是小写，两者用大小写区分"轮次"和"分支"。
		 * @param count - 被折掉的分支条数
		 * @returns 例如 `1`、`9`、`N`
		 */
		function branchMarkText(count) {
			const n = Number.isFinite(count) ? Math.trunc(count) : 0
			return n > 9 ? 'N' : String(n)
		}

		/**
		 * 一行形状的三个层：底座 CSS 形状、Unicode 覆盖、图片覆盖，以及最终生效值。
		 *
		 * 优先级固定 `图片 > Unicode > CSS`。旧版本把 `char:` / `img:` 直接存在
		 * shape 字段里，这里把它们当作对应层的覆盖读出来，**不静默丢掉**；用户清空覆盖
		 * 之后回到 shape 字段里的 CSS 形状。
		 *
		 * @param row - SHAPE_ROWS / SPECIAL_SHAPE_ROWS 的一行
		 * @param values - 设置值
		 * @param user - 哪些字段被用户亲手改过
		 * @param draft - 本地回显（UI 用）；有键就算改过
		 * @returns `{shape, char, image, effective}`
		 */
		function shapeLayersOf(row, values, user, draft) {
			const own = (source, field) => source !== null && typeof source === 'object' && Object.prototype.hasOwnProperty.call(source, field)
			const read = (field) => (own(draft, field) ? draft[field] : (values || {})[field])
			const touched = (field) => own(draft, field) || (user || {})[field] === true
			const defaults = paletteOf()
			const rawShape = read(row.shape)
			const base = touched(row.shape) && isBaseShape(row, rawShape) ? rawShape : defaults[row.shape]
			const legacy = typeof rawShape === 'string' && (rawShape.startsWith(CUSTOM) || rawShape.startsWith(PICTURE)) ? rawShape : ''
			const charTouched = touched(row.char)
			const imageTouched = touched(row.image)
			const rawChar = read(row.char)
			const rawImage = read(row.image)
			const legacyChar = legacy.startsWith(CUSTOM) ? legacy.slice(CUSTOM.length) : ''
			const legacyImage = legacy.startsWith(PICTURE) ? legacy : ''
			const char = charTouched ? (isCharValue(rawChar) ? rawChar : '') : legacyChar
			const image = imageTouched ? (isImageValue(rawImage) ? rawImage : '') : legacyImage
			let effective = image !== '' ? image : char !== '' ? CUSTOM + char : base
			if (legacy !== '' && !charTouched && !imageTouched) effective = legacy
			return { shape: base, char, image, effective }
		}

		/**
		 * 压缩 / 摘要状态：**只由形状区分**。一行一档，设置卡上每行只有一个形状选择器。
		 */
		const SHAPE_ROWS = [
			{ key: 'normal', label: '普通轮', shape: 'plainShape', char: 'plainChar', image: 'plainImage', hint: '没有被压缩或摘要的轮。' },
			{ key: 'l2', label: 'L2 轮摘要', shape: 'l2Shape', char: 'l2Char', image: 'l2Image', hint: 'CA-slim 把整轮替换成轮摘要；只换形状，不换颜色。' },
			{ key: 'l1', label: 'L1 操作摘要', shape: 'l1Shape', char: 'l1Char', image: 'l1Image', hint: 'CA-slim 只折叠一轮里的操作块；默认用方形折两角。' },
			{ key: 'compact', label: '原生压缩', shape: 'nativeShape', char: 'nativeChar', image: 'nativeImage', hint: '宿主 /compact 压缩掉的那一轮。' },
		]

		/** 不是压缩状态，但同样有形状的两个特殊节点。 */
		const SPECIAL_SHAPE_ROWS = [
			{ key: 'empty', label: '空节点', shape: 'emptyShape', char: 'emptyChar', image: 'emptyImage', hint: '空节点占位。' },
			{ key: 'treeRoot', label: '根节点', shape: 'treeRootShape', char: 'treeRootChar', image: 'treeRootImage', hint: '一棵树的起点；和空节点分开配置。' },
			{ key: 'favorite', label: '默认收藏图标', shape: 'favoriteShape', char: 'favoriteChar', image: 'favoriteImage', extra: ['star'], hint: '点 ☆ 时使用的图标；CSS / Unicode / 图片三层，图片优先。' },
		]

		/**
		 * 已阅状态：**只由颜色 + 线型区分**。形状仍由它自己的压缩 / 摘要状态决定。
		 *
		 * 当前路径不是"已阅 / 未阅"的第三档，它只是位置；空节点也不是阅读状态，
		 * 但这两个都得能单独配色，所以留在这里，排成一行让用户自己决定。
		 */
		const INK_ROWS = [
			{ key: 'normal', label: '普通节点', color: 'normalColor', line: 'normalLine', hint: '不在当前路径上、也不是未读的轮。' },
			{ key: 'current', label: '当前路径', color: 'currentColor', line: 'currentLine', hint: '当前分支上的节点与连线；颜色和线型仍由这一行决定。' },
			{ key: 'compact', label: '压缩节点', color: 'compactColor', line: 'compactLine', hint: '原生 /compact 压缩掉的那一轮。' },
			{ key: 'unread', label: '未读节点', color: 'unreadColor', line: 'unreadLine', hint: '别的分支跑完了、你还没去看的那一轮。' },
			{ key: 'empty', label: '空节点', color: 'emptyColor', line: 'emptyLine', hint: '根节点的"新对话"占位节点。' },
			{ key: 'favorite', label: '收藏', color: 'favoriteColor', line: 'favoriteLine', hint: '收藏节点的默认颜色与描边线型。' },
		]



		/**
		 * 设置项总表。卡片按表渲染、store 按表取值 —— 加一项只改这张表和 host 的 schema。
		 * `kind` 决定用哪种控件；`accept` 决定什么样的值算数（host 那边存的是任意 JSON）。
		 */
		const FIELDS = [
			// 固定行高和窗口行数是两个独立的纵向参数：行高管密度，行数管一次看多远。
			{ field: 'rowSpacing', kind: 'range', label: '行间距', steps: ROW_STEPS, text: rowText, fallback: ROW.fallback,
				accept: (value) => Number.isFinite(value) && value >= ROW.min && value <= ROW.max,
				hint: '相邻节点之间的距离；实际行高 = 行间距 + 节点直径。' },
			{ field: 'visibleDepth', kind: 'range', label: '显示行数', steps: ROW_COUNTS, text: rowsText, fallback: ROWS.fallback,
				accept: (value) => Number.isFinite(value) && value >= 0 && value <= ROWS.max,
				hint: '窗口最多显示几行；屏幕放不下时在窗口内用滚轮移动，0 = 不限制。' },
			{ field: 'maxBranchColumns', kind: 'range', label: '最多展开列数', steps: BRANCH_COLUMNS, text: (step) => (step === 0 ? '不限制' : `${step} 列`), fallback: BRANCH.colsFallback,
				accept: (value) => Number.isFinite(value) && value >= BRANCH.colsMin && value <= BRANCH.colsMax,
				hint: '按真实列数收口；超预算的自动展开分支折成连接线标识，手动展开的允许超出；0 = 不限制。' },
			{ field: 'dotSize', kind: 'range', label: '节点直径', steps: DOT_STEPS, text: rowText, fallback: DOT.fallback,
				accept: (value) => Number.isFinite(value) && value >= DOT.min && value <= DOT.max,
				hint: '普通圆点的像素直径；压缩 / 收藏形状按比例画。' },
			{ field: 'laneSpacing', kind: 'range', label: '列间距', steps: LANE_STEPS, text: rowText, fallback: LANE.fallback,
				accept: (value) => Number.isFinite(value) && value >= LANE.min && value <= LANE.max,
				hint: '相邻列的图形之间留多少；实际列距 = 列间距 + 最宽形状的宽度。' },
			{ field: 'iconSize', kind: 'range', label: '图标字号', steps: ICON_STEPS, text: rowText, fallback: ICON.fallback,
				accept: (value) => Number.isFinite(value) && value >= ICON.min && value <= ICON.max,
				hint: '单个 Unicode / emoji 图标的绝对字号；多字标签和几何形状不受影响。' },
			// 覆盖项不排在上面：它们只在对应状态的形状是单字符图标时才有意义，设置卡里单独一组。
			...ICON_OVERRIDES.map((one) => ({
				field: one.field, kind: 'range', group: 'iconSize', label: `${one.label}图标字号`,
				steps: [0, ...ICON_STEPS], text: iconSizeText, fallback: 0,
				accept: (value) => value === 0 || (Number.isFinite(value) && value >= ICON.min && value <= ICON.max), hint: '',
			})),
			// 聊天区右侧给树垫出来的带子。拖树左边那条分隔线也能改，存的是任意像素，滑杆只给整档。
			{ field: 'wheelStep', kind: 'range', label: '滚轮步长', steps: WHEEL_STEPS, text: (step) => `${step} 行`, fallback: WHEEL.fallback,
				accept: (value) => Number.isFinite(value) && value >= WHEEL.min && value <= WHEEL.max,
				hint: '导轨有溢出时，滚轮一次移动的行数。' },
			{ field: 'railBand', kind: 'range', label: '会话森林占位宽度', steps: BANDS, text: bandText, fallback: BAND.fallback, accept: Number.isFinite,
				hint: '在聊天区右侧给树留一条带子，正文栏在剩下的宽度里居中。也可以直接拖树左边那条分隔线。0 = 不留，树只用正文旁边本来的空当。' },
			{ field: 'tipDelay', kind: 'range', label: '提示触发延时', steps: TIP_DELAY_STEPS, text: (step) => `${step}ms`, fallback: TIP.delayFallback,
				accept: (value) => Number.isFinite(value) && value >= TIP.delayMin && value <= TIP.delayMax,
				hint: '鼠标在节点或 n 上停多久才弹出详情卡 / 折叠列表；调大更不容易误触。' },
			{ field: 'tipFontSize', kind: 'range', label: '提示字号', steps: TIP_FONT_STEPS, text: tipFontText, fallback: TIP_FONT.auto,
				accept: (value) => Number.isFinite(value) && (value === TIP_FONT.auto || (value >= TIP_FONT.min && value <= TIP_FONT.max)),
				hint: '编号提示与动作提示的字号；自动 = 比对话正文小一号。' },
			{ field: 'listFontSize', kind: 'range', label: '列表字号', steps: TIP_FONT_STEPS, text: tipFontText, fallback: TIP_FONT.auto,
				accept: (value) => Number.isFinite(value) && (value === TIP_FONT.auto || (value >= TIP_FONT.min && value <= TIP_FONT.max)),
				hint: '折叠列表与森林面板的字号；自动 = 比对话正文小一号。' },
			{ field: 'tipOpacity', kind: 'range', label: '提示不透明度', steps: TIP_OPACITY_STEPS, text: (step) => `${step}%`, fallback: TIP.opacityFallback,
				accept: (value) => Number.isFinite(value) && value >= TIP.opacityMin && value <= TIP.opacityMax,
				hint: '详情卡和 n 列表的底色不透明度；越低越透明，下面的树看得越清楚。' },
			// 左侧会话列表按会话森林折叠（sidebar.js）。开关项，默认开。
			{ field: 'sidebarFold', kind: 'switch', label: '侧栏按对话折叠', fallback: true, accept: (value) => typeof value === 'boolean',
				hint: '左侧会话列表里，一棵树只占一行，分支收在树头底下，点箭头摊开。关掉就回到宿主原样，每条分支各占一行。' },
			{ field: 'pinCurrentPath', kind: 'switch', label: '当前路径固定在右列', fallback: true, accept: (value) => typeof value === 'boolean',
				hint: '开启时从根到本树最后一次提问固定占最右列；关闭后按焦点链 / 同会话延续选主干，点侧枝时右缘会跟着变。' },
			{ field: 'showTopicBoundary', kind: 'switch', label: '显示话题边界', fallback: true, accept: (value) => typeof value === 'boolean',
				hint: '画话题切换处的折痕和断边；关掉后整棵树按一条连续对话链画。' },
			{ field: 'autoRootIcon', kind: 'switch', label: '自动采用主对话首字', fallback: true, accept: (value) => typeof value === 'boolean',
				hint: '没有单独设置图标的树，自动用主对话标题的第一个字当根节点图标；单树手填的图标、全局根节点的 Unicode / 图片优先。' },
			// 自动标签几个字（T15）：2 = 两字关键词（默认），1 = 首字（0.1.6 的老观感）。
			{ field: 'rootLabelSize', kind: 'range', label: '两行字框字号', fallback: 10, steps: [8, 10, 12],
				text: (step) => step + 'px',
				accept: (value) => value === 8 || value === 10 || value === 12,
				hint: '只管根节点两行字框（动词 + 名词）的字号：默认 10px（T20 起再降一档；12px 仍偏大）。单字 / emoji 根图标的字号在「特殊形状 → 根节点」的图标尺寸里，两者互不顶替。' },
			{ field: 'autoRootIconChars', kind: 'range', label: '根节点自动图标字数', fallback: 4, steps: [1, 2, 4],
				text: (step) => (step === 4 ? '4 个字（两行）' : step + ' 个字'),
				accept: (value) => value === 1 || value === 2 || value === 4,
				hint: '自动图标取主对话标题里的「动词 + 名词」：4 个字分两行（默认），1 / 2 个字退回单行老观感。' },
			// 摘要文字的来源：默认 prompt（用户提问首句）；hdl 是 CA-slim 的 turn_hdl；
			// 其它字符串是第三方插件用 sessionForestSummaries 注册的 provider id。
			{ field: 'summarySource', kind: 'text', label: '轮摘要来源', fallback: SUMMARY_SOURCE_DEFAULT,
				accept: (value) => typeof value === 'string' && value.trim() !== '',
				placeholder: 'prompt / hdl / provider id',
				hint: 'prompt = 用户提问首句（默认）；hdl = CA 轮要旨；其它值 = 摘要插件注册的 provider id。' },
			// 点树根时重生成森林摘要和原生标题。空 = 沿用宿主给这条会话命名时的模型；
			// 也可以指定本地模型（provider/model）。候选项来自 host 的 /models。
			{ field: 'branchSummaryModel', kind: 'model', label: '分支摘要模型', fallback: '',
				accept: (value) => typeof value === 'string',
				placeholder: '留空 = 会话命名模型；例如 ollama/qwen2.5',
				hint: '点根节点时，为有变动的分支重生成会话名。留空 = 沿用会话命名模型；也可以填本地模型的 provider/model。' },
			// 旧字段只占 schema 位置，不参与 UI；避免旧 profile 让宿主因未知字段拒绝加载。
			{ field: 'rowHeight', kind: 'legacy', fallback: 13, accept: (value) => Number.isFinite(value), hint: '' },
			{ field: 'laneWidth', kind: 'legacy', fallback: 17, accept: (value) => Number.isFinite(value), hint: '' },
			{ field: 'favoriteDefault', kind: 'legacy', fallback: 'star', accept: (value) => typeof value === 'string', hint: '' },
			{ field: 'favoriteTintOnly', kind: 'switch', label: '收藏只改颜色', fallback: false, accept: (value) => typeof value === 'boolean', hint: '沿用节点原形状，只套收藏色；关掉才用收藏标记形状。' },
			{ field: 'favoriteStyles', kind: 'legacy', fallback: {}, accept: (value) => value !== null && typeof value === 'object', hint: '' },
			// 形状：每行三层，CSS 基准 + Unicode 覆盖 + 图片覆盖。形状选择器只写 CSS 那一层；
			// char / image 字段留着给设置卡和 themeFrom 读，不混进 range / switch 的通用循环。
			...SHAPE_ROWS.flatMap((row) => [
				{ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: isShape, hint: '' },
				{ field: row.char, kind: 'char', label: `${row.label}字符`, fallback: '', accept: (value) => value === '' || isCharValue(value), hint: '' },
				{ field: row.image, kind: 'image', label: `${row.label}图片`, fallback: '', accept: isImageValue, hint: '' },
			]),
			// 空节点 / 收藏不是压缩状态，但形状仍要能挑；它们单独一组，不混进压缩状态。
			...SPECIAL_SHAPE_ROWS.flatMap((row) => [
				{ field: row.shape, kind: 'shape', label: `${row.label}形状`, fallback: THEME[row.shape], accept: row.key === 'favorite' ? isFavShape : isShape, hint: '' },
				{ field: row.char, kind: 'char', label: `${row.label}字符`, fallback: '', accept: (value) => value === '' || isCharValue(value), hint: '' },
				{ field: row.image, kind: 'image', label: `${row.label}图片`, fallback: '', accept: isImageValue, hint: '' },
			]),
			// 颜色 + 线型：原插件那几行原样保留，只回答"这是哪一种节点 / 已阅状态"。
			...INK_ROWS.flatMap((row) => [
				{ field: row.color, kind: 'color', label: `${row.label}颜色`, fallback: THEME[row.color], accept: isHex, hint: '' },
				{ field: row.line, kind: 'line', label: `${row.label}线型`, fallback: THEME[row.line], accept: isLine, hint: '' },
			]),
		]

		/**
		 * 设置卡的分类。顺序就是卡片里的顺序：
		 * · `fields` 里的标量项按顺序排进两列网格（`min` 是每格的最小宽度）；
		 * · `layout: 'shape' / 'special' / 'ink'` 的组由各自的整行控件画，不吃 `fields`。
		 *
		 * 分类用分割线隔开，同一组里的参数尽量并排 —— 调密度时行间距、列间距、
		 * 节点直径、图标字号就在同一屏，不用在十几行里上下找。
		 */
		const SETTING_SECTIONS = [
			{
				key: 'scale', title: '尺度与间距', min: 260,
				hint: '行 / 列间距与节点、图标尺寸放在同一组；实际行高 = 行间距 + 节点直径，实际列距 = 列间距 + 最宽形状的宽度。',
				fields: ['rowSpacing', 'laneSpacing', 'dotSize', 'iconSize'],
			},
			{
				key: 'window', title: '窗口与滚动', min: 260,
				hint: '一次显示多少行、最多展开多少列、滚轮一次走多远，以及给树留多宽的带子。',
				fields: ['visibleDepth', 'maxBranchColumns', 'wheelStep', 'railBand'],
			},
			{
				key: 'interaction', title: '提示与交互', min: 260,
				hint: '悬停提示的节奏，以及侧栏折叠、右缘固定、话题边界、根节点自动图标这几个开关（图标取几个字也在这组）。',
				fields: ['tipDelay', 'tipOpacity', 'tipFontSize', 'listFontSize', 'sidebarFold', 'pinCurrentPath', 'showTopicBoundary', 'autoRootIcon', 'autoRootIconChars', 'rootLabelSize'],
			},
			{
				key: 'summary', title: '摘要与命名', min: 280,
				hint: '树上摘要取哪一层文字，以及点根节点重命名时用哪个模型；最近工作区在下面单独重建。',
				fields: ['summarySource', 'branchSummaryModel'],
			},
			{ key: 'shape', title: '压缩与摘要形状', layout: 'shape', hint: '每行三层：CSS 形状打底，Unicode 覆盖优先级更高，图片再盖住前两者；清空覆盖就退回下一层。' },
			{ key: 'special', title: '特殊形状', layout: 'special', fields: ['favoriteTintOnly'], hint: '空节点、根节点和默认收藏图标不是压缩状态，但同样可以挑形状 / Unicode / 图片。' },
			{ key: 'ink', title: '颜色与线型', layout: 'ink', min: 280, hint: '颜色和线型画在节点形状的轮廓上；图片形状没有轮廓，线型对它不生效。' },
		]

		/**
		 * 这一帧该用哪套颜色和形状。
		 *
		 * 规矩只有一条：**没被用户亲手改过的，用出厂默认；改过的就钉死。**
		 * 用户自己挑的那个色不会被悄悄改掉 —— 不换算、不按主题调、一个像素不动。
		 * （卡片上按「重置」清掉 user 标记，那一项就退回默认。）
		 *
		 * ⚠️ 默认色**不再分明暗**（见 `paletteOf`），所以这里也不再需要知道明暗。
		 *
		 * @param values - 设置里存的值
		 * @param user - 哪些字段是用户亲手改过的（宿主快照里的 `user`）
		 * @returns 颜色、形状与线型
		 */
		function themeFrom(values, user) {
			const base = paletteOf()
			const theme = Object.assign({}, base)
			// 颜色 / 线型：一行一个值，改过的钉死，没改过的跟着明暗方案。
			for (const spec of FIELDS) {
				if (spec.kind !== 'color' && spec.kind !== 'line') continue
				const touched = (user || {})[spec.field] === true
				if (touched && spec.accept((values || {})[spec.field])) theme[spec.field] = values[spec.field]
			}
			// 形状：每行的 CSS / Unicode / 图片三层合成一个最终值。Rail 只认这个最终值，
			// 不需要知道它来自哪一层。
			for (const row of [...SHAPE_ROWS, ...SPECIAL_SHAPE_ROWS]) {
				theme[row.shape] = shapeLayersOf(row, values, user).effective
			}
			return theme
		}

		/**
		 * 半径的唯一来源。host 注册了 namespace 就跟着设置走，没有就用默认值。
		 * 快照形状和宿主的 ObservableSnapshot 一样，好直接喂给 useObservable。
		 *
		 * ⚠️ 别在 `writable === false` 时把 `set` 删掉：第一帧几乎必然是
		 *    `status:'loading'` + `writable:false`，删了就再也加不回来，滑杆永远是灰的。
		 *    可写与否交给快照逐帧说了算，别做成一次性的。
		 *
		 * 两代宿主给的是**同一个形状**的东西（`getSnapshot / subscribe / set / unset`，
		 * 快照里 `value / user / writable / status / mode`），只是拿法不同：
		 *   · 0.1.5：`settingsScope.bind({namespace})`
		 *   · 0.2（桌面版起）：`configForms.get(entryId)`，entryId 就是 SETTINGS_NS
		 * 两条 `ctx.inject` 都挂上，宿主有哪个服务哪条就跑；先到的算数。
		 * @param ctx - 浏览器根 context
		 */
		function settingsStore(ctx) {
			let scope
			const blank = () => {
				const values = {}
				const user = {}
				for (const spec of FIELDS) {
					values[spec.field] = spec.fallback
					user[spec.field] = false
				}
				return { values, user, writable: false, status: undefined, mode: undefined }
			}
			let state = blank()
			const listeners = new Set()
			const need = () => (scope === undefined ? Promise.reject(new Error('设置服务还没就绪')) : undefined)
			const store = {
				getSnapshot: () => state,
				subscribe: (fn) => {
					listeners.add(fn)
					return () => listeners.delete(fn)
				},
				set: (field, next) => need() || scope.set(field, next),
				reset: (field) => need() || scope.unset(field),
			}
			const same = (a, b) =>
				a.writable === b.writable && a.status === b.status && a.mode === b.mode &&
				FIELDS.every((spec) => a.values[spec.field] === b.values[spec.field] && a.user[spec.field] === b.user[spec.field])
			/**
			 * 接上一个宿主给的 scope，从此快照跟着它走。
			 * @param scoped - 带 effect 的 context
			 * @param found - 宿主的 scope（两代形状一样）
			 */
			const attach = (scoped, found) => {
				if (scope !== undefined || found === undefined || found === null) return
				scope = found
				const pull = () => {
					const snapshot = scope.getSnapshot() || {}
					const from = snapshot.value !== null && typeof snapshot.value === 'object' ? snapshot.value : {}
					const raw = snapshot.user !== null && typeof snapshot.user === 'object' ? snapshot.user : {}
					// 继承层（0.2 的 `base`：默认值那一层，宿主每次都现算，不会过期）。
					// 用户层里没有的字段先看它再看 `value`：重置一项之后 `value` 可能还停在重启前的旧值。
					const under = snapshot.base !== null && typeof snapshot.base === 'object' ? snapshot.base : {}
					const next = blank()
					next.writable = snapshot.writable === true
					next.status = snapshot.status
					next.mode = snapshot.mode
					for (const spec of FIELDS) {
						// ⚠️ 用户层（`user`）压在生效值（`value`）上面，不能只读 `value`。
						//    0.2 的宿主写完设置只刷新用户层：`value` 是从插件 fiber 的 config 投影的，
						//    而 volatile 改动不重挂插件、fiber 的 config 也不重算（我们的 schema 没有
						//    volatile 引用可供它原地更新），于是 `value` 要到下次重启才追上 ——
						//    用户 报的"设置里调了没反应"就是它：卡片标着"已修改"，树却纹丝不动。
						//    用户亲手写的值本来就该赢过任何一层，所以先看它；`accept` 照样把关。
						if (spec.accept(raw[spec.field])) next.values[spec.field] = raw[spec.field]
						else if (spec.accept(under[spec.field])) next.values[spec.field] = under[spec.field]
						else if (spec.accept(from[spec.field])) next.values[spec.field] = from[spec.field]
						next.user[spec.field] = spec.field in raw
					}
					if (same(next, state)) return
					state = next
					for (const fn of listeners) fn()
				}
				pull()
				// 订阅要挂在 fiber 的 effect 上 —— ctx.inject 的回调返回值不当 disposer 用
				scoped.effect(() => scope.subscribe(pull), 'dsh-session-forest: 设置订阅')
			}
			try {
				ctx.inject(['settingsScope'], (scoped) => attach(scoped, scoped.settingsScope.bind({ namespace: SETTINGS_NS })))
				ctx.inject(['configForms'], (scoped) => attach(scoped, scoped.configForms.get(SETTINGS_NS)))
			} catch (error) {
				warn('设置服务不可用，按默认值画', error)
			}
			return store
		}

		// ===== ui-detail.js ============================================

		/**
		 * 悬停详情卡，以及挂在它上面的「合并」清单。
		 *
		 * 卡片有**两档**：
		 *   · 收起（鼠标停在点上就是这档）—— 一行：信息 + ＋ + ☆，**就这两个动作**。
		 *   · 展开（在卡片上双击）—— 第一行左边多出改树形那三颗（⇤ / ⇥ / ⊕），最右多出红色的删除（✕），
		 *     底下多出名字框和收藏图标那排。
		 *
		 * ⚠️ 全部动作按钮都在**第一行**，包括只有展开才露面的那三颗。
		 *    它们本来整个收在展开档的第二行，跟名字框挤在一起 —— 那是"改结构"和"改标注"
		 *    两回事摞成一摞。现在按钮归第一行、输入归下面，两档之间只有"多不多三颗"的差别。
		 *
		 * ⚠️ 卡片里**不写操作说明**（"双击收起""单击改名""名字改过了"这类）。
		 *    双击、单击、框变蓝都是一眼就懂的事，写出来只是占地方。
		 */

		/**
		 * 草稿和现名比，算不算"改过了"。
		 *
		 * `draft === null` = 还没动过文本框。**这和"改成空串"是两回事**：
		 * 空串的意思是"把名字清掉，回到默认"，那是一次真实的修改。
		 * @param draft - 文本框里的草稿；null 表示没动过
		 * @param text - 现在显示的名字
		 * @returns 是否改过
		 */
		function isDirty(draft, text) {
			return draft !== null && draft !== undefined && draft.trim() !== String(text === undefined ? '' : text).trim()
		}

		/**
		 * 这个键盘事件是不是**中文输入法正在拼字**的那一下。
		 *
		 * ⚠️ 这就是 用户 报的"双击改名时，中文输入法打两个字卡片就自己关了"：
		 *    微软拼音选词是按**空格或回车**确认的，而那一下会先派发一个
		 *    `keydown{key:'Enter'}`（`isComposing: true`）—— 老写法看见 Enter 就
		 *    "确认改名并收起卡片"，于是你才打了两个拼音字母，卡片没了。
		 *    Esc 同理：它在输入法里是"取消候选词"，不是"放弃改名"。
		 *
		 * 两条判据都要：`isComposing` 是标准写法，但 Safari 和几个国产输入法只给
		 * composition 事件不给这个标志，所以再用 compositionstart/end 自己兜一层。
		 * @param event - react 的键盘事件
		 * @param composing - 我们自己用 composition 事件记的状态
		 * @returns 是不是拼字中途
		 */
		function isComposingKey(event, composing) {
			if (composing === true) return true
			const native = event === undefined || event === null ? undefined : event.nativeEvent
			if (native !== undefined && native !== null && native.isComposing === true) return true
			return event !== undefined && event !== null && event.isComposing === true
		}

		/**
		 * 焦点从我们的输入框上掉了，该不该抢回来。
		 *
		 * 【症状】在卡片里打字，打到一半字就跑进聊天框了；按 Ctrl+A 想全选节点描述，
		 * 结果全选的是聊天区。两个都是同一件事：**焦点被别人悄悄拿走了**。
		 * 宿主那边会在某些时刻重挂组件 / 让 Lexical 编辑器取回焦点，我们拦不住它。
		 *
		 * 拦不住就抢回来 —— 但**只抢"没有理由"的那一次**：
		 *   · 用户自己点了别处（最近 `LEAVE_MS` 毫秒内有过 pointerdown）→ 他真的想走，不抢
		 *   · 用户按了 Tab / Esc / 回车 → 他真的想走，不抢
		 *   · 焦点落在卡片里的别的东西上 → 本来就是自己人，不抢
		 *   · 以上都不是，也就是**谁都没动，焦点自己没的** → 抢回来
		 *
		 * ⚠️ 少一条"用户自己点了别处"就会变成焦点陷阱：点哪儿都跳回这个框，
		 *    连关卡片都做不到。这条是整个机制能不能上线的分界线。
		 * @param inside - 焦点现在落在卡片里面吗
		 * @param byUser - 这次失焦有用户动作能解释吗（点了别处 / 按了 Tab-Esc-回车）
		 * @param wanted - 这个框此刻还想要焦点吗（组件还在、还没提交）
		 * @returns 是否抢回来
		 */
		function shouldRefocus(inside, byUser, wanted) {
			return wanted === true && byUser !== true && inside !== true
		}

		/** 用户动作之后多久之内的失焦都算"他自己要走的"。 */
		const LEAVE_MS = 350

		/**
		 * 一串字裁到最多 `GLYPH_MAX` 个**码点**。
		 *
		 * ⚠️ 按码点数不按 `.length`：`'🙂'` 的 `.length` 是 2，按它算的话一个 emoji
		 *    就吃掉两格配额。展开成数组才是"用户眼里的几个字"。
		 *
		 * ⚠️ 这条**只能在拼字落地之后调**。中文输入法打字时框里躺的是一串拼音
		 *    （"zhongguo" 八个字符才换来两个汉字），中途裁一刀就再也打不出字了 ——
		 *    调用方必须先看 `compositionstart/end`，见 FavIconRow。
		 * @param text - 框里的字
		 * @returns 裁过的字；最多 GLYPH_MAX 个码点
		 */
		function clampGlyph(text) {
			return [...String(text === undefined || text === null ? '' : text)].slice(0, GLYPH_STORE_MAX).join('')
		}

		/**
		 * 这张卡现在该不该按住不放（不许关、不许换点）。
		 *
		 * ⚠️ 判据是「框里有光标 **或** 名字改过了」，**不能只看后者**。只看"改过了"的话，
		 *    从点进框到敲出第一个不一样的字之间是一段没上锁的真空期：鼠标稍微飘出卡片，
		 *    `onMouseLeave` 就把整张卡关了，输入框跟着卸载 —— 焦点掉回宿主那个 Lexical
		 *    编辑器，**后面敲的字全进了聊天框**（用户 报的就是这条）。
		 *    删回原样时 `dirty` 会翻回 false，可光标还在框里，那一下同理也得按住。
		 *
		 * 抽成纯函数是为了能测：藏在组件里的话，改回"只看 dirty"一条断言都不会响，
		 * 而症状要人肉边敲边把鼠标挪出去才复现得出来。
		 * @param dirty - 名字改过了还没定夺
		 * @param typing - 名字框里有光标
		 * @returns 是否按住
		 */
		function keepsCard(dirty, typing) {
			return dirty === true || typing === true
		}

		/** 详情卡最外层那个 div 身上的记号。焦点守卫靠它判断"焦点还在不在卡片里"。 */
		const CARD_MARK = 'data-dsh-session-forest-card'

		/**
		 * 「删除」那颗和确认行里那个「删除」字的颜色。宿主的 CSS 变量里没找到一个稳定的"危险色"，
		 * 所以写死 —— 这个红在深底和白底上都压得住（和 FAV_COLORS 里那个是同一个）。
		 */
		const DANGER = '#f85149'

		/** 删除按钮的 title。写明是归档、可恢复：归档是宿主的"软删"，不说清楚用户会以为是硬删。 */
		const DELETE_TITLE = '删除这条支线：归档它和底下的全部分支（可在宿主的归档列表里恢复）'

		/**
		 * 确认行上问的那句话。抽成纯函数好测：N 条会话、M 轮、有没有在跑的，三样都得对。
		 * @param plan - `deletePlan` 的结果（能删的那种）
		 * @returns 一句话
		 */
		function deleteAsk(plan) {
			const n = plan && Array.isArray(plan.sessions) ? plan.sessions.length : 0
			const turns = plan && Number.isFinite(plan.turns) ? plan.turns : 0
			return `归档这 ${n} 条会话（${turns} 轮）？${plan && plan.running === true ? '其中有正在运行的，会停掉正在跑的回答。' : ''}删掉的进宿主的归档列表，可以恢复。`
		}

		/**
		 * 六位色值输入框。取色盘旁边那个能直接打 `#FFD43B` 的小框。
		 *
		 * 为什么要它：`<input type="color">` 只给取色盘和三个十进制数字，
		 * 而人手里的颜色几乎都是从别处复制来的六位十六进制 —— 没有这个框就只能
		 * 把色值拆成 R/G/B 三个十进制自己换算一遍。
		 *
		 * 两条规矩：
		 *   · **边打边生效，但只在认得出来的时候。** 打到 `#ff` 时什么都不做，
		 *     不去猜他要的是 `#ffffff` 还是 `#ff0000`。
		 *   · **离开焦点就把草稿丢掉**，显示回真实值。否则框里会永远留着一串
		 *     没生效的半截字符，而树上是另一个颜色 —— 又一个"看到的和画的不一样"。
		 *
		 * ⚠️ 键盘事件必须逐个 stopPropagation：这个框浮在宿主的聊天界面上，
		 *    不拦住的话敲的字会漏进聊天输入框（和 NameField 同一个坑）。
		 */
		function HexField(props) {
			const [draft, setDraft] = react.useState(null)
			const real = String(props.value === undefined || props.value === null ? '' : props.value).toUpperCase()
			const shown = draft === null ? real : draft
			const good = hexOf(shown) !== undefined
			return h('input', {
				type: 'text', value: shown, spellCheck: false, maxLength: 7,
				placeholder: '#RRGGBB',
				title: '直接填六位色值，比如 #FFD43B（# 可省、大小写不论）',
				disabled: props.disabled === true,
				style: {
					width: '84px', flex: '0 0 auto', boxSizing: 'border-box',
					padding: '0 6px', height: `${props.size || 22}px`,
					background: C.input, color: good ? C.text : C.muted,
					border: `1px solid ${good && draft !== null ? C.accent : C.line}`,
					borderRadius: '6px', outline: 'none',
					font: '11.5px/1 ui-monospace,SFMono-Regular,Consolas,monospace',
					fontVariantNumeric: 'tabular-nums',
					cursor: props.disabled === true ? 'not-allowed' : 'text',
					opacity: props.disabled === true ? 0.45 : 1,
				},
				onChange: (event) => {
					const next = event.target.value
					setDraft(next)
					const ok = hexOf(next)
					if (ok !== undefined && typeof props.onPick === 'function') props.onPick(ok)
				},
				// 走开就把没打完的草稿丢掉，显示回真实值
				onBlur: () => setDraft(null),
				onClick: (event) => event.stopPropagation(),
				onDoubleClick: (event) => event.stopPropagation(),
				onKeyDown: (event) => {
					event.stopPropagation()
					if (event.key === 'Enter' || event.key === 'Escape') {
						setDraft(null)
						event.currentTarget.blur()
					}
				},
				onKeyUp: (event) => event.stopPropagation(),
				onKeyPress: (event) => event.stopPropagation(),
			})
		}

		/**
		 * 焦点守卫：把 `shouldRefocus` 那条规矩挂到一个真的输入框上。
		 *
		 * 返回一组直接摊进 `h('input', {...})` 的属性 + 一个 `leave()`（自己主动要走时先喊一声）。
		 *
		 * ⚠️ 抢回焦点必须排到**下一帧**。`blur` 事件派发的当口 `document.activeElement`
		 *    还没落定，当场 `focus()` 会被紧跟着的那一手再抢走一次，两边来回弹。
		 * @param wanted - 这个框此刻还想要焦点吗
		 * @returns `{props, leave}`
		 */
		function useFocusGuard(wanted) {
			const box = react.useRef(null)
			// 最近一次"用户自己要走"的时刻。pointerdown 记在 document 上（捕获阶段），
			// 因为点的很可能是卡片外面的东西，冒泡到不了我们这儿。
			const left = react.useRef(0)
			const alive = react.useRef(false)
			alive.current = wanted === true
			react.useEffect(() => {
				if (typeof document === 'undefined') return undefined
				const mark = () => { left.current = Date.now() }
				document.addEventListener('pointerdown', mark, true)
				document.addEventListener('wheel', mark, true)
				return () => {
					document.removeEventListener('pointerdown', mark, true)
					document.removeEventListener('wheel', mark, true)
				}
			}, [])
			const leave = react.useCallback(() => { left.current = Date.now() }, [])
			return {
				leave,
				props: {
					ref: (node) => { box.current = node },
					onBlur: () => {
						const el = box.current
						if (el === null || el === undefined) return
						const byUser = Date.now() - left.current < LEAVE_MS
						setTimeout(() => {
							if (!alive.current) return
							const now = typeof document === 'undefined' ? null : document.activeElement
							const card = typeof el.closest === 'function' ? el.closest(`[${CARD_MARK}]`) : null
							const inside = card !== null && card !== undefined && now !== null && card.contains(now)
							if (!shouldRefocus(inside, byUser, alive.current)) return
							// ⚠️ preventScroll：不加的话，抢回焦点会把聊天区滚到导轨那一行去
							if (typeof el.focus === 'function') el.focus({ preventScroll: true })
						}, 0)
					},
				},
			}
		}

		/**
		 * 展开档里那个名字框。单击即可改，**不自动聚焦** ——
		 * 双击展开卡片时就把光标抢走的话，想按 ＋ 还得先点一下别处。
		 *
		 * ⚠️ 这个框**必须把自己的聚焦状态报上去**（`onHold` / `onDrop`）。
		 *    卡片原来只在"名字改过了"时才锁住，于是从点进框到敲出第一个不一样的字之间
		 *    有一段真空期：鼠标稍微飘出卡片，`onMouseLeave` 就把整张卡关了，
		 *    输入框跟着卸载 —— 焦点掉回宿主那个 Lexical 编辑器，**后面敲的字全进了聊天框**
		 *    （用户 报的就是这条）。改成"框里有光标就锁住"，真空期整个没了。
		 */
		function NameField(props) {
			const composing = react.useRef(false)
			const canHover = useHover()
			// 只要这个框现在有光标，就一直想要焦点 —— 被谁抢走都抢回来（见 useFocusGuard）
			const [held, setHeld] = react.useState(false)
			const guard = useFocusGuard(held)
			return h('input', Object.assign({}, guard.props, {
				style: {
					width: '100%', boxSizing: 'border-box',
					background: C.input, color: C.text, border: `1px solid ${C.line}`, borderRadius: '4px',
					// 两行那么高。名字常常比框长，矮框里改字要一路盲敲；
					// 而且框越大，光标在里面时鼠标越不容易蹭出卡片。
					padding: '8px', minHeight: '48px', lineHeight: '18px',
					font: 'inherit', outline: 'none',
					// ⚠️ iOS Safari 的死规矩：聚焦一个**字号小于 16px** 的输入框，它会把整个页面
					//    放大过去。宿主的 viewport meta 不归我们管，改不了 user-scalable，
					//    所以只能把字号顶到 16px —— 这是唯一不靠 meta 的解法。
					//    放大之后页面不会自己缩回来，而导轨是 position:fixed 的，
					//    结果就是"改了个名字，树跑到屏幕外面去了"。
					//    能悬停的机器上不动它，免得桌面上这个框忽然比周围字大一圈。
					fontSize: canHover ? undefined : '16px',
				},
				value: props.value,
				placeholder: props.placeholder,
				spellCheck: false,
				// iOS 的键盘默认会把第一个字母自动大写、还会自作主张改拼写。
				// 这是**节点名**，不是句子，两样都不要。
				autoCapitalize: 'off',
				autoCorrect: 'off',
				onClick: (event) => event.stopPropagation(),
				onDoubleClick: (event) => event.stopPropagation(),
				onFocus: (event) => {
					event.currentTarget.style.borderColor = C.accent
					setHeld(true)
					if (typeof props.onHold === 'function') props.onHold()
				},
				onBlur: (event) => {
					event.currentTarget.style.borderColor = C.line
					guard.props.onBlur(event)
					if (typeof props.onDrop === 'function') props.onDrop()
				},
				onChange: (event) => props.onChange(event.target.value),
				onCompositionStart: () => { composing.current = true },
				onCompositionEnd: () => { composing.current = false },
				// ⚠️ 键盘事件到此为止，**不许冒泡出去**。宿主在上层挂着自己的快捷键
				//    （Ctrl+A 全选、回车发送这类），不拦的话在这个框里敲的每一下都会被它
				//    当成"在聊天界面上按的"—— 用户 报的"Ctrl+A 把聊天全选了"就是这条。
				onKeyDown: (event) => {
					event.stopPropagation()
					// 拼字中途的 Enter / Esc 是输入法的，不是我们的（见 isComposingKey）
					if (isComposingKey(event, composing.current)) return
					// 这三下是"我自己要走"，别让焦点守卫再把光标抢回来
					if (event.key === 'Enter' || event.key === 'Escape' || event.key === 'Tab') {
						setHeld(false)
						guard.leave()
					}
					if (event.key === 'Enter') { event.preventDefault(); props.onSave() }
					if (event.key === 'Escape') { event.preventDefault(); props.onCancel() }
				},
				onKeyUp: (event) => event.stopPropagation(),
				onKeyPress: (event) => event.stopPropagation(),
			}))
		}

		/**
		 * 收藏颜色的几个预设。第一格是空串 = 恢复默认（那个黄）。
		 *
		 * 挑的是**在深底和白底上都压得住**的六个色相，两两之间在 18px 的小圆点上也分得开；
		 * 再多就不是"一眼认出"而是"逐个辨认"了，那正是这一排最该避免的下场。
		 */
		const FAV_COLORS = ['', '#f85149', '#ffa657', '#56d364', '#58a6ff', '#bc8cff', '#ff7bb0']

		/**
		 * 色板上一格该画成什么样。
		 *
		 * 单独抽出来是为了**能测**（和 `polyProps` / `glyphBoxStyle` 同一个理由）：
		 * 第一格是「恢复默认」，它必须把**默认那个色本身**画出来。以前它是个空心虚线圈
		 * 加个 ×，于是一排七个格子里看不到默认的黄 —— 用户 报的"颜色选项里竟然没有默认
		 * 收藏的那个黄色"。藏在渲染函数里的话，改回去一条断言都不会响。
		 * @param hex - 这一格的值；空串 = 恢复默认
		 * @param defaultInk - 当前默认的收藏色
		 * @param ownColor - 这个点自己挑过的色；没挑过是 undefined
		 * @returns `{shown, picked, reset}`
		 */
		function favSwatch(hex, defaultInk, ownColor) {
			const reset = hex === ''
			return {
				// 恢复默认那格画默认色；给不出默认色时宁可画成透明，也别画一个骗人的颜色
				shown: reset ? defaultInk || 'none' : hex,
				picked: reset ? ownColor === undefined : ownColor === hex,
				reset,
			}
		}

		/** 收藏选择器里每一格多大、格与格之间留多少。全在一行里挤，所以比设置卡那排小一圈。 */
		const PICK = 24
		const GAP = 5

		/**
		 * 收藏图标能挑哪几种形状。
		 *
		 * ⚠️ **不是 `SHAPES` 全量**。挑剩下这几种的判据是"在 11px 上分得出来"：
		 *    右箭头（chevron）、五边形、六边形在这个尺寸下和圆几乎没差别，
		 *    占着格子却提供不了区分度 —— 而这一排要和颜色挤在同一行里，格子很贵。
		 *    设置卡那边**不删**：那是给节点配形状的，格子宽松，而且删掉会让已经
		 *    存了 hexagon 的设置读出来不合法。
		 */
		const FAV_DROP = RARE_SHAPES

		/** 实际列出来的那几格。`'star'` 排头 —— 它是默认，也是"恢复默认"那一格。 */
		const FAV_SHAPES = ['star', ...SHAPES.map((one) => one.value).filter((one) => !FAV_DROP.includes(one))]

		/**
		 * 收藏图标选择器。挂在展开档里，只有**收藏过的点**才露面。
		 *
		 * 【为什么收藏能换图标，而四个角色的形状只能在设置里改】
		 * 角色形状是"这一类节点长什么样"，全局一份；收藏是**按点**贴的记号 ——
		 * 一屏里收藏了七八个点，全长一个样等于没标。所以它天然是每个点自己的事，
		 * 也就只能在这个点自己的卡片里改。
		 *
		 * ⚠️ **只给形状，不给颜色**。收藏恒为那个黄，颜色一旦可配，"哪个是收藏"
		 *    这件一眼能扫出来的事就当场失效了 —— 那是收藏存在的全部理由。
		 *
		 * 形状词汇和设置卡里那排完全一样（预设 id / `char:<字>` / `img:<id>`），
		 * 所以 emoji 和自己传的图都能当收藏图标用。
		 */
		function FavIconRow(props) {
			const { value, color, onPick, onFail, onColor } = props
			const canHover = useHover()
			const [held, setHeld] = react.useState(false)
			const guard = useFocusGuard(held)
			const now = typeof value === 'string' && value.length > 0 ? value : 'star'
			// 「字」那一格自己拿着草稿。**不能直接把存起来的值当 value 用**：
			// 那样每敲一下都要走「onPick → 写 localStorage → 整条导轨重画 → 值再绕回来」，
			// 而那一圈落在中文输入法的拼字中途，拼一半的候选就被冲掉了 ——
			// 用户 报的"自定义图标里一输中文就退出"就是这条。
			const [draft, setDraft] = react.useState(null)
			const composing = react.useRef(false)
			const stored = String(now).startsWith(CUSTOM) ? String(now).slice(CUSTOM.length) : ''
			// 落地：裁到上限再存。裁的动作只发生在这里，所以拼音中途永远碰不到它。
			const land = (raw) => {
				const cut = clampGlyph(raw)
				setDraft(cut)
				onPick(cut.trim() === '' ? '' : CUSTOM + cut)
			}
			// ⚠️ 传图那一格必须是 <label>，不能是 <span>：里面藏着的 file input 靠 label
			//    的"点我等于点它"才点得动。所以这里把标签名开成参数。
			const cell = (tag, key, picked, extra, child) =>
				h(tag, Object.assign({
					key,
					style: Object.assign({
						display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
						width: PICK + 'px', height: PICK + 'px', boxSizing: 'border-box', flex: '0 0 auto',
						borderWidth: '1px', borderStyle: 'solid', borderColor: picked ? color : C.line,
						borderRadius: '5px', cursor: 'pointer', overflow: 'hidden',
					}, TAPPABLE),
				}, extra), child)

			// 形状、字、传图、颜色**全在同一个 flex 里**，挤不下就自己换行。
			// 拆成"图标一排、颜色一排"的话，光两个标题就占掉两行 —— 而卡片总共才十几行高。
			return h('div', {
				style: { display: 'flex', alignItems: 'center', gap: GAP + 'px', flexWrap: 'wrap', width: '100%', marginTop: '10px' },
			}, [
				// ⚠️ 预览一律走 `favShape` 解，不走 `shapeSpec`：`'star'` 不在 SHAPES 里，
				//    交给 shapeSpec 会退回圆 —— 那一格就成了"默认是个圆点"，正好说反。
				...FAV_SHAPES.map((want) =>
					cell('span', want, now === want, {
						title: want === 'star' ? '恢复默认（五角星）' : want,
						onClick: (event) => { event.stopPropagation(); onPick(want === 'star' ? '' : want) },
					}, preview(want, color, PICK - 6, false, favShape(want))),
				),
				// 填字：emoji 也行，于是"图标库"实际上是无限的。
				// ⚠️ 它和这一排里所有格子**一样高**。以前特意做成两行高，结果整排被它撑起来、
				//    白占一行 —— 而它最多只放 5 个字，一行绰绰有余。
				//    真正需要两行的是名字框（那儿才写长句子），不是这个。
				h('input', Object.assign({}, guard.props, {
					key: 'char', type: 'text',
					// ⚠️ 这里**不能挂 `maxLength`**。中文输入法是先把拼音打进框里再换成汉字的，
					//    "zhongguo" 八个字符才换来两个字 —— 挂上 5 的上限，拼音打到第六个字母
					//    就被截断，汉字根本拼不出来。上限改成在拼字**落地之后**裁（见 land）。
					value: draft === null ? stored : draft,
					placeholder: '字', title: '填字当图标，emoji 也行，多少个都收 —— 画不下的会截断加省略号，全文在这个框里',
					spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off',
					style: {
						width: '40px', height: PICK + 'px', boxSizing: 'border-box', flex: '0 0 auto',
						background: C.input, color: C.text, textAlign: 'center',
						borderWidth: '1px', borderStyle: 'solid',
						borderColor: String(now).startsWith(CUSTOM) ? color : C.line,
						borderRadius: '5px', outline: 'none', font: 'inherit', padding: 0,
						// 和 NameField 同一条 iOS 规矩：小于 16px 的输入框一聚焦就把整页放大
						fontSize: canHover ? '11px' : '16px',
					},
					onClick: (event) => event.stopPropagation(),
					onDoubleClick: (event) => event.stopPropagation(),
					// 和名字框同一条规矩：框里有光标就把整张卡按住，不然鼠标一飘出去卡片就关了，
					// 焦点掉回宿主的输入框，接着敲的字全进聊天框（见 keepsCard / useFocusGuard）。
					onFocus: () => {
						setHeld(true)
						if (typeof props.onHold === 'function') props.onHold()
					},
					onBlur: (event) => {
						composing.current = false
						setDraft(null) // 交还给存起来的值，省得草稿和真值各说各话
						guard.props.onBlur(event)
						if (typeof props.onDrop === 'function') props.onDrop()
					},
					// 键盘到此为止，理由和名字框那条一模一样（宿主的 Ctrl+A / 回车会抢走）
					onKeyDown: (event) => {
						event.stopPropagation()
						// ⚠️ 拼字中途的按键**一个都不许动**。微软拼音选词按的就是空格或回车，
						//    那一下会先派发一个 `keydown{key:'Enter', isComposing:true}` ——
						//    老写法看见 Enter 就 blur()，浏览器当场把这次合成掐掉、把**拼音原文**
						//    当结果落进框里。于是打完 "ceshiyixia" 还没选词，框里就成了那串英文
						//    （用户 报的）。名字框早就有这道闸，这个框当初漏了。
						if (isComposingKey(event, composing.current)) return
						if (event.key === 'Enter' || event.key === 'Escape' || event.key === 'Tab') {
							setHeld(false)
							guard.leave()
							if (typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
						}
					},
					onKeyUp: (event) => event.stopPropagation(),
					onKeyPress: (event) => event.stopPropagation(),
					onCompositionStart: () => { composing.current = true },
					// 拼字落地那一下才裁、才存。Chrome 是 compositionend 在前、Firefox 在后，
					// 两边都覆盖到：这里存一次，下面那个 onChange 看 composing 再存一次。
					onCompositionEnd: (event) => {
						composing.current = false
						land(event.target.value)
					},
					onChange: (event) => {
						const raw = event.target.value
						// 拼音还在框里躺着，长度先不管，也别写进存储
						if (composing.current) return setDraft(raw)
						land(raw)
					},
				})),
				// 传图：和设置卡里那颗同一套 —— 浏览器里先光栅化成 PNG 再交给 host（见 shrink()）
				cell('label', 'img', String(now).startsWith(PICTURE), { title: '传一张图当图标。png / jpg / webp / svg 都行，尺寸不限' }, [
					String(now).startsWith(PICTURE)
						? preview(now, color, PICK - 4, false, favShape(now))
						// ⚠️ 别再放 emoji。这里一度是 🖼，而它在 用户 这台 Windows 上渲染成豆腐块
						//    —— 图标格子里摆一个认不出的字符，比什么都不摆更糟。
						//    `+` 是"加一个"的通用写法，任何字体都有。
						: h('span', { key: 'p', style: { fontSize: `${Math.round(PICK * 0.72)}px`, lineHeight: 1, color: C.muted } }, '+'),
					h('input', {
						key: 'f', type: 'file', accept: 'image/*', style: { display: 'none' },
						onChange: (event) => {
							const file = event.target.files && event.target.files[0]
							event.target.value = '' // 同一个文件再传一次也要触发
							if (file === undefined || file === null) return
							// 传图是用户按下去的动作，失败了要说一句（摊在卡片下面那行），
							// 不能悄悄没反应 —— 和 icon-upload.js 里那条注释同一个道理。
							upload(file).then(onPick, (error) => onFail(String((error && error.message) || error)))
						},
					}),
				]),
				// ===== 颜色 =====
				// ⚠️ 这几个色点推翻了原来"收藏恒为那个黄"的硬规矩。当初的理由现在仍然成立 ——
				//    所以**默认还是黄的**，这里改的只是这一个点。真要按点分色（红=待办、
				//    绿=已验证）给得出，但一屏里七八种颜色之后，"哪个是收藏"就得靠形状认了。
				// 不写"收藏颜色"四个字，也不另起一行：圆的是颜色、方的是形状，一眼就分得开。
				...FAV_COLORS.map((hex) => {
					// ⚠️ 第一格是「恢复默认」，但它**必须把默认那个色本身画出来**。
					//    以前它是个空心虚线圈加个 ×，于是一排七个格子里**看不到默认的黄**——
					//    用户 报的"颜色选项里竟然没有默认收藏的那个黄色"就是这条。
					//    虚线边继续留着当"这格是恢复默认"的记号，颜色照画。
					const { shown, picked, reset } = favSwatch(hex, props.defaultInk || color, props.ownColor)
					return h('span', {
						key: 'c' + hex,
						title: reset ? `恢复默认颜色（${shown}）` : hex,
						style: Object.assign({
							display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
							width: PICK + 'px', height: PICK + 'px', boxSizing: 'border-box', flex: '0 0 auto',
							background: shown,
							borderWidth: '2px', borderStyle: reset ? 'dashed' : 'solid',
							// 选中的那颗描一圈亮边；没选中的用中性描边，免得每颗都在抢注意力
							borderColor: picked ? C.text : C.line,
							// ⚠️ 颜色一律画成**圆**、形状一律画成**方**。两组挤在同一行里，
							//    不靠外框区分的话，"这一格是选形状还是选颜色"得逐个试。
							borderRadius: '50%', cursor: 'pointer',
						}, TAPPABLE),
						onClick: (event) => { event.stopPropagation(); if (typeof onColor === 'function') onColor(hex) },
					})
				}),
				// 取色盘：预设不够时自己挑。`type=color` 原生就给 `#rrggbb`，正好是我们收的格式。
				h('input', {
					key: 'pick', type: 'color',
					value: typeof props.ownColor === 'string' ? props.ownColor : color,
					title: '自己挑一个颜色',
					style: {
						width: (PICK + 4) + 'px', height: PICK + 'px', boxSizing: 'border-box', flex: '0 0 auto',
						padding: 0, background: 'none', border: '1px solid ' + C.line, borderRadius: '9px', cursor: 'pointer',
					},
					onClick: (event) => event.stopPropagation(),
					onChange: (event) => { if (typeof onColor === 'function') onColor(event.target.value) },
				}),
				// 取色盘旁边再给一个能直接打六位色值的框
				h(HexField, {
					key: 'hex',
					value: typeof props.ownColor === 'string' ? props.ownColor : color,
					size: PICK,
					onPick: (value) => { if (typeof onColor === 'function') onColor(value) },
				}),
			])
		}

		/**
		 * 根节点图标的直接填字框：从 tip 上填一个 Unicode 符号或汉字，
		 * 不用先去设置卡里把它变成某个预设形状。
		 *
		 * 存的值仍然是形状值（`char:<字>`），所以和导轨、森林条、设置卡共用一套画法；
		 * 清空输入框写空串 = 恢复默认根节点形状。
		 *
		 * ⚠️ 两条和 FavIconRow 里的「字」框完全相同的规矩，别合并成一条：
		 *   1. **不能挂 maxLength**：中文输入法先把拼音打进框里，拼音长度和汉字数不是一回事，
		 *      截断拼音会让字根本打不出来。上限在拼字落地后按码点裁（见 clampGlyph）。
		 *   2. **拼字中途不许写存储**：每次 onChange 都写会触发整条导轨重画，候选会被冲掉。
		 *      所以有本地草稿 + compositionstart/end 两道闸。
		 *
		 * @param props - `{value, onPick, onHold, onDrop}`；value 是形状值
		 * @returns 输入框元素
		 */
		function TreeIconField(props) {
			const rawValue = typeof props.value === 'string' ? props.value : ''
			const stored = rawValue.startsWith(CUSTOM) ? rawValue.slice(CUSTOM.length) : ''
			const [draft, setDraft] = react.useState(null)
			const [held, setHeld] = react.useState(false)
			const composing = react.useRef(false)
			const guard = useFocusGuard(held)
			const canHover = useHover()
			// 拼字落地后才裁、才写。空串（或只剩空白）= 恢复默认。
			const land = (raw) => {
				const cut = clampGlyph(raw)
				const next = cut.trim() === '' ? '' : cut
				setDraft(next)
				if (typeof props.onPick === 'function') props.onPick(next === '' ? '' : CUSTOM + next)
			}
			const clearHint = props.auto === true
				? '清空输入框后由「自动采用主对话首字」接管'
				: '清空输入框恢复默认形状'
			return h('input', Object.assign({}, guard.props, {
				type: 'text',
				value: draft === null ? stored : draft,
				placeholder: 'Unicode / 汉字',
				title: '直接输入 Unicode 符号或汉字作为根节点图标；' + clearHint,
				'aria-label': '根节点图标',
				spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off',
				style: {
					flex: '1 1 auto', minWidth: 0, height: '24px', boxSizing: 'border-box',
					background: C.input, color: C.text, textAlign: 'center', padding: '0 4px',
					borderWidth: '1px', borderStyle: 'solid', borderColor: C.line, borderRadius: '5px',
					outline: 'none', font: 'inherit',
					// 和 NameField / FavIconRow 同一条 iOS 规矩：小于 16px 的输入框一聚焦就把整页放大
					fontSize: canHover ? '11px' : '16px',
				},
				onClick: (event) => event.stopPropagation(),
				onDoubleClick: (event) => event.stopPropagation(),
				onFocus: () => {
					setHeld(true)
					if (typeof props.onHold === 'function') props.onHold()
				},
				onBlur: (event) => {
					composing.current = false
					setDraft(null) // 交还给存起来的值，省得草稿和真值各说各话
					setHeld(false)
					guard.props.onBlur(event)
					if (typeof props.onDrop === 'function') props.onDrop()
				},
				onKeyDown: (event) => {
					event.stopPropagation()
					if (isComposingKey(event, composing.current)) return
					if (event.key === 'Enter' || event.key === 'Escape' || event.key === 'Tab') {
						setHeld(false)
						guard.leave()
						if (typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
					}
				},
				onKeyUp: (event) => event.stopPropagation(),
				onKeyPress: (event) => event.stopPropagation(),
				onCompositionStart: () => { composing.current = true },
				// Chrome 是 compositionend 在前、Firefox 在后，两边都覆盖到。
				onCompositionEnd: (event) => {
					composing.current = false
					land(event.target.value)
				},
				onChange: (event) => {
					const raw = event.target.value
					if (composing.current) return setDraft(raw)
					land(raw)
				},
			}))
		}

		/**
		 * 详情条：鼠标停在某个点上时从旁边平移淡入。
		 *
		 * 向左滑出（导轨贴着聊天区右缘，右边没有空间）。常驻挂载，否则过渡播不出来。
		 * 自带 onMouseEnter 取消关闭计时，不然鼠标还没走到 ＋ 就消失了。
		 */
		function Detail(props) {
			const { node, y, railWidth, labels, hold, release } = props
			// tip 的不透明度来自设置；没传时保留原来的半透明底色。
			const tipBg = typeof props.tipBackground === 'string' ? props.tipBackground : C.cardTranslucent
			// 卡片锚在那个点上（cardAnchor 算好了送过来），不是锚在整条导轨的左缘。
			// 没人悬停时退回老位置，免得淡出那一下横向滑一段。
			const anchor = Number.isFinite(props.anchor) ? props.anchor : railWidth + 4
			const [expanded, setExpanded] = react.useState(false)
			const [draft, setDraft] = react.useState(null)
			const [merging, setMerging] = react.useState(false)
			// 删除按了第一下、正在等第二下。是"对**这个**节点"的第一下：换节点、收起卡片都要清。
			const [confirming, setConfirming] = react.useState(false)
			// 名字框里有没有光标。和 `dirty` 一起决定"这张卡现在不许关、也不许换点"。
			const [typing, setTyping] = react.useState(false)
			// 根节点图标框里有没有光标。它是直接写存储的，不像名字框有草稿要保；
			// 但光标在框里时同样不许丢卡片 / 换点，否则字会漏进聊天框。
			const [treeTyping, setTreeTyping] = react.useState(false)
			// 灰掉的按钮、小牌子上那些理由全写在 `title` 里，而 **title 在触摸设备上
			// 永远不会出现**（手指没有"停在上面"这个状态）。iPad 上看到的就成了一个
			// 按不动、也不说为什么的 ＋ —— 比没有这个按钮更让人发毛。
			// 所以这些地方一律再挂一条 onClick，把同一句话摊在卡片里。
			const [note, setNote] = react.useState(null)
			react.useEffect(() => {
				setExpanded(false)
				setMerging(false)
				setConfirming(false)
				setDraft(null)
				setNote(null)
				setTyping(false)
				setTreeTyping(false)
			}, [node])
			// 卡片一收起（双击、点外面、保存），还没按第二下的删除就作废
			react.useEffect(() => {
				if (!expanded) setConfirming(false)
			}, [expanded])

			const shown = node !== null
			const isEmpty = shown && node.kind === 'empty'
			// 节点 key 只从 node 上拿（树根那个的 key 由 graph.js 用 ROOT_KEY 造），这里不许再手写字面量
			const key = !shown ? '' : node.key
			// 标题文字按设置里的 summarySource 选：prompt（默认）/ hdl / 第三方 provider。
			// 拿不到就退回提问首句；仍然没有才用轮次号兜底。
			const summarySource = typeof props.summarySource === 'string' ? props.summarySource : SUMMARY_SOURCE_DEFAULT
			const summary = shown && !isEmpty && node.entry !== undefined ? turnSummaryOf(node.entry, summarySource) : ''
			const fallback = !shown ? '' : isEmpty ? node.session.title || '未命名对话' : summary || node.entry.prompt || `第 ${node.entry.turn} 轮`
			const text = labels[key] || fallback
			const dirty = isDirty(draft, text)
			const starred = shown && (props.favorites || new Set()).has(key)
			const [favMenu, setFavMenu] = react.useState(false)
			// 树图标和收藏图标分开：树图标即使不收藏也一直存在，菜单也不该混在 ☆ 里。
			const [treeMenu, setTreeMenu] = react.useState(false)
			react.useEffect(() => { if (!shown) { setFavMenu(false); setTreeMenu(false) } }, [shown])
			react.useEffect(() => { setFavMenu(false); setTreeMenu(false) }, [key])
			react.useEffect(() => { if (!expanded) setTreeMenu(false) }, [expanded])

			// 正在改名时，**整张卡锁住**：鼠标走开不关、换点不换。
			// 否则手一滑划过别的点，刚敲的名字就没了 —— 而它连个"没保存"的提示都来不及给。
			//
			// 判据见 keepsCard：光标在框里就算，不必等到真改出不一样的字。
			// 根节点图标框也走同一条：它虽然一敲就存，但卡片一关，后面的字就进聊天框了。
			const busy = keepsCard(dirty, typing) || treeTyping === true
			const onLock = props.onLock
			react.useEffect(() => {
				if (typeof onLock === 'function') onLock(busy)
			}, [busy, onLock])
			react.useEffect(() => () => { if (typeof onLock === 'function') onLock(false) }, [onLock])

			// 展开着时点卡片外面任何地方 → **整张卡消失**（`onDismiss`，Rail 那边清掉悬停）。
			// 一开始做成"收回收起档"，用户 试完说点了外面就是不想要这张卡了，收起档还杵在那儿反而碍事。
			// 没给 onDismiss（离线测试、老调用方）就退回收起档。
			// 鼠标设备也没有触摸那条"戳到导轨外面关卡片"（rail.js 的 away）。
			// 捕获阶段挂：点的多半是聊天区，冒泡不到导轨。
			// 改名中（busy）不收 —— 和 onMouseLeave 同一条规矩，否则草稿跟着名字框一起没了。
			// ⚠️ 别和 useFocusGuard 的 pointerdown 合并：那个只记时刻，两件事。
			const self = react.useRef(null)
			const onDismiss = props.onDismiss
			react.useEffect(() => {
				if (!expanded || busy || typeof document === 'undefined') return undefined
				const away = (event) => {
					const el = self.current
					if (el !== null && el !== undefined && el.contains(event.target)) return
					setExpanded(false)
					setMerging(false)
					setNote(null)
					if (typeof onDismiss === 'function') onDismiss()
				}
				document.addEventListener('pointerdown', away, true)
				return () => document.removeEventListener('pointerdown', away, true)
			}, [expanded, busy, onDismiss])

			const commit = (value) => {
				props.onRename(key, value === null || value === undefined ? '' : value.trim())
				setDraft(null)
			}

			const button = (glyph, title, action, color, extra) =>
				h('span', Object.assign({
					key: glyph, title,
					style: Object.assign({ flex: '0 0 auto', cursor: 'pointer', color: color || C.muted, padding: '0 4px', fontSize: '13px' }, TAPPABLE),
					onClick: (event) => { event.stopPropagation(); action() },
				}, extra || {}), glyph)

			// 按不了的按钮**留在原地**灰掉，鼠标停上去说原因 —— 和合并单子里被拦下的那几行
			// 同一套语言。直接藏起来的话，用户只会觉得"按钮怎么没了"，比看到理由更慌。
			const blocked = (glyph, why) =>
				h('span', {
					key: glyph, title: why,
					style: Object.assign({ flex: '0 0 auto', cursor: 'not-allowed', color: C.muted, opacity: 0.4, padding: '0 4px', fontSize: '13px' }, TAPPABLE),
					// 按不动，但**戳得动** —— 戳一下把理由摊到下面那行。桌面上多这一下无害
					// （title 本来就会出来），触摸设备上这是唯一的知情途径。
					onClick: (event) => { event.stopPropagation(); setNote(why) },
				}, glyph)

			// 保存 / 不保存那两颗。写成字而不是符号：这是**会丢东西**的抉择，
			// 得让人一眼读懂，不能让他去猜 ✓ 和 ✗ 各是什么意思。
			// `accent`：true = 强调色；给一个色值就用那个色（删除那颗是红的）。
			const word = (label, title, action, accent) => {
				const ink = accent === true ? C.accent : typeof accent === 'string' ? accent : C.muted
				return h('span', {
					key: label, title,
					style: Object.assign({
						flex: '0 0 auto', cursor: 'pointer', fontSize: '11.5px', lineHeight: '18px',
						padding: '0 8px', borderRadius: '4px',
						borderWidth: '1px', borderStyle: 'solid', borderColor: accent ? ink : C.line,
						color: ink,
					}, TAPPABLE),
					onClick: (event) => { event.stopPropagation(); action() },
				}, label)
			}

			// 「撤回」「无上下文」这类小牌子共用一套样子
			const tag = (slot, label, why) =>
				h('span', {
					key: slot, title: why,
					style: Object.assign({
						flex: '0 0 auto', color: C.muted, fontSize: '10px', lineHeight: '14px',
						border: `1px solid ${C.line}`, borderRadius: '3px', padding: '0 3px', cursor: 'help',
					}, TAPPABLE),
					// 同上：「撤回」「无上下文」这两块牌子的全部信息量都在 title 里
					onClick: (event) => { event.stopPropagation(); setNote(why) },
				}, label)

			// 摊开的那句理由。再戳一下收起 —— 不然它会一直占着卡片下沿。
			const noteLine = note === null ? null : h('div', {
				key: 'note',
				style: Object.assign({
					width: '100%', marginTop: '5px', color: C.muted, fontSize: '11px', lineHeight: 1.5,
					whiteSpace: 'pre-wrap', cursor: 'pointer',
				}, TAPPABLE),
				onClick: (event) => { event.stopPropagation(); setNote(null) },
			}, note)

			// ===== 第一行：信息 + 动作 =====
			// 顺序是按"多重"排的，从左到右越来越轻：改树形（⇤ ⇥ ⊕）→ 开分支（＋）→ 收藏（☆）。
			//
			// ⚠️ 改树形那三颗**只在展开档露面**，收起档就只有 ＋ 和 ☆。
			//    收起档是鼠标划过导轨时跟着走的那一档，手还在动，按钮又小又挨着 ——
			//    这时候摆出"把这条支线拆出去"这种改结构的动作，迟早点错。
			//    展开是一次明确的双击，相当于"我确实要动这个节点"。
			// 标题独占一行：轮要旨通常 ≤24 字，两行足够；长提问会截到两行，
			// 但完整文本仍挂在原生 title 上。
			const titleLine = !shown ? null : h('div', {
				key: 'title',
				title: text,
				style: {
					width: '100%', minWidth: 0, marginBottom: '3px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
					fontWeight: isEmpty ? 600 : 400, lineHeight: 1.4, opacity: expanded ? 0.45 : 1,
					display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
				},
			}, text)
			const head = !shown ? null : h('div', {
				key: 'head',
				style: { display: 'flex', alignItems: 'center', gap: '6px', width: '100%' },
			}, [
				h('span', {
					key: 'n',
					title: isEmpty ? '' : `会话内第 ${node.entry.turn} 轮`,
					style: { flex: '0 0 auto', color: C.muted, fontSize: '11px', fontVariantNumeric: 'tabular-nums' },
				}, isEmpty ? '对话' : `#${node.no}`),
				// 撤回过的那一轮还画在树上（答完了才留），但它已经不在对话里，
				// 不挂个牌子的话点开只会看到一条"怎么滚不过去"的旧提问。
				node.rewound !== true ? null : tag('r', '撤回', '这一轮已被撤回，不在对话里了'),
				// 折叠 / 压缩 / 话题都只在卡片里用文字解释；导轨上只有形状，默认不抢注意力。
				!node.entry || node.entry.folded === undefined
					? null
					: tag(
						'f',
						node.entry.folded.level === 'l2' ? 'L2' : 'L1',
						node.entry.folded.level === 'l2'
							? '模型侧轮折叠：这一轮在模型上下文里已被轮摘要替代，但人类 transcript 仍保留。'
							: '模型侧操作折叠：这一轮里的工具块已被操作摘要替代。',
					),
				!node.entry || !(node.entry.l1Folds > 0)
					? null
					: tag('l1', `L1×${node.entry.l1Folds}`, '这一轮里被 L1 操作摘要折叠的次数。'),
				!node.entry || node.entry.compacted === undefined
					? null
					: tag('cp', '压缩', '原生 compaction 的 checkpoint 覆盖了这一轮：模型只记得摘要，人类 transcript 仍保留。'),
				!node.entry || node.entry.topicStart === undefined
					? null
					: tag('tp', `T${node.entry.topicStart.id}`, `话题边界：${node.entry.topicStart.reason || '切换'}`),
				// 这条分支开出来的时候没能继承 Claude 那边的上下文。不说一声的话，
				// 它看起来和别的分支一模一样，直到答得驴唇不对马嘴才发现。
				node.session.contextMissing !== true || !isBranchHead(node)
					? null
					: tag('c', '无上下文', '开这条分支时没能继承 Claude 那边的记忆，所以它不记得岔路点之前的对话。\n（多半是开分支那一刻父对话正在运行 —— 读它的记录会打断那一轮。）'),
				// 标题单独占一行，别和 #轮次 / 状态牌 / 动作按钮挤在同一条里：
				// 轮要旨最多 24 个汉字，挤在按钮中间只能露出十几个字。
				// 留一个弹性空档，让后面的动作仍然靠右。
				h('span', { key: 'spacer', style: { flex: '1 1 auto', minWidth: 0 } }),
				// 改树形那三颗：只有展开档才露面，但露面时和 ＋ / ☆ 并排在这一行。
				// ⚠️ 有未保存的草稿时一律灰掉：它们每一个都会触发重画，而重画就意味着草稿悄悄没了。
				//    只是光标停在框里、还没改动的话不灰 —— 那会儿没东西可丢，灰掉纯属碍事。
				!expanded || node.cut !== true
					? null
					: dirty
						? blocked('⇤', '先保存或放弃这次改名')
						: button('⇤', '把这条支线接回原来那棵树', () => props.onJoin(node)),
				!expanded || !props.detachable
					? null
					: dirty
						? blocked('⇥', '先保存或放弃这次改名')
						: button('⇥', '把这条支线拆成独立的一棵树', () => props.onDetach(node)),
				// 合并整棵对话。挂在树根那个空节点上：合并是**整棵树对整棵树**的，
				// 不是某个节点对某个节点，挂在中间任何一个节点上都会让人以为"接到这儿"。
				!expanded || !isEmpty || (props.targets || []).length === 0
					? null
					: dirty
						? blocked('⊕', '先保存或放弃这次改名')
						: button(merging ? '×' : '⊕', merging ? '收起' : '把别的对话合并进这棵树', () => setMerging(!merging)),
				branchAction(node) === 'none'
					? null
					: dirty
						? blocked('＋', '先保存或放弃这次改名')
						: forkBlockedWhy(node) !== ''
							? blocked('＋', forkBlockedWhy(node))
							: button('＋', '从这之后新开分支', () => props.onFork(node)),
				// 收藏：未收藏时显示设置里的默认收藏图标（灰）；收藏后显示本点图标 + 收藏色。
				// 点击未收藏 = 直接按默认图标收藏；点击已收藏 = 打开候选图标下拉框。
				dirty
					? blocked('★', '先保存或放弃这次改名')
					: (() => {
					const defaultStyle = typeof props.favoriteDefault === 'string' && props.favoriteDefault !== '' ? props.favoriteDefault : 'star'
					const currentStyle = starred ? ((props.favIcons || {})[key] || defaultStyle) : defaultStyle
					const ink = starred ? props.starInk : C.muted
					return h('span', {
						key: 'favorite', title: starred ? '收藏图标 / 取消收藏' : '收藏这个节点（使用默认收藏图标）',
						style: Object.assign({ flex: '0 0 auto', cursor: 'pointer', color: ink, padding: '0 4px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, TAPPABLE),
						onClick: (event) => {
							event.stopPropagation()
							if (dirty) return
							if (starred) setFavMenu((open) => !open)
							else { setFavMenu(false); props.onFavorite(key, true) }
						},
					}, preview(currentStyle, ink, Number.isFinite(props.favoriteIconPx) ? props.favoriteIconPx : 11, false, favShape(currentStyle)))
					})(),
				// 删除：只在展开档，排最右、红色。能不能删、删哪些由 tree.js 的 deletePlan 定
				// （只有支线头一个节点能删，删的是整条支线 = 归档）。**第一下不删**，摊开下面那行确认，
				// 第二下才叫 onDelete —— 这是全卡片唯一会让东西从树上消失的动作。
				// 宿主没有归档服务（canDelete 为 false）就整颗不画：画一颗永远灰的只会招来"为什么按不了"。
				!expanded || props.canDelete !== true
					? null
					: dirty
						? blocked('✕', '先保存或放弃这次改名')
						: deleteBlockedWhy(node) !== ''
							? blocked('✕', deleteBlockedWhy(node))
							: button('✕', DELETE_TITLE, () => setConfirming(!confirming), DANGER),
			])

			// 收藏图标由类别决定；这里不再给单个点单独挑图标。

			// ===== 展开档：名字框 + 收藏图标 =====
			//
			// ⚠️ 展开档的留白**故意比收起时大一截**。收起的那条是扫一眼就走的，挤是对的；
			//    而双击展开是个明确动作，这时候注意力全在卡片上，还按"别占地方"的尺寸排，
			//    就成了 用户 说的"畏手畏脚" —— 输入框、图标格子挤成一堆，反倒更难点中。
			//    浮层一旦被用户主动打开，就该给足操作空间。
			const ROOM = 10
			// 动作按钮不在这儿 —— 它们全在第一行，展开与否都不动。
			const body = !shown || !expanded ? null : [
				h('div', { key: 'name', style: { display: 'flex', width: '100%', marginTop: `${ROOM}px` } },
					h(NameField, {
						value: draft === null ? text : draft,
						placeholder: fallback,
						onChange: setDraft,
						onHold: () => setTyping(true),
						onDrop: () => setTyping(false),
						onSave: () => { commit(draft); setExpanded(false) },
						onCancel: () => setDraft(null),
					}),
				),
				// 改过之后**只剩这两条出路**（别的按钮这会儿全灰着，见第一行那几个 `dirty`）。
				// 不写"名字改过了"：框变蓝、这两颗冒出来，已经把话说完了。
				!dirty ? null : h('div', {
					key: 'acts',
					style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: `${ROOM}px`, width: '100%', marginTop: `${ROOM}px` },
				}, [
					word('不保存', '丢掉这次改名', () => { setDraft(null); setTyping(false); setExpanded(false) }),
					word('保存', '保存这个名字（回车也行）', () => { commit(draft); setTyping(false); setExpanded(false) }, true),
				]),
			]

			// ===== 删除的确认行 =====
			// 只在"展开 + 按过第一下 + 没有草稿"时露面，摊在卡片最下沿。问的话说清楚三样：
			// 归档几条会话、几轮、有没有在跑的；再说一遍是归档、能恢复。两颗字按钮：取消 / 删除（红）。
			const plan = shown && expanded && confirming && !dirty && props.canDelete === true ? deletePlan(node) : undefined
			const confirmLine = plan === undefined || plan.blocked !== undefined ? null : h('div', {
				key: 'confirm',
				style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: `${ROOM}px`, width: '100%', marginTop: `${ROOM}px` },
			}, [
				h('span', { key: 'ask', style: { flex: '1 1 100%', fontSize: '11.5px', lineHeight: 1.5, color: C.text } }, deleteAsk(plan)),
				word('取消', '不删了', () => setConfirming(false)),
				word('删除', '确认归档这条支线（可在宿主的归档列表里恢复）', () => {
					setConfirming(false)
					setExpanded(false)
					if (typeof props.onDelete === 'function') props.onDelete(node, plan)
				}, DANGER),
			])

			// 收藏图标候选：当前节点类型 5 个 CSS + 最近 Unicode（最多 5）+ 默认图片（有才列）。
			// 下拉框只有图标，没有类型文字，也不铺满整张 tip。
			const defaultStyle = typeof props.favoriteDefault === 'string' && props.favoriteDefault !== '' ? props.favoriteDefault : 'star'
			const currentStyle = starred ? ((props.favIcons || {})[key] || defaultStyle) : defaultStyle
			const nodeType = node !== null && node.root === true ? 'treeRoot' : node === null ? 'normal' : compressionStateOf(node)
			// 普通轮收藏后就是“收藏节点”，用收藏联想那 5 个；专门的压缩 / 根 / 空节点保留自己的语境。
			const cssCandidates = favoriteCssCandidates(nodeType === 'normal' ? 'favorite' : nodeType)
			const charCandidates = (Array.isArray(props.favoriteChars) ? props.favoriteChars : [])
				.slice(0, 5).filter((one) => typeof one === 'string' && one.trim() !== '').map((one) => CUSTOM + one)
			const imageCandidate = typeof props.favoriteImage === 'string' && props.favoriteImage !== '' ? props.favoriteImage : ''
			const candidates = []
			for (const one of [currentStyle, ...cssCandidates, ...charCandidates, ...(imageCandidate === '' ? [] : [imageCandidate])]) {
				if (typeof one === 'string' && one !== '' && !candidates.includes(one)) candidates.push(one)
			}
			const favCell = (style, onPick, title, selected) => h('button', {
				key: style, type: 'button', title, 'aria-label': title,
				onClick: (event) => { event.stopPropagation(); onPick() },
				style: {
					display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
					width: '20px', height: '20px', padding: 0, boxSizing: 'border-box',
					borderWidth: '1px', borderStyle: 'solid', borderColor: selected ? (props.starInk || C.text) : C.line,
					borderRadius: '4px', background: 'transparent', cursor: 'pointer',
				},
			}, preview(style, props.starInk || C.muted, Number.isFinite(props.favoriteIconPx) ? props.favoriteIconPx : 11, false, favShape(style)))
			const favMenuNode = !shown || !favMenu ? null : h('div', {
				key: 'favmenu',
				style: Object.assign({ position: 'absolute', right: 0, top: '100%', marginTop: '4px', width: 'auto', maxWidth: '180px', background: tipBg, border: '1px solid ' + C.line, borderRadius: '7px', boxShadow: 'none', padding: '4px', zIndex: 4, display: 'grid', gridTemplateColumns: 'repeat(5, 20px)', gap: '3px', overscrollBehavior: 'contain' }, NO_ZOOM),
				onClick: (event) => event.stopPropagation(),
			}, [
				h('button', {
					key: 'off', type: 'button', title: '取消收藏', 'aria-label': '取消收藏',
					onClick: (event) => { event.stopPropagation(); setFavMenu(false); props.onFavorite(key, false) },
					style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '20px', height: '20px', padding: 0, border: '1px solid ' + C.line, borderRadius: '4px', background: 'transparent', color: C.muted, cursor: 'pointer', font: '14px/1 sans-serif' },
				}, '×'),
				...candidates.map((style) => favCell(
					style,
					() => { setFavMenu(false); props.onFavorite(key, true, style) },
					'收藏图标：' + style, style === currentStyle,
				)),
			])

			// 树图标：只在树根展开档出现。它独立于收藏，所以用自己的菜单和 treeIcons 表；
			// 默认项写空串，删除这一条，回到全局根节点形状。
			const treeIcon = shown && node.root === true && props.treeIcons !== undefined && props.treeIcons !== null ? props.treeIcons[key] : ''
			const treeCurrent = typeof treeIcon === 'string' && treeIcon !== '' ? treeIcon : defaultStyle
			const treeIconLine = !shown || !expanded || node.root !== true || typeof props.onTreeIcon !== 'function' ? null : h('div', {
				key: 'tree-icon',
				style: { display: 'flex', alignItems: 'center', gap: '7px', width: '100%', marginTop: ROOM + 'px' },
			}, [
				h('span', { key: 'label', style: { flex: '0 0 auto', fontSize: '11.5px', color: C.muted } }, '根节点图标'),
				// 直接填字：不用先翻候选，也不用先去设置卡里改全局根节点形状。
				// 值仍是 `char:<字>`，所以和候选菜单 / 导轨 / 森林条共用同一套画法。
				h(TreeIconField, {
					key: 'text', value: treeIcon, auto: props.autoRootIcon === true,
					onPick: (value) => props.onTreeIcon(key, value),
					onHold: () => { setTreeTyping(true); setTreeMenu(false) },
					onDrop: () => setTreeTyping(false),
				}),
				h('button', {
					key: 'pick', type: 'button', title: '选择这棵树的图标（独立于收藏）', 'aria-label': '选择树图标',
					onClick: (event) => { event.stopPropagation(); setTreeMenu((open) => !open) },
					style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '24px', height: '24px', padding: 0, border: '1px solid ' + C.line, borderRadius: '5px', background: 'transparent', cursor: 'pointer' },
				}, preview(treeCurrent, props.starInk || C.muted, Number.isFinite(props.favoriteIconPx) ? props.favoriteIconPx : 11, false, favShape(treeCurrent))),
			])
			const treeMenuNode = !shown || !treeMenu ? null : h('div', {
				key: 'treemenu',
				style: Object.assign({ position: 'absolute', right: 0, top: '100%', marginTop: '4px', width: 'auto', maxWidth: '180px', background: tipBg, border: '1px solid ' + C.line, borderRadius: '7px', boxShadow: 'none', padding: '4px', zIndex: 4, display: 'grid', gridTemplateColumns: 'repeat(5, 20px)', gap: '3px', overscrollBehavior: 'contain' }, NO_ZOOM),
				onClick: (event) => event.stopPropagation(),
			}, [
				h('button', {
					key: 'off', type: 'button', title: '恢复默认树图标', 'aria-label': '恢复默认树图标',
					onClick: (event) => { event.stopPropagation(); setTreeMenu(false); props.onTreeIcon(key, '') },
					style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '20px', height: '20px', padding: 0, border: '1px solid ' + C.line, borderRadius: '4px', background: 'transparent', color: C.muted, cursor: 'pointer', font: '14px/1 sans-serif' },
				}, '×'),
				...candidates.map((style) => favCell(
					style,
					() => { setTreeMenu(false); props.onTreeIcon(key, style) },
					'树图标：' + style, style === treeIcon,
				)),
			])

			return h(
				'div',
				{
					// 焦点守卫靠这个记号判断"焦点还落在卡片里（点了卡片上别的东西），
					// 还是被外人抢走了"。见 useFocusGuard。
					[CARD_MARK]: '1',
					ref: self,
					style: {
						// 压在分隔线（4）上面：卡片 / tip 是浮层，不能被那条可拖动的线切掉。
						zIndex: 5,
						position: 'absolute', right: `${anchor}px`, top: `${y}px`,
						transform: `translateY(-50%) translateX(${shown ? 0 : 8}px)`,
						opacity: shown ? 1 : 0,
						pointerEvents: shown ? 'auto' : 'none',
						// 展开时加宽加厚（见上面 ROOM 那段）；收起时维持原来的紧凑尺寸
						width: `${expanded ? Z.cardOpen : Z.card}px`, maxWidth: '72vw',
						transition: 'opacity .14s ease, transform .14s ease, width .14s ease, padding .14s ease',
						display: 'flex', flexDirection: 'column', alignItems: 'stretch',
						background: tipBg, borderWidth: '1px', borderStyle: 'solid', borderColor: dirty ? C.accent : C.line, borderRadius: '7px',
						boxShadow: 'none', padding: expanded ? '11px 13px' : '6px 8px',
						font: '12.5px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.text,
						// ⚠️ 这里只能上 NO_ZOOM，不能上整套 TAPPABLE：卡片里有改名输入框，
						//    祖先一旦 user-select:none，iOS 上那个框里的字就选不中、放不了光标。
						//    manipulation 还顺手救了"双击展开"—— 否则那两下被 Safari
						//    当成缩放手势吃掉，dblclick 压根不发，展开档在 iPad 上打不开。
						...NO_ZOOM,
					},
					onMouseEnter: hold,
					// ⚠️ 卡片是**导轨那个 div 的子元素**，而导轨上挂着 hover intent 的 mousemove。
					//    不拦住的话，鼠标在卡片里动一下就会冒泡下去，被当成"你正压着卡片底下那个点"，
					//    restMs 一到目标就换走、卡片跟着挪位置，于是永远点不到它（见 rail.js 的 hold）。
					//    浮层里的指针位置不是导轨的事，这里断掉是本分，不是权宜。
					onMouseMove: (event) => event.stopPropagation(),
					// 锁住的时候连"鼠标走了就关"都不许 —— 草稿还在里面
					onMouseLeave: () => { if (!busy) release() },
					// 双击开合。⚠️ 改过名之后不许用双击收起：那条路不经过保存/不保存，
					//    等于给了第三个出口，而它是个**静默丢弃**。
					onDoubleClick: () => { if (!dirty) setExpanded(!expanded) },
				},
				titleLine,
				head,
				noteLine,
				body,
				treeIconLine,
				treeMenuNode,
				favMenuNode,
				confirmLine,
				!shown || !expanded || !merging || dirty ? null : h(MergeList, {
					key: 'merge',
					background: tipBg,
					targets: props.targets || [],
					onPick: (target) => {
						setMerging(false)
						props.onMerge(target)
					},
				}),
			)
		}

		/**
		 * 「把哪棵树合进来」的清单。
		 *
		 * 为什么不需要问"合到树里的哪个位置"：两棵树的节点互不相同（同一个问题重问一遍，
		 * 答案也不会一样），合完就是两条链并排挂在同一个空根下 —— 只要知道是**哪两棵树**，
		 * 结果就唯一确定了。所以这里只列树，不列节点。
		 *
		 * 列表是我们自己渲染的：宿主的会话列表既没有 `data-session-*`，也没有留给单行的 slot
		 * （只有 sidebar.brand / footer / settings / workspaces 那几个），拖不了它的行。
		 * 好在本 cwd 的全部对话本来就在 `/outlines` 的答复里，自己列就是了。
		 */
		function MergeList(props) {
			const { targets, onPick } = props
			return h(
				'div',
				{
					style: {
						// ⚠️ 这张单子是**卡片的子元素**，包含块就是卡片本身 —— 所以是 `right: 0`
						//    贴着卡片右缘挂在它下面，不是 `railWidth + 4`。后者是卡片自己相对
						//    导轨的偏移，抄到这儿等于把单子又往左甩了一整条导轨那么宽。
						position: 'absolute', right: 0, top: '100%', marginTop: '4px',
						width: '100%', maxHeight: '40vh', overflowY: 'auto',
						// 单子滑到头之后别把滚动传给底下的聊天区（iOS 上那一下是整页橡皮筋回弹，
						// 手一松单子自己弹没了）；WebkitOverflowScrolling 给老 iOS 补惯性滚动。
						overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch',
						background: typeof props.background === 'string' ? props.background : C.cardTranslucent, border: `1px solid ${C.line}`, borderRadius: '7px',
						boxShadow: 'none', padding: '4px',
						font: '12.5px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.text,
					},
				},
				targets.map((target) => {
					// 不能合并的那几条**留在单子里**，灰掉并把原因写在右边。
					// 直接不显示的话，用户只会觉得"我那条对话怎么不见了"，反而更慌。
					const stop = target.blocked !== undefined && target.blocked !== ''
					return h('div', {
						key: target.tree,
						title: stop ? target.blocked : target.joined ? '拆回独立的一棵树' : '合并进当前这棵树',
						style: {
							display: 'flex', alignItems: 'center', gap: '6px',
							padding: '4px 6px', borderRadius: '5px',
							cursor: stop ? 'not-allowed' : 'pointer',
							opacity: stop ? 0.45 : 1,
							...TAPPABLE,
						},
						onMouseEnter: (event) => { if (!stop) event.currentTarget.style.background = C.hover },
						onMouseLeave: (event) => { event.currentTarget.style.background = 'transparent' },
						onClick: () => { if (!stop) onPick(target) },
					},
					h('span', { key: 'g', style: { flex: '0 0 auto', color: C.muted, fontSize: '12px' } }, stop ? '⏳' : target.joined ? '⊖' : '⊕'),
					h('span', { key: 't', style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, target.title || '未命名对话'),
					h('span', { key: 'n', style: { flex: '0 0 auto', color: C.muted, fontSize: '11px', fontVariantNumeric: 'tabular-nums' } }, stop ? target.blocked : `${target.turns} 轮`))
				}),
			)
		}

		// ===== panel-bridge.js =========================================

		/**
		 * Rail 与右侧栏局部页之间的一张小桥。
		 *
		 * 局部页是独立 slot，拿不到 Rail 的 graph；而树又只在 Rail 里算。这里只放
		 * "当前会话 + 折叠图 + 这一帧展开的节点卡片"几样引用，不读盘、不发请求。
		 *
		 * 没有订阅者时它就是几个变量； Rail 每帧 publish 一次，右侧栏页按需取快照。
		 */

		let state = { sessionId: undefined, graph: undefined, cards: [], focusKey: undefined }
		const fans = new Set()
		// 鼠标下的卡片 → rail 上的节点。单独一条通道：悬停只让 rail 重画一个环，
		// 不重发布 cards，也不让右侧栏整列重渲染。
		let hoverKey
		let hoverLabel = ''
		const hoverFans = new Set()
		// rail 节点 → 侧栏卡片。只记 key，不搬运几何；侧栏自己负责把它滚到第四张的位置。
		let focusKey
		const focusFans = new Set()

		/**
		 * 发布当前树和这一帧的节点卡片。引用没变就不通知，免得 Rail 每一帧都把右侧栏重画一遍。
		 * @param next - {sessionId, graph, cards, focusKey}
		 */
		function publishPanelState(next) {
			if (next === undefined || next === null) return
			const cards = Array.isArray(next.cards) ? next.cards : []
			if (state.sessionId === next.sessionId && state.graph === next.graph && state.cards === cards && state.focusKey === next.focusKey) return
			state = { sessionId: next.sessionId, graph: next.graph, cards, focusKey: next.focusKey }
			for (const fn of [...fans]) fn()
		}

		/** @returns 当前快照 */
		function panelState() {
			return state
		}

		/**
		 * 订阅树变化。
		 * @param fn - 回调
		 * @returns 退订函数
		 */
		function subscribePanel(fn) {
			fans.add(fn)
			return () => fans.delete(fn)
		}

		/**
		 * 发布鼠标下的卡片 key；undefined 表示离开。
		 * @param key - 卡片 key
		 */
		function publishPanelHover(key, label) {
			const next = key === undefined || key === null ? undefined : String(key)
			const nextLabel = label === undefined || label === null ? '' : String(label)
			if (hoverKey === next && hoverLabel === nextLabel) return
			hoverKey = next
			hoverLabel = nextLabel
			for (const fn of [...hoverFans]) fn(hoverKey)
		}

		/** @returns 当前鼠标下的卡片 key */
		function panelHover() {
			return hoverKey
		}

		/** @returns 当前鼠标下卡片的编号标签（例如 #8 L2 T2） */
		function panelHoverLabel() {
			return hoverLabel
		}

		/**
		 * 订阅卡片悬停变化。
		 * @param fn - 回调，收到 key 或 undefined
		 * @returns 退订函数
		 */
		function subscribePanelHover(fn) {
			hoverFans.add(fn)
			return () => hoverFans.delete(fn)
		}

		/**
		 * 发布 rail 当前指着的节点 key；侧栏据此滚动并展开对应卡片。
		 * @param key - 节点 key
		 */
		function publishPanelFocus(key) {
			const next = key === undefined || key === null ? undefined : String(key)
			if (focusKey === next) return
			focusKey = next
			for (const fn of [...focusFans]) fn(focusKey)
		}

		/** @returns rail 当前指着的节点 key */
		function panelFocus() {
			return focusKey
		}

		/**
		 * 订阅 rail 节点焦点。
		 * @param fn - 回调，收到 key 或 undefined
		 * @returns 退订函数
		 */
		function subscribePanelFocus(fn) {
			focusFans.add(fn)
			return () => focusFans.delete(fn)
		}

		// ===== local-panel.js ==========================================

		/**
		 * 局部细节视图：中键节点后打开。
		 *
		 * 不再画第二棵会话树。只把 rail 这一帧真正展开的节点按顺序列成卡片：
		 * 提问、横线、回答。鼠标移到卡片上时展开全文，并让 rail 高亮对应节点、
		 * 在节点旁显示编号 tip。
		 *
		 * 卡片数据按需从 /detail 取；rail 只负责把可见节点的标记描述发布过来。
		 */

		const FONT = '-apple-system,"Segoe UI","PingFang SC",sans-serif'

		/** 局部卡单个字段最多显示多少字。超过后先缩字号，缩到最小仍超再截断。 */
		const CARD_TEXT_MAX = 600

		/** 局部卡正文的字号档位：默认 12，越长越小，最小 10。 */
		const CARD_FONT_MAX = 12
		const CARD_FONT_MIN = 10

		/**
		 * 把一段卡面文本压到可读范围。
		 *
		 * 先按长度选字号：不超过 120 用 12px，不超过 300 用 11px，再长用 10px。
		 * 到 10px 仍超过 max 才截断，补省略号；不会在字号还很大时直接砍掉。
		 * 纯函数，测试不需要真实布局。
		 * @param value - 原文
		 * @param max - 最大字数，缺省 600
		 * @returns {text, fontSize, truncated}
		 */
		function fitCardText(value, max = CARD_TEXT_MAX) {
			const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
			const cap = max === Infinity ? Infinity : Number.isFinite(max) ? Math.max(0, Math.trunc(max)) : CARD_TEXT_MAX
			const fontSize = text.length > 300 ? CARD_FONT_MIN : text.length > 120 ? 11 : CARD_FONT_MAX
			if (text.length <= cap) return { text, fontSize, truncated: false }
			const cut = Math.max(0, cap - 1)
			return { text: text.slice(0, cut).trimEnd() + '…', fontSize, truncated: true }
		}

		/**
		 * 注释行上的标记文字：轮次 + 压缩 / 话题 / 撤回。
		 * @param card - rail 发布的节点描述
		 * @returns 例如 #71 L2 T2
		 */
		function cardHeaderText(card) {
			// 编号跟 rail 节点走（node.no），不是 turn；多会话树上两者经常不同。
			const bits = ['#' + (card.no === undefined || card.no === null ? card.turn : card.no)]
			if (card.compression === 'l2') bits.push('L2')
			else if (card.compression === 'l1') bits.push('L1')
			else if (card.compression === 'compact') bits.push('压缩')
			if (card.topicId !== undefined && card.topicId !== null) bits.push('T' + card.topicId)
			if (card.rewound === true) bits.push('撤回')
			return bits.join(' ')
		}

		/**
		 * 卡片按节点编号排；没有 node.no 的旧数据退回 turn。
		 * @param cards - rail 发布的卡片
		 * @returns 排好序的新数组
		 */
		function sortPanelCards(cards) {
			const noOf = (card) => (Number.isFinite(card.no) ? card.no : card.turn)
			return [...cards].sort((left, right) => noOf(left) - noOf(right) || String(left.key).localeCompare(String(right.key)))
		}

		/**
		 * 一张 rail 节点的卡片。不画标识栏，只放提问和回答：
		 * 提问粗体最多两行，回答小一号、最多一行；悬停时这一张展开全文。
		 * @param props - {card, active, compact, selected, onJump}
		 */
		function LocalCard(props) {
			const { card, active, compact, selected, onJump } = props
			const [hovered, setHovered] = react.useState(false)
			const full = compact === false || hovered || selected === true
			const [data, setData] = react.useState(null)

			react.useEffect(() => {
				let alive = true
				setData({ loading: true, turns: [] })
				getJson('/detail', { session: card.sessionId, turn: String(card.turn), radius: '0' })
					.then((body) => { if (alive) setData({ loading: false, turns: body.turns || [] }) })
					.catch((error) => { if (alive) setData({ loading: false, turns: [], error: String(error && error.message ? error.message : error) }) })
				return () => { alive = false }
			}, [card.sessionId, card.turn])

			const entry = data !== null && data.loading !== true && Array.isArray(data.turns)
				? data.turns.find((one) => Number(one.turn) === Number(card.turn))
				: undefined
			// 卡片预览和全文都不按字数截断；紧凑态只靠行数收起来。
			// 提问行永远显示用户原文；turn_hdl 是摘要，不能冒充提问。
			const question = fitCardText(entry === undefined ? '' : entry.prompt, Infinity)
			const replyText = entry === undefined ? '' : (entry.answer || entry.summary || '')
			const reply = fitCardText(replyText, Infinity)
			const loading = data === null || data.loading === true
			const error = data !== null && data.error !== undefined
			const placeholder = loading ? '读取中…' : error ? '读取失败' : '（没有记录）'
			const bodySize = CARD_FONT_MAX

			const textBlock = (fit, fallback, bold, key, limit, size) => h('div', {
				key,
				style: Object.assign({
					flex: '1 1 auto', minWidth: 0, color: fit.text ? C.text : C.muted,
					// 全文两段同字号；紧凑态提问 12、回答 11。
					fontSize: (full ? bodySize : size) + 'px', lineHeight: '1.45',
					whiteSpace: 'pre-wrap', fontWeight: bold ? 600 : 400,
				}, full ? {} : { display: '-webkit-box', WebkitLineClamp: limit, WebkitBoxOrient: 'vertical', overflow: 'hidden' }),
			}, fit.text || fallback)

			const number = h('span', {
				key: 'num',
				style: { flex: '0 0 auto', color: C.muted, font: '700 11px/1.45 ' + FONT, marginTop: '1px' },
			}, '#' + (card.no === undefined || card.no === null ? card.turn : card.no))

			return h('button', {
				type: 'button',
				'data-local-card': card.key,
				'data-local-selected': selected === true ? '1' : '0',
				onClick: () => onJump(card),
				onMouseEnter: () => { setHovered(true); publishPanelHover(card.key, cardHeaderText(card)) },
				onMouseLeave: () => { setHovered(false); publishPanelHover(undefined) },
				title: cardHeaderText(card),
				style: Object.assign({
					display: 'block', width: 'calc(100% - 16px)', margin: '0 8px', padding: '6px 8px',
					border: 0, borderBottom: '1px solid ' + C.line, textAlign: 'left', cursor: 'pointer',
					background: selected === true ? 'rgba(88,166,255,.10)' : active ? 'rgba(88,166,255,.05)' : 'transparent', color: C.text, overflow: 'hidden',
				}, selected === true ? { outline: '2px solid #58a6ff', outlineOffset: '-2px' } : {}),
			}, loading || error
				? h('div', { key: 'msg', style: { display: 'flex', gap: '4px', alignItems: 'flex-start' } }, [
					number,
					h('div', { style: { color: C.muted, font: '12px/1.45 ' + FONT } }, placeholder),
				])
				: [
					// 编号只占提问首行；回答不再给编号列让位，整行用满卡片宽度。
					h('div', { key: 'qrow', style: { display: 'flex', gap: '4px', alignItems: 'flex-start' } }, [
						number,
						textBlock(question, '（没有提问）', true, 'q', 2, CARD_FONT_MAX),
					]),
					h('div', { key: 'sep', style: { borderTop: '1px solid ' + C.line, margin: '2px 0' } }),
					textBlock(reply, '（没有回答预览）', false, 'a', 1, CARD_FONT_MAX - 1),
				])
		}

		/**
		 * 局部细节视图：只显示 rail 展开节点，不再有第二棵会话树。
		 * @param props - {cards, activeKey, title, onJump, onClose, variant}
		 */
		function LocalPanel(props) {
			const { cards, activeKey, focusKey, title, onJump, onClose } = props
			const sidebar = props.variant === 'sidebar'
			const [compact, setCompact] = react.useState(true)
			const listRef = react.useRef(null)
			// 关闭 / 切走时不能把 rail 的环留在那儿。
			react.useEffect(() => () => publishPanelHover(undefined), [])
			const list = Array.isArray(cards) ? sortPanelCards(cards) : []
			const active = list.find((card) => card.key === activeKey)
			const focused = list.find((card) => card.key === focusKey)
			const shown = focused || active
			const heading = title || (shown && shown.sessionTitle) || (list[0] && list[0].sessionTitle) || '局部详情'
			const suffix = shown === undefined ? '' : ' · #' + (shown.no === undefined || shown.no === null ? shown.turn : shown.no)

			// rail 指到哪个节点，就把那张卡滚到第四张的位置：它前面留三张，
			// 这样不用把视线从 rail 上移太远。卡片比视口少时只能停在顶部，不硬造空白。
			react.useEffect(() => {
				if (focusKey === undefined) return
				const root = listRef.current
				if (root === null || root === undefined || typeof root.querySelectorAll !== 'function' || typeof root.getBoundingClientRect !== 'function') return
				const all = [...root.querySelectorAll('[data-local-card]')]
				const at = all.findIndex((el) => el.getAttribute('data-local-card') === String(focusKey))
				if (at < 0) return
				const start = all[Math.max(0, at - 3)]
				if (start === undefined || typeof start.getBoundingClientRect !== 'function') return
				const box = root.getBoundingClientRect()
				const top = start.getBoundingClientRect().top - box.top + (root.scrollTop || 0)
				if (typeof root.scrollTo === 'function') root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
				else root.scrollTop = Math.max(0, top)
			}, [focusKey, list.length])
			return h('div', {
				style: sidebar
					? { position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.card, overflow: 'hidden', pointerEvents: 'auto' }
					: { position: 'fixed', left: '8px', top: '8px', width: 'min(680px, calc(100vw - 32px))', height: 'calc(100vh - 16px)', zIndex: 60, display: 'flex', flexDirection: 'column', border: '1px solid ' + C.line, borderRadius: '8px', background: C.card, overflow: 'hidden', pointerEvents: 'auto' },
			}, [
				h('div', { key: 't', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 9px', borderBottom: '1px solid ' + C.line, font: '12px/1.4 ' + FONT, color: C.text } }, [
					h('span', { key: 'n', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, heading + suffix),
					h('button', {
						key: 'd', type: 'button', 'aria-label': compact ? '展开全部卡片' : '收起其余卡片',
						onClick: () => setCompact((value) => !value),
						style: { flex: '0 0 auto', border: 0, background: 'transparent', color: C.muted, cursor: 'pointer', font: '11px/1.4 ' + FONT, padding: 0 },
					}, compact ? '展开全部' : '收起其余'),
					sidebar ? null : h('button', { key: 'x', type: 'button', 'aria-label': '关闭局部视图', onClick: onClose, style: { border: 0, background: 'transparent', color: C.muted, cursor: 'pointer', font: '14px/1' } }, '×'),
				]),
				h('div', { key: 'c', ref: listRef, style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 0 2px' } },
					list.length === 0
						? h('div', { style: { padding: '10px', color: C.muted, font: '12px/1.5 ' + FONT } }, '导轨当前没有可显示的节点')
						: list.map((card) => h(LocalCard, { key: card.key, card, active: card.key === activeKey, selected: card.key === focusKey, compact, onJump }))),
			])
		}

		/**
		 * 右侧栏里的局部页。
		 *
		 * Rail 把这一帧展开的节点卡片发布到 panel-bridge；这里不再自己找树节点。
		 * 服务晚到 / 树还没算好时给空态，不抛错。
		 */
		function SidebarLocalView(props) {
			const api = (props && props.api) || {}
			const useTabInfo = props && props.useTabInfo
			let info
			try {
				info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
			} catch {
				info = undefined
			}
			const params = (info && info.tab && info.tab.navigation && info.tab.navigation.params) || {}
			const [shared, setShared] = react.useState(() => panelState())
			react.useEffect(() => subscribePanel(() => setShared(panelState())), [])
			const [panelKey, setPanelKey] = react.useState(() => panelFocus())
			react.useEffect(() => subscribePanelFocus(setPanelKey), [])

			const cards = Array.isArray(shared.cards) && shared.cards.length > 0
				? shared.cards
				: Array.isArray(params.cards) ? params.cards : []
			// 右侧栏 tab 在宿主重启后可能只剩类型、没有 navigation.params。
			// 这时用 rail 发布的 cards / focusKey 恢复焦点，别让整页只剩一句"没有焦点轮次"。
			const wantedSession = params.session === undefined ? shared.sessionId : params.session
			const wantedKey = params.key === undefined ? shared.focusKey : params.key
			const fallback = cards.find((card) => card.sessionId === wantedSession && card.key === wantedKey)
				|| cards.find((card) => card.key === wantedKey)
				|| cards[0]
			const sessionId = wantedSession === undefined ? (fallback === undefined ? undefined : fallback.sessionId) : wantedSession
			const turn = params.turn === undefined ? (fallback === undefined ? undefined : fallback.turn) : params.turn
			if (sessionId === undefined || turn === undefined) {
				return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '对话局部：在左侧对话树上中键点一个节点')
			}
			if (cards.length === 0) {
				return h('div', { style: { padding: '12px', color: C.muted, font: '12px/1.5 ' + FONT } }, '导轨当前没有可显示的节点')
			}
			const selected = cards.find((card) => card.key === wantedKey && card.sessionId === sessionId)
			const activeKey = (selected === undefined ? fallback : selected).key
			return h(LocalPanel, {
				variant: 'sidebar',
				cards,
				activeKey,
				focusKey: panelKey,
				onJump: (card) => api.jump(card.sessionId, card.turn, card.seq),
				onClose: () => {
					const actions = info && info.tab && info.tab.actions
					if (actions && typeof actions.close === 'function') actions.close()
				},
			})
		}

		// ===== ui-settings.js ==========================================

		/**
		 * 设置 → 插件 → 插件配置 里的那张卡。
		 *
		 * 容器归我们自己画：宿主只铺一个 `<ul>` 再按 namespace 派发，所以根元素**必须是 `<li>`**。
		 */

		/**
		 * 宿主设置卡片的设计令牌，照抄 ui-settings-plugins 的 PluginCard / fields。
		 * 值全是 `--dsw-alias-*` 变量而不是写死的色号 —— 换主题时跟着一起变。
		 */
		const S = {
			card: (open, hover) => ({
				listStyle: 'none', borderWidth: '.5px', borderStyle: 'solid',
				borderColor: open || hover ? 'var(--dsw-alias-label-dimmed)' : 'var(--dsw-alias-border-l4)',
				background: open ? 'var(--dsw-alias-bg-layer-2)' : 'var(--dsw-alias-bg-layer-3)',
				borderRadius: '16px', transition: 'border-color .16s, background .16s',
			}),
			header: {
				appearance: 'none', width: '100%', font: 'inherit', color: 'inherit', textAlign: 'left',
				cursor: 'pointer', background: 'none', border: 0, borderRadius: '12px',
				display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px',
			},
			headText: { display: 'flex', flexDirection: 'column', flex: 1, gap: '4px', minWidth: 0 },
			name: { color: 'var(--dsw-alias-label-primary)', fontSize: '15px', fontWeight: 600, lineHeight: 1.4 },
			description: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '13px', lineHeight: 1.5 },
			chevron: (open) => ({ flex: 'none', color: 'var(--dsw-alias-label-tertiary)', transition: 'transform .16s', transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }),
			body: { borderTop: '.5px solid var(--dsw-alias-border-l2)', margin: '0 16px', paddingBottom: '10px' },
			// 每个标量参数占网格里的一格：标签在左、读数 / 控件在右。
			// 网格按 260px 起排，宽屏一行两项，窄屏自动退回一项 —— 不再一项占一整行。
			grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', columnGap: '20px', alignItems: 'start' },
			full: { gridColumn: '1 / -1', minWidth: 0 },
			field: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '5px 0', minWidth: 0 },
			fieldLine: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '26px' },
			stepper: { display: 'flex', alignItems: 'center', gap: '2px', flex: 'none' },
			stepButton: (on) => ({ width: '22px', height: '24px', padding: 0, font: '13px/1 inherit', color: 'var(--dsw-alias-label-secondary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'pointer' : 'default', opacity: on ? 1 : 0.5 }),
			stepInput: (on) => ({ width: '58px', height: '24px', boxSizing: 'border-box', padding: '0 4px', textAlign: 'center', font: 'inherit', fontSize: '12px', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-primary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'text' : 'default' }),
			textInput: (on) => ({ width: '150px', height: '24px', boxSizing: 'border-box', padding: '0 7px', font: 'inherit', fontSize: '12px', color: 'var(--dsw-alias-label-primary)', background: 'none', borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '5px', cursor: on ? 'text' : 'default' }),
			fieldHead: { display: 'flex', alignItems: 'center', gap: '8px' },
			label: { flex: 1, minWidth: 0, color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: 500, lineHeight: 1.5 },
			value: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontVariantNumeric: 'tabular-nums' },
			tag: { border: '.5px solid var(--dsw-alias-border-l4)', borderRadius: '6px', padding: '0 6px', fontSize: '11px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
			reset: { font: 'inherit', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', background: 'none', border: 'none', padding: 0, fontSize: '12px', lineHeight: 1.5 },
			action: (on) => ({
				height: '26px', padding: '0 10px', font: 'inherit', fontSize: '12px', lineHeight: '1.4',
				color: 'var(--dsw-alias-label-primary)', background: 'none', cursor: on ? 'pointer' : 'default',
				borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '6px',
				opacity: on ? 1 : 0.55,
			}),
			range: (on) => ({ width: '100%', height: '34px', accentColor: 'var(--dsw-alias-brand-primary)', cursor: on ? 'pointer' : 'default' }),
			// 开关：一条 34×20 的轨道，圆钮左右滑。开着用品牌色，关着用宿主的"压暗"灰。
			toggle: (checked, on) => ({
				flex: 'none', width: '34px', height: '20px', padding: '2px', boxSizing: 'border-box', border: 0, borderRadius: '10px',
				display: 'flex', alignItems: 'center', cursor: on ? 'pointer' : 'default', transition: 'background .16s',
				background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-dimmed)', opacity: on ? 1 : 0.6,
			}),
			knob: (checked) => ({
				display: 'block', width: '16px', height: '16px', borderRadius: '50%', background: '#fff',
				boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'transform .16s', transform: checked ? 'translateX(14px)' : 'translateX(0)',
			}),
			// 显示范围那一排：两种量法各占一半，左右并排。**二选一**要一眼看得出来 ——
			// 选中的那半有亮边框，没选中的那半整体压暗；滑杆两边都能拖，拖谁就选谁。
			two: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' },
			half: (picked) => ({
				display: 'flex', flexDirection: 'column', gap: '2px', padding: '6px 8px 2px', minWidth: 0,
				borderWidth: '.5px', borderStyle: 'solid', borderRadius: '10px',
				borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
				background: picked ? 'var(--dsw-alias-bg-layer-2)' : 'none',
				opacity: picked ? 1 : 0.62, transition: 'opacity .16s, border-color .16s, background .16s',
			}),
			mode: (on) => ({
				appearance: 'none', font: 'inherit', fontSize: '12px', lineHeight: 1.5, textAlign: 'left',
				display: 'flex', alignItems: 'center', gap: '6px', padding: 0, border: 0, background: 'none',
				color: 'var(--dsw-alias-label-primary)', cursor: on ? 'pointer' : 'default',
			}),
			tick: (picked) => ({
				flex: 'none', width: '10px', height: '10px', borderRadius: '50%', boxSizing: 'border-box',
				borderWidth: picked ? '3px' : '1px', borderStyle: 'solid',
				borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-dimmed)',
			}),
			read: { marginLeft: 'auto', color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' },
			pair: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
			swatch: (on) => ({ flex: '0 0 56px', height: '26px', padding: 0, border: 'none', background: 'none', cursor: on ? 'pointer' : 'default' }),
			picks: { display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' },
			// 最近字符可能 15 个：一行横着放，放不下就横向滚，不把卡片撑成好几行。
			recent: { display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', minWidth: 0, flex: '1 1 120px', paddingBottom: '2px' },
			// 形状按钮：里面画的就是那个形状本身，所以按钮上不写任何字
			chip: (picked, on) => ({
				appearance: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
				width: '28px', height: '28px', padding: 0, cursor: on ? 'pointer' : 'default', overflow: 'hidden',
				borderWidth: '.5px', borderStyle: 'solid',
				borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
				background: picked ? 'var(--dsw-alias-bg-layer-2)' : 'none',
				borderRadius: '6px',
			}),
			own: (picked, on) => ({
				width: '58px', height: '26px', boxSizing: 'border-box', font: 'inherit', fontSize: '12px',
				textAlign: 'center', color: 'var(--dsw-alias-label-primary)', background: 'none',
				borderWidth: '.5px', borderStyle: 'solid',
				borderColor: picked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l4)',
				borderRadius: '6px', cursor: on ? 'text' : 'default',
			}),
			hint: { color: 'var(--dsw-alias-label-tertiary)', margin: 0, fontSize: '12px', lineHeight: 1.5 },
			// 分类之间是一条真分割线；标题和说明并在一行，省掉两行竖向留白。
			divider: { border: 0, borderTop: '.5px solid var(--dsw-alias-border-l2)', margin: '12px 0 0' },
			group: { marginTop: '2px' },
			groupHead: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '2px 10px', margin: '10px 0 4px' },
			groupTitle: { margin: 0, color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontWeight: 600, letterSpacing: '.02em' },
			groupHint: { flex: '1 1 260px', margin: 0, color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px', lineHeight: 1.5 },
			// 某一行的形状选到单字符图标之后，尺寸就紧跟在形状格子后面，不再另起一组。
			inline: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '2px' },
			// 字符 / 图片两种覆盖并到同一行：能并排就并排，放不下再换行。
			cover: { display: 'flex', alignItems: 'center', gap: '8px 14px', flexWrap: 'wrap', marginTop: '2px' },
			inlineLabel: { flex: 'none', color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: 1.5 },
			select: (on) => ({
				flex: 'none', height: '26px', padding: '0 6px', font: 'inherit', fontSize: '12px',
				color: 'var(--dsw-alias-label-primary)', background: 'none', cursor: on ? 'pointer' : 'default',
				borderWidth: '.5px', borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l4)', borderRadius: '6px',
			}),
			note: { color: 'var(--dsw-alias-label-tertiary)', margin: '12px 0 0', fontSize: '12px', lineHeight: 1.5 },
		}

		/** 和宿主同款的 14px 折角箭头（IconChevronDownOutline14）。 */
		function Chevron(props) {
			return h(
				'svg',
				{ width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': true, style: S.chevron(props.open) },
				h('path', { d: 'M3.5 5.5 L7 9 L10.5 5.5', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round' }),
			)
		}

		/**
		 * 设置 → 插件 → 插件配置 里的那张卡。
		 *
		 * 容器归我们自己画 —— 宿主的契约是"带前端的插件自己拥有自己的卡"，它只铺一个
		 * `<ul>` 再按 namespace 派发，所以这里**必须是 `<li>`**，样式也照抄 PluginCard：
		 * 收起时只有标题+说明+箭头，点开才露出控件。
		 *
		 * 0.2 起的宿主没有那个 `<ul>`：这张卡自己占设置导航里的一节（`settings.section`），
		 * 那时 `props.section` 为真 —— 根元素换成 `<div>`（`<li>` 不能没有列表），
		 * 而且一进来就是展开的：整节就这一张卡，还要人再点一下才露控件就多余了。
		 * @param props.store - 半径 store
		 * @param props.section - 是不是独占一节（0.2 的宿主）
		 */
		/**
		 * 数值设置：直接填，或者用左右键 / `<` `>` 键按档位调。
		 *
		 * 不再画一整条 34px 高的滑杆 —— 一屏十几个参数时那样太占地方。
		 * 允许填档位表以外的合法值（比如行高 23px）；填坏了回退到最近的档位。
		 * @param props.spec - FIELDS 里的一项
		 * @param props.value - 当前值
		 * @param props.disabled - 设置不可写
		 * @param props.onSet - 提交新值
		 */
		function Stepper(props) {
			const { spec, value, disabled, onSet } = props
			const [text, setText] = react.useState(String(value))
			const editing = react.useRef(false)
			const steps = spec.steps || []
			const low = steps.length > 0 ? Math.min(...steps) : 0
			const high = steps.length > 0 ? Math.max(...steps) : 0

			react.useEffect(() => {
				if (!editing.current) setText(String(value))
			}, [value])

			const nearest = (n) => {
				if (!Number.isFinite(n)) return value
				const clamped = Math.max(low, Math.min(high, n))
				if (spec.accept(clamped)) return clamped
				return steps.reduce((best, step) => (Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best), steps[0] === undefined ? value : steps[0])
			}
			const commit = (raw) => {
				const n = Number(raw)
				const next = nearest(n)
				setText(String(next))
				if (next !== value) onSet(next)
			}
			const bump = (direction) => {
				const at = steps.indexOf(value)
				if (steps.length === 0) return
				const from = at >= 0 ? at : steps.reduce((best, step, index) => (Math.abs(step - value) < Math.abs(steps[best] - value) ? index : best), 0)
				const next = steps[Math.max(0, Math.min(steps.length - 1, from + direction))]
				setText(String(next))
				if (next !== value) onSet(next)
			}
			return h('div', { key: 'st', style: S.stepper }, [
				h('button', { key: 'l', type: 'button', disabled: !disabled ? false : true, 'aria-label': `减小${spec.label}`, style: S.stepButton(!disabled), onClick: () => bump(-1) }, '<'),
				h('input', {
					key: 'i', type: 'number', value: text, disabled: disabled, 'aria-label': spec.label,
					min: low, max: high, inputMode: 'numeric', style: S.stepInput(!disabled),
					onFocus: () => { editing.current = true },
					onBlur: (event) => { editing.current = false; commit(event.target.value) },
					onKeyDown: (event) => {
						if (event.key === 'Enter') { event.preventDefault(); commit(event.target.value); event.target.blur() }
						else if (event.key === '<' || event.key === 'ArrowLeft' || event.key === 'ArrowDown') { event.preventDefault(); bump(-1) }
						else if (event.key === '>' || event.key === 'ArrowRight' || event.key === 'ArrowUp') { event.preventDefault(); bump(1) }
						else if (event.key === 'Escape') { event.preventDefault(); setText(String(value)); event.target.blur() }
					},
					onChange: (event) => setText(event.target.value),
				}),
				h('button', { key: 'r', type: 'button', disabled: !disabled ? false : true, 'aria-label': `增大${spec.label}`, style: S.stepButton(!disabled), onClick: () => bump(1) }, '>'),
			])
		}

		/** 按字段名查设置项；分类表只存名字，渲染时从 FIELDS 取完整定义。 */
		const FIELD_BY = new Map(FIELDS.map((spec) => [spec.field, spec]))

		function SettingsCard(props) {
			const store = props.store || {}
			const state = useObservable(store) || {}
			const section = props.section === true
			const [open, setOpen] = react.useState(section)
			const [hover, setHover] = react.useState(false)
			const [failed, setFailed] = react.useState('')
			// 「重构最近工作区」的进行状态。补全完成后会把处理过的工作区写回 localStorage。
			const [backfill, setBackfill] = react.useState({ busy: false, text: '', done: 0, total: 0 })
			const recentWorkspaces = readRecentWorkspaces()
			// 「分支摘要模型」的候选项。只读宿主 /models；拿不到就保留手填输入框。
			const [modelGroups, setModelGroups] = react.useState([])
			react.useEffect(() => {
				let live = true
				Promise.resolve(getJson('/models'))
					.then((body) => { if (live && body && Array.isArray(body.providers)) setModelGroups(body.providers) })
					.catch(() => {})
				return () => { live = false }
			}, [])
			const dark = useColorScheme()
			// 只为一件事：iOS 上聚焦小于 16px 的输入框会把整页放大过去（见 NameField 那条注释）。
			const canHover = useHover()

			const on = state.writable === true
			const values = state.values || {}
			const user = state.user || {}
			const write = (run) => {
				setFailed('')
				Promise.resolve()
					.then(run)
					.catch((error) => setFailed(String((error && error.message) || error)))
			}

			// 本地回显。写设置要绕 host 转一圈，拖色板时那一圈跟不上手 ——
			// 读数和预览会一直停在旧值上，看着就是"调完下面没跟着变"。
			// 所以先本地记一份立刻画上，等设置真的回到这个值再撤掉。
			const [draft, setDraft] = react.useState({})
			react.useEffect(() => {
				setDraft((now) => {
					const next = {}
					let dirty = false
					for (const field of Object.keys(now)) {
						if (values[field] === now[field]) dirty = true
						else next[field] = now[field]
					}
					return dirty ? next : now
				})
			}, [values])

			/** 取一项的当前值：优先本地回显，其次设置，存的认不得就用默认。 */
			const valueOf = (field) => {
				if (draft[field] !== undefined) return draft[field]
				const spec = FIELD_BY.get(field)
				// 颜色和形状没被亲手改过时，实际画上去的是**方案色**（themeFrom 的规矩），
				// 这里也得显示方案色 —— 否则色板上写着 A、树上画的是 B，还以为坏了
				if (spec.kind === 'color' || spec.kind === 'shape') return themeFrom(values, user)[field]
				return spec.accept(values[field]) ? values[field] : spec.fallback
			}

			/**
			 * 改一项：立刻回显，再写进设置。写失败就把回显撤掉，别让界面撒谎。
			 * @param field - 字段名
			 * @param next - 新值
			 */
			const put = (field, next) => {
				setDraft((now) => Object.assign({}, now, { [field]: next }))
				write(() =>
					Promise.resolve(store.set(field, next)).catch((error) => {
						setDraft((now) => {
							const back = Object.assign({}, now)
							delete back[field]
							return back
						})
						throw error
					}),
				)
			}

			/**
			 * 还原一项：回显也一起清掉。
			 * @param fields - 字段名
			 */
			const clear = (fields) => {
				setDraft((now) => {
					const back = Object.assign({}, now)
					for (const field of fields) delete back[field]
					return back
				})
				write(() => Promise.all(fields.map((field) => store.reset(field))))
			}

			/** 标题那一行：名字 + 读数 + 已修改 / 重置。`fields` 里任意一项被改过就算改过。 */
			const head = (label, text, fields) => {
				const changed = fields.some((field) => user[field] === true)
				return h('div', { key: 'hd', style: S.fieldHead }, [
					h('label', { key: 'l', style: S.label }, label),
					// 空字符串 = 这一项的值已经在控件里看得见了，标题栏不再重复一遍。
					// 颜色行就是这种：右边那个框里写着 #FFD43B，标题栏再写一遍纯属冗余（用户 提的）。
					text === '' ? null : h('span', { key: 'v', style: S.value }, text),
					changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
					changed
						? h('button', {
								key: 'r', type: 'button', style: S.reset, disabled: !on,
								onClick: () => clear(fields),
							}, '重置')
						: null,
				])
			}

			/** 数值项：一行放完 —— 标签 + 输入框 + `<` / `>`，鼠标点或键盘调都行。 */
			const row = (spec) => {
				const now = valueOf(spec.field)
				const changed = user[spec.field] === true
				return h('div', { key: spec.field, style: S.field }, [
					h('div', { key: 'hd', style: S.fieldLine }, [
						h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
						h(Stepper, { spec, value: now, disabled: !on, onSet: (next) => put(spec.field, next) }),
						changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
						changed ? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置') : null,
					]),
				])
			}

			/** 文本项：一行输入；回车 / 失焦提交，空值退回默认。 */
			const textRow = (spec) => {
				const draft = textDraft[spec.field]
				const now = draft === undefined ? String(valueOf(spec.field)) : draft
				const changed = user[spec.field] === true
				const commit = (raw) => {
					const value = String(raw || '').trim()
					setTextDraft((old) => { const next = Object.assign({}, old); delete next[spec.field]; return next })
					if (value === '') clear([spec.field])
					else put(spec.field, value)
				}
				return h('div', { key: spec.field, style: S.field }, [
					h('div', { key: 'hd', style: S.fieldLine }, [
						h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
						changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
						changed
							? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
							: null,
						h('input', {
							key: 'i', type: 'text', value: now, disabled: !on, 'aria-label': spec.label,
							style: S.textInput(on), placeholder: spec.placeholder || 'prompt / hdl / provider id',
							onChange: (event) => setTextDraft((old) => Object.assign({}, old, { [spec.field]: event.target.value })),
							onBlur: (event) => commit(event.target.value),
							onKeyDown: (event) => { if (event.key === 'Enter') commit(event.target.value) },
						}),
					]),
				])
			}

			/** 模型项：一个可手填、也可从宿主模型目录里挑的输入框。 */
			const modelRow = (spec) => {
				const draft = textDraft[spec.field]
				const now = draft === undefined ? String(valueOf(spec.field)) : draft
				const changed = user[spec.field] === true
				const id = 'forest-branch-models'
				const commit = (raw) => {
					const value = String(raw || '').trim()
					setTextDraft((old) => { const next = Object.assign({}, old); delete next[spec.field]; return next })
					if (value === '') clear([spec.field])
					else put(spec.field, value)
				}
				const options = []
				for (const group of modelGroups) {
					if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
					for (const model of group.models) {
						if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue
						const value = `${group.provider}/${model.id}`
						options.push(h('option', { key: value, value }, `${group.name || group.provider} · ${model.name || model.id}`))
					}
				}
				return h('div', { key: spec.field, style: S.field }, [
					h('div', { key: 'hd', style: S.fieldLine }, [
						h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
						changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
						changed
							? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
							: null,
						h('input', {
							key: 'i', type: 'text', value: now, disabled: !on, 'aria-label': spec.label, list: id,
							style: S.textInput(on), placeholder: spec.placeholder || '',
							onChange: (event) => setTextDraft((old) => Object.assign({}, old, { [spec.field]: event.target.value })),
							onBlur: (event) => commit(event.target.value),
							onKeyDown: (event) => { if (event.key === 'Enter') commit(event.target.value) },
						}),
					]),
					h('datalist', { key: 'dl', id }, options),
				])
			}

			/** 开关项：标题一行，开关就在这一行右边（没有读数，开关本身就是读数）。 */
			const flag = (spec) => {
				const now = valueOf(spec.field) === true
				const changed = user[spec.field] === true
				return h('div', { key: spec.field, style: S.field }, [
					h('div', { key: 'hd', style: S.fieldLine }, [
						h('label', { key: 'l', style: S.label, title: spec.hint || spec.label }, spec.label),
						changed ? h('span', { key: 'g', style: S.tag }, '已修改') : null,
						changed
							? h('button', { key: 'r', type: 'button', style: S.reset, disabled: !on, onClick: () => clear([spec.field]) }, '重置')
							: null,
						h('button', {
							key: 's', type: 'button', role: 'switch', 'aria-checked': now, 'aria-label': spec.label,
							disabled: !on, style: S.toggle(now, on),
							onClick: () => put(spec.field, !now),
						}, h('span', { style: S.knob(now) })),
					]),
				])
			}

			/**
			 * 形状选择器：按钮里**画出形状本身**，不写"圆形""菱形"这种字，
			 * 而且跟着这一行选的颜色走 —— 按钮上看到的就是节点将来的样子。
			 * 预设后面跟两格自定义：传图片，或者填一个字符。
			 */
			// 「填字」那个框自己拿草稿 + 认拼字，理由见下面那段 ⚠️
			// ⚠️ 名字别和上面那个色值回显用的 `draft` 撞 —— 两件事，两份状态。
			const [textDraft, setTextDraft] = react.useState({})
			const [glyph, setGlyph] = react.useState(null)
			// 每种节点类型有自己的 Unicode 候选表；不把一份全局候选铺到所有形状行下面。
			const [recent, setRecent] = react.useState(() => {
				const out = {}
				for (const row of [...SHAPE_ROWS, ...SPECIAL_SHAPE_ROWS]) out[row.char] = readRecentChars(row.char)
				return out
			})
			const recentOf = (field) => (Array.isArray(recent[field]) ? recent[field] : [])
			const remember = (field, one) => setRecent((now) => Object.assign({}, now, { [field]: rememberChar(field, one) }))
			const composing = react.useRef(false)
			/** 拼字落地：按码点裁到上限再写进设置。空了就清掉这一项，回到默认。 */
			const land = (field, raw, commit = put) => {
				const cut = [...String(raw)].slice(0, GLYPH_STORE_MAX).join('').trim()
				setGlyph({ field, value: cut })
				if (cut === '') commit(field, '')
				else {
					commit(field, cut)
					remember(field, cut)
				}
			}

			const iconSizeFor = (state) => {
				const values = { iconSize: valueOf('iconSize') }
				for (const one of ICON_OVERRIDES) values[one.field] = valueOf(one.field)
				return iconSizeOf(values, state)
			}
			const cssShapes = (field, now, color, dashed, extra, iconPx = iconSizeFor(), pick = put) =>
				h('div', { key: 'sp', style: S.picks }, [
					// 额外那几格：目前只有收藏那一行的五角星。它**故意不在 SHAPES 里**
					// （进了就会出现在四个角色的选择器里，"哪个是收藏"当场失效），
					// 所以预览得走 favShape 解，不然画出来是个圆。
					...(extra || []).map((one) =>
						h('button', {
							key: one, type: 'button', disabled: !on, title: one,
							style: S.chip(now === one, on),
							onClick: () => pick(field, one),
						}, preview(one, color, 13, dashed, favShape(one), undefined, iconPx)),
					),
					...PICK_SHAPES.map((one) =>
						h('button', {
							key: one.value, type: 'button', disabled: !on, title: one.value,
							style: S.chip(now === one.value, on),
							onClick: () => pick(field, one.value),
						}, preview(one.value, color, 13, dashed, undefined, undefined, iconPx)),
					),
				])

			/** 字符覆盖：一个输入框 + 全局最近 15 个。单字符是图标，多字符是带框标签。 */
			const charPicker = (field, now, commit = put) => h('div', { key: 'ch', style: S.inline }, [
				h('span', { key: 'l', style: S.inlineLabel }, '字符'),
				// Unicode 图标 / 填字：单个字符或 emoji 直接画成图标；两个字以上变成带框标签。
				// ⚠️ 这个框和详情卡里那个「字」框是**同一套规矩**，别只改一边：
				//    · 不挂 maxLength —— 中文是先把拼音打进框里再换成汉字的，
				//      "zhongguo" 八个字符才换来两个字，挂上限就永远拼不出来
				//    · 拼字期间只改草稿，一个字节都不写设置（写一次就整棵树重画，
				//      那一圈落在拼字中途会把候选冲掉 —— 用户 在详情卡那个框里报过）
				//    · 上限在**落地之后**按码点裁，见 land
				h('input', {
					key: 'own', type: 'text', disabled: !on,
					value: glyph !== null && glyph.field === field ? glyph.value : now,
					placeholder: 'Unicode / 填字', title: '粘贴一个 Unicode 图标或 emoji；单字符直接画图标，多字符加字框。',
					autoCapitalize: 'off', autoCorrect: 'off',
					style: Object.assign({}, S.own(now !== '', on), canHover ? {} : { fontSize: '16px' }),
					onCompositionStart: () => { composing.current = true },
					onCompositionEnd: (event) => {
						composing.current = false
						land(field, event.target.value, commit)
					},
					onBlur: () => {
						composing.current = false
						setGlyph((one) => (one !== null && one.field === field ? null : one))
					},
					onChange: (event) => {
						if (composing.current) return setGlyph({ field, value: event.target.value })
						land(field, event.target.value, commit)
					},
				}),
				h('div', { key: 'recent', style: S.recent }, recentOf(field).map((one) => h('button', {
					key: `r-${one}`, type: 'button', disabled: !on, title: `用 ${one}`,
					style: S.chip(now === one, on),
					onClick: () => {
						setGlyph({ field, value: one })
						commit(field, one)
						remember(field, one)
					},
				}, one))),
			])

			/** 图片覆盖：一个上传入口。选完在浏览器里缩成 PNG 再交给 host，见 shrink()。 */
			const imagePicker = (field, now, color, iconPx = iconSizeFor(), commit = put) => h('div', { key: 'im', style: S.inline }, [
				h('span', { key: 'l', style: S.inlineLabel }, '图片'),
				h('label', {
					key: 'img',
					title: `传一张图当节点。png / jpg / webp / svg 都行，会等比缩到 ${ICON_EDGE}×${ICON_EDGE}`,
					style: S.chip(String(now).startsWith(PICTURE), on),
				}, [
					String(now).startsWith(PICTURE)
						? preview(now, color, 15, false, undefined, undefined, iconPx)
						// ⚠️ 别放 emoji —— 这里一度是 🖼，在 用户 那台 Windows 上是个豆腐块。
						//    详情卡里那颗同理，两处要一起改。
						: h('span', { key: 'p', style: { fontSize: '13px', lineHeight: 1, color: 'var(--dsw-alias-label-secondary)' } }, '+'),
					h('input', {
						key: 'f', type: 'file', accept: 'image/*', disabled: !on,
						style: { display: 'none' },
						onChange: (event) => {
							const file = event.target.files && event.target.files[0]
							event.target.value = '' // 同一个文件再传一次也要触发
							if (file === undefined || file === null) return
							write(() => upload(file).then((value) => commit(field, value)))
						},
					}),
				]),
				String(now).startsWith(PICTURE)
					? h('button', {
						key: 'rm', type: 'button', disabled: !on, title: '移除图片',
						style: S.chip(false, on),
						onClick: () => commit(field, ''),
					}, '×')
					: null,
			])

			/**
			 * 线型选择：下拉 + 一颗小圆的轮廓预览。
			 *
			 * 预览特意画成**形状**而不是一条横线 —— 线型画的是圆 / 方 / 菱形 / 多边形的
			 * 轮廓，不是额外套一圈边框。让用户在设置里看到的就是树上那个边的样子。
			 */
			const linePicker = (field, color) => {
				const now = valueOf(field)
				return h('div', { key: 'ln', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
					preview('circle', color, 14, now === 'dashed'),
					h('select', {
						key: 'v', value: now, disabled: !on, style: S.select(on), 'aria-label': '线型',
						onChange: (event) => put(field, event.target.value),
					}, LINES.map((one) => h('option', { key: one.value, value: one.value }, one.label))),
				])
			}

			/**
			 * 压缩 / 摘要状态的一行：**只有形状**，没有颜色也没有线型。
			 * 预览色借原插件对应角色的颜色，只为让形状看得清，不是把颜色写进这一维。
			 */
			const shapeRow = (spot) => {
				const tint = spot.key === 'compact' ? valueOf('compactColor')
					: spot.key === 'empty' ? valueOf('emptyColor')
						: spot.key === 'favorite' ? valueOf('favoriteColor')
							: valueOf('normalColor')
				const override = ICON_OVERRIDES.find((one) => one.key === spot.key)
				const layers = shapeLayersOf(spot, values, user, draft)
				const isIcon = shapeSpec(layers.effective).icon === true
				const fields = override === undefined ? [spot.shape, spot.char, spot.image] : [spot.shape, spot.char, spot.image, override.field]
				return h('div', { key: spot.key, style: S.field }, [
					head(spot.label, '', fields),
					// 形状、字号和两种覆盖压进同一块：形状选完紧跟着就是“用多大”，不用再往下找。
					h('div', { key: 'sh', style: S.inline, role: 'group', 'aria-label': '形状' }, [
						cssShapes(spot.shape, layers.shape, tint, spot.key === 'empty', spot.extra, iconSizeFor(spot.key)),
						iconSizeControl(override, isIcon),
					]),
					h('div', { key: 'cv', style: S.cover }, [
						charPicker(spot.char, layers.char),
						imagePicker(spot.image, layers.image, tint, iconSizeFor(spot.key)),
					]),
					h('p', { key: 'p', style: S.hint }, spot.hint),
				])
			}

			/**
			 * 一个状态的图标字号覆盖。只在它当前形状是单字符 Unicode / emoji 图标时出现，
			 * 紧跟在形状格子后面 —— 形状选了图标，尺寸就是同一个决定的下一半。
			 */
			const iconSizeControl = (one, active) => {
				if (one === undefined || !active) return null
				const raw = valueOf(one.field)
				const base = iconSizeFor()
				return h('div', { key: 'sz', style: S.inline }, [
					h('label', { key: 'l', style: S.inlineLabel }, '图标字号'),
					h('select', {
						key: 'v', value: String(raw), disabled: !on,
						'aria-label': `${one.label}图标字号`,
						style: S.select(on),
						onChange: (event) => put(one.field, Number(event.target.value)),
					}, [
						h('option', { key: 'auto', value: '0' }, `跟随全局（${base}px）`),
						...ICON_STEPS.map((step) => h('option', { key: step, value: String(step) }, `${step}px`)),
					]),
				])
			}

			/** 原插件自带的那几行：**颜色 + 线型**，形状不在这儿。 */
			const inkRow = (spot) => {
				const color = valueOf(spot.color)
				return h('div', { key: spot.key, style: S.field }, [
					head(spot.label, '', [spot.color, spot.line]),
					h('div', { key: 'bd', style: S.pair }, [
						h('input', {
							key: 'c', type: 'color', value: color, disabled: !on, style: S.swatch(on),
							onChange: (event) => put(spot.color, event.target.value),
						}),
						// 取色盘只给三个十进制数字，而人手里的色值都是六位十六进制
						h(HexField, { key: 'hex', value: color, disabled: !on, onPick: (value) => put(spot.color, value) }),
						linePicker(spot.line, color),
					]),
					h('p', { key: 'p', style: S.hint }, spot.hint),
				])
			}

			/**
			 * 补全最近访问过的工作区：重拉大纲 + 按当前模型补分支摘要。
			 * 真正的请求在 apply.js 的 `backfillRecent` 里；这里只负责按钮状态和进度。
			 */
			const runBackfill = () => {
				if (typeof props.onBackfillRecent !== 'function' || backfill.busy) return
				setBackfill({ busy: true, text: '正在准备…', done: 0, total: 0 })
				const progress = (info) => {
					if (info === undefined || info === null) return
					const at = `${info.index + 1}/${info.total}`
					setBackfill({
						busy: true,
						done: info.stage === 'discover' ? 0 : info.index + 1,
						total: info.stage === 'discover' ? 0 : info.total,
						text: info.stage === 'summaries'
							? `补摘要 ${at}：${info.cwd}（${info.count} 条分支）`
							: info.stage === 'discover'
								? '正在发现最近工作区…'
								: `重建大纲 ${at}：${info.cwd}`,
					})
				}
				Promise.resolve()
					.then(() => props.onBackfillRecent(valueOf('branchSummaryModel'), progress))
					.then((result) => {
						const done = result || {}
						const failed = (done.failed || 0) + (done.failedWorkspaces || 0)
						setBackfill({
							busy: false,
							done: 0,
							total: 0,
							text: done.aborted
								? `已中止（${done.abortReason || '模型连续失败'}）：${done.workspaces || 0} 个工作区 / ${done.sessions || 0} 条分支，更新 ${done.updated || 0}，失败 ${failed}`
								: `完成：${done.workspaces || 0} 个工作区 / ${done.sessions || 0} 条分支，更新 ${done.updated || 0}，失败 ${failed}`,
						})
					})
					.catch((error) => setBackfill({ busy: false, done: 0, total: 0, text: `重构失败：${String((error && error.message) || error)}` }))
			}
			const backfillRow = () => {
				const count = recentWorkspaces.length
				const disabled = backfill.busy || typeof props.onBackfillRecent !== 'function'
				return h('div', { key: 'backfill', style: S.field }, [
					h('div', { key: 'line', style: S.fieldLine }, [
						h('label', { key: 'l', style: S.label }, backfill.busy
							? backfill.total > 0
								? `正在处理 ${backfill.done} / ${backfill.total} 个工作区`
								: '正在准备最近工作区…'
							: `已记录 ${count} / ${WORKSPACE_RECENT_MAX} 个工作区`),
						h('button', {
							key: 'b', type: 'button', style: S.action(!disabled), disabled,
							onClick: runBackfill,
						}, backfill.busy ? '重构中…' : '开始重构'),
					]),
					backfill.text !== ''
						? h('p', { key: 's', style: S.note, role: 'status' }, backfill.text)
						: count === 0
							? h('p', { key: 's', style: S.note }, '还没有访问记录；点开始重构会按最近会话活动补足最近 15 个工作区。')
							: null,
				])
			}

			/** 一组标量参数：按分类表里的顺序排进自适应网格，宽屏一行两项。 */
			const grid = (rows, min) => h('div', {
				key: 'grid',
				style: Object.assign({}, S.grid, { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min || 260}px), 1fr))` }),
			}, rows)

			/** 分类表只存字段名；控件类型仍由 FIELDS 的 kind 决定。 */
			const scalarRows = (one) => (one.fields || []).map((field) => {
				const spec = FIELD_BY.get(field)
				if (spec === undefined) return null
				if (spec.kind === 'range') return row(spec)
				if (spec.kind === 'text') return textRow(spec)
				if (spec.kind === 'model') return modelRow(spec)
				if (spec.kind === 'switch') return flag(spec)
				return null
			}).filter((cell) => cell !== null)

			/** 一组设置的正文：标量走网格，形状 / 颜色走自己的整行控件。 */
			const sectionBody = (one) => {
				if (one.layout === 'shape') return [grid(SHAPE_ROWS.map(shapeRow), 300)]
				if (one.layout === 'ink') return [grid(INK_ROWS.map(inkRow), one.min || 280)]
				const scalar = scalarRows(one)
				if (one.layout === 'special') return [grid(SPECIAL_SHAPE_ROWS.map(shapeRow), 300), h('div', { key: 'extra' }, scalar)]
				if (one.key === 'summary') return [grid(scalar, one.min || 280), typeof props.onBackfillRecent === 'function' ? backfillRow() : null]
				return [grid(scalar, one.min || 260)]
			}

			/** 一组设置：分割线 + 标题 / 说明同一行 + 内容。 */
			const group = (one, first, rows) => h('div', { key: `g-${one.key}`, 'data-section': one.key, style: S.group }, [
				first ? null : h('hr', { key: 'divider', style: S.divider }),
				h('div', { key: 'hd', style: S.groupHead }, [
					h('p', { key: 't', style: S.groupTitle }, one.title),
					h('p', { key: 'h', style: S.groupHint }, one.hint),
				]),
				...rows,
			])

			return h(section ? 'div' : 'li', {
				style: S.card(open, hover),
				onMouseEnter: () => setHover(true),
				onMouseLeave: () => setHover(false),
			}, [
				h('button', { key: 'h', type: 'button', style: S.header, 'aria-expanded': open, onClick: () => setOpen(!open) }, [
					h('span', { key: 't', style: S.headText }, [
						h('span', { key: 'n', style: S.name }, '会话森林'),
						h('span', { key: 'd', style: S.description }, '按尺度、窗口、提示、摘要与形状分组；同类参数并排，调密度不用来回找'),
					]),
					h(Chevron, { key: 'c', open }),
				]),
				open
					? h('div', { key: 'b', style: S.body }, [
							...SETTING_SECTIONS.map((one, index) => group(one, index === 0, sectionBody(one))),
							failed === '' ? null : h('p', { key: 'e', style: S.note, role: 'status' }, `保存失败：${failed}`),
							on ? null : h('p', { key: 'w', style: S.note, role: 'status' }, `设置暂时不可写（状态 ${state.status || '未连接'}，模式 ${state.mode || '未知'}）。树按默认值画。`),
						])
					: null,
			])
		}

		// ===== autolabel.js ============================================

		/**
		 * 根节点自动图标：清洗 → 取「一个动词 + 一个名词」→ 整批按显示顺序去重。
		 *
		 * 【为什么单独一份】这段规则和画界面无关，只跟"标题里哪四个字值得当图标"有关；
		 * 而它最容易被改坏的地方恰恰是**看不见**的：三棵同名前缀的树撞成一个标签时，
		 * 界面上只是两个根节点长得一样，没人会报错。所以规则全在这里，测试
		 * `tests/test-root-label.mjs` 一条一条钉着（外加 BACKLOG T15 那张「真实样本回归」表）。
		 *
		 * 【规则是 T15 卡定死的，别自由发挥】
		 *   1. 清洗：去 markdown 标记 / 代码块 / URL / 路径 / @提及 / 括号补充 / 标点 / 行首编号；
		 *   2. 动词：`ROOT_VERBS` 小词表，最长匹配优先，命中位置越前越好；
		 *   3. 名词：动词之后**第一段中文实词**（连续 CJK，跳过虚词 / 胶水字 / 拉丁数字串），
		 *      取这一段**段首**的前 2 个 grapheme。**段内不许左右移窗口** —— 「话森」就是右移一个字
		 *      切出来的半个词，卡里明令禁止。段里有「的」时取「的」后面那一段（「会话森林的分支摘要」→ 分支）；
		 *      动词后面没有实词时（「迁到 0.3.0」这种），退到动词前面那段实词的开头 2 字；
		 *   4. 拉丁 / 数字串（`wide-dock` / `BACKLOG` / `sql-vet` / `0.3.0`）**不当名词**；
		 *      整句一个中文段都没有时才退回拉丁段的前 2 个 grapheme；
		 *   5. 客套前缀（`帮我` / `请你` / `麻烦你` / `我想` / `我要`）先剥掉；`看看` 是动词，不是名词；
		 *   6. 四字 = 动词一行 + 名词一行（`char2:` 的 `动词|名词`）；不足四字按降级链走。
		 *   7. **1+1 不出**：单字动词 + 只剩一个字的实词段读起来是被劈开的半个词（`查|验`），
		 *      跳过这一段试下一段，仍不行就走 ② / ③ 降级；1+2（`迁|宿主`）与 2+1（`验收|口`）保留。
		 *   8. 动词后接拉丁时的 4 字窗口（②）只从**连续 CJK** 里取，拉丁 / 数字一律不下场。
		 *
		 * 【为什么不做词频打分】宿主机没有分词器，2-gram 打分在中文里会切出「话森」这种半个词
		 * —— 这张卡修的正是这个毛病。宁可"动词表 + 第一段实词"这种可预测的规则，也不要看不见的启发式。
		 *
		 * 【去重】范围是同一屏森林里的树根，按显示顺序先到先得；冲突依次尝试
		 * `换下一段名词（最多 3 段）→ 换动词（下一个命中的词）→ 降成两字（动词那行）→ 降成单字`；
		 * 全都占满时给空串（退回全局根节点形状）。**绝不用"移动窗口"制造新标签**，也不加数字后缀。
		 * 手填的图标若是 1–4 个字的文字，也由调用方放进 `taken` 占位（看起来一样就是一样糟）；
		 * 全局 `char:` / `img:` 不参与抢占。
		 *
		 * @module autolabel
		 */

		/**
		 * 动词表（T15 卡原文 + 真实样本逼出来的补充）。
		 *
		 * 故意收窄到"改代码 / 改东西"这一族：它是这个插件用户真正会写的东西。
		 * 表里没有的词就当名词的一部分 —— 宁可给出一个可预测的偏题标签，也不要靠 2-gram 乱切。
		 *
		 * 补充的每一处都有实测依据（BACKLOG T15「真实样本回归」+ 下面的缺陷单）：
		 *   · `迁`：「把宿主围栏迁到 0.3.0」只有单字「迁」，表里只有「迁移」就认不出；
		 *   · `看看`：「帮我看看 llama.cpp 路由」里它是动词，不当动词就会变成名词「看看」；
		 *   · `检查` / `查验`：表里只有单字 `查`，于是这两个双字动词被**劈成**「查」+ 后一个字
		 *     （「查验 dsh-session-forest 运行状态」→ `查|验`、「执行 pshw echo 并检查工具」→ `查|工具`）。
		 *     `查` 这一族在会话标题里几乎都是双字动词，补上双字就不会再被单字条抢走；
		 *   · `定制`：「为 qwen4 与 DSH0.3.0 定制分支与配置」的动词是「定制」，
		 *     表里没有它就整句落进无动词分支（旧的无动词分支会切出 `为q|we`）；
		 *   · `查看` / `核对` / `比对`：和 `检查` / `查验` 同一族的常见写法（看现状 / 对清单 / 比两份），
		 *     用户真会这么写标题；一起补上，免得它们又被单字条 `查` 或名词段抢走。
		 *     加它们不影响任何既有样本：都是双字，只在**这两个字连在一起**时才命中，
		 *     现有标题里没有「查看」「核对」「比对」开头 / 出现的短语。
		 *
		 * ⚠️ 这里排的是"词"，命中的长短由 `wordAt` 按 grapheme 长度取最长，**跟数组顺序无关**。
		 */
		const ROOT_VERBS = [
			'修复', '适配', '迁移', '升级', '合并', '拆分', '重构', '优化', '追加', '新增',
			'删除', '移除', '回退', '排查', '检查', '查验', '查看', '验证', '测试', '清理',
			'对齐', '核对', '比对', '定制', '导出', '导入',
			'安装', '调整', '修改', '整理', '补齐', '实现', '支持', '复现', '定位', '记录',
			'归档', '打开', '关闭', '搜索', '显示', '记住', '恢复', '改成', '换成', '看看', '看下',
			'迁',
			'改', '加', '删', '写', '读', '装', '换', '补', '查', '修', '拆', '合',
		]

		/**
		 * 找名词时要跳过的虚词与语气词（T15 卡原文）。
		 *
		 * ⚠️ `的` 故意**不在这里**：它有专门的处理（「A 的 B」取 B，见 `nounSegments`），
		 *    当普通虚词跳掉的话「修复会话森林的分支摘要」会取到「会话」。
		 */
		const NOUN_SKIP_WORDS = ['了', '一下', '吧', '呢', '啊', '然后', '再', '就', '都', '也', '又', '里', '上', '下']

		/**
		 * 汉语里的"胶水字"：它们本身不构成名词，只表示对象 / 方向 / 处置。
		 *
		 * T15 卡里给的例子「把宿主围栏迁到 0.3.0」→ `迁|宿主` 逼出来的：动词后面只有
		 * 「到 0.3.0」（没有实词），真正的名词在动词前面，而它前面还挂着一个「把」。
		 */
		const GLUE_WORDS = ['把', '到', '在', '给', '让', '使', '对', '向', '从', '于', '用', '为', '与', '和', '并', '及', '或', '将', '被', '由', '往', '朝']

		/**
		 * 客套前缀：用户打字时的开场白，不是内容。
		 *
		 * 只在**标题开头**剥（「帮我看看…」→「看看…」）；出现在句子中间的「帮我」不算前缀，
		 * 那里按普通字处理。按卡里的说法，这几个和 `NOUN_SKIP_WORDS` 是一族。
		 */
		const COURTESY_PREFIXES = ['麻烦你', '请你', '帮我', '帮忙', '麻烦', '我想', '我要', '请']

		/** 默认一个标签最多几个字。设置里的 `autoRootIconChars` 只能是 1 / 2 / 4。 */
		const ROOT_LABEL_CHARS = 4

		/** 四字模式下一行几个字。 */
		const LABEL_LINE_CHARS = 2

		/** 两行标签的分隔符（和 `char2:` 形状值里的一致）。 */
		const LABEL_BREAK = '|'

		/** 去重时最多试几段名词 / 几个动词。 */
		const SEGMENT_TRY_MAX = 3
		const VERB_TRY_MAX = 3

		/** 常用汉字的码位范围（够用了：生僻字落到"非 CJK"就按拉丁处理，不会崩）。 */
		const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

		/**
		 * 复用的 grapheme 分段器。
		 *
		 * `Intl.Segmenter` 的构造很贵，而四字选词会把同一个标题反复切很多次
		 * （每个位置 × 每张词表）。以前每次 `graphemesOf` 都 new 一个，单标题 4 字模式
		 * 要构造上千个分段器，滚动重算时直接卡住主线程。构造器本身变了（测试替换 /
		 * 环境换了 Intl）才重建。
		 */
		let segmenterCtor
		let segmenter

		/**
		 * 取当前 Intl 的 grapheme 分段器；没有可用 Segmenter 时给 undefined。
		 * @returns Segmenter | undefined
		 */
		function segmenterOf() {
			if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return undefined
			if (segmenter === undefined || segmenterCtor !== Intl.Segmenter) {
				const made = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
				segmenterCtor = Intl.Segmenter
				segmenter = made
			}
			return segmenter
		}

		/**
		 * 把一段文字切成用户眼里的"一个字"。
		 *
		 * 用 `Intl.Segmenter` 而不是 `[...text]`：ZWJ 组合 emoji、带变体选择符的符号按码点切会剩半个。
		 * 老环境没有 Segmenter 就退回码点。
		 * @param text - 原文
		 * @returns grapheme 数组；空串 / undefined 给空数组
		 */
		function graphemesOf(text) {
			const raw = String(text === undefined || text === null ? '' : text)
			if (raw === '') return []
			try {
				const seg = segmenterOf()
				if (seg !== undefined) return [...seg.segment(raw)].map((one) => one.segment)
			} catch {
				/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
			}
			return [...raw]
		}

		/**
		 * 清洗标题：只留下"能当标签用"的字。
		 *
		 * 去掉的东西都有同一个性质 —— 长得像内容，读起来全是噪音：markdown 的 `**`、
		 * 反引号里的代码、链接地址、`D:\...` 这种路径、`@某人`、括号里的补充说明、
		 * 行首的 `1.` / `①` 编号、以及全部标点。
		 *
		 * ⚠️ 只去标点（`\p{P}`）和分隔符（`\p{Z}`），**不去符号**（`\p{S}`）：
		 *    emoji 是符号，标题以 🦊 开头时它就是最好的四个字之一。
		 * @param title - 会话标题 / 主对话标题
		 * @returns 清洗过的文字（可能为空串）
		 */
		function cleanTitleOf(title) {
			let text = String(title === undefined || title === null ? '' : title)
			if (text.trim() === '') return ''
			// 代码块 / 行内代码：内容读不懂，整段丢掉
			text = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ')
			// 图片 / 链接：留文字，丢地址
			text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			// URL / 路径：一个标题里混进它们，标签就只会切出 `ht` / `D:`
			text = text.replace(/\bhttps?:\/\/\S+/gi, ' ').replace(/\bwww\.\S+/gi, ' ')
			text = text.replace(/(?:^|\s)(?:[A-Za-z]:[\\/]|~?[\\/])[^\s]*/g, ' ')
			// @提及
			text = text.replace(/@[\w.-]+/g, ' ')
			// 括号补充（半角 / 全角各一套；不配对的括号下面按标点去掉）
			text = text.replace(/[（(【[「《][^）)】\]」》]*[）)】\]」》]/g, ' ')
			// 行首编号：`1.` `2、` `(3)` `①`
			text = text.replace(/^[\s\u3000]*(?:[（(]?\d{1,3}[）).、:：]|[\u2460-\u2473])\s*/, '')
			// markdown 的强调 / 引用 / 列表标记
			text = text.replace(/[#>*_~|]+/g, ' ')
			// 标点与分隔符
			text = text.replace(/[\p{P}\p{Z}]+/gu, ' ')
			return text.replace(/\s+/g, ' ').trim()
		}

		/**
		 * 是不是汉字（含扩展 A 区）。
		 * @param glyph - 一个 grapheme
		 * @returns 是不是
		 */
		function isCjk(glyph) {
			return typeof glyph === 'string' && glyph !== '' && CJK_RE.test(glyph)
		}

		/**
		 * 是不是空格（grapheme 级）。
		 * @param glyph - 一个 grapheme
		 * @returns 是不是
		 */
		function isSpace(glyph) {
			return typeof glyph === 'string' && glyph.trim() === ''
		}

		/**
		 * 剥掉标题开头的客套前缀（「帮我看看…」→「看看…」）。
		 * @param parts - 标题的 grapheme 数组
		 * @returns 剥完之后的数组（同一个引用或新的切片）
		 */
		function stripCourtesy(parts) {
			let at = 0
			for (let guard = 0; guard < COURTESY_PREFIXES.length + 1; guard += 1) {
				const len = wordAt(parts, at, COURTESY_PREFIXES)
				if (len === 0) break
				at += len
			}
			return at === 0 ? parts : parts.slice(at)
		}

		/** 每张固定词表只切一次 grapheme（WeakMap 跟着数组对象走，测试替换词表也不会串）。 */
		const WORD_SPANS = new WeakMap()

		/**
		 * 取一张词表每项的 grapheme 数组。
		 * @param table - 模块里的常量词表
		 * @returns 与词表等长的 grapheme 数组列表
		 */
		function spansOf(table) {
			let spans = WORD_SPANS.get(table)
			if (spans === undefined) {
				spans = table.map((word) => graphemesOf(word))
				WORD_SPANS.set(table, spans)
			}
			return spans
		}

		/**
		 * 一张词表从某个位置起最长能命中几个 grapheme。
		 * @param parts - 已经切好的 grapheme 数组
		 * @param at - 起点下标
		 * @param table - 词表
		 * @returns 命中长度；没命中为 0
		 */
		function wordAt(parts, at, table) {
			let best = 0
			const spans = spansOf(table)
			for (let index = 0; index < table.length; index += 1) {
				const span = spans[index]
				if (span.length === 0 || span.length <= best || at + span.length > parts.length) continue
				let same = true
				for (let offset = 0; offset < span.length; offset += 1) {
					if (parts[at + offset] !== span[offset]) {
						same = false
						break
					}
				}
				if (same) best = span.length
			}
			return best
		}

		/**
		 * 标题里所有的动词命中，按"位置越前越好、同位置越长越好"排好，同一个词只留最早那次。
		 *
		 * 去重的"换动词"就是在这张表上往后取。
		 * @param parts - 清洗后的 grapheme 数组
		 * @returns `{verb, at, len}` 数组（最多 `VERB_TRY_MAX` 个）
		 */
		function verbHitsOf(parts) {
			const hits = []
			const used = new Set()
			for (let at = 0; at < parts.length; at += 1) {
				const len = wordAt(parts, at, ROOT_VERBS)
				if (len === 0) continue
				const verb = parts.slice(at, at + len).join('')
				if (!used.has(verb)) {
					used.add(verb)
					hits.push({ verb, at, len })
				}
				at += len - 1
			}
			return hits.slice(0, VERB_TRY_MAX)
		}

		/**
		 * 当前位置是不是虚词 / 胶水字，是的话返回要跳过的长度。
		 * @param parts - grapheme 数组
		 * @param at - 起点
		 * @returns 要跳过的长度；不是虚词为 0
		 */
		function fillerLenOf(parts, at) {
			return Math.max(wordAt(parts, at, NOUN_SKIP_WORDS), wordAt(parts, at, GLUE_WORDS))
		}

		/**
		 * 从 `at` 起跳过空白。
		 * @param parts - grapheme 数组
		 * @param at - 起点
		 * @returns 第一个非空白下标
		 */
		function skipSpaces(parts, at) {
			let cursor = at
			while (cursor < parts.length && isSpace(parts[cursor])) cursor += 1
			return cursor
		}

		/**
		 * 从 `at` 起连续非空白的长度。
		 * @param parts - grapheme 数组
		 * @param at - 起点
		 * @returns 结束下标（不含）
		 */
		function runEndOf(parts, at) {
			let end = at
			while (end < parts.length && !isSpace(parts[end])) end += 1
			return end
		}

		/**
		 * 动词之后的**名词候选段**，按优先顺序排好（最多 `SEGMENT_TRY_MAX` 段）。
		 *
		 * 规则（T15 卡「三条修正」）：
		 *   · 只认**中文实词段**（连续 CJK），取段首前 2 字，**段内绝不右移**；
		 *   · 拉丁 / 数字串不产生候选，直接跳过（它们是修饰语：`wide-dock`、`BACKLOG`）；
		 *   · 段里出现「的」就取「的」后面那一段当第一候选（「会话森林的分支摘要」→ 分支摘要），
		 *     前面那段只作为去重时的备选；
		 *   · 「的」后面紧跟拉丁串（「0.3.0 的 auth 声明」）说明这个头断了：后面那段不算名词，
		 *     交给"动词前面"的兜底。
		 * @param parts - 清洗后的 grapheme 数组（含空格，空格是段边界）
		 * @param from - 动词结束位置
		 * @returns 候选段字符串数组（原样段，取字在 `leadOf` 里做）
		 */
		function nounSegments(parts, from) {
			const out = []
			let at = skipSpaces(parts, from)
			let guard = 0
			while (at < parts.length && guard < 64) {
				guard += 1
				const filler = fillerLenOf(parts, at)
				if (filler > 0) {
					at = skipSpaces(parts, at + filler)
					continue
				}
				const glyph = parts[at]
				if (!isCjk(glyph)) {
					// 拉丁 / 数字串：跳过整段（不当名词），后面的中文段还有机会
					at = skipSpaces(parts, runEndOf(parts, at))
					continue
				}
				const end = runEndOf(parts, at)
				const text = parts.slice(at, end).join('')
				at = skipSpaces(parts, end)
				// 段内的「的」：头在后面（「会话森林的分支摘要」→ 分支摘要）
				const cut = text.lastIndexOf('的')
				if (cut >= 0) {
					const head = text.slice(cut + 1)
					const before = text.slice(0, cut)
					if (head !== '') out.push(head)
					for (const one of before.split('的')) if (one !== '') out.push(one)
					return out.slice(0, SEGMENT_TRY_MAX)
				}
				out.push(text)
				// 段首后面直接跟着「的」+ 一段中文：段本身是修饰语，头在后面那段
				if (parts[at] === '的') {
					const next = skipSpaces(parts, at + 1)
					if (next >= parts.length || !isCjk(parts[next])) return []
					const headEnd = runEndOf(parts, next)
					const head = parts.slice(next, headEnd).join('')
					return [head, ...out].slice(0, SEGMENT_TRY_MAX)
				}
				if (out.length >= SEGMENT_TRY_MAX) break
			}
			return out.slice(0, SEGMENT_TRY_MAX)
		}

		/**
		 * 动词**前面**那段实词（「把宿主围栏迁到 0.3.0」→ 宿主围栏）。
		 *
		 * 只在"动词后面没有实词"时才用。剥掉段首的胶水字（把 / 到…）再取段首。
		 * @param parts - 清洗后的 grapheme 数组
		 * @param at - 动词起点
		 * @returns 那一段（字符串）；前面什么都没有则 `undefined`
		 */
		function nounSegmentBefore(parts, at) {
			if (at <= 0) return undefined
			// 往回找到这段实词的起点：一路退，遇到虚词 / 胶水字就停
			let start = 0
			for (let cursor = 0; cursor < at; cursor += 1) {
				const len = fillerLenOf(parts, cursor)
				if (len > 0) start = cursor + len
			}
			// 段首可能还挂着胶水 / 客套字，再跳一次
			let cursor = skipSpaces(parts, start)
			for (let guard = 0; guard < parts.length; guard += 1) {
				const len = Math.max(fillerLenOf(parts, cursor), wordAt(parts, cursor, COURTESY_PREFIXES))
				if (len === 0) break
				cursor = skipSpaces(parts, cursor + len)
			}
			if (cursor >= at) return undefined
			const end = Math.min(runEndOf(parts, cursor), at)
			const text = parts.slice(cursor, end).join('').trim()
			return text === '' ? undefined : text
		}

		/**
		 * `from` 之后**第一段连续 CJK**（跳过空白与拉丁 / 数字串），只给 4 字窗口用。
		 *
		 * 为什么不能用 `usableOf`：那只是"去掉空白"，拉丁会被一起收进来，窗口就变成
		 * 「验d」「话森A」这种半中半西的标签。段内一遇到非汉字就截断（「dsh」不算）。
		 * @param parts - 清洗后的 grapheme 数组（含空格，空格是段边界）
		 * @param from - 起点（一般是动词结束位置）
		 * @returns 连续 CJK 那一段（字符串）；没有则空串
		 */
		function cjkRunAfter(parts, from) {
			let at = from
			for (let guard = 0; guard < 128; guard += 1) {
				at = skipSpaces(parts, at)
				if (at >= parts.length) return ''
				if (isCjk(parts[at])) {
					let end = at
					while (end < parts.length && isCjk(parts[end])) end += 1
					return parts.slice(at, end).join('')
				}
				// 整个非中文段（拉丁 / 数字 / 符号）跳过，后面的中文段还有机会
				at = runEndOf(parts, at)
			}
			return ''
		}

		/**
		 * 整句一个中文段都没有时的兜底：第一个拉丁 / 数字串。
		 * @param parts - 清洗后的 grapheme 数组
		 * @returns 那一段；没有则 `undefined`
		 */
		function latinRunOf(parts) {
			for (let at = 0; at < parts.length; at += 1) {
				if (isSpace(parts[at]) || isCjk(parts[at])) continue
				return parts.slice(at, runEndOf(parts, at)).join('')
			}
			return undefined
		}

		/**
		 * 一段文字的前 `want` 个 grapheme。
		 * @param text - 一段文字
		 * @param want - 要几个
		 * @returns 前 want 个字
		 */
		function leadOf(text, want) {
			return graphemesOf(text).slice(0, want).join('')
		}

		/**
		 * 一个标签所有能试的写法，按卡里的顺序排好。
		 *
		 * 四字：`动词|第一段名词 → 动词|第二段 → 动词|第三段 → 下一个动词的同一条链
		 *        → 动词后面的 4 字窗口 → 动词单行 → 单字`；
		 * 两字：`前两字 → 单字`；一字：每个字各试一次。
		 * 每一条都会去重（同一串只留第一次出现的位置）。
		 * @param parts - 清洗后的 grapheme 数组
		 * @param chars - 1 / 2 / 4
		 * @returns 候选标签（保序、已去重）
		 */
		function candidatesOf(parts, chars) {
			const out = []
			const seen = new Set()
			const push = (text) => {
				if (typeof text !== 'string' || text === '' || seen.has(text)) return
				seen.add(text)
				out.push(text)
			}
			const line = (slice) => slice.join('')
			const pair = (left, right) => (right === '' ? push(left) : push(left + LABEL_BREAK + right))
			const body = stripCourtesy(parts)
			if (body.length === 0) return out
			if (chars === 1) {
				for (const one of body) if (!isSpace(one)) push(one)
				return out
			}
			if (chars === 2) {
				const flat = body.filter((one) => !isSpace(one))
				if (flat.length >= 2) push(line(flat.slice(0, 2)))
				push(flat[0])
				return out
			}
			const hits = verbHitsOf(body)
			// 1+1（单字动词 + 只剩一个字的实词段）读起来就是被劈开的半个词（`查|验`）。
			// 跳过这一段试下一段；都不行就落到 ② / ③ 的降级链。1+2（`迁|宿主`）与 2+1（`验收|口`）仍合法。
			const singlePair = (verb, noun) => graphemesOf(verb).length === 1 && graphemesOf(noun).length === 1
			if (hits.length > 0) {
				// ① 动词 + 名词段：**段首前 2 字**，段内不右移；冲突换下一段
				for (const hit of hits) {
					const segments = nounSegments(body, hit.at + hit.len)
					if (segments.length === 0) {
						// 动词后面没有实词：退到动词前面那段（「把宿主围栏迁到 0.3.0」→ 宿主围栏）
						const before = nounSegmentBefore(body, hit.at)
						if (before === undefined) continue
						const noun = leadOf(before, LABEL_LINE_CHARS)
						if (singlePair(hit.verb, noun)) continue
						pair(hit.verb, noun)
						continue
					}
					for (const segment of segments) {
						const noun = leadOf(segment, LABEL_LINE_CHARS)
						if (singlePair(hit.verb, noun)) continue
						pair(hit.verb, noun)
					}
				}
				// ② 名词缺 / 太短：动词后面第一段连续中文里的 4 字窗口（2+2）
				//    ⚠️ 只从连续 CJK 里取。以前用 `usableOf`（= 去掉空白），动词后接拉丁时会切出
				//    「验d」这种半中半西的标签；拉丁 / 数字串在这个项目里一律不当名词。
				for (const hit of hits) {
					const win = graphemesOf(cjkRunAfter(body, hit.at + hit.len))
					if (win.length === 4) pair(line(win.slice(0, 2)), line(win.slice(2)))
					else if (win.length === 3) pair(line(win.slice(0, 2)), win[2])
				}
				// ③ 降成两字（动词那行），再降成单字
				for (const hit of hits) push(hit.verb)
				for (const hit of hits) push(graphemesOf(hit.verb)[0])
				return out
			}
			// 没有动词：取标题里第一段**够长的中文实词段**（段首 2+2，段内不右移）。
			// ⚠️ 以前这里取的是"非空白字符"。标题以虚词开头接拉丁串时，拉丁会被吃进标签
			//    （「为 qwen4 与 DSH0.3.0 定制分支与配置」→ `为q|we`）；按卡里的第 4 条，
			//    拉丁 / 数字串根本不该下场，整句一个中文段都没有时才退回拉丁段（`latinRunOf`）。
			const segments = nounSegments(body, 0)
			// 连一段两个字的中文实词都凑不出来时（「主 对话」这种被胶水字切成「主 / 话」的标题），
			// 退回"整句的中文字"（跨空格的旧行为）—— 只是拉丁 / 数字不再参与。
			const head = segments.find((one) => graphemesOf(one).length >= 2) ?? body.filter((one) => isCjk(one)).join('')
			const win = graphemesOf(head)
			if (win.length >= 4) pair(line(win.slice(0, 2)), line(win.slice(2, 4)))
			else if (win.length === 3) pair(line(win.slice(0, 2)), win[2])
			else if (win.length === 2) push(line(win.slice(0, 2)))
			// 降级链：单行两字 → 单字（不许跳过两字就直接给一个字）
			if (win.length >= 2) push(line(win.slice(0, 2)))
			if (win.length === 0) {
				// 一个中文字都没有：这才轮到拉丁 / 数字段的前两个字
				const latin = latinRunOf(body)
				if (latin !== undefined) push(leadOf(latin, LABEL_LINE_CHARS))
			}
			push(body.filter((one) => !isSpace(one))[0])
			return out
		}

		/**
		 * 一个根节点的自动标签（不考虑别的树占用了什么）。
		 *
		 * 要不要去重、跟谁去重，由 `rootLabelsOf` 管；这条只管"这棵树自己最自然的四个字"。
		 * @param title - 主对话标题
		 * @param opts - `{chars, taken}`：几个字（1|2|4，默认 4）／已被占用的标签
		 * @returns 标签；空串 = 没有可用标签（空标题或全被占用）
		 */
		function rootLabelOf(title, opts) {
			const opt = opts === undefined || opts === null ? {} : opts
			const chars = opt.chars === 1 || opt.chars === 2 ? opt.chars : ROOT_LABEL_CHARS
			const cleaned = cleanTitleOf(title)
			if (cleaned === '') return ''
			const taken = opt.taken instanceof Set ? opt.taken : new Set(Array.isArray(opt.taken) ? opt.taken : [])
			for (const candidate of candidatesOf(graphemesOf(cleaned), chars)) if (!taken.has(candidate)) return candidate
			return ''
		}

		/**
		 * 整批算森林里每棵树的根标签，**一次算完**，按显示顺序先到先得。
		 *
		 * 为什么必须整批：去重是"先到先得"的，一棵一棵算的话，后算的那棵不知道自己该让开谁 ——
		 * 顺序一换标签就会跳。调用方必须按**显示顺序**给 `keys`（Rail 里就是 `treeCards` 的顺序）。
		 * @param keys - 树键，按显示顺序
		 * @param titleOf - 树键 → 主对话标题
		 * @param opts - `{chars, taken}`：几个字（1|2|4）／已经被手填图标占住的标签
		 * @returns `Map<树键, 标签>`；拿不到标签的树对应空串
		 */
		function rootLabelsOf(keys, titleOf, opts) {
			const opt = opts === undefined || opts === null ? {} : opts
			const chars = opt.chars === 1 || opt.chars === 2 ? opt.chars : ROOT_LABEL_CHARS
			// 手填的标签先占位：它们是用户亲手挑的，自动逻辑只能让开
			const taken = new Set(Array.isArray(opt.taken) ? opt.taken : [])
			const out = new Map()
			for (const key of Array.isArray(keys) ? keys : []) {
				const title = typeof titleOf === 'function' ? titleOf(key) : ''
				const label = rootLabelOf(title, { chars, taken })
				out.set(key, label)
				if (label !== '') taken.add(label)
			}
			return out
		}

		// ===== rail.js =================================================

		/**
		 * 树本体：把 graph + window 的结果画成一条贴着聊天区右缘的导轨。
		 */

		/**
		 * 量宿主对话正文字号（像素）：提示 / 列表的「自动」就是它减一档。
		 * 宿主改版、测试环境（没有 document / getComputedStyle）里量不到就返回 undefined，
		 * 由 settings-model 的 fontSizeOf 落到 13px 正文再减一档。
		 * @returns 正文字号；量不到时 undefined
		 */
		function chatFontPx() {
			try {
				if (typeof document === 'undefined' || document === null) return undefined
				const el = document.querySelector('[data-conversation-scroll]')
				if (el === null || el === undefined || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return undefined
				const px = Number.parseFloat(window.getComputedStyle(el).fontSize)
				return Number.isFinite(px) ? px : undefined
			} catch (error) {
				return undefined
			}
		}

		/**
		 * 折叠 / 省略段节点列表的一行文字：`#编号 + 摘要`。
		 * 不把 L1 / L2 / 压缩 / 话题状态塞进来；那些在导轨形状和详情卡里表达。
		 * @param entry - 轮次大纲
		 * @param no - 全局节点编号；缺省用 turn
		 * @param source - 设置里的摘要来源：prompt（默认）/ hdl / 第三方 provider id
		 * @returns 单行文本
		 */
		function foldItemText(entry, no, source = SUMMARY_SOURCE_DEFAULT) {
			const item = entry === undefined || entry === null ? {} : entry
			const label = turnSummaryOf(item, source) || '（没有提问摘要）'
			return '#' + (no === undefined ? item.turn : no) + ' ' + label
		}

		/**
		 * 一条分支在森林视角的摘要。
		 *
		 * 这不是原生 session/title：原生标题是“本分支 + 下面各子分支”的子树归纳，
		 * 用来给宿主侧栏 / 窗口标题；树上每一条分支是平等的，读的是 sidecar 里的
		 * `branchSummary`。还没生成（老数据 / 刚 fork）才退回原生标题和轮摘要。
		 * @param item - 分支头节点或会话项
		 * @param source - 设置的轮摘要来源，只在兜底时用
		 * @returns 一行分支名
		 */
		function branchTitleOf(item, source = SUMMARY_SOURCE_DEFAULT) {
			const one = item === undefined || item === null ? {} : item
			const session = one.session === undefined ? one : one.session
			const branch = session !== undefined && session !== null && typeof session.branchSummary === 'string' ? session.branchSummary.trim() : ''
			if (branch !== '') return branch
			const title = session !== undefined && session !== null && typeof session.title === 'string' ? session.title.trim() : ''
			if (title !== '') return title
			if (one.entry !== undefined) return foldItemText(one.entry, one.no, source)
			return session !== undefined && session !== null && typeof session.id === 'string' && session.id !== '' ? session.id : '（未命名分支）'
		}

		/**
		 * 取一段文字的第一个 grapheme（用户眼里的一个字）。
		 *
		 * 用 `Intl.Segmenter` 而不是 `[...str][0]`：ZWJ 组合 emoji、带变体选择符的符号
		 * 按码点取会只剩半个。老环境没有 Segmenter 就退回码点。
		 * @param text - 原文
		 * @returns 第一个字；空串 / 全是空白时为空串
		 */
		function firstGlyphOf(text) {
			const raw = String(text === undefined || text === null ? '' : text).trim()
			if (raw === '') return ''
			try {
				if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
					const first = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(raw)][0]
					return first === undefined ? '' : first.segment
				}
			} catch {
				/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
			}
			return [...raw][0] || ''
		}

		/**
		 * 根节点图标最终用哪个形状值。
		 *
		 * 优先级：**单树手填 > 全局根节点的 Unicode / 图片 > 自动标签 > 全局根节点形状**。
		 * 全局那个 Unicode / 图片是用户明确设过的根节点外观，不能被自动标签悄悄盖掉；
		 * 反过来，全局只设了 CSS 形状时，自动标签就应该顶替它。
		 *
		 * 自动标签是**两个字**（`autoRootIconChars: 1` 时退回一个字），由 `autolabel.js` 选词，
		 * 并由 Rail 按整屏森林一次算完、去重（`rootLabelsOf`）。`options.label` 就是那份结果：
		 * 传进来就原样用，没传就按标题单独算一个（离线测试、以及不在森林里的兜底路径）。
		 * @param title - 主对话标题
		 * @param options - `{own, auto, globalIcon, label, chars}`：单树值 / 开关 / 全局根节点生效形状 / 已去重的标签 / 几个字
		 * @returns 形状值；空串 = 没有自动图标，继续走全局形状
		 */
		function rootIconOf(title, options) {
			const opt = options === undefined || options === null ? {} : options
			const own = typeof opt.own === 'string' ? opt.own.trim() : ''
			if (own !== '') return own
			const globalIcon = typeof opt.globalIcon === 'string' ? opt.globalIcon.trim() : ''
			if (globalIcon.startsWith(CUSTOM) || globalIcon.startsWith(PICTURE)) return ''
			if (opt.auto !== true) return ''
			const label = typeof opt.label === 'string' ? opt.label : rootLabelOf(title, { chars: opt.chars })
			if (label === '') return ''
			// 四字（和 3 字 2+1）是两行：`char2:动词|名词`；1 / 2 字仍走单行 `char:`（老观感）
			return label.includes('|') ? TWO_LINE + label : CUSTOM + label
		}

		/**
		 * 根部方块向上溢出的量（像素）。
		 *
		 * 两行字框（T17）**底边贴着所在行下沿、只向上长**，比一个点高得多，所以上面那大截会探出首行。
		 * T15 的做法是：方块自己溢出，不挤动各行中心；导轨顶部把这段量让出来
		 * （见 `railTopOf`）。单行 `char:`（1.7em）仍以行心居中，也有一点溢出，一视同仁地让。
		 * @param icon - 根节点最终图标值（`''` = 没有自动图标）
		 * @param size - 点径（像素）
		 * @returns 让位量（像素）；没有图标 / 图标不比点高时为 0
		 */
		/**
		 * 徽章元素顶边（相对导轨容器）：**底边落在行上沿**（`y − rowH/2`），整块在行上方。
		 *
		 * 0.1.11 的 `y − rowSpacing/2 − 高/2` 只上移半个行间距，再被 `railTopOf` 的 rowsDown 往下推，
		 * 净效果是往下 6px —— 用户在真机上看到「错误的下移」。这一条只有一个来源，测试直接钉它。
		 * @param y - 根节点行心（容器内坐标）
		 * @param rowH - 行高
		 * @param height - 徽章框高
		 * @returns 徽章框的顶边（未含外框那圈呼吸位 `pad`）
		 */
		/**
		 * 徽章的视觉样式（T19）：**只剩文字**。
		 *
		 * 用户 2026-12-13：「将外部的框与底色去掉吧，仅文字。等于变成一个常驻的说明。」
		 * 所以这里刻意没有 `border` / `background` / `boxShadow` / `outline`：
		 * 字框只是浮层的范围（`rootBadgeHit` 外扩的 2px 呼吸位），不再是画出来的框。
		 * `borderRadius` 一并去掉 —— 没有边框和底色时它什么也画不出来，留着只会让人以为还有框。
		 *
		 * ⚠️ `pointerEvents: 'none'`：这是一块**浮层**，不是节点。整块穿透，底下的邻居 /
		 *    根节点照常接鼠标；点击语义不变（点根节点那个点打开这棵树）。
		 *
		 * 字色取**主题里的蓝**（`theme.currentColor`，根节点 / 当前路径那一档）：
		 * 徽章是这棵树的标记，蓝色是它的身份（用户 2026-12-13：「颜色保持蓝色啊」）。
		 * 不跟节点皮肤（`solid` 去底后会"深底深字"），也不用宿主主文字色（T19 那版是我理解错了）。
		 * @param badge - `rootBadgeOf` 的结果
		 * @param hit - `rootBadgeHit` 的结果
		 * @returns 视觉样式（不含定位）
		 */
		function rootBadgeStyleOf(badge, hit, theme) {
			return {
				width: `${hit.width}px`,
				height: `${hit.height}px`,
				padding: `${hit.pad}px`,
				boxSizing: 'border-box',
				display: 'flex', alignItems: 'center', justifyContent: 'center',
				// ⚠️ 两行时两行长度常常不等（`迁|宿主`）：flex 只把**整个文本块**居中，行内对齐
				//    还得 textAlign —— 少了它，短的那一行贴着框左沿。
				whiteSpace: 'pre-line', textAlign: 'center', lineHeight: ROOT_LINE_HEIGHT, fontSize: `${badge.font}px`,
				pointerEvents: 'none',
				color: theme !== undefined && theme !== null && typeof theme.currentColor === 'string' ? theme.currentColor : C.accent,
			}
		}

		function rootBadgeTopOf(y, rowH, height) {
			const row = Number.isFinite(rowH) ? rowH : 0
			const box = Number.isFinite(height) ? height : 0
			return y - row / 2 - box
		}

		function rootLetUpOf(icon, size, opts) {
			const dot = Number.isFinite(size) && size > 0 ? size : 0
			if (dot === 0 || typeof icon !== 'string' || icon === '') return 0
			const badge = rootBadgeOf(icon, opts === undefined || opts === null ? undefined : opts.font)
			if (badge !== undefined) {
				// 徽章中心在行中心上方 rowSpacing/2；行高 = 点径 + rowSpacing，两项相消后
				// 要腾出来的顶部余量正好是 (徽章高 − 点径)/2。
				// 底边 = 行上沿、整块在行上方：要让徽章上沿不越过 forestHeader，就得腾出整个高度
				return badge.height
			}
			const shape = favShape(icon, undefined, opts)
			const height = shapeHeight(shape, dot)
			if (!(height > dot)) return 0
			// 两行方块（T17）**底边贴着所在行下沿、只向上长**：整块高出来多少就溢出多少，
			// 所以 needed = 方块高 − 点径；单行 char: / 图片 / CSS 形状仍以行心居中，溢出只有一半。
			return shape.lines !== undefined ? height - dot : (height - dot) / 2
		}

		/**
		 * 树容器（第一行的容器）的顶边该落在哪 —— T15「让位量的正确算法」。
		 *
		 * 根部方块高 ≈2.7em，它以节点圆心为中心，上面那半截会探出首行。算式：
		 *   `needed = (方块高 − 点径) / 2`
		 *   `slack = max(0, (可用高 − forestHeader − treeHeight) / 2)`（居中时树上方本来就有的空地）
		 *   `consumed = min(slack, needed)`（先吃天然余量，吃掉的部分不需要动行）
		 *   `rowsDown = needed − consumed`（只有不够的部分才下移行）
		 * 于是居中场景行一律不动；顶到天花板时才下移 `rowsDown`，且方块上沿恒 ≥ `forestHeader`。
		 *
		 * ⚠️ 这个返回值是容器顶边的**唯一来源**。上一版在样式里又写 `top: treeTop − letUp`，
		 *    和 `+lift` 正好抵消：居中时首行反而上移了 `letUp/2`，紧凑时让位净效果为 0。
		 * @param forestHeader - 顶部常驻图标区占掉的高度
		 * @param height - 导轨可用高度
		 * @param treeHeight - 树本身的高度（行数 × 行高）
		 * @param needed - 端口方块要的让位量（`rootLetUpOf` 给的）
		 * @returns `{slack, consumed, rowsDown, top}`；`top` 是容器真实顶边（相对导轨框）
		 */
		function railTopOf(forestHeader, height, treeHeight, needed) {
			const header = Number.isFinite(forestHeader) ? forestHeader : 0
			const tall = Number.isFinite(height) ? height : 0
			const tree = Number.isFinite(treeHeight) ? treeHeight : 0
			const want = Number.isFinite(needed) && needed > 0 ? needed : 0
			// 居中时树上方本来就有的空地
			const slack = Math.max(0, (tall - header - tree) / 2)
			// 先吃天然余量：吃掉的部分不需要下移行 —— 居中场景行一律不动
			const consumed = Math.min(slack, want)
			// 只有不够的部分才允许下移行；顶到天花板时 rowsDown = needed
			const rowsDown = want - consumed
			// ⚠️ 容器顶边**只有这一个来源**：谁也别说"再加上 letUp"—— 那会和上一版一样自相抵消。
			return { slack, consumed, rowsDown, top: header + slack + rowsDown }
		}

		/**
		 * 森林条 / 森林面板那种小格子里画哪个图标。
		 *
		 * 格子里只有十几像素，而带框的多字标签会被 `glyphFit` 截成「…」—— 一排省略号比首字还糟。
		 * 所以 `char:` 的多字标签在格子里退回首字（完整标签仍在 `title` / `aria-label` 上）；
		 * 图片 / CSS 形状 / 单字一律原样。
		 * @param icon - 树卡片的图标值（`char:…` / `img:…` / 形状 id / 空串）
		 * @returns 小格子里真正要画的值
		 */
		/**
		 * 这颗节点要不要参与列的宽度预算（`widestOf`）—— T17：根节点不算。
		 *
		 * 根节点可能画两行字框（点径 11 时高 37.8px、宽 41px），比一个点宽得多也高得多。
		 * 它按"溢出"处理：探出自己那一列，不撑列距、不挤别的列。让它参与，整棵树的列距
		 * 会被一个根节点从 17px 撑到 35.7px（用户 2026-12-13 装机报的「列距变宽」）。
		 * @param node - 图节点
		 * @returns 要不要算进最宽形状
		 */
		/**
		 * 根节点**节点本身**画什么字（T18）：两行徽章不是节点形状，所以 `char2:` 一律给空串。
		 *
		 * 空串 = 交给 `specialShapeOf('treeRoot')` 画那个点；两行字由容器里的浮层徽章负责。
		 * 这一条断了就会出「…」：`char2` 一旦回到节点路径，`spanFor` 按 17px 列宽算，
		 * `glyphFit` 当场把 41px 的框截成省略号 —— 用户 2026-12-13 装机看到的就是这个。
		 * @param icon - 根节点最终图标值
		 * @returns 节点该画的字形（`''` = 不画字形）
		 */
		/**
		 * `lookOf` 建节点形状时该用哪个字形（T18 返工一）。
		 *
		 * `shapeAt` 早就过滤了 `char2:`，但 `lookOf` 里另有一条直连分支（`treeIcon !== '' ? favShape(...)`），
		 * 于是 0.1.11 装机后旧框和徽章叠在一起。这里把同一条过滤抽出来，两处共用；
		 * **只对根节点生效**：普通节点身上挂的 `char:` 收藏图标不许被这条规则吃掉。
		 * @param icon - 根节点图标值
		 * @param isRoot - 是不是根节点
		 * @returns 该建形状的字形（`''` = 不建字形，让 star / shapeAt 接管）
		 */
		function rootLookGlyphOf(icon, isRoot) {
			const text = typeof icon === 'string' ? icon : ''
			if (isRoot !== true) return text
			return rootNodeGlyphOf(text)
		}

		function rootNodeGlyphOf(icon) {
			const text = typeof icon === 'string' ? icon : ''
			return text !== '' && !text.startsWith(TWO_LINE) ? text : ''
		}

		function countsForLane(node) {
			if (node === undefined || node === null) return false
			return !(node.root === true || isRootKey(node.key))
		}

		function forestCellIcon(icon) {
			const text = typeof icon === 'string' ? icon : ''
			// 两行字框在小格子里只保留第一行的第一个字：20px 放不下两行更放不下两字
			if (text.startsWith(TWO_LINE)) {
				const glyph = firstGlyphOf(text.slice(TWO_LINE.length).split('|')[0])
				return glyph === '' ? text : CUSTOM + glyph
			}
			if (!text.startsWith(CUSTOM)) return text
			const label = text.slice(CUSTOM.length).trim()
			return label === '' ? text : CUSTOM + firstGlyphOf(label)
		}

		/**
		 * 折叠列表一行前面的节点图标：形状、颜色、线型都来自导轨同一份 `look`
		 *（Rail 里的 `lookOf`），所以展开前后看到的是同一颗节点，不是另画一套摘要图标。
		 * 这里只少了连线、标记、编号和悬停放大。
		 * @param node - 被折叠的节点
		 * @param look - 已解析的形状 / 皮肤 / 线型；见 Rail 的 `lookOf`
		 * @param size - 导轨上这颗节点的直径
		 * @param stroke - 描边宽度
		 * @param iconPx - 单字符图标的字号
		 * @param hotspot - 是不是最后一次点开的节点
		 * @returns 图标元素
		 */
		function foldItemIcon(node, look, size, stroke, iconPx, hotspot) {
			const width = Math.max(size, drawnWidth(look.shape, size))
			const dot = h('span', {
				key: 'dot',
				style: Object.assign(
					{ position: 'relative', display: 'inline-block', flex: '0 0 auto' },
					dotStyle(look.compression, node.active === true, false, size, look.focused, look.theme, undefined, look.star, look.shape, look.line, look.star === undefined ? look.skin : undefined, hotspot === true),
				),
			}, dotInside(look.shape, size, look.skin, stroke, look.line === 'dashed', undefined, iconPx))
			return h('span', {
				key: 'icon',
				'data-fold-icon': '1',
				'aria-hidden': 'true',
				style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto', width: `${width}px`, height: `${size}px`, overflow: 'visible' },
			}, dot)
		}

		/** 森林图标：1.5 倍（18 → 27px）。 */
		const FOREST_ICON = 27

		/** 顶端常驻树图标最多几个；多出来的进弹出列表。 */
		const TREE_QUICK_MAX = 4
		// 根节点单击 / 双击判定：等这么久没有第二下才当单击。
		const ROOT_DOUBLE_MS = 260
		// boot 级固定槽位：树第一次出现时发一个号，之后活动 / 切树都不改号。
		const forestSlots = new Map()
		const TREE_RAIL_COLUMNS = 2
		const TREE_RAIL_SIZE = 20
		const TREE_RAIL_GAP = 1
		const TREE_RAIL_WIDTH = TREE_RAIL_SIZE * TREE_RAIL_COLUMNS + TREE_RAIL_GAP * (TREE_RAIL_COLUMNS - 1)

		// ===== 森林层的树卡片：纯函数 + 单槽缓存 =====
		//
		// 为什么要缓存：这些卡片原先在**每次渲染**里现算 —— 分组（forestTrees）、整批自动标签
		// （`rootLabelsOf` 会为每棵树跑一遍 `Intl.Segmenter`）、图标（`rootIconOf`）、标题、
		// 状态。滚动时"当前看到第几轮"一变导轨就重渲染，于是每一帧都把这些重算一遍；
		// 主代理用 Argus 量到滚动 30s 宿主 CPU 从 3.9% 涨到 6.9%、内存峰值多 800 MB，
		// 就是这条热路径。树键 / 标题 / 手填图标 / 设置这些**输入**在滚动时一个字都不变，
		// 所以按输入指纹缓存：指纹没变就**返回上一次那个对象**（同一个引用），Rail 里
		// 后面的 `treeCards.map` / `orderForestQuick` 也就不会重建数组。
		//
		// ⚠️ 单槽缓存：同一时刻只有一个 Rail 在渲染（插件本来就只挂一处）。
		//    两个 Rail 交替调用会让命中率归零 —— 但结果仍然是对的，只是回到没有缓存的开销。

		/**
		 * 指纹里的分隔符 / 转义符。
		 *
		 * ⚠️ 统一用 `\u0000`：以前用 `|` 和 `\u0001` 混着拼，标题里真出现 `|` 时会出现
		 *    边界歧义（`a|b` + `c` 与 `a` + `b|c` 拼出同一个指纹）—— 那正好是"改了名但没重算"。
		 *    值里出现的 `\u0000` 一律转义成 `\u0001`，保证分隔符在值里不可能出现。
		 */
		const STAMP_SEP = '\u0000'
		const STAMP_ESC = '\u0001'

		/**
		 * 把一个值转成不会和分隔符撞车的字符串。
		 * @param value - 任意值
		 * @returns 转义后的字符串
		 */
		function escOf(value) {
			return String(value).split(STAMP_SEP).join(STAMP_ESC)
		}

		/** 一眼看出"这个对象变了没有"的指纹：键 + 值，键序无关。 */
		function stampOf(value) {
			if (value === undefined || value === null) return ''
			if (value instanceof Set) return [...value].map(escOf).join(STAMP_SEP)
			if (value instanceof Map) return [...value.entries()].map(([one, two]) => `${escOf(one)}=${escOf(two)}`).join(STAMP_SEP)
			if (typeof value !== 'object') return escOf(value)
			const keys = Object.keys(value).sort()
			return keys.map((key) => `${escOf(key)}=${stampOf(value[key])}`).join(STAMP_SEP)
		}

		/** 会话列表里的标题 / 分支摘要 / 状态。 */
		function sessionFieldsOf(listState, id) {
			const byId = listState !== undefined && listState !== null && listState.byId !== undefined && listState.byId !== null ? listState.byId : {}
			const item = byId[id]
			if (item === undefined || item === null) return { title: '', summary: '', running: false, completed: false }
			return {
				title: typeof item.title === 'string' ? item.title.trim() : '',
				summary: typeof item.branchSummary === 'string' ? item.branchSummary.trim() : '',
				running: item.running === true,
				completed: item.completed === true,
			}
		}

		/** 主对话 = 这棵树的归属会话（剪开的树就是剪点那条），不是最近活跃的分支。 */
		function mainTitleOfTree(listState, tree) {
			if (tree === undefined || tree === null) return ''
			return sessionFieldsOf(listState, tree.rootSessionId).title || sessionFieldsOf(listState, tree.defaultSessionId).title
		}

		/** 卡片上显示的名字：树标注 > 分支摘要 > 原生标题 > 未命名。 */
		function titleOfTree(listState, labels, tree) {
			if (tree === undefined || tree === null) return '未命名树'
			const label = labels === undefined || labels === null ? '' : labels[tree.key]
			if (typeof label === 'string' && label.trim() !== '') return label.trim()
			const summary = sessionFieldsOf(listState, tree.defaultSessionId).summary || sessionFieldsOf(listState, tree.rootSessionId).summary
			if (summary !== '') return summary
			return mainTitleOfTree(listState, tree) || '未命名树'
		}

		/** 这棵树里有没有在跑的、有没有跑完没读的。 */
		function statusOfTree(listState, tree) {
			const ids = Array.isArray(tree === undefined || tree === null ? undefined : tree.sessions) ? tree.sessions : []
			let running = false
			let unread = false
			for (const id of ids) {
				const item = sessionFieldsOf(listState, id)
				if (item.running) running = true
				if (item.completed) unread = true
			}
			return { running, unread }
		}

		/**
		 * 森林卡片的输入指纹。**纯函数**。
		 *
		 * ⚠️ 这张表覆盖的是"卡片结果依赖的全部输入"，**包括派生出来的树级字段**。
		 *    第一版只收了 `graph.allTrees` 的 key/rootSessionId/defaultSessionId，于是这三类
		 *    改动会命中旧缓存（评审实测过，`sameRef === true` 但内容是旧的）：
		 *      · 另一棵树**唯一一轮被撤回** → `forestTrees` 判 `navigable=false`，卡片该消失；
		 *      · 另一棵树的 `parentId` 改指向当前树 → 两棵树该并成一棵；
		 *      · 另一棵树的首选会话该从 C2 退到 C1（`defaultSessionId` 变了）。
		 *    所以这里**直接把 `forestTrees(allSessions, groupOf)` 算一遍**（它只是分组 +
		 *    扫一遍 turns 的计数，比 `rootLabelsOf` 里每棵树一次 `Intl.Segmenter` 便宜得多），
		 *    把它的 `key/rootSessionId/defaultSessionId/navigable/navigableSessions/sessions/lastAt`
		 *    收进指纹；`graph.allTrees` 那边再收 `sessions/navigable/navigableSessions`。
		 *
		 * 滚动位置、悬停、当前轮次**一律不在里面** —— 那才是这条缓存的意义。
		 * @param input - 见 `forestCardsOf`
		 * @param forest - 已经算好的 `forestTrees(...)`（`forestCardsOf` 传进来复用，省一遍分组）
		 * @returns 指纹字符串
		 */
		function forestKeyOf(input, forest) {
			const one = input === undefined || input === null ? {} : input
			const graph = one.graph === undefined || one.graph === null ? {} : one.graph
			const trees = Array.isArray(graph.allTrees) ? graph.allTrees : []
			const allSessions = Array.isArray(one.allSessions) ? one.allSessions : []
			const tuned = one.tuned === undefined || one.tuned === null ? {} : one.tuned
			const theme = one.theme === undefined || one.theme === null ? {} : one.theme
			const listState = one.listState === undefined || one.listState === null ? {} : one.listState
			const byId = listState.byId === undefined || listState.byId === null ? {} : listState.byId
			const grouped = Array.isArray(forest) ? forest : forestTrees(allSessions, one.groupOf)
			// ⚠️ `listStamp` 只看 updatedAt / running / completed，**不含标题**。卡片名字来自
			//    会话标题与分支摘要，改个名不该等下一次 updatedAt 变化才生效 —— 这里单独带上。
			const named = allSessions.map((session) => {
				const item = session === undefined || session === null ? undefined : byId[session.id]
				return item === undefined || item === null ? '' : `${item.title}${STAMP_ESC}${item.branchSummary}`
			}).join(STAMP_SEP)
			// 派生树：分组结果本身就吃 `parentId` 链、`groupOf`、以及"还有没有没被撤回的轮"。
			const derived = grouped.map((tree) => [
				tree.key,
				tree.rootSessionId,
				tree.defaultSessionId,
				tree.navigable === false ? '0' : '1',
				(tree.navigableSessions || []).join(','),
				(tree.sessions || []).join(','),
				tree.lastAt,
			].map(escOf).join(':'))
			return [
				escOf(graph.treeKey === undefined ? '' : graph.treeKey),
				escOf(one.current === undefined ? '' : one.current),
				// buildGraph 给的树：`sessions / navigable / navigableSessions` 都会进卡片
				trees.map((tree) => [tree.key, tree.rootSessionId, tree.defaultSessionId, tree.navigable === false ? '0' : '1', (tree.navigableSessions || []).join(','), (tree.sessions || []).join(',')].map(escOf).join(':')).join(STAMP_SEP),
				derived.join(STAMP_SEP),
				// 分组还要看 parentId 和轮次的 inherited/rewound/time（`forestTrees` 的输入）
				allSessions.map((session) => {
					if (session === undefined || session === null) return ''
					const turns = Array.isArray(session.turns) ? session.turns : []
					const live = turns.filter((turn) => turn !== undefined && turn !== null && turn.inherited !== true && turn.rewound !== true)
					const latest = live.reduce((at, turn) => (Number.isFinite(turn.time) && turn.time > at ? turn.time : at), -1)
					return [session.id, session.parentId, live.length, latest].map(escOf).join(':')
				}).join(STAMP_SEP),
				stampOf(one.groupOf),
				listStamp(listState),
				// ⚠️ 当前会话可能**不在** `listState.ids` 里（刚建、还没进列表），也可能**不在**
				//    `allSessions` 里（首帧兜底卡）—— 这两种情况下卡的 title / running / completed
				//    只从 `sessionFieldsOf(current)` 读得到，`listStamp` 与 `named` 都收不到。
				escOf(stampOf(sessionFieldsOf(listState, one.current))),
				named,
				stampOf(one.labels),
				stampOf(one.treeIcons),
				stampOf(one.favIcons),
				stampOf(one.treeSessions),
				stampOf(one.favorites),
				tuned.autoRootIcon === true ? '1' : '0',
				escOf(tuned.autoRootIconChars === undefined ? '' : tuned.autoRootIconChars),
				escOf(theme.treeRootShape === undefined ? '' : theme.treeRootShape),
			].join(STAMP_SEP)
		}

		/** 单槽缓存：指纹 + 上一次的结果 + 命中计数（测试用）。 */
		let forestCache = { key: '', value: undefined, hits: 0, misses: 0 }

		/**
		 * 清掉森林缓存（测试 / 自诊断用；正常渲染不需要调）。
		 */
		function resetForestCache() {
			forestCache = { key: '', value: undefined, hits: 0, misses: 0 }
		}

		/**
		 * 缓存命中统计（测试与自诊断用）：`{hits, misses}`。
		 * @returns 命中 / 未命中次数
		 */
		function forestCacheStats() {
			return { hits: forestCache.hits, misses: forestCache.misses }
		}

		/**
		 * 按指纹缓存地算森林卡片。**指纹一样就返回同一个对象引用**。
		 * @param input - `{graph, current, allSessions, groupOf, listState, labels, treeIcons, favorites, favIcons, treeSessions, tuned, theme}`
		 * @returns `{source, iconTrees, titleByKey, manualRootLabels, labels, cards, metaByKey}`
		 */
		function forestCardsOf(input) {
			const one = input === undefined || input === null ? {} : input
			// 分组只算一遍：指纹要用它的树级派生字段，建卡片也要用它。
			const forest = forestTrees(Array.isArray(one.allSessions) ? one.allSessions : [], one.groupOf)
			const key = forestKeyOf(one, forest)
			if (forestCache.value !== undefined && forestCache.key === key) {
				forestCache = { key, value: forestCache.value, hits: forestCache.hits + 1, misses: forestCache.misses }
				return forestCache.value
			}
			const value = buildForestCards(one, forest)
			forestCache = { key, value, hits: forestCache.hits, misses: forestCache.misses + 1 }
			return value
		}

		/**
		 * 真正算一遍森林卡片（`forestCardsOf` 的未命中分支）。
		 * @param input - 同 `forestCardsOf`
		 * @param forest - 已经算好的 `forestTrees(...)`（省一遍分组）
		 * @returns 见 `forestCardsOf`
		 */
		function buildForestCards(input, forest) {
			const one = input === undefined || input === null ? {} : input
			const graph = one.graph === undefined || one.graph === null ? {} : one.graph
			const current = one.current
			const listState = one.listState === undefined || one.listState === null ? {} : one.listState
			const labels = one.labels === undefined || one.labels === null ? {} : one.labels
			const treeIcons = one.treeIcons === undefined || one.treeIcons === null ? {} : one.treeIcons
			const favorites = one.favorites instanceof Set ? one.favorites : new Set()
			const favIcons = one.favIcons === undefined || one.favIcons === null ? {} : one.favIcons
			const treeSessions = one.treeSessions === undefined || one.treeSessions === null ? {} : one.treeSessions
			const tuned = one.tuned === undefined || one.tuned === null ? {} : one.tuned
			const theme = one.theme === undefined || one.theme === null ? {} : one.theme
			const autoRootOn = tuned.autoRootIcon === true
			const autoRootChars = tuned.autoRootIconChars === 1 || tuned.autoRootIconChars === 2 ? tuned.autoRootIconChars : 4

			// 不能打开的树（剪开后只剩前缀的旧树）只保留标注，不放进森林列表。
			// 当前树用 buildGraph 的 allTrees（带剪开 / 认领）；其余树只按归属键分组，
			// 不能把它们塞进当前树的图里当隐藏分支。
			const currentTreeMap = new Map((graph.allTrees || []).map((tree) => [tree.key, tree]))
			const grouped = Array.isArray(forest) ? forest : forestTrees(Array.isArray(one.allSessions) ? one.allSessions : [], one.groupOf)
			const source = grouped.map((tree) => currentTreeMap.get(tree.key) || tree)
			for (const tree of graph.allTrees || []) if (!source.some((existing) => existing.key === tree.key)) source.push(tree)
			// 根节点的自动标签：**按显示顺序整批算一次**，先到先得（autolabel.js 的 rootLabelsOf）。
			// 一棵一棵算的话，后算的那棵不知道自己该让开谁 —— 顺序一换标签就会跳。
			// 顺序和森林条 / 森林面板完全一致：都是 treeCards 的那个顺序。
			const iconTrees = source.filter((tree) => tree.navigable !== false || tree.key === graph.treeKey)
			// 当前树不在森林里（首帧 / 极端兜底）时补在最后，和下面 cards.push 的那张卡对齐。
			if (!iconTrees.some((tree) => tree.key === graph.treeKey)) {
				iconTrees.push({ key: graph.treeKey, rootSessionId: current, defaultSessionId: current })
			}
			const titleByKey = new Map(iconTrees.map((tree) => [tree.key, mainTitleOfTree(listState, tree)]))
			// 手填的图标本身若是 1–3 个字的文字，也把这几个字占住：看起来一样就是一样糟。
			// 全局 `char:` / `img:` 不参与抢占 —— 那是用户显式设的根节点外观，不该被自动逻辑改动。
			const manualRootLabels = []
			for (const tree of iconTrees) {
				const own = treeIcons[tree.key]
				if (typeof own !== 'string' || !own.startsWith(CUSTOM)) continue
				const text = own.slice(CUSTOM.length).trim()
				const count = graphemesOf(text).length
				if (count >= 1 && count <= 3) manualRootLabels.push(text)
			}
			const rootLabels = rootLabelsOf(
				iconTrees.map((tree) => tree.key),
				(key) => titleByKey.get(key) || '',
				{ chars: autoRootChars, taken: manualRootLabels },
			)
			// 自动标签只补“没手填过图标”的树；全局 Unicode / 图片也会在 rootIconOf 里挡住它。
			const autoIconOf = (tree) => rootIconOf(mainTitleOfTree(listState, tree), {
				own: treeIcons[tree.key],
				auto: autoRootOn,
				globalIcon: theme.treeRootShape,
				label: rootLabels.get(tree.key),
			})
			const cards = source.filter((tree) => tree.navigable !== false || tree.key === graph.treeKey).map((tree) => {
				const status = statusOfTree(listState, tree)
				const preferred = treeSessions[tree.key]
				const allowed = Array.isArray(tree.navigableSessions) ? tree.navigableSessions : tree.sessions
				const defaultSessionId = typeof preferred === 'string' && Array.isArray(allowed) && allowed.includes(preferred)
					? preferred
					: tree.defaultSessionId
				return Object.assign({}, tree, {
					title: titleOfTree(listState, labels, tree),
					// 自动首字也走 tree.icon，森林条 / 森林列表 / 顶端常驻图标都读这一份。
					icon: autoIconOf(tree) || (favorites.has(tree.key) ? favIcons[tree.key] : ''),
					pinned: favorites.has(tree.key),
					currentTree: tree.key === graph.treeKey,
					running: status.running,
					unread: status.unread,
					defaultSessionId,
				})
			})
			if (!cards.some((tree) => tree.currentTree)) {
				// 当前会话自己的状态（上面那条循环按 tree.sessions 汇总，这里只有一条会话）
				const status = statusOfTree(listState, { sessions: [current] })
				cards.push({
					key: graph.treeKey,
					rootSessionId: current,
					sessions: [current],
					defaultSessionId: current,
					lastAt: 0,
					title: labels[graph.treeKey] || sessionFieldsOf(listState, current).title || '当前树',
					icon: autoIconOf({ key: graph.treeKey, rootSessionId: current, defaultSessionId: current }) || '',
					pinned: favorites.has(graph.treeKey),
					currentTree: true,
					running: status.running,
					unread: status.unread,
				})
			}
			return {
				source,
				iconTrees,
				titleByKey,
				manualRootLabels,
				labels: rootLabels,
				cards,
				metaByKey: new Map(cards.map((tree) => [tree.key, tree])),
			}
		}

		/** 树本体。 */
		function Rail(props) {
			const api = (props && props.api) || {}
			const rawList = useObservable(api.list)
			// 0.2 宿主把"在跑 / 跑完未读"挪到了一张单独的状态表；并回列表项，下面全按老形状读（tree.js 的 withStatus）
			const statuses = useObservable(api.status)
			const listState = react.useMemo(() => withStatus(rawList, statuses), [rawList, statuses])
			const workspaceState = useObservable(api.workspaces)
			const selection = useObservable(api.selection)
			const box = useChatBox()
			// 导轨的可用高度要扣掉「回到底部」按钮那一截：下缘齐着按钮上缘。带子 / 右缘 / 拖动条仍按原 box 算。
			const railBox = withBottomReserve(box, measureJumpReserve(document))
			const activeTurn = useActiveTurn()
			const settings = useObservable(api.settings) || {}
			const dark = useColorScheme()
			// 这块屏能不能悬停。能 → 原样走 hover intent；不能（iPad / iPhone / 触摸屏本）
			// → 换成"点一下开卡片，再点一下才跳"。判据和切换时机见 pointer.js。
			const canHover = useHover()
			const tuned = settings.values || {}
			const tipDelay = tipDelayOf(tuned)
			const tipBackground = tipBackgroundOf(tuned)
			// 提示 / 列表字号：默认比对话正文小一号；正文多大得问宿主（见 chatFontPx）。
			const chatPx = chatFontPx()
			const tipPx = tipFontOf(tuned, chatPx)
			const listPx = listFontOf(tuned, chatPx)
			// 话题边界是纯展示层：关掉后折痕不画，断边也恢复，树读起来是一条连续链。
			const showTopics = topicBoundaryOn(tuned)
			// 省略段 / 分支标识的字号比节点设置里的「图标字号」大一档，不再写死 10/11/12px。
			const markerPx = summaryFontOf(tuned)
			// 纵向：固定行高 + 窗口行数。兜底都在 settings-model 里，别在渲染里各写一套。
			const rowSpacing = rowSpacingOf(tuned)
			const rowHeight = rowPitchOf(tuned)
			const wheelStep = Math.max(1, Math.min(20, Number.isFinite(tuned.wheelStep) ? tuned.wheelStep : 3))
			const windowRows = visibleRows(tuned)
			// 主题：每个字段各自回退，缺一项不影响其他项
			// 没改过的颜色跟着配色方案 + 明暗走，改过的钉死（见 themeFrom）
			const theme = themeFrom(tuned, settings.user)
			const dotBase = dotPxOf(tuned)
			const laneSpacing = laneSpacingOf(tuned)
			const iconSizeFor = (state) => iconSizeOf(tuned, state)
			// 0.1.5 直接给 current，0.2 要从列表项的 retainedBy 里找（tree.js 的 currentOf）。
			// 0.3 的 `uiWorkspace.selection` 是主视图选择本身：它可能已经切到新会话，而列表投影
			// 还没来得及把那条会话带进来 —— 有它就优先用它，没有才退回列表推断。
			const current = currentFromSelection(selection, listState)
			// 最后一次点击的节点；和 activeTurn 各自表达"点过哪里"和"现在看到哪里"。
			// 不按会话清空：点跨会话节点后，目标树里同名 key 还在，热点要能跟着过去。
			const [hotspot, setHotspot] = react.useState(null)
			// 浏览态：滚轮 / 点节点进入。焦点独立于 activeTurn，聊天滚动和新消息都不改它。
			const [browse, setBrowse] = react.useState(false)
			// 只有显式点选才启用“焦点前后 3 个节点”的窗口；滚轮浏览不改变折叠。
			const [clickFocus, setClickFocus] = react.useState(false)
			const [browseKey, setBrowseKey] = react.useState(null)
			const [browseSession, setBrowseSession] = react.useState(null)
			const browsePending = react.useRef(null)
			const [scrollRow, setScrollRow] = react.useState(0)
			// 手动展开过的分支（点分支标识之后）。下一次建图时不再折掉它们。
			const [expandedBranches, setExpandedBranches] = react.useState(new Set())
			// 用户点“折回”的分支根；优先于自动强信号，避免被下一帧重新撑开。
			const [collapsedBranches, setCollapsedBranches] = react.useState(new Set())
			// 根节点的整树开关：expand = 展开所有分支，nodes = 展开全部节点，collapse = 收起所有侧分支。
			// 用户随后手动点任一分支时清空，回到逐分支记忆。
			const [allMode, setAllMode] = react.useState(null)
			// 森林层：悬停预览、单击固定、双击切换“全部树根 / 只当前树”。
			const [forestOpen, setForestOpen] = react.useState(false)
			const [forestPinned, setForestPinned] = react.useState(false)
			const [forestAll, setForestAll] = react.useState(false)
			const forestTimer = react.useRef(null)
			const forestRef = react.useRef(null)
			const forestButtonRef = react.useRef(null)
			const rootClickTimer = react.useRef(null)
			// 当前建出来的树属于哪一次 /outlines；最近树只认真实切换，不认悬停和预览。
			const graphTreeRef = react.useRef(null)
			const keepForest = () => {
				if (forestTimer.current !== null) {
					clearTimeout(forestTimer.current)
					forestTimer.current = null
				}
			}
			const openForestSoon = () => {
				keepForest()
				forestTimer.current = setTimeout(() => {
					forestTimer.current = null
					setForestOpen(true)
				}, tipDelay)
			}
			const closeForestSoon = () => {
				if (forestPinned) return
				keepForest()
				forestTimer.current = setTimeout(() => {
					forestTimer.current = null
					setForestOpen(false)
				}, Z.tipLeaveMs)
			}
			react.useEffect(() => () => keepForest(), [])
			react.useEffect(() => {
				if (!forestPinned) return undefined
				const onDown = (event) => {
					const panel = forestRef.current
					const button = forestButtonRef.current
					if (panel !== null && panel.contains(event.target)) return
					if (button !== null && button.contains(event.target)) return
					setForestOpen(false)
					setForestPinned(false)
				}
				document.addEventListener('pointerdown', onDown, true)
				return () => document.removeEventListener('pointerdown', onDown, true)
			}, [forestPinned])
			// 滚轮进入浏览后，窗口保持 visibleDepth 行，只在完整索引上移动起点。
			const [wheelMode, setWheelMode] = react.useState(false)
			// 导航关键节点：最后一次提问、本次点过的节点、最后点开的节点。
			const [visitedKeys, setVisitedKeys] = react.useState([])
			const [lastVisited, setLastVisited] = react.useState(null)
			// 每次点选（导轨或折叠列表）都记一次足迹；提问由 graph 的 question 原因记，
			// 两者最后都汇总成 keyNode，渲染只认 keyNode。
			const markVisited = (key) => {
				if (typeof key !== 'string') return
				setHotspot(key)
				setVisitedKeys((now) => (now.includes(key) ? now : [...now, key]))
				setLastVisited(key)
			}
			// 折叠摘要节点点开后列出的隐藏分支 / 省略段。更重型的局部侧栏是 P2，这里先用一个轻量浮层。
			const [foldList, setFoldList] = react.useState(null)
			// 点一下折叠数字后固定列表；只有点空白处才关。
			const [foldPinned, setFoldPinned] = react.useState(false)
			// 折叠 / 展开热区的说明 tip。和详情卡、折叠列表共用热座，三者只出现一个。
			const [actionTip, setActionTip] = react.useState(null)
			// 折叠列表用 hover 打开：离开数字和列表后自动收起，不再有“返回 / ×”表头。
			const foldTimer = react.useRef(null)
			// 折叠列表和节点详情卡共用一套 hover intent：先停够 restMs，再离开 tipLeaveMs 后关。
			const foldOpenTimer = react.useRef(null)
			// 折叠 / 展开热区的说明 tip 计时器。和 fold 计时器分开，互不抢。
			const actionTimer = react.useRef(null)
			const keepFold = () => { if (foldTimer.current !== null) { clearTimeout(foldTimer.current); foldTimer.current = null } }
			const keepFoldOpen = () => { if (foldOpenTimer.current !== null) { clearTimeout(foldOpenTimer.current); foldOpenTimer.current = null } }
			const keepAction = () => { if (actionTimer.current !== null) { clearTimeout(actionTimer.current); actionTimer.current = null } }
			// 说明 tip 离开热区就收，不做 tipLeaveMs 的悬挂：它只解释这一下要做什么。
			const closeAction = () => { keepAction(); setActionTip(null) }
			const openAction = (text, x, y) => {
				keepAction()
				dismiss()
				setFoldList(null)
				setFoldPinned(false)
				setActionTip({ text, x, y })
			}
			const openActionSoon = (text, x, y) => {
				// 固定住的折叠列表是热座，鼠标滑到别的热区也不许换走。
				if (foldPinned) return
				keepAction()
				actionTimer.current = setTimeout(() => { actionTimer.current = null; openAction(text, x, y) }, tipDelay)
			}
			const closeFoldSoon = () => {
				// 点过数字之后列表是固定的：只有点空白处 / 点别的控件才关。
				if (foldPinned) return
				keepFoldOpen()
				keepFold()
				foldTimer.current = setTimeout(() => { foldTimer.current = null; setFoldList(null) }, Z.tipLeaveMs)
			}
			// anchor / dx 只给「-N 分支标识」用：它的列表项是伪节点，不在 graph 里，
			// 但列表要贴着父节点重新定位。普通省略段不传，anchor 就是它自己。
			const openFold = (node, x, y, pin, anchor, dx, dy) => {
				keepFoldOpen()
				keepFold()
				closeAction()
				dismiss()
				setFoldPinned(pin === true)
				setFoldList({ node, anchor: anchor === undefined ? node : anchor, dx: dx || 0, dy: dy || 0, x, y })
			}
			const openFoldSoon = (node, x, y, anchor, dx, dy) => {
				// 已经开在同一个标识上就保持；换一个标识同样要停够 restMs 才切，
				// 和节点详情卡共用 restMs / tipLeaveMs。伪节点每帧都会重建，按 key 比。
				if (foldPinned) return
				if (foldList !== null && foldList.node !== undefined && foldList.node.key === node.key) return
				keepFold()
				keepFoldOpen()
				closeAction()
				dismiss()
				foldOpenTimer.current = setTimeout(() => { foldOpenTimer.current = null; setFoldPinned(false); setFoldList({ node, anchor: anchor === undefined ? node : anchor, dx: dx || 0, dy: dy || 0, x, y }) }, tipDelay)
			}
			react.useEffect(() => () => {
				if (foldTimer.current !== null) clearTimeout(foldTimer.current)
				if (foldOpenTimer.current !== null) clearTimeout(foldOpenTimer.current)
				if (actionTimer.current !== null) clearTimeout(actionTimer.current)
			}, [])
			// 固定住的折叠列表只在点空白 / 点别的控件时关；点列表内部和数字本身不算。
			react.useEffect(() => {
				if (!foldPinned) return undefined
				const onDown = (event) => {
					const target = event.target
					if (target && typeof target.closest === 'function' && (target.closest('[data-fold-pinned]') !== null || target.closest('[data-fold-tip]') !== null)) return
					setFoldList(null)
					setFoldPinned(false)
				}
				document.addEventListener('pointerdown', onDown, true)
				return () => document.removeEventListener('pointerdown', onDown, true)
			}, [foldPinned])
			// 局部细节视图：中键节点后打开。focus 是图节点，不是聊天轮次 —— 面板有自己的焦点。
			const [local, setLocal] = react.useState(null)
			const openLocal = (node) => {
				if (node === undefined || node === null || node.entry === undefined) return
				closeAction()
				setFoldList(null)
				setFoldPinned(false)
				// 把当前 cards 一并带过去：右侧栏一开，rail 可能被盖上而停止发布，
				// tab 恢复时也不能只等 panel-bridge。cards 是纯描述，可安全放进 params。
				if (typeof api.localView === 'function' && api.localView({ session: node.session.id, turn: node.entry.turn, key: node.key, cards: panelCardsRef.current })) return
				setLocal(node)
			}
			// 滚轮状态放 ref：监听器只挂一次，每帧把当前窗口/焦点写进来。
			const wheelState = react.useRef({ max: 0, scrollRow: 0, startRow: 0, totalRows: 0, capacity: 1, wheelMode: false, focus: undefined, browse: false })
			// 右侧栏局部页要的当前树。先写 ref，再用早退之前的 effect 发布 ——
			// 不能在本组件 return 之后再加 hook，否则会话一出现就违反 Hooks 顺序。
			const panelLive = react.useRef(null)
			// 这一帧 rail 上真正展开的节点卡片；publish 的 effect 在渲染结束后读它。
			const panelCardsRef = react.useRef([])
			// 鼠标下的卡片 key：rail 只给这一个节点画环，不重新发布整列卡片。
			const [panelHoverKey, setPanelHoverKey] = react.useState(undefined)
			react.useEffect(() => subscribePanelHover(setPanelHoverKey), [])
			const cwd = current && listState.byId[current] && typeof listState.byId[current].cwd === 'string'
				? listState.byId[current].cwd
				: workspacePathOf(workspaceState, current)
			// 点击跳转钉住的那一轮只在本会话里有意义：换了会话就解钉。
			// （jump 自己也会换会话：它是 open 之后隔了 loadThrough + 60ms 才钉，这条效果早就跑完了，不会把它解掉。）
			react.useEffect(() => unpinActiveTurn(), [current])
			// 从侧栏切走会话时退出浏览；点节点跨会话跳转时 browseSession 已经先设成目标，
			// 所以 current 变化后能对上，不会把刚进的浏览态清掉。
			react.useEffect(() => {
				// 跨会话点节点时 open 是异步的：先记下目标会话，等 current 真的到那边再放开，
				// 否则这一帧会被误判成「用户从侧栏切走了」而把刚进的浏览态清掉。
				if (browsePending.current !== null) {
					if (current === browsePending.current) browsePending.current = null
					return
				}
				if (browse && browseSession !== null && browseSession !== current) {
					setBrowse(false)
					setClickFocus(false)
					setBrowseKey(null)
					setBrowseSession(null)
					setScrollRow(0)
					setWheelMode(false)
				}
			}, [current, browse, browseSession])
			// 导轨上的滚轮：固定行窗口 + 完整索引起点移动；不退出浏览态。
			// 监听器挂一次，当前窗口从 wheelState 里读，避免每次滚动重挂。
			react.useEffect(() => {
				const node = shellRef.current
				if (node === null) return undefined
				const onWheel = (event) => {
					const now = wheelState.current
					const target = event.target
					if (target && typeof target.closest === 'function' && target.closest(`[${CARD_MARK}]`) !== null) return
					if (!(now.totalRows > now.visibleRows)) return
					event.preventDefault()
					if (!now.browse && now.focus !== undefined) {
						setBrowse(true)
						setBrowseKey(now.focus.key)
						setBrowseSession(now.focus.session)
					}
					// 滚动时保持 visibleDepth 行窗口，只移动窗口在完整索引上的起点；
					// 不要把窗口放宽到整棵树，否则一滚就超出显示行数约束。
					setWheelMode(true)
					const step = event.deltaY > 0 ? wheelStep : -wheelStep
					const size = now.windowRows > 0 ? Math.min(now.windowRows, now.totalRows) : Math.min(now.capacity, now.totalRows)
					const base = now.wheelMode ? now.scrollRow : Math.max(0, now.focusRow - Math.floor(size / 2))
					const max = Math.max(0, now.totalRows - size)
					setScrollRow(Math.min(max, Math.max(0, base + step)))
				}
				node.addEventListener('wheel', onWheel, { passive: false })
				return () => node.removeEventListener('wheel', onWheel)
			}, [wheelStep, current, box])
			const [nonce, setNonce] = react.useState(0)
			const [echo, setEcho] = react.useState(undefined)
			const outlines = useOutlines(cwd, listState, nonce)
			// 设置卡补完最近工作区后会发这个事件；当前树也立刻重拉一次，别等下一次切工作区。
			react.useEffect(() => {
				if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
				const refresh = () => setNonce((value) => value + 1)
				window.addEventListener(OUTLINES_REFRESH_EVENT, refresh)
				return () => window.removeEventListener(OUTLINES_REFRESH_EVENT, refresh)
			}, [])
			// 服务端答复一到就让位给它；回显只用来填补这一两百毫秒
			react.useEffect(() => setEcho(undefined), [outlines])
			/**
			 * 改树形：先本地回显（点下去立刻见效），再催一次重拉对齐服务端。
			 * 重复点是安全的 —— host 那边 detached 是个集合，同一个节点加两次等于加一次。
			 * @param patch - `{session, group?, detach?}`
			 */
			const reshape = (patch) =>
				api.reshape(patch).then((next) => {
					if (next !== undefined) setEcho(next)
					setNonce((value) => value + 1)
				})

			const [hover, setHover] = react.useState(null)
			// 指到真实节点就让侧栏滚到并展开那张卡；移开不清，方便鼠标移过去点。
			react.useEffect(() => {
				if (hover !== null && hover.node !== undefined && hover.node.entry !== undefined) publishPanelFocus(hover.node.key)
			}, [hover === null ? undefined : hover.node.key])
			const [tick, setTick] = react.useState(0)
			const lastGraph = react.useRef(undefined) // 数据空窗期顶上去的那棵树，见下面 ⚠️
			// 标注随 tick（本地改了）和 outlines（宿主那份到了）刷新
			const labels = react.useMemo(() => readLabels(), [tick, outlines])
			// 收藏清单和改名共用一个 `tick`：两者都存在 localStorage，都只在用户点了之后才变，
			// 各自开一个计数器只会让"点了收藏，名字也跟着重读一遍"这种无害的事看起来像 bug。
			const favorites = react.useMemo(() => readFavorites(), [tick, outlines])
			// 每个收藏点自己挑的图标（没挑过的不在里面，画默认的五角星）。
			// 跟着同一个 `tick` 重读，理由同上。
			const favIcons = react.useMemo(() => readFavIcons(), [tick, outlines])
			// 每个收藏点自己挑的颜色（没改过的不在里面，画默认的那个黄）。同一个 `tick`，理由同上。
			const favColors = react.useMemo(() => readFavColors(), [tick, outlines])
			// 树级标注 / 最近树 / 每树最后会话。树图标独立于收藏，所以取消标记后仍保留。
			const treeIcons = react.useMemo(() => readTreeIcons(), [tick, outlines])
			const recentTrees = react.useMemo(() => readRecentTrees(), [tick, outlines])
			const treeSessions = react.useMemo(() => readTreeSessions(), [tick, outlines])
			// 最近树只在“当前树真的变了”时写：悬停 / 预览 / 折叠都不算打开。
			react.useEffect(() => {
				const seen = graphTreeRef.current
				if (seen === null || seen.current !== current || seen.cwd !== cwd) return
				writeRecentTree(seen.key)
				writeTreeSession(seen.key, current)
				setTick((value) => value + 1)
			}, [current, cwd, outlines])
			// 收藏点没挑过图标时用设置里的默认收藏图标（已是合成后的 char: / img: / CSS 值）。
			const favStyleOf = (key) => favIcons[key] || theme.favoriteShape
			const favoriteDefault = theme.favoriteShape
			const favoriteTintOnly = tuned.favoriteTintOnly === true
			// 刚被点的那颗星，用来播一次性动画（见 hooks.js 的 starAnimation）
			const [flash, setFlash] = react.useState(null)
			// 未读节点读过之后的三段式（hooks.js 的 readPhase）：上一帧哪些点是未读、哪些点什么时候变成了读过。
			// 都是 ref：这是"这一帧和上一帧比"的账，不该触发重画；到点重画由下面那个定时器管。
			const wasUnread = react.useRef(new Set())
			const readAt = react.useRef(new Map())
			const [readTick, setReadTick] = react.useState(0)
			// 到下一个段落边界就重画一次（hold → fade → melt → done）。每次渲染都重算一遍
			// 离边界还有多久，所以别的原因引起的重画不会把节奏打乱。
			react.useEffect(() => {
				const wait = nextReadBoundary(readAt.current, Date.now())
				if (wait === undefined) return undefined
				const timer = setTimeout(() => setReadTick((value) => value + 1), wait)
				return () => clearTimeout(timer)
			})

			// 换悬停目标用 hover intent：卡片开着时，鼠标**停下来**才换目标，一直在动就什么都不抢。
			// 这样从点走到卡片上的 ＋ 全程安全 —— 赶路途中压过多少个点都无所谓。
			const restTimer = react.useRef(0)

			const closeTimer = react.useRef(0)
			// 鼠标此刻真正在哪。关卡片前拿它复核一次 —— 见下面 release 那段。
			const pointer = react.useRef(null)
			// 导轨最外层。触摸设备判"戳到外面了吗"和上面那次复核都要用它。
			const shellRef = react.useRef(null)
			// 卡片自己说"现在锁住"（名字改了还没定夺）。锁住期间**既不关也不换点** ——
			// 手一滑划过别的点就把刚敲的名字吞掉，是最气人的那种 bug。
			// 用 ref 不用 state：release 是个 useCallback([])，state 会让它一直拿到旧值。
			const locked = react.useRef(false)
			// 同理：release 是个 useCallback([])，直接闭包 canHover 会永远拿到第一帧那个值。
			const hoverable = react.useRef(true)
			hoverable.current = canHover
			const onLock = react.useCallback((value) => { locked.current = value === true }, [])
			// 「按住」= 别关卡片，**也别换目标**。
			//
			// ⚠️ restTimer 这一下是后补的，别删。卡片如今贴着点放（见 cardAnchor），会压在
			//    导轨的横向范围里；而卡片是**导轨那个 div 的子元素**，它上面的 mousemove 会
			//    冒泡到下面那个 hover intent。鼠标从点走向卡片的最后一下 mousemove 已经把
			//    restTimer 按 restMs 起了表，指针随后进了卡片就再没有 mousemove 来撤它 ——
			//    表照响，hover 换到别的点，**卡片从指针底下挪走**，这一下就点到了底下那个点。
			//    用户 报的原话是"鼠标已经在卡片上了，结果点到了卡片下的另一个结点，永远点不到卡片"。
			//    卡片那边还配了一条 onMouseMove 阻止冒泡，两条缺一不可：那条管住"进去之后"，
			//    这条管住"进去之前已经起了的表"。
			const hold = react.useCallback(() => {
				clearTimeout(closeTimer.current)
				clearTimeout(restTimer.current)
			}, [])
			// 卡片说"我不要了"（展开着点了外面）：计时器全撤、悬停清掉，整张卡当场消失
			const dismiss = react.useCallback(() => {
				clearTimeout(closeTimer.current)
				clearTimeout(restTimer.current)
				if (actionTimer.current !== null) { clearTimeout(actionTimer.current); actionTimer.current = null }
				locked.current = false
				setHover(null)
				setActionTip(null)
			}, [])
			// ===== 给树留的那条带子（BAND）=====
			// 宿主把正文栏居中在聊天区里，两边各空一条；树只能挤在右边那条里。这里往聊天区右侧
			// 垫一段 padding（installBand），正文栏在剩下的宽度里重新居中 —— 右边就多出整条带子给树。
			// 宽度来自设置 railBand；拖分隔线时先用本地值跟手，松手才写设置。
			const [bandDrag, setBandDrag] = react.useState(null)
			// 松手后设置要绕宿主一圈才回来；这段时间本地值继续顶着，等设置真的变成那个数再放手 ——
			// 否则会先闪回旧宽度再跳到新的（用户 报的）。宿主一直不回（写失败）就 3s 后放手。
			const [bandPending, setBandPending] = react.useState(null)
			react.useEffect(() => {
				if (bandPending === null) return undefined
				if (Math.round(Number(tuned.railBand)) === bandPending) {
					setBandPending(null)
					setBandDrag(null)
					return undefined
				}
				const timer = setTimeout(() => { setBandPending(null); setBandDrag(null) }, 3000)
				return () => clearTimeout(timer)
			}, [bandPending, tuned.railBand])
			const bandWant = bandDrag !== null ? bandDrag : Number.isFinite(tuned.railBand) ? tuned.railBand : BAND.fallback
			const bandMax = bandWidth(bandWant, box === undefined ? undefined : box.width)
			const bandOn = box !== undefined && !!listState && !!current
			// 实际带子宽度在拿到 graph 之后算：自然树宽 + 两侧留白，再夹到用户设置的上限。
			// 这个 ref 让下面那个 effect 能在渲染后读到本帧的真实宽度。
			const bandFit = react.useRef(0)
			const bandTag = react.useRef(null)
			react.useEffect(() => {
				const px = bandOn ? Math.max(0, Math.round(bandFit.current)) : 0
				if (px <= 0) {
					if (bandTag.current !== null) { bandTag.current.remove(); bandTag.current = null }
					return
				}
				if (bandTag.current === null) {
					const tag = document.createElement('style')
					tag.dataset.dshTree = 'band'
					document.head.appendChild(tag)
					bandTag.current = tag
				}
				bandTag.current.textContent = `[data-conversation-scroll]{padding-right:${px}px !important;box-sizing:border-box}`
			})
			react.useEffect(() => () => { if (bandTag.current !== null) { bandTag.current.remove(); bandTag.current = null } }, [])
			const release = react.useCallback(() => {
				if (locked.current) return
				// ⚠️ 触摸设备上这条**整个不能跑**。手指没有"移开"这个状态，可 iOS 在别处一戳
				//    会补发一串合成鼠标事件（含 mouseleave），计时器一旦起来，卡片会在手指
				//    还没够到 ＋ 的时候自己关掉。那边的关法是下面那个"戳到导轨外面去"。
				if (!hoverable.current) return
				clearTimeout(closeTimer.current)
				// ⚠️ 到点了**先复核鼠标到底在不在导轨上**，别一见 mouseleave 就关。
				//
				//    症状（用户 报的）：卡片展开着，点一下"取消收藏"，卡片自己收起来了，有时还不收。
				//    原因：那一下会改版式 —— 收藏图标那排整个消失、导轨宽度也跟着变，
				//    而卡片是 translateY(-50%) 竖直居中的，变矮就意味着**内容在鼠标底下挪走了**。
				//    鼠标一动没动，浏览器照样派一个 mouseleave 过来，老写法当场起表、到点就关掉。
				//    这一类"自己点自己引发的布局跳动"在改图标、改颜色、拆支线时全都会发生。
				//
				//    复核要等到计时器到点再做：点击那一帧版式还没落定，当场量到的是旧的。
				//    还在导轨上就**接着等**（自己续一次表）—— 这样鼠标真走的时候照样关得掉，
				//    不会因为漏了一次 mouseleave 就永远挂在那儿。
				const tick = () => {
					if (locked.current) return
					if (overRail(shellRef.current, pointer.current)) {
						closeTimer.current = setTimeout(tick, Z.tipLeaveMs)
						return
					}
					setHover(null)
				}
				closeTimer.current = setTimeout(tick, Z.tipLeaveMs)
			}, [])
			// 只记鼠标位置，不做别的。被动监听，整页一个。
			react.useEffect(() => {
				if (typeof document === 'undefined') return undefined
				const track = (event) => { pointer.current = { x: event.clientX, y: event.clientY } }
				document.addEventListener('mousemove', track, { passive: true, capture: true })
				return () => document.removeEventListener('mousemove', track, true)
			}, [])
			react.useEffect(() => () => clearTimeout(closeTimer.current), [])
			react.useEffect(() => hideNativeRail(), [])
			react.useEffect(() => installStarAnimation(), [])
			// 动画只播一次：播完把标记摘掉，否则这颗星每重画一次就重播一次
			react.useEffect(() => {
				if (flash === null) return undefined
				const timer = setTimeout(() => setFlash(null), STAR_ANIM_MS)
				return () => clearTimeout(timer)
			}, [flash])
			react.useEffect(() => () => clearTimeout(restTimer.current), [])
			react.useEffect(() => () => { if (rootClickTimer.current !== null) clearTimeout(rootClickTimer.current) }, [])

			// 触摸设备上卡片怎么关：戳导轨以外的任何地方。
			// （鼠标那边靠 onMouseLeave + Z.tipLeaveMs 计时器，手指上没有对应的东西。）
			// 锁住时不关 —— 名字改了还没定夺，和 release 一个规矩。
			react.useEffect(() => {
				if (canHover || typeof document === 'undefined') return undefined
				const away = (event) => {
					if (locked.current) return
					const shell = shellRef.current
					if (shell && typeof shell.contains === 'function' && shell.contains(event.target)) return
					clearTimeout(closeTimer.current)
					setHover(null)
				}
				// 捕获阶段：卡片里的按钮会 stopPropagation，冒泡阶段收不到。
				document.addEventListener('pointerdown', away, true)
				return () => document.removeEventListener('pointerdown', away, true)
			}, [canHover])

			// 左侧会话列表按会话森林折叠（sidebar.js）。放在下面那个早退**之前**：
			// 不在会话界面（设置页 / 全局面板）时左边的列表照样在，照样要折。
			// shape 用 Rail 手里的（改树形的回显也在里面）；还没开任何会话时它是 undefined，钩子自己拉。
			useSidebarFold(
				listState,
				echo || (outlines && outlines.shape) || undefined,
				tuned.sidebarFold !== false,
				(workspaceState && workspaceState.archivedSessionIds) || [],
				current,
				selection !== undefined && selection !== null,
			)
			react.useEffect(() => { publishPanelState(panelLive.current) }, [current, outlines, activeTurn, browse, browseKey, scrollRow, wheelMode, windowRows, rowHeight, box, tick, tuned])
			// 新的一问一答产生后，导航足迹归零。这个 effect 必须在下面的早退之前调用；
			// 用大纲里当前会话最后一轮做戳，不再依赖 picked（它在早退之后才成立）。
			const resetStamp = (() => {
				if (outlines === undefined || !Array.isArray(outlines.sessions)) return ''
				const treeShape = echo || (outlines && outlines.shape) || {}
				// 先建一次索引：以前下面每遇到一个会话就重建一次 Map，会话一多就是 O(n²)。
				const byId = indexOf(outlines.sessions)
				const tree = treeOf(byId, treeShape.groupOf, current)
				let latest = -1
				for (const item of outlines.sessions) {
					// 足迹按**整棵树**记：点旁支会切到别的会话，但同一棵树的足迹要一起保留 / 清零。
					if (tree !== undefined && treeOf(byId, treeShape.groupOf, item.id) !== tree) continue
					for (const entry of item.turns || []) {
						if (entry.inherited === true || entry.rewound === true) continue
						latest = Math.max(latest, Number.isFinite(entry.seq) ? entry.seq : (entry.time || 0))
					}
				}
				return String(latest)
			})()
			react.useEffect(() => {
				setVisitedKeys([])
				setLastVisited(null)
				setClickFocus(false)
			}, [resetStamp])

			// tip 同步必须在**早退之前**注册：早退之后加 hook 会让会话出现时 hook 数量变化，
			// React 直接把整条导轨卸载掉（表现就是退回原生快捷按钮）。
			// graph / view / xOf 在早退之后才算，所以先放 ref，effect 无依赖地读最新值。
			const tipGraph = react.useRef(undefined)
			const tipView = react.useRef(undefined)
			const tipXOf = react.useRef(undefined)
			const tipYOf = react.useRef(undefined)
			const tipRowOf = react.useRef(undefined)
			const tipActive = react.useRef(false)
			react.useEffect(() => {
				const graph = tipGraph.current
				const view = tipView.current
				if (tipActive.current !== true || graph === undefined || view === undefined) return
				const byKey = new Map(graph.nodes.map((node) => [node.key, node]))
				if (hover !== null) {
					const node = byKey.get(hover.node.key)
					if (node === undefined || !view.shown.has(node)) {
						clearTimeout(closeTimer.current)
						clearTimeout(restTimer.current)
						setHover(null)
					} else {
						const x = tipXOf.current(node.column)
						const y = tipYOf.current(tipRowOf.current(node))
						if (x !== hover.x || y !== hover.y) setHover({ node, x, y })
					}
				}
				if (foldList !== null) {
					// 分支 -N 的 foldList.node 是伪节点（不在 graph 里），按 anchor 重新定位；
					// 省略段没有 anchor 以外的偏移，行为不变。
					const anchor = foldList.anchor === undefined ? foldList.node : foldList.anchor
					const node = byKey.get(anchor.key)
					if (node === undefined || !view.shown.has(node)) {
						setFoldList(null)
						setFoldPinned(false)
					} else {
						const x = tipXOf.current(node.column) + (foldList.dx || 0)
						const y = tipYOf.current(tipRowOf.current(node)) + (foldList.dy || 0)
						if (x !== foldList.x || y !== foldList.y) setFoldList(Object.assign({}, foldList, { x, y }))
					}
				}
			})

			// 导轨现在是全局常驻的（shell.overlay），所以必须自己判断"该不该露面"：
			// 量不到聊天区 = 用户不在会话界面（设置页/全局面板），收起来。
			// 组件本身不卸载，hover / box / 上一棵树都还在，切回来是瞬时的。
			if (!listState || !current || box === undefined) {
				panelLive.current = null
				tipActive.current = false
				return null
			}

			// 可见集 = 会话列表 减去 归档集（归档的会话仍留在 sessions.list 里，必须显式扣）
			const archived = new Set((workspaceState && workspaceState.archivedSessionIds) || [])
			const visible = new Set((listState.ids || []).filter((id) => !archived.has(id)))
			if (!visible.has(current)) visible.add(current)
			// 当前会话的祖先链必须一起可见：从旁支打开会话时，父会话可能不在当前工作区的
			// 会话列表里（或被视为归档）。只加 current 会让树的根变成旁支首节点，看不到来路。
			{
				const byList = listState.byId || {}
				const byOutline = new Map(((outlines && outlines.sessions) || []).map((item) => [item.id, item]))
				let at = current
				const guard = new Set()
				while (typeof at === 'string' && at !== '' && !guard.has(at)) {
					guard.add(at)
					visible.add(at)
					const item = byList[at] || byOutline.get(at)
					at = item === undefined ? undefined : item.parentId
				}
			}

			const shape = echo || (outlines && outlines.shape) || {}
			// ⚠️ 手里这份大纲是不是**这个目录**的。切到别的目录后、新数据到之前，`outlines` 还是上一个
			//    目录的（useOutlines 拉取期间保留旧数据，图才不闪空）——那份里当然找不到当前会话，
			//    不能拿它当"当前会话没有轮次"，更不能拿它建图。
			const fresh = outlines !== undefined && outlines.cwd === cwd
			// 森林层需要**全部树**的会话；当前树仍只画 picked，别把别的树塞进 rail。
			// 先按 visible 选出整个工作区的会话，再由 buildGraph 按归属过滤出当前树。
			const allSessions = fresh ? visibleTree(outlines.sessions || [], visible) : []
			const picked = fresh ? conversationOf(allSessions, current, shape.groupOf) : []

			// ⚠️ 新分支会先出现在会话列表里、后出现在 /outlines 里（拉取有 120ms 防抖），
			//    这中间 picked 是空的。直接 return null 会让整条导轨**整个消失再冒出来**，
			//    比"颜色晚 100ms 更新"难看得多 —— 所以拿上一棵树顶着，数据到了自然换掉。
			//    但只许拿**同一个目录**的上一棵顶：切到别的目录（另一组对话）还顶着旧树，就是
			//    用户 报的"完全是另一组对话了，树还显示着原来的那颗"。而且拉取**出了错**也不许顶 ——
			//    顶着的话错误被整棵旧树盖住，看起来像树卡住了，其实是 host 那边一直在报错。
			// 「跑完了你没在看」是宿主会话列表上的事（completed），大纲里没有 —— 建图前抄一份过去，
			// graph.js 据此把那条分支的最后一轮标成未读（绿点）。
			// 「在跑」host 的大纲里有一份（collect.js），但 0.2 宿主的实时状态在会话列表那张表上（withStatus 并进去的）——
			// 两边取或，开岔路要不要拦、删除要不要带 stopActivity 看的都是它。
			// 整片森林都要带状态：allTrees 在 buildGraph 过滤当前树之前算，别的树也要有运行 / 未读。
			const marked = allSessions.map((item) => Object.assign({}, item, {
				completed: (listState.byId[item.id] || {}).completed === true,
				running: item.running === true || (listState.byId[item.id] || {}).running === true,
			}))
			const keyNodes = new Set([...visitedKeys, lastVisited].filter((key) => typeof key === 'string'))
			// 足迹按分支会话记账：同一轮里点过多个分支时，这些分支不能被列预算折掉。
			const visitedSessions = new Set(visitedKeys.map((key) => (key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key)))
			const graphFocus = browse && browseKey !== null ? browseKey : Number.isFinite(activeTurn) ? keyOf(current, activeTurn) : undefined
			let graph
			try {
				const pickedIds = new Set(picked.map((item) => item.id))
				const currentMarked = marked.filter((item) => pickedIds.has(item.id))
				graph = picked.length > 0 ? buildGraph(currentMarked, current, cutSet(shape.detached, picked), shape.adopted, treeOfSession(picked, shape.groupOf, current), graphFocus, {
					maxBranchColumns: tuned.maxBranchColumns,
					favorites,
					keyNodes,
					// 只有用户点选（浏览态）才压侧分支；聊天滚动带来的 activeTurn 不改折叠。
					focusMode: clickFocus,
					markedKeys: new Set(Object.keys(labels)),
					navSessions: visitedSessions,
					expanded: expandedBranches,
					collapsed: collapsedBranches,
					expandAll: allMode === 'expand',
					expandAllNodes: allMode === 'nodes',
					collapseAll: allMode === 'collapse',
					pinCurrentPath: tuned.pinCurrentPath !== false,
				}) : undefined
			} catch (error) {
				warn('建图失败，先拿上一棵顶着', error)
			}
			const failed = outlines !== undefined && outlines.error !== undefined
			if (graph !== undefined) lastGraph.current = { cwd, graph }
			else if (!failed && lastGraph.current !== undefined && lastGraph.current.cwd === cwd) graph = lastGraph.current.graph
			// 最近树只认“建出来的这棵树真的对应现在的当前会话”，不认数据空窗期顶着的旧树。
			if (graph !== undefined) graphTreeRef.current = { cwd, current, key: graph.treeKey }
			// 一棵树都没有、而且宿主那边报了错 → 说一声，别整条导轨静悄悄消失
			if (graph === undefined) {
				panelCardsRef.current = []
				panelLive.current = { sessionId: current, graph: undefined, cards: [], focusKey: graphFocus }
				if (!failed) return null
				return h('div', {
					style: { position: 'fixed', right: '14px', top: `${box.top + Z.pad}px`, zIndex: 40, maxWidth: '220px', pointerEvents: 'none',
						font: tipPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted, whiteSpace: 'pre-wrap' },
				}, `会话森林拉不到数据：${outlines.error}`)
			}

			// 【未读 → 读过】和上一帧比：上一帧还是 unread、这一帧成了 normal 的点，记下时刻。
			// 之后 READ_HOLD_MS 内照旧画成未读，再播一段"要变了"，最后颜色化成普通（见 hooks.js）。
			{
				const now = Date.now()
				const seen = new Set()
				for (const node of graph.nodes) {
					if (node.kind === 'unread') seen.add(node.key)
					else if (node.kind === 'normal' && wasUnread.current.has(node.key) && !readAt.current.has(node.key)) readAt.current.set(node.key, now)
				}
				wasUnread.current = seen
			}
			const phaseOf = (node) => (readAt.current.has(node.key) ? readPhase(readAt.current.get(node.key), Date.now()) : 'done')
			// 森林层的树卡片：树归属键 + 标题 + 图标 + 状态。只消费 buildGraph 给的 allTrees，
			// 不在渲染里重新分树（左右两侧 / 剪开树才不会各算一套）。
			// ⚠️ 这一整块**按输入指纹缓存**（rail.js 顶部的 forestCardsOf）：滚动时当前轮次一变
			//    导轨就重渲染，而树键 / 标题 / 手填图标 / 设置一个字都没变 —— 指纹一样就直接拿
			//    上一次那个对象，不再重跑分组、`rootLabelsOf`（每棵树一次 `Intl.Segmenter`）和图标。
			const forest = forestCardsOf({ graph, current, allSessions, groupOf: shape.groupOf, listState, labels, treeIcons, favorites, favIcons, treeSessions, tuned, theme })
			const rootLabels = forest.labels
			const treeCards = forest.cards
			const treeMetaByKey = forest.metaByKey
			// 主对话 = 这棵树的归属会话（剪开的树就是剪点那条），不是最近活跃的分支。
			const mainTitleOf = (tree) => mainTitleOfTree(listState, tree)
			const autoRootOn = tuned.autoRootIcon === true
			const autoRootChars = tuned.autoRootIconChars === 1 || tuned.autoRootIconChars === 2 ? tuned.autoRootIconChars : 4
			const rootLabelFontOf = () => {
				const raw = Number.isFinite(tuned.rootLabelSize) ? tuned.rootLabelSize : 0
				return raw > 0 ? raw : ROOT_LABEL_FONT
			}

			// 脊柱分支（本树最后一次提问所在会话）的森林摘要。根节点没有自己的分支标识，
			// 悬停它时把当前路径的名字当提示，别让主路径成为唯一没有名字入口的一条。
			// 这里读 branchSummary，不读原生 session/title —— 后者是整棵子树的归纳名。
			const spineNode = graph !== undefined && typeof graph.spineKey === 'string' ? graph.nodes.find((node) => node.key === graph.spineKey) : undefined
			const spineTitle = spineNode === undefined ? '' : branchTitleOf(spineNode, tuned.summarySource)
			// 根节点画什么图标：单树手填、自动标签、全局图标三层在这里汇合。
			// 自动标签来自上面那张按 treeCards 顺序去重过的 Map（不在森林里的节点用标题单独算）。
			// 只认 `node.root`，普通空节点不走这条路。
			const rootIconOfNode = (node) => {
				if (node === undefined || node === null || node.root !== true) return ''
				const tree = treeMetaByKey.get(node.key)
				const title = tree === undefined
					? (node.session !== undefined && node.session !== null && typeof node.session.title === 'string' ? node.session.title : '')
					: mainTitleOf(tree)
				const label = rootLabels.has(node.key)
					? rootLabels.get(node.key)
					: rootLabelOf(title, { chars: autoRootChars })
				return rootIconOf(title, { own: treeIcons[node.key], auto: autoRootOn, globalIcon: theme.treeRootShape, label })
			}
			// 快捷区只决定“哪几棵常驻”，不决定顺序：顺序由 orderForestQuick 的首次出现槽位固定。
			// 当前树只保证在列表里；收藏 / 最近打开是成员来源，都不把图标往前挪。
			const quickMembership = [
				...treeCards.filter((tree) => tree.pinned && tree.key !== graph.treeKey).map((tree) => tree.key),
				...recentTrees,
			]
			const quickTrees = orderForestQuick(treeCards, quickMembership, graph.treeKey, TREE_QUICK_MAX, forestSlots)
			const quickKeys = new Set(quickTrees.map((tree) => tree.key))
			// 顶端常驻的树图标不再放进弹出列表；双击森林图标才展开“全部”。
			const restTrees = forestAll ? treeCards : treeCards.filter((tree) => !quickKeys.has(tree.key))
			const switchTree = (tree) => {
				if (tree === undefined || tree === null) return
				const target = typeof tree.defaultSessionId === 'string' && tree.defaultSessionId !== '' ? tree.defaultSessionId : tree.rootSessionId
				// 点选就是一次真实的“打开这棵树”：在切走之前记下来，不靠之后的大纲刷新。
				writeRecentTree(tree.key)
				if (typeof target === 'string' && target !== '') writeTreeSession(tree.key, target)
				setTick((value) => value + 1)
				if (typeof target === 'string' && target !== '' && target !== current) api.open?.(target)
				if (!forestPinned) setForestOpen(false)
			}
			/**
			 * 这一帧的**已阅状态**：颜色和线型从这里查。
			 * 读过没多久的仍按未读画；当前路径单独一档；空节点不是"阅没阅"。
			 */
			const stateOf = (node) => {
				if (favorites.has(node.key)) return 'favorite'
				// 树根是独立形状，但颜色 / 线型继承当前路径；不要跟着空节点的虚线走。
				if (node.root === true) return 'current'
				if (node.kind === 'empty') return 'empty'
				const phase = phaseOf(node)
				if (phase === 'hold' || phase === 'fade' || node.kind === 'unread') return 'unread'
				if (node.kind === 'compact') return 'compact'
				return node.active === true ? 'current' : 'normal'
			}
			/** 这个节点画什么形状。收藏是更高一层，仍然整个盖掉；空节点走自己的形状字段。 */
			const shapeAt = (node, span) => {
				// 树根自己的图标优先于收藏图标：树图标独立存在，取消标记后还要在。
				// 单树手填 / 自动首字 / 全局 Unicode 图片都在 rootIconOfNode 里排好序了。
				if (node.root === true) {
					const treeIcon = rootIconOfNode(node)
					// 两行徽章（T18）不是节点形状：节点本身照旧画根节点那个点，徽章在容器里单独浮着。
					// 这一行是「不出现 …」的关键 —— 一旦把 char2 交给节点，spanFor/glyphFit 就会把它截断。
					const nodeGlyph = rootNodeGlyphOf(treeIcon)
					if (nodeGlyph !== '') return favShape(nodeGlyph, span)
					return specialShapeOf('treeRoot', theme, span)
				}
				if (favorites.has(node.key)) {
					const icon = favIcons[node.key]
					return favShape(icon === undefined || icon === null || icon === '' ? theme.favoriteShape : icon, span)
				}
				if (node.kind === 'empty') return specialShapeOf('empty', theme, span)
				// 子代理支线的头一个自有轮次：固定画 `subagentShapeOf` 给的那个符号（见 shapes.js）。
				// ⚠️ 放在根节点 / 收藏**后面**是故意的：树根图标和收藏星是用户自己贴的记号，
				//    比"这条支线是谁开的"更高一层，照旧整个盖掉。
				// ⚠️ 放在压缩形状**前面**：符号优先于形状（一个既被压缩又是子代理支线头的节点画 `Ⓢ`）。
				//    状态那一维不参与这个判断：颜色照旧取 `inkFor(state)`、线型照旧取 `lineOf(state)`。
				//    但单字符字形没有边框（`dotStyle` 的 drawn 分支 borderWidth: 0），未读那圈虚线在
				//    `Ⓢ` 上画不出来 —— 颜色还在。用户自填的 Unicode 图标一直如此，见 shapes.js 那段说明。
				const subagent = subagentShapeOf(node)
				if (subagent !== undefined) return subagent
				return compressionShapeOf(compressionStateOf(node), theme, span)
			}
			/**
			 * 这颗节点此刻的形状 / 皮肤 / 线型 / 图标字号来源。导轨和折叠列表共用这一份，
			 * 展开前后才不会一个圆点、一个五角星，或者颜色对不上。
			 * @param node - 图节点
			 * @param span - 自定义字最多摊几倍宽
			 * @param focused - 是否正看着这一轮；缺省按聊天当前位置判断
			 * @returns 画这颗节点要的全部输入
			 */
			const lookOf = (node, span, focused) => {
				const isFocused = focused === undefined ? isFocusedNode(node, activeTurn) : focused
				const state = stateOf(node)
				const compression = compressionStateOf(node)
				const treeIcon = rootIconOfNode(node)
				// ⚠️ 必须和 `shapeAt` 走同一道过滤：0.1.11 就是漏了这一道，旧框和徽章叠着画。
				const lookGlyph = rootLookGlyphOf(treeIcon, node.root === true)
				const star = favorites.has(node.key)
					? Object.assign(starSkin(isFocused, favStyleOf(node.key), favColors[node.key] || (node.root === true ? TREE_ROOT_FAVORITE : undefined), theme, span), { keepShape: favoriteTintOnly })
					: undefined
				// 树图标压过收藏图标的外形，但收藏的金色 / 标记状态仍然保留。
				const shape = lookGlyph !== ''
					? favShape(lookGlyph, span)
					: (star === undefined ? shapeAt(node, span) : star.shape)
				const effectiveStar = star !== undefined && shape !== star.shape ? Object.assign({}, star, { shape }) : star
				const iconState = star === undefined ? (node.root === true ? 'treeRoot' : compression) : 'favorite'
				const skin = effectiveStar === undefined ? inkFor(state, isFocused, theme) : effectiveStar
				return { theme, state, focused: isFocused, compression, star: effectiveStar, iconState, shape, skin, line: lineOf(state, theme) }
			}
			/** 森林条 / 森林列表里的树根图标：和 rail 根节点同一套形状与配色。 */
			const forestDotOf = (tree, size = 18) => {
				// 格子里只有十几像素：多字标签退回首字（见 forestCellIcon），否则会被截成「…」。
				const explicit = typeof tree.icon === 'string' && tree.icon !== '' ? forestCellIcon(tree.icon) : undefined
				const shape = explicit === undefined ? specialShapeOf('treeRoot', theme, 1) : favShape(explicit, 1)
				const state = tree.currentTree ? 'current' : tree.pinned ? 'favorite' : tree.unread ? 'unread' : 'normal'
				const starBase = tree.pinned
					? starSkin(tree.currentTree, explicit === undefined ? favStyleOf(tree.key) : explicit, favColors[tree.key] || TREE_ROOT_FAVORITE, theme, 1)
					: undefined
				const star = starBase !== undefined && explicit !== undefined ? Object.assign({}, starBase, { shape }) : starBase
				const skin = star === undefined ? inkFor(state, tree.currentTree, theme) : star
				const line = lineOf(state, theme)
				const style = dotStyle('empty', tree.currentTree, false, size, tree.currentTree, theme, undefined, star, star === undefined ? shape : undefined, line, star === undefined ? skin : undefined)
				return h('span', { key: 'forest-dot', style: Object.assign({}, style, { position: 'relative' }) }, dotInside(shape, size, skin, 1.5 * size / dotBase, line === 'dashed', undefined, iconSizeFor(state)))
			}
			/** 顶端常驻的一个树根图标。 */
			const forestRailCell = (tree, index, count, size = dotBase) => {
				const status = tree.running ? ' · 运行中' : tree.unread ? ' · 未读' : ''
				const lastOdd = count % 2 === 1 && index === count - 1
				return h('button', {
					key: 'rail-' + tree.key,
					type: 'button',
					'data-forest-rail-cell': '1',
					title: tree.title + (tree.currentTree ? '（当前树）' : '') + status,
					'aria-label': '切换到 ' + tree.title,
					onClick: () => switchTree(tree),
					style: {
						width: TREE_RAIL_SIZE + 'px', height: TREE_RAIL_SIZE + 'px', padding: 0,
						border: tree.currentTree ? '1px solid ' + theme.favoriteColor : '1px solid transparent',
						borderRadius: '5px', background: tree.currentTree ? 'rgba(255,212,59,0.08)' : 'transparent',
						gridColumn: lastOdd ? '1 / span 2' : 'auto', justifySelf: 'center',
						display: 'flex', alignItems: 'center', justifyContent: 'center',
						cursor: 'pointer', pointerEvents: 'auto',
					},
				}, forestDotOf(tree, size))
			}
			/** 卡片悬停时贴在节点旁边的 tip：只拼编号 / 压缩 / 话题，不读正文。 */
			const panelTipOf = (node) => {
				if (node.entry === undefined) return ''
				const topic = node.entry.topicStart
				return cardHeaderText({
					no: node.no,
					turn: node.entry.turn,
					compression: compressionStateOf(node),
					topicId: topic !== undefined && topic !== null && Number.isInteger(topic.id) ? topic.id : undefined,
					rewound: node.rewound === true,
				})
			}
			void readTick // 只为让到点的那次 setReadTick 触发重画；值本身不用

			// 浏览态：焦点由点击 / 滚轮决定；否则跟聊天当前轮。
			// 关键：聊天滚动只改 activeTurn，不改 browseKey；新消息也不清窗口。
			const browseNode = browse && browseKey !== null ? graph.nodes.find((node) => node.key === browseKey) : undefined
			const focusNode = browseNode === undefined ? anchorNode(graph.nodes, activeTurn) : browseNode
			const capacity = rowCapacity(box.height - Z.pad * 2, rowHeight)
			// indexView 的 `rows=0` 表示"整棵树"，没有可滚的起点；不限行数时必须走
			// windowView，它才按容量开窗并用 scrollRow 移动。
			const indexMode = wheelMode && browse && windowRows > 0
			const view = indexMode
				? indexView(graph.nodes, focusNode, { rows: windowRows, capacity, start: scrollRow, lift: !wheelMode })
				: windowView(graph.nodes, focusNode, { visibleRows: windowRows, capacity, scrollRow, lift: !wheelMode })
			const focusKey = browse && browseNode !== undefined ? browseNode.key : undefined
			const rowOfNode = (node) => view.rowOf.get(node.depth)
			// 第一帧进入索引滚动时，从焦点在完整索引里的位置开始，不从折叠图的行号开始。
			const indexDepths = [...new Set(graph.nodes.map((node) => node.depth).filter((depth) => Number.isFinite(depth)))].sort((a, b) => a - b)
			const indexFocusRow = focusNode === undefined ? 0 : Math.max(0, indexDepths.indexOf(focusNode.depth))
			wheelState.current = { max: view.scrollMax, scrollRow: view.scrollRow, startRow: view.viewportStart, focusRow: indexFocusRow, windowRows, totalRows: view.totalRows, visibleRows: view.viewportRows, capacity: view.capacity, wheelMode, focus: focusNode === undefined ? undefined : { key: focusNode.key, session: focusNode.session.id }, browse }

			// 局部细节页只列 rail 这一帧真正展开的节点，不列树、不列折叠摘要。
			// 卡片自己带形状 / 颜色 / 压缩状态，右栏不需要再拿一份 graph 去猜。
			const panelCards = []
			for (const node of graph.nodes) {
				if (!view.shown.has(node) || node.synthetic !== undefined || node.entry === undefined) continue
				const state = stateOf(node)
				const isFocused = isFocusedNode(node, activeTurn)
				const isFav = favorites.has(node.key)
				const star = isFav ? starSkin(isFocused, favStyleOf(node.key), favColors[node.key] || (node.root === true ? TREE_ROOT_FAVORITE : undefined), theme, 1) : undefined
				const shape = star === undefined ? shapeAt(node, 1) : star.shape
				const skin = star === undefined ? inkFor(state, isFocused, theme) : star
				const topic = node.entry.topicStart
				panelCards.push({
					key: node.key,
					sessionId: node.session.id,
					sessionTitle: node.session.title,
					turn: node.entry.turn,
					seq: node.entry.seq,
					no: node.no,
					depth: node.depth,
					column: node.column,
					compression: compressionStateOf(node),
					state,
					color: skin.ink,
					dashed: star === undefined && lineOf(state, theme) === 'dashed',
					shape,
					iconPx: iconSizeFor(state),
					topicId: topic !== undefined && topic !== null && Number.isInteger(topic.id) ? topic.id : undefined,
					rewound: node.rewound === true,
				})
			}
			panelCards.sort((left, right) => left.depth - right.depth || left.column - right.column || left.turn - right.turn)
			panelCardsRef.current = panelCards
			panelLive.current = { sessionId: current, graph, cards: panelCards, focusKey: graphFocus }

			// 导轨的“回到最新”是整棵树的最新一轮，不是原版聊天的本分支最新。
			const treeLatest = graph.nodes
				.filter((node) => node.entry !== undefined && node.entry.rewound !== true)
				.reduce((best, node) => (best === undefined || (node.entry.time || 0) > (best.entry.time || 0) ? node : best), undefined)
			const exitBrowse = () => {
				setBrowse(false)
				setClickFocus(false)
				setBrowseKey(null)
				setBrowseSession(null)
				setScrollRow(0)
				setWheelMode(false)
				if (treeLatest !== undefined) api.jump(treeLatest.session.id, treeLatest.entry.turn, treeLatest.entry.seq)
				else api.open(current)
			}
			// 自诊断钩子：症状出现时在浏览器控制台敲 __dshTree() 就能把当时的真实状态倒出来。
			// 加这个是因为"某些点莫名变白"这类问题光看代码猜不出来，
			// 而每猜错一轮都要 用户 重启一次。
			installDiagnostics({
				current, cwd, activeTurn, view, dotBase, laneSpacing, tuned, settings, picked, archived,
				radiusText: `${windowRows === 0 ? '不限制' : windowRows + ' 行'} / 容量 ${capacity} 行 / 行间距 ${rowSpacing}px（行高 ${rowHeight}px）`,
				nodes: graph.nodes,
				sessionCount: (listState.ids || []).length,
				sidebar: foldReport,
				browse, browseKey, scrollRow, expanded: expandedBranches, collapsed: collapsedBranches, wheelMode, windowRows,
			})

			// 这棵树上画出来最宽的那个形状占多少像素 —— 列距按它留（见 railLayout）。
			// ⚠️ 扫的是**整棵树**，不是这一屏画出来的那几个。只扫可见的话，一颗星星滚进
			//    省略窗口、又滚出去，导轨就会跟着变宽变窄 —— 和 maxColumn 用整棵树是同一条理由。
			// ⚠️ 自定义字**不按全宽算**，只按它缩成一个方块时的宽（= 框高）。按全宽算的话，一个节点
			//    挂个四字标签，整棵树每一列都跟着撑到那么宽（用户 说的"像 Excel 改一格宽整列跟着改"），
			//    而字框真正的宽度由它那一行的空位决定（下面的 rowSlots），和列距无关。
			const widestOf = (size) => {
				let most = 0
				for (const node of graph.nodes) {
					// 根节点不参与列距（T17）：两行方块比点宽、比点高，按"溢出"处理 ——
					// 让它参与 widest，整棵树的每一列都会被一个根节点撑开（17px → 35.7px）。
					if (!countsForLane(node)) continue
					const star = favorites.has(node.key) ? favShape(favStyleOf(node.key)) : undefined
					const shape = star === undefined ? shapeAt(node) : star
					const drawn = dotSizeOf(compressionStateOf(node), size, 1)
					most = Math.max(most, shape.glyph !== undefined ? shapeHeight(shape, drawn) : drawnWidth(shape, drawn))
				}
				return most
			}
			// 先算"自然宽度"，再把带子收缩到它：树窄的时候不该继续占 240px 的空白。
			// 只有 graph / 设置 / 窗口变化才重算；滚轮和 hover 不会让带子来回跳。
			// ⚠️ sizes.lane 是**列间距**；实际列距由 railLayout 加上最宽形状的宽度算出来。
			// ⚠️ hit 不能跟着列间距长：命中区变宽会跟着抬高第 0 列的 edge，横向不够时反而把
			//    用户调大的列距压得更窄。它只跟点径有关。
			const sizes = { dot: dotBase, lane: laneSpacing, hit: Math.max(Z.hit, dotBase * 2) }
			const natural = railLayout(railBox, 100, Math.max(1, view.rows), graph.maxColumn, widestOf, undefined, rowHeight, sizes)
			const wantedBand = bandDrag !== null
				? bandWidth(bandDrag, box.width)
				: fitBand(bandMax, natural.railWidth, Z.gap)
			bandFit.current = wantedBand
			const band = wantedBand
			// 留了带子就只许在带子里长（用户：树不在分隔线右边 = 没意义）；`railBand = 0` 表示**不预留带子**，
			// 这时不给上限 —— 树可以伸到正文上方，这是用户明确要的语义（不是漏判）。
			const room = band > 0 ? Math.max(0, band - 2 * Z.gap) : Infinity
			// 列距由「列间距 + 最宽形状」定死，`room` 只裁 railWidth（2026-12-13 用户定的原则）。
			const { z, available, rowH, treeHeight, railWidth, capped, lane, dotSize, xOf, yOf } = railLayout(railBox, 100, view.rows, graph.maxColumn, widestOf, room, rowHeight, sizes)
			// 列距**不再被压**，所以按列距算出来的 span 永远是"够用"的；这里留着是给不在 slotOf 里
			// 的节点（合成节点 / 极端兜底）一条明确的路，不是死代码：`lane` 一旦被别处改小它就生效。
			// ⚠️ 画出来的字框仍按下面 slotOf 给的那一行的空位截（T2），和列距无关。
			const spanAt = (size) => glyphSpanFor(lane, z.laneGap, size)
			// 左缘裁到哪（导轨坐标）。被 cap 截短时 `railWidth = room`，这里正好是 0 —— 负坐标的列
			// 整条落在裁掉的那一侧；没被截短时是负数，也就是"树没占满，最左那列还能往空当里借一点"。
			const clipLeft = Number.isFinite(room) ? Math.min(0, railWidth - room) : 0
			// 命中区宽度。列被宽形状撑开时得跟着撑，否则两列之间会裂出一条点不中的缝。
			// 反过来列距比 Z.hit 窄时**不收窄** —— 命中区互相重叠是故意的（点太小，靠 nodeAt 取最近的那个）。
			const hitW = Math.max(z.hit, lane)

			// 把这一帧的图和几何交给早退之前的同步 effect；hook 本身不能再放在这里。
			tipActive.current = true
			tipGraph.current = graph
			tipView.current = view
			tipXOf.current = xOf
			tipYOf.current = yOf
			tipRowOf.current = rowOfNode

			const parts = []
			// 连线颜色只有一个来源：当前路径上的边偏蓝，其余走基础线色。
			// 省略段 / 分支标识也读它，免得标识和它坐着的那条线两个颜色。
			const lineInk = (active) => (active === true ? fade(theme.currentColor, 0.6) : C.line)

			// 话题边界：一道折痕式分隔，默认不带文字。它不是节点 —— 不参与点击、fork、收藏。
			// 话题编号只在悬浮卡里读；导轨上保持干净。
			for (const node of graph.nodes) {
				if (!showTopics || !view.shown.has(node) || node.rewound === true) continue
				const topic = node.entry && node.entry.topicStart
				if (topic === undefined || topic === null) continue
				const y = yOf(rowOfNode(node))
				// 只画这条支线自己的宽度：紧凑树保证一棵子树占一段连续列，多个支线并行时
				// 别的列不该被这条切线横穿。最左列（max）到最右列（min）各带半个列距。
				const span = branchSpanOf(node)
				const left = Math.max(0, xOf(span.max) - lane / 2)
				const right = Math.min(railWidth, xOf(span.min) + lane / 2)
				const width = Math.max(1, right - left)
				parts.push(h('span', {
					key: `topic${node.key}`,
					style: { position: 'absolute', left: `${left}px`, top: `${y - rowH / 2}px`, width: `${width}px`, height: '1px', borderTop: `1px dashed ${C.line}`, opacity: 0.65, pointerEvents: 'none' },
				}))
				// 折痕：短斜线，和虚线一起读成"纸在这里折过"，而不是又一条分支连线。
				parts.push(h('span', {
					key: `topicfold${node.key}`,
					style: { position: 'absolute', left: `${left + 2}px`, top: `${y - rowH / 2 - 3}px`, width: '1px', height: '6px', background: C.line, opacity: 0.8, transform: 'rotate(28deg)', pointerEvents: 'none' },
				}))
			}

			// 先铺线。跨列的折角**必须先横后竖**：反过来的话从节点 2 岔到 4 的竖线
			// 会一路压过节点 3 再拐弯，看着像"经过 3 转个弯到 4"。
			const bar = (part, key) => h('span', {
				key,
				style: { position: 'absolute', left: `${part.left}px`, top: `${part.top}px`, width: `${part.width}px`, height: `${part.height}px`, background: part.color, opacity: part.alpha },
			})
			// ⚠️ 横段**先攒着**，等所有边都算完再交给 trimRuns 去重。
			//    同一个父节点的几个孩子，横段是一组同心嵌套的线段，靠父节点那一截会被画 N 遍 ——
			//    每层各带一个 opacity，叠出来就比别处黑，看着就是"横线一会粗一会细还上下起伏"
			//    （用户 报的）。竖段各在各的列上，不会撞，直接画。
			const runs = []
			const line = (key, xFrom, xTo, yFrom, yTo, color, gapFrom, gapTo, alpha, active, sideFrom) => {
				const cut = segments(xFrom, xTo, yFrom, yTo, gapFrom, gapTo, sideFrom)
				for (const part of cut) {
					const piece = Object.assign({ key, color, alpha, active }, part)
					if (part.tag === 'hz') runs.push(piece)
					else parts.push(bar(piece, `${part.tag}${key}`))
				}
			}

			// 收藏的图标可换，所以让位量得按**它实际挑的那个形状**算，不能一律按五角星。
			// 挑了个十字（1.11 倍）却按星星（1.67 倍）让位，连线会在点外面凭空断一截。
			const starOf = (node) => (favorites.has(node.key) ? favShape(favStyleOf(node.key)) : false)
			// 形状塞不进给它的那条缝时**等比缩小**，最小缩到一个普通圆点那么大（见 shrinkToLane）。
			// 列距从 2026-12-13 起不再被压，所以按列距算那一档恒为 1；真正会窄的是字框那一行的地盘
			// （见下面的 rowSlots）。留着是因为 `fitOf` / `reachOf` 都从这里拿倍数。
			/** 这一帧画多大。行窗口只决定画哪几行，不再缩小 / 淡化节点。 */
			const sizeOf = (node) => dotSizeOf(compressionStateOf(node), dotSize)

			// ===== 自定义字按"这一行"的空位摊开（BACKLOG T2，规则见 geometry.js 的 rowSlots）=====
			// 老规则按列距一刀切：列距一压，每个字框都只剩"列距 − 间隙"，2~4 个字全成「…」。
			// 这里把每一行当一条线段分给这一行上的节点：字框能向空着的格子借地方，
			// 但不压到同一行的邻居（圆点 / 星星原样留住自己那块）、不压到别人的岔路拐角。
			// 左边最远借到**上限**的边上（树没占满那条空当时，最左那列能往导轨外面借一点）。
			const slotOf = new Map()
			{
				const rows = new Map()
				const itemOf = new Map()
				for (const node of graph.nodes) {
					if (!view.shown.has(node)) continue
					const size = sizeOf(node)
					const base = shapeAt(node)
					const item = base.glyph !== undefined
						// 字框的核心：线从框的平边进出、不戳在圆角上
						? {
							glyph: true, x: xOf(node.column),
							// 单字符图标没有字框，核心区就是图标本身的一半
							core: base.icon === true ? drawnWidth(base, size) / 2 : shapeHeight(base, size) * GLYPH_RADIUS + 1,
							want: drawnWidth(base, size),
						}
						: { glyph: false, x: xOf(node.column), core: (drawnWidth(base, size) * shrinkToLane(drawnWidth(base, size), lane, z.laneGap, dotSize)) / 2 }
					item.coreL = item.core
					item.coreR = item.core
					if (item.want === undefined) item.want = 2 * item.core
					itemOf.set(node, item)
					const row = rowOfNode(node)
					if (!rows.has(row)) rows.set(row, [])
					rows.get(row).push({ node, item })
				}
				// 从这一行**经过**的竖线也算占位（1px 的核心）：不算的话字框会盖到别的分支的连线上，
				// 看着像线断在框里。只算竖线；横线只在父节点那一行，由上面"拐角"那条管。
				for (const node of graph.nodes) {
					if (!itemOf.has(node) || node.parent === undefined || !itemOf.has(node.parent)) continue
					if (showTopics && breaksTopic(node)) continue // 这条边不画，也不用给竖线占位
					const from = rowOfNode(node.parent)
					const to = rowOfNode(node)
					for (let row = from + 1; row < to; row += 1) {
						if (!rows.has(row)) continue // 这一行什么节点都没有，没人要借地方
						rows.get(row).push({ node: null, item: { glyph: false, x: xOf(node.column), core: 1, coreL: 1, coreR: 1, want: 2 } })
					}
				}
				// 自己的岔路拐角并进自己的核心：自己的框可以盖住它（线从框底下出去），邻居借不过来
				for (const node of graph.nodes) {
					const item = itemOf.get(node.parent)
					if (item === undefined || !itemOf.has(node) || node.column === node.parent.column) continue
					const corner = xOf(node.column)
					if (corner < item.x) item.coreL = Math.max(item.coreL, item.x - corner + 0.5)
					else item.coreR = Math.max(item.coreR, corner - item.x + 0.5)
				}
				// 左边最远借到哪：只在**没被裁短**时才借到上限的边上（见上面 clipLeft）。
				const lo = clipLeft
				for (const list of rows.values()) {
					if (!list.some((entry) => entry.item.glyph)) continue // 这一行没有字框，一切照旧
					const slots = rowSlots(list.map((entry) => entry.item), lo, railWidth, z.laneGap)
					list.forEach((entry, at) => {
						if (entry.node !== null && entry.item.glyph) slotOf.set(entry.node, slots[at])
					})
				}
			}
			/** 字最多摊几倍宽：画在这一屏上的字框按它那一行的空位算，别的退回按列距算。 */
			const spanFor = (node, size) => {
				const slot = slotOf.get(node)
				return slot === undefined ? spanAt(size) : glyphSpanFor(slot.left + slot.right, 0, size)
			}
			const fitOf = (node, size) => {
				const wide = drawnWidth(shapeAt(node, spanFor(node, size)), size)
				const slot = slotOf.get(node)
				return slot === undefined ? shrinkToLane(wide, lane, z.laneGap, dotSize) : shrinkToLane(wide, slot.left + slot.right, 0, dotSize)
			}
			/** 字框画出来多宽、相对圆心往哪边挪了多少（不是字框 → undefined）。连线的横段要从框边起。 */
			const boxOf = (node) => {
				const slot = slotOf.get(node)
				if (slot === undefined) return undefined
				const size = sizeOf(node)
				const shape = shapeAt(node, spanFor(node, size))
				const width = drawnWidth(shape, size) * fitOf(node, size)
				// 单字符图标是点，钉在列心；只有多字标签才按行内空位借位（见 glyphShift）。
				return { width, shift: glyphShift(shape, width, slot.left, slot.right) }
			}
			const reachOf = (node) => {
				// 形状可能因为列距不够被等比缩小，连线仍要按它实际画多大让位。
				return reachFor(compressionStateOf(node), node.active === true, dotSize, theme, fitOf(node, sizeOf(node)), starOf(node), shapeAt(node))
			}

			const branchStems = new Set()
			const edge = (node) => {
				// 两头都在才连。只剩一头的那条边整个不画 —— 窗口边界不画通向空处的线。
				if (!view.shown.has(node) || !view.shown.has(node.parent)) return
				// 话题切开的两个节点之间不画连线。横向折痕仍标出切口，但树不再把两段接回去。
				if (showTopics && breaksTopic(node)) return
				// 省略段两头按“节点边缘”让位，和普通节点一样：线不能从 …n… 的
				// 图标 / 数字中间穿过去。跨列时仍走“先横后竖”，横段从字框边起。
				if (node.synthetic === 'gap' || (node.parent !== undefined && node.parent.synthetic === 'gap')) {
					const gapInk = lineInk(node.active === true || node.parent.active === true || (node.children || []).some((child) => child.active === true))
					const markLine = Math.max(1, Math.round(markerPx * 1.25))
					const gapHalf = markLine / 2 + 2
					const parentGap = node.parent !== undefined && node.parent.synthetic !== undefined
					const ownGap = node.synthetic !== undefined
					const owner = parentGap ? undefined : boxOf(node.parent)
					const xFrom = xOf(node.parent.column)
					const xTo = xOf(node.column)
					const side = parentGap
						? gapHalf
						: owner === undefined ? undefined : owner.width / 2 + (xTo < xFrom ? -owner.shift : owner.shift) + 1
					line(node.key, xFrom, xTo, yOf(rowOfNode(node.parent)), yOf(rowOfNode(node)), gapInk, parentGap ? gapHalf : reachOf(node.parent), ownGap ? gapHalf : reachOf(node), 1, node.active === true, side)
					return
				}
				const color = lineInk(node.active)
				const alpha = 1
				const xFrom = xOf(node.parent.column)
				const xTo = xOf(node.column)
				const yFrom = yOf(rowOfNode(node.parent))
				const yTo = yOf(rowOfNode(node))
				// 展开分支从父节点下方**靠近顶端**的竖线拐出去：只在节点下沿留一小截
				// 竖茎就横拐（2px），比半行高、更容易点到；左侧 `┤`，右侧 `├`。
				if (xFrom !== xTo) {
					const bus = branchBus(xFrom, xTo, yFrom, yTo, dotSize / 2, reachOf(node), rowH, 2)
					if (bus.stem !== undefined && !branchStems.has(node.parent.key)) {
						parts.push(bar(Object.assign({ key: 'brstem' + node.parent.key, color, alpha }, bus.stem), 'brstem' + node.parent.key))
						branchStems.add(node.parent.key)
					}
					if (bus.hz !== undefined) runs.push(Object.assign({ key: 'brh' + node.key, color, alpha, active: node.active === true }, bus.hz))
					if (bus.down !== undefined) parts.push(bar(Object.assign({ key: 'brv' + node.key, color, alpha }, bus.down), 'brv' + node.key))
					return
				}
				// 同列延续：仍是父节点下沿到子节点上沿的一条竖线。
				line(node.key, xFrom, xTo, yFrom, yTo, color, reachOf(node.parent), reachOf(node), alpha, node.active === true)
			}
			for (const node of edgeOrder(graph.nodes)) edge(node)
			// 去重之后再画。出来的横段互不重叠，所以 DOM 先后不再影响观感。
			for (const run of trimRuns(runs)) parts.push(bar(run, `hz${run.key}~${run.part}`))

			// 展开中的分支根 → 折回动作。父节点在窗口外时拐角根本画不出来，
			// 这时要在分支头自己身上留一个热区，否则二级分支的点头部看起来在、点不动。
			const openOfRoot = new Map()
			for (const owner of graph.nodes) for (const open of owner.openBranches || []) openOfRoot.set(open.root, { owner, open })
			const foldOpen = (open) => (event) => {
				event.stopPropagation()
				closeAction()
				setFoldList(null)
				setFoldPinned(false)
				setAllMode(null)
				setExpandedBranches((now) => { const next = new Set(now); next.delete(open.root.key); return next })
				setCollapsedBranches((now) => new Set(now).add(open.root.key))
			}

			/**
			 * 「还有 N 条分支」这个标识的伪节点。它只服务折叠列表，不进 graph、不占行。
			 * @param owner - 分叉节点
			 * @param roots - 被折起来的分支头
			 * @returns foldList 能认的节点
			 */
			const branchFoldNode = (owner, roots) => ({
				key: 'branches:' + owner.key + ':' + roots.map((one) => one.key).join('|'),
				synthetic: 'branches',
				hiddenBranches: roots,
				count: roots.length,
				session: owner.session,
				parent: owner,
				tree: owner.tree,
				entry: undefined,
				label: branchMarkText(roots.length),
			})

			/**
			 * 省略段数字和分支 -N 共用的标识画法：一个数字 + 一块命中区，
			 * hover 开列表、单击固定列表。两者的区别只在位置和字体样式。
			 * @param spec - {key,label,x,y,ink,style,hitStyle,ariaLabel,node,anchor,dx}
			 */
			const summaryMarker = (spec) => {
				const node = spec.node
				const anchor = spec.anchor === undefined ? node : spec.anchor
				const dx = spec.dx || 0
				const dy = spec.dy || 0
				const enter = () => openFoldSoon(node, spec.x, spec.y, anchor, dx, dy)
				const leave = closeFoldSoon
				const open = (event) => {
					if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
					openFold(node, spec.x, spec.y, true, anchor, dx, dy)
				}
				const markLine = Math.max(1, Math.round(markerPx * 1.25))
				const height = spec.height === undefined ? markLine : spec.height
				const top = spec.top === undefined ? spec.y - height / 2 : spec.top
				parts.push(h('span', {
					key: `sum${spec.key}`,
					style: Object.assign({
						position: 'absolute', top: `${top}px`, height: `${height}px`, boxSizing: 'border-box',
						color: spec.ink, font: `${spec.font || markerPx + 'px/' + height + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif'}`,
						textAlign: 'center', whiteSpace: 'nowrap', cursor: 'pointer', pointerEvents: 'auto',
					}, spec.style || { left: `${spec.x}px`, transform: 'translateX(-50%)', minWidth: '10px', padding: '0 1px' }),
					TAPPABLE,
					'data-fold-tip': '1',
					'aria-label': spec.ariaLabel,
					onMouseEnter: enter,
					onMouseLeave: leave,
					onClick: open,
				}, spec.label))
				parts.push(h('span', {
					key: `hit${spec.key}`,
					style: Object.assign({ position: 'absolute', top: `${spec.y - rowH / 2}px`, height: `${rowH}px`, cursor: 'pointer' }, spec.hitStyle || {
						left: `${spec.x - hitW / 2}px`, width: `${hitW}px`,
					}),
					TAPPABLE,
					'data-fold-tip': '1',
					'aria-label': spec.ariaLabel,
					onMouseEnter: enter,
					onMouseLeave: leave,
					onClick: open,
				}))
			}

			const refreshBranchSummaries = () => {
				if (typeof api.branchSummaries !== 'function') return
				// 脊柱分支排最前：宿主按这个顺序一条条生成，用户先看到当前路径的名字更新。
				const spineId = graph !== undefined && typeof graph.spineSessionId === 'string' ? graph.spineSessionId : undefined
				const ids = [...new Set([spineId, ...picked.map((item) => item.id)].filter((id) => typeof id === 'string' && id !== ''))]
				Promise.resolve(api.branchSummaries(ids, tuned.branchSummaryModel)).then((result) => {
					if (result === undefined) return
					if (Array.isArray(result.updated) && result.updated.length > 0) setNonce((value) => value + 1)
					if (Array.isArray(result.failed) && result.failed.length > 0) warn('有分支摘要没生成成功', result.failed)
				}).catch((error) => warn('重生成分支摘要失败', error))
			}
			const closeRootTips = () => {
				setFoldList(null)
				setFoldPinned(false)
			}
			// 单击：展开 / 收起所有分支；双击展开全部节点（再双击收起）。
			const rootSingleClick = () => {
				closeRootTips()
				if (allMode === 'expand' || allMode === 'nodes') {
					setAllMode('collapse')
					setExpandedBranches(new Set())
					setCollapsedBranches(new Set())
				} else {
					setAllMode('expand')
					setExpandedBranches(new Set(graph && Array.isArray(graph.allBranchKeys) ? graph.allBranchKeys : []))
					setCollapsedBranches(new Set())
				}
				refreshBranchSummaries()
			}
			const rootDoubleClick = () => {
				closeRootTips()
				if (allMode === 'nodes') {
					setAllMode('collapse')
					setExpandedBranches(new Set())
					setCollapsedBranches(new Set())
				} else {
					setAllMode('nodes')
					setExpandedBranches(new Set())
					setCollapsedBranches(new Set())
				}
				refreshBranchSummaries()
			}
			const rootClickSoon = () => {
				if (rootClickTimer.current !== null) clearTimeout(rootClickTimer.current)
				rootClickTimer.current = setTimeout(() => {
					rootClickTimer.current = null
					rootSingleClick()
				}, ROOT_DOUBLE_MS)
			}
			const rootDoubleNow = () => {
				if (rootClickTimer.current !== null) {
					clearTimeout(rootClickTimer.current)
					rootClickTimer.current = null
				}
				rootDoubleClick()
			}
			// 再画点
			for (const node of graph.nodes) {
				if (!view.shown.has(node)) continue
				const x = xOf(node.column)
				const y = yOf(rowOfNode(node))
				const isFocused = focusKey !== undefined ? node.key === focusKey : isFocusedNode(node, activeTurn)
				const isHover = hover !== null && hover.node === node
				// 折叠摘要 / 省略段：不是真实轮次，不画点、不能跳转，点开列隐藏内容。
				if (node.synthetic !== undefined) {
					const gap = node.synthetic === 'gap'
					// 标识坐在哪条线上，就用哪条线的颜色：父节点在路径上，或它下面还有路径上的孩子。
					const syntheticInk = gap
						? lineInk((node.parent !== undefined && node.parent.active === true) || (node.children || []).some((child) => child.active === true))
						: lineInk(node.active)
					const label = node.synthetic === 'branches' && Number(node.count) > 9 ? 'N' : node.label
					summaryMarker({
						key: node.key, label, x, y, ink: syntheticInk, node,
						ariaLabel: gap ? `还有 ${node.count} 轮没有展开` : `还有 ${node.count} 条分支没有展开`,
						style: gap
							? undefined
							: { left: `${x - 13}px`, minWidth: '26px', padding: '0 2px', borderRadius: '4px', border: `1px solid ${syntheticInk}`, background: C.card, textAlign: 'center' },
					})
					continue
				}
				const size = sizeOf(node)
				// 窗口只裁行，不再按距离淡化 / 缩小；悬停仍然只放大，不改 left/top。
				const alpha = 1
				// ⚠️ 点上**不再**挂 onMouseEnter。换目标一律走容器那一个 mousemove 做 hover intent，
				//    否则赶路途中压过的每个点都会抢走卡片 —— ＋ 就永远够不着（DESIGN.md §6）。
				const jump = () => (node.entry === undefined ? api.open(node.session.id) : api.jump(jumpTarget(node, current), node.entry.turn, node.entry.seq))
				// 能悬停的机器上点一下就跳，和原来一模一样。手指上要两下：第一下把卡片开在
				// 这个点上（＋ / ☆ / 改名这些只在卡片里，不先开出来就永远够不着），
				// 第二下戳同一个点才真的跳过去 —— 规矩见 pointer.js 的 tapNext。
				const enterBrowse = () => {
					if (node.entry === undefined) {
						setFoldList(null)
						setFoldPinned(false)
						setBrowse(false)
						setClickFocus(false)
						setBrowseKey(null)
						setBrowseSession(null)
						setScrollRow(0)
						return
					}
					setBrowse(true)
					setClickFocus(true)
					setBrowseKey(node.key)
					setBrowseSession(node.session.id)
					if (node.session.id !== current) browsePending.current = node.session.id
					setScrollRow(0)
				}
				const go = () => {
					// 根节点是整棵会话森林的总开关：第一次点完全展开，再点完全收起。
					if (node.root === true) {
						rootClickSoon()
						return
					}
					setFoldList(null)
					setFoldPinned(false)
					markVisited(node.key)
					if (canHover || tapNext(hover === null ? null : hover.node, node) === 'go') {
						enterBrowse()
						return jump()
					}
					clearTimeout(restTimer.current)
					clearTimeout(closeTimer.current)
					setHover({ node, x, y })
					return undefined
				}
				// 收藏过的点整个换成黄色五角星。收藏和"角色"（普通/当前/压缩/空）正交，
				// 所以这里是**盖在上面**的一层：形状和颜色都让给 star，别的一概不动。
				// 三角这类多边形、以及自定义的字，方框画不出来，得往里放东西。
				const look = lookOf(node, spanFor(node, size), isFocused)
				const { star, compression, iconState } = look
				const drawnShape = look.shape
				// 字框在自己那块地盘里可能不居中（贴着导轨右缘、或者邻居那边挤）：挪多少交给 glyphBoxStyle。
				// 单字符图标例外：它是点，必须钉在列心，旁支行的地盘再窄也不借位。
				const placed = boxOf(node)
				const shift = placed !== undefined && !(drawnShape.glyph !== undefined && drawnShape.icon === true) ? placed.shift : 0
				const shape = shift === 0 ? drawnShape : Object.assign({}, drawnShape, { shift })
				const skin = look.skin
				const line = look.line
				const isHotspot = hotspot !== null && hotspot === node.key
				// 列距压到比这个形状还窄时等比缩小（见上面 fitOf）；没压时 drawn === size
				const drawn = size * fitOf(node, size)
				// 卡片悬停时给对应节点画一个环 + 编号 tip，回答"这张卡是哪个符号"。
				// 热座：导轨上同时只留一个提示，别的提示开着时不画这个编号。
				if (panelHoverKey === node.key && hover === null && foldList === null) {
					const ring = Math.max(dotSize + 8, Math.min(drawn + 6, dotSize + 16))
					parts.push(h('span', {
						key: `panelring${node.key}`,
						style: { position: 'absolute', boxSizing: 'border-box', left: `${x - ring / 2}px`, top: `${y - ring / 2}px`, width: `${ring}px`, height: `${ring}px`, border: '1.5px solid ' + C.accent, borderRadius: '50%', pointerEvents: 'none', zIndex: 2 },
					}))
					// 编号以卡片为准：悬停时发布的就是这张卡自己的 #turn 标签。
					const tip = panelHoverLabel() || panelTipOf(node)
					if (tip !== '') {
						parts.push(h('span', {
							key: `paneltip${node.key}`,
							style: { position: 'absolute', right: `${railWidth - x + 9}px`, top: `${y - 7}px`, padding: '2px 5px', border: '1px solid ' + C.line, borderRadius: '4px', background: C.card, color: C.text, font: tipPx + 'px/1.3 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'nowrap', pointerEvents: 'none', zIndex: 5 },
						}, tip))
					}
				}
				parts.push(h('span', {
					key: `d${node.key}`,
					style: Object.assign(
						{ position: 'absolute', left: `${x - drawn / 2}px`, top: `${y - drawn / 2}px`, cursor: 'pointer' },
						TAPPABLE,
						dotStyle(compression, node.active === true, isHover, drawn, isFocused, theme, alpha, star, drawnShape, line, star === undefined ? skin : undefined, isHotspot),
						// ⚠️ 这个键**每一帧都要在**（哪怕是 'none'）。只在播动画那一帧才加的话，
						//    下一帧 React 会把它当"属性没了"清空，而清空和赋 none 的时机差一帧，
						//    星星会抖一下（DESIGN.md §5 那条"key 集合必须恒定"的同一个坑）。
						//    收藏那一下的动画优先；没有的话看"读过之后要变了"那一段（readAnimation）。
						{ animation: starAnimation(flash, node.key) !== 'none' ? starAnimation(flash, node.key) : readAnimation(phaseOf(node), shape.poly !== undefined || shape.glyph !== undefined || shape.image !== undefined, shape.spin === true) },
						// melt 那一段：配色已经是普通的了，但让颜色化过去，别硬切。`transition` 本来就在 dotStyle 里，只是换值，key 集合不变。
						phaseOf(node) === 'melt' ? { transition: 'border-color .4s ease, background .4s ease, color .4s ease, transform .12s ease, opacity .12s ease' } : {},
					),
					onMouseEnter: () => { if (node.entry !== undefined) publishPanelFocus(node.key) },
					onClick: go,
					onDoubleClick: node.root === true ? rootDoubleNow : undefined,
					onMouseDown: (event) => { if (event.button === 1) event.preventDefault() },
					onAuxClick: (event) => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); openLocal(node) } },
				}, dotInside(shape, drawn, skin, (1.5 * drawn) / dotBase, line === 'dashed', undefined, iconSizeFor(iconState))))
				// 根节点的两行徽章（T18）：容器里的绝对定位浮层。
				// ⚠️ 它不参与 spanFor / rowSlots / shrinkToLane / widestOf，也不走 glyphFit ——
				//    一旦交给节点那条路，17px 的列宽就会把 41px 的框截成「…」（用户装机看到的那个 bug）。
				// ⚠️ 它**不是可点区域**：整块 `pointer-events: none` 穿透，谁在底下就点谁。
				//    点**根节点那个点**才打开这棵树（点击语义不变）。
				const badge = node.root === true ? rootBadgeOf(rootIconOfNode(node), rootLabelFontOf()) : undefined
				if (badge !== undefined) {
					const hit = rootBadgeHit(badge)
					const pad = hit.pad
					const rowGap = Math.max(0, rowH - dotSize)
					const badgeText = badge.lines.join('\n')
					// ⚠️ 这是一块**浮层**，不是节点：`pointerEvents: 'none'` 让它整块可穿透。
					//    它画在根节点上方（底边贴行上沿），既不改行高 / 列距，也不该替下面的东西
					//    接鼠标 —— 否则盖住的邻居点不到，还会抢走根节点自己的悬停（提示卡 /
					//    分支动作）。点击语义不变：点**根节点那个点**照样打开这棵树。
					//    宽度由 `rootBadgeOf` 按**最宽那行**定死（px），两行永远不逐字折行。
					parts.push(h('span', {
						key: `badge${node.key}`,
						'data-root-badge': '1',
						// `title` 在没有 pointer-events 的元素上根本弹不出来（浮层整块穿透），
						// 留着只会让人以为还有悬停提示。读屏走 aria-label。
						'aria-label': badge.lines.join(' '),
						style: Object.assign({
							position: 'absolute',
							left: `${x - badge.width / 2 - pad}px`,
							// 底边 = 行上沿；pad 是那圈 2px 容差（保持视觉位置不变）
							top: `${rootBadgeTopOf(y, rowH, badge.height) - pad}px`,
							zIndex: 4,
						}, rootBadgeStyleOf(badge, hit, theme)),
					}, badgeText))
				}
				// 透明加宽命中区：点很小，直接点很难中
				parts.push(h('span', {
					key: `hit${node.key}`,
					style: Object.assign({ position: 'absolute', left: `${x - hitW / 2}px`, top: `${y - rowH / 2}px`, width: `${hitW}px`, height: `${rowH}px`, cursor: 'pointer' }, TAPPABLE),
					onMouseEnter: () => {
						if (node.entry !== undefined) publishPanelFocus(node.key)
						else if (node.root === true && spineTitle !== '') openActionSoon(spineTitle, x, y)
					},
					onMouseLeave: node.root === true ? closeAction : undefined,
					title: node.root === true
						? (allMode === 'nodes' ? '收起全部节点' : allMode === 'expand' ? '收起所有分支' : '展开所有分支；双击展开全部节点') + (spineTitle === '' ? '' : `；当前分支：${spineTitle}`)
						: undefined,
					onClick: go,
					onDoubleClick: node.root === true ? rootDoubleNow : undefined,
					onMouseDown: (event) => { if (event.button === 1) event.preventDefault() },
					onAuxClick: (event) => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); openLocal(node) } },
				}))
				// 父节点在窗口外：`┌` / `┬` 根本没画出来，就在分支头自己的点上挂折回。
				// 这是二级 / 更深分支最常见的失效场景：分支头进窗口了，分叉点还在窗口上方。
				const openEntry = openOfRoot.get(node)
				if (openEntry !== undefined && !view.shown.has(openEntry.owner)) {
					parts.push(h('span', {
						key: `foldnode${node.key}`,
						style: { position: 'absolute', left: (x - 8) + 'px', top: (y - 8) + 'px', width: '16px', height: '16px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 3 },
						TAPPABLE,
						'data-action-tip': '1',
						'aria-label': branchTitleOf(openEntry.open.root, tuned.summarySource),
						onMouseEnter: () => openActionSoon(branchTitleOf(openEntry.open.root, tuned.summarySource), x, y),
						onMouseLeave: closeAction,
						onClick: foldOpen(openEntry.open),
					}))
				}
				// 被折的分支统一画在分叉节点下方的右侧竖线上：`├N`。
				// 展开中的分支不再额外加 −；折回直接点分支头 `┌` / `┬`（见下面的热区）。
				const hiddenBranches = node.branchRoots || []
				if (hiddenBranches.length > 0) {
					const branchInk = lineInk(node.active === true)
					const branchLine = Math.max(1, Math.round(markerPx * 1.25))
					const markerH = Math.max(10, Math.min(branchLine, rowH))
					// 短横只作为“从这里岔出”的起笔；N 紧贴它，落在相邻节点列之间的空处，
					// 不伸到下一列节点上。
					const lineW = Math.max(3, Math.round(markerPx * 0.35))
					// 横线跟展开分支一样靠近连接线顶端；N 本身仍留在半行处不动。
					const labelY = y + rowH / 2
					const lineY = branchTop(y, dotSize / 2, rowH, 2)
					const text = branchMarkText(hiddenBranches.length)
					const textW = Math.max(7, Math.round(markerPx * (text === 'N' ? 0.9 : 0.62)))
					const textLeft = x + lineW + 1
					const hitTop = labelY - markerH / 2
					// 竖短杈：节点下沿到高位横线，只留顶端一小截。
					parts.push(h('span', {
						key: 'brstem' + node.key,
						style: { position: 'absolute', left: (x - 0.5) + 'px', top: (y + dotSize / 2) + 'px', width: '1px', height: Math.max(1, lineY - y - dotSize / 2) + 'px', background: branchInk, pointerEvents: 'none', zIndex: 1 },
					}))
					// 横短杈：从列心向右伸；N 仍在半行处，不跟着横线上移。
					parts.push(h('span', {
						key: 'brline' + node.key,
						style: { position: 'absolute', left: x + 'px', top: (lineY - 0.5) + 'px', width: lineW + 'px', height: '1px', background: branchInk, pointerEvents: 'none', zIndex: 1 },
					}))
					const pseudo = branchFoldNode(node, hiddenBranches)
					summaryMarker({
						key: pseudo.key, label: text, x: textLeft, y: labelY, ink: branchInk, node: pseudo, anchor: node, dx: textLeft - x, dy: rowH / 2,
						height: markerH, top: hitTop, ariaLabel: '还有 ' + hiddenBranches.length + ' 条分支；单击固定分支摘要列表，双击展开全部节点',
						font: '700 ' + markerPx + 'px/' + markerH + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif',
						style: { left: textLeft + 'px', width: textW + 'px', textAlign: 'left', zIndex: 1 },
						hitStyle: { left: (textLeft - 2) + 'px', top: hitTop + 'px', width: (textW + 4) + 'px', height: markerH + 'px', zIndex: 1 },
					})
				}
				// 展开中的分支：折回热区跟着支线放在靠近连接线顶端的 `┤` / `├` 接缝上，
				// 不加额外符号。子列那头和分叉点这头都挂，点哪个都算数。
				const openBranches = node.openBranches || []
				if (openBranches.length > 0) {
					const busY = branchTop(y, dotSize / 2, rowH, 2)
					const foldOne = foldOpen
					for (const open of openBranches) {
						if (!view.shown.has(open.root)) continue
						// 同列延续没有可见的 ┌，热区会正好盖住父节点自己，跳过。
						if (open.root.column === node.column) continue
						const headX = xOf(open.root.column)
						// 子列那头：支线拐下去的位置
						parts.push(h('span', {
							key: `foldhead${node.key}:${open.root.key}`,
							style: { position: 'absolute', left: (headX - 6) + 'px', top: (busY - 6) + 'px', width: '12px', height: '12px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 1 },
							TAPPABLE,
							'data-action-tip': '1',
							'aria-label': branchTitleOf(open.root, tuned.summarySource),
							onMouseEnter: () => openActionSoon(branchTitleOf(open.root, tuned.summarySource), headX, busY),
							onMouseLeave: closeAction,
							onClick: foldOne(open),
						}))
					}
					// 分叉节点下方竖线与支线的接缝。即使这一叉展开着多条，也只折当前这一条；
					// 用户要全折就一条条点，下一帧 `first` 会换成下一条展开分支。
					const first = openBranches.find((open) => view.shown.has(open.root) && open.root.column !== node.column)
					if (first !== undefined) {
						parts.push(h('span', {
							key: 'foldfork' + node.key,
							style: { position: 'absolute', left: (x - 5) + 'px', top: (busY - 5) + 'px', width: '10px', height: '10px', background: 'transparent', cursor: 'pointer', pointerEvents: 'auto', zIndex: 1 },
							TAPPABLE,
							'data-action-tip': '1',
							'aria-label': branchTitleOf(first.root, tuned.summarySource),
							onMouseEnter: () => openActionSoon(branchTitleOf(first.root, tuned.summarySource), x, busY),
							onMouseLeave: closeAction,
							onClick: foldOne(first),
						}))
					}
				}
				// 导航关键节点：淡绿实心方 = 最后一次提问；细蓝框 = 本次足迹；粗蓝框 = 最后点开。
				// 三类都用绕节点一圈的方块表达，不再在节点旁边加 A / 圆圈。
				if (node.keyNode === true && Array.isArray(node.keyReasons) && node.keyReasons.includes('question')) {
					parts.push(h('span', {
						key: `mark${node.key}a`,
						title: '最后一次提问',
						style: { position: 'absolute', left: `${x - drawn / 2 - 2}px`, top: `${y - drawn / 2 - 2}px`, width: `${drawn + 4}px`, height: `${drawn + 4}px`, boxSizing: 'border-box', borderRadius: '2px', background: 'rgba(63,185,80,.18)', pointerEvents: 'none' },
					}))
				}
				if (visitedKeys.includes(node.key)) {
					const last = node.key === lastVisited
					parts.push(h('span', {
						key: `mark${node.key}frame`,
						title: last ? '最后一次点开' : '本次导航点过',
						style: { position: 'absolute', left: `${x - drawn / 2 - 3}px`, top: `${y - drawn / 2 - 3}px`, width: `${drawn + 6}px`, height: `${drawn + 6}px`, boxSizing: 'border-box', border: last ? '2px solid #58a6ff' : '1px solid rgba(88,166,255,.75)', borderRadius: '2px', background: 'transparent', pointerEvents: 'none' },
					}))
				}
			}
			// 折叠 / 展开热区的说明 tip：贴在该热区左侧，和详情卡、折叠列表共用热座。
			if (actionTip !== null) {
				parts.push(h('span', {
					key: 'actiontip',
					style: { position: 'absolute', right: Math.max(0, railWidth - actionTip.x + 10) + 'px', top: (actionTip.y - 10) + 'px', maxWidth: '220px', padding: '4px 8px', border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground, color: C.text, font: tipPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', whiteSpace: 'normal', wordBreak: 'break-word', pointerEvents: 'none', zIndex: 6, boxShadow: 'none' },
				}, actionTip.text))
			}

			// 能合并进来的 / 已经合进来的别的对话。整棵树对整棵树，所以这里按树列。
			const all = allSessions
			const targets = mergeTargets(all, current, shape.groupOf)
			const here = treeOfSession(all, shape.groupOf, current)

			// 鼠标能落在哪些点上 —— 交给容器的 mousemove 做命中测试（见下面 hover intent）。
			// 被裁到左缘外面的列（x + 半个命中区都够不着裁剪线）不算座位：它们画都画不出来，
			// 留着的话鼠标贴着左缘一站，会浮出一张指着看不见的节点的卡片。
			const seats = graph.nodes
				.filter((node) => view.shown.has(node) && node.synthetic === undefined && xOf(node.column) + hitW / 2 > clipLeft)
				.map((node) => ({ x: xOf(node.column), y: yOf(rowOfNode(node)), node }))
			const top = box.top + Z.pad
			// 贴着聊天区右缘，不挪位置。空间不够是把左边的列裁掉（`room` = 宽度上限），不是压列距。
			const right = railRight(box, railWidth, window.innerWidth)
			const height = available
			const forestHeader = FOREST_ICON + 8 + Math.ceil(quickTrees.length / TREE_RAIL_COLUMNS) * (TREE_RAIL_SIZE + TREE_RAIL_GAP)
			// 根部方块比一个点高（四字两行 ≈2.7em）：它向上溢出的那半截要先在顶部让出来（T15）。
			// 行中心 / 行高公式一个字都不动 —— 让位只加在顶部内边距上，方块自己向上溢出。
			const rootNodeOfTree = graph.nodes.find((node) => node.root === true)
			const rootIconOfTree = rootNodeOfTree === undefined ? '' : rootIconOfNode(rootNodeOfTree)
			const rootLetUpNeeded = rootLetUpOf(rootIconOfTree, dotSize, { font: rootLabelFontOf() })
			const treeTop = railTopOf(forestHeader, height, treeHeight, rootLetUpNeeded).top

			// 森林图标固定在带子顶部；树本身从常驻图标区下面开始，不被压住。
			// 图标是 docs/icon.png（绿底版）缩到 64px 的内联副本：浏览器半必须是一个文件，
			// 不能像普通网页那样另发一张资源图。
			const forestButton = h('button', {
				key: 'forest-button',
				ref: forestButtonRef,
				type: 'button',
				'aria-label': '会话森林',
				'aria-expanded': forestOpen ? 'true' : 'false',
				title: '会话森林：常用树固定在下面；悬停预览其余，单击固定，双击展开 / 收起全部',
				onMouseEnter: openForestSoon,
				onMouseLeave: closeForestSoon,
				onClick: (event) => {
					if (event !== undefined && typeof event.detail === 'number' && event.detail > 1) return
					keepForest()
					setForestOpen(true)
					setForestPinned((now) => !now)
				},
				onDoubleClick: (event) => {
					if (event !== undefined && typeof event.stopPropagation === 'function') event.stopPropagation()
					keepForest()
					setForestOpen(true)
					setForestPinned(true)
					setForestAll((now) => !now)
				},
				style: {
					position: 'absolute', right: ((railWidth - FOREST_ICON) / 2) + 'px', top: 0, width: FOREST_ICON + 'px', height: FOREST_ICON + 'px', padding: 0,
					border: 0, borderRadius: '5px', background: forestPinned ? C.hover : 'transparent',
					color: forestPinned ? theme.favoriteColor : C.muted, font: '13px/' + FOREST_ICON + 'px -apple-system,"Segoe UI","PingFang SC",sans-serif',
					textAlign: 'center', cursor: 'pointer', pointerEvents: 'auto', zIndex: 2,
				},
			}, h('img', {
				key: 'icon',
				src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAAsTAAALEwEAmpwYAAAIqElEQVR4nO1bfYxcVRV/BaVqECWKCCig+IHiF2L8KMhC2b57Z7YFoQ62GqwIVqFsu/vOebstYgfFqPxDjBI/iARBorFRgxpNQ0hIELv7zr1DK9aYNPqPErUIfkBIiUDX/O57Mzv7Oh9vPt8Q9iQ3mX1z7513zr3nnN/53buetyzLsix5ytrAvlqF9sM+24+rQLYpki9rlm8qNt9F0yTfUSxf02y+gu91aEsFNueu3jp3ovd8k1Jp19GKzAWaZKdmuVeTeUyzWeih/QPzKDI3Ko4+hPm9URR/ev7dbiVJHu1R4Xbtcewe/J43CuIH9kzNsnvASjduJL8sBNFb8lOe5EpN5lAuyidNsTytArNx6MoXAvsRRfJcnsrXjID3CE1xqAbQbH6ft+Kptm+4BqB8t36DXfDUcA3Acm/eSi9tsnuoBhiftadqloMjovzBIlVO84Ytemb+dYrkwVyVJ6msofk3eHnJWPn+F7l0yPLHIfv8nzTJ5pFBhuXywlFIRYrMbYrM3wez2uYxTeYORXYCv5ebsqXy/mNUYJVmuz0uZMyPNJsfx1DY3ACMoEMZK3D0GUXyLcUyp8g80amycC/F8j1Ncq3myrtyX+2J7Q8fr0i+oUn+kwmhkdxZH5wUm0ea9Yex/EBWwZ9L03te6o2SjIeVkxWboMuo/3hxpvK28Vn7Cs1yuLGxzB+8URQ/kFWuRie5IqnXu01TP0R93yKS72z0+2vL9mXY+v6Meb9PlXPQ8PfYtfuPHajipdKuo+N63vo1Y4T2wmYr2Eb5w5rlJsXmvqbuEspb3W9MV96kSHagbyt3ibOA+asm8xMV2Kvhmn01gGIzg22ffu6ifJsXSyl/ECnSjSVzaxNF9qrZudMVmZ91X1zJk5rkZj15YGXvyk/Zk7DlW2UAP4zWJtE5Umz+Wxe5D2kyz1Sj+CXb9r6yZjySB5oY4La+kSgkD+D9emd2guiibsePh3Nv1mx+6pQLZFv8dGGFYvl3Q/cguacvytcMaid6MkCpvP8YzebzPfMFLujJbsDluG5ouGKRZpnqnwHkcJGj9/T67h7Slgrk+n74lN7x0AlwmYarxSZISNQf9EH5/wEwef2S1VvnTgSq0yQbuvUrwFUXL8jsPXKrynPYHdW+Pke6qxKbzCEYcA3JO/qieLm8cBTSShV2wqd9soTMoDj6FP6GTzcaqyfnjyuE0fvA/2sWViShCu17NcmuI1dffpMeD+o71W+fZrEofBSbP6PgUmzEzUfyJWQlYIWeFB4PKycXQvkYDiMURZcj9yuWcU2yDqvvDjMAhGais4ocvVazlNN+pki+CoUBZ4sUnY9tv8QwDSpFn8x1qT5c5xqP4H28QUuBzbkoapqtaL3gUML5MgqTutigAznbD8yaZuPGyve/RLF5NuX7z8KYtTmqgZDMM4rllovDB1/uDUMURZd31D8wGxG4ljxjE4ATaDoGLnBk8Luv+r1mM5kgzN8O/bBjfNaeqth8tgpFW53tabKbsNpLDbCwAn5emw/xAsEstCW4Eio7Ny5lALgK+mM3KZZ/ajJXZdmFA5KFFUWyH9BB9AnsCJ9lvVOAZENh2r4TpSmCE1bZkR4sU9WRrkgJ7YUFNp9EkETcQDSemJI3wqiYQ5H8Lp2uLtoevQpsDlAgPnujKkUYhuwmRXbrOZvtizXbM0B2LA1c9hoo3GyONGeo2PwahtPT9oPe80HKWHWSDYDHjulhe0b1Oba/JjPbip46gh4juylXOqsX0WSmqy+vA3sesogrYVluqY/qtf47HjohlfufBjHSkGJzeAHxQqYUy5bERT7n4kQg25Bp+l72dioARNXP8HnEj3gnmBtxAQLwGc8XgZN8P4X976mfD0gQO8hdmsDZfxPEifgDeJ5wjCFcyMvTACWH3+Poj9V3pTFHl6YjeT24iavDxVNccIXIKIgtnb6HCuRiNG+YMuYAjWzB5wLZ1S6QAT2ybGmmhGZzVx32f6qeykLmQHrt9n3ASHc7tisBBqjyBNi2WO12ODzG8rXtv6v+O6A94Pm4tujgPSbnj4PyfSl7OxGs2Bra95o4HQq3649+CHo17M+yHs8RyKoEJ5RP0OUMgh8CXT3Mxhx+IK8HOQvuD+kYwXHgpGgr/3dIL5CzvTYCQLS4/c0TjlQNbQnjHWuEAAjGl2U9jBsXWubrcDWMh7LuxhhHlzoDzM6dnoviaQNk9b24JK6Bn7uxcs3gLiB5gaRQnRvKIuLDMHA31AvJ56uSa3ZhXMQNUTQi+uSBleliqJnEJXLN/9clp0pXKDaXYFVRgjuYjZwf2PPioimm4VFyK7ZfaMRM194nlDFFcpk3DJnY/vDxOpRPu/QzE52VZYwi+VUS/f/VKL87Yzq/Nje4v1kY+R7gKt4NUm5VICEAL5KuA5YiRecj7eHQIusYzeYvif/f3m5uB6YSYIVDFDceZAzJlYgN9fQ6gmK1+Boab6DZXhPD2sVKsO2OqQGgxdOlZgIUGZMzZiN2mPvMMg92GjQcdh8YpCQLbEgzTgMXFRc9H82as+GfyfZ/tBVZUpufzQwiPBQG1gA+aMdRDFWUi7pyfdb+WK2k9v92thsmllBoAWdkMdiQZWGFYvNFpKKsI0B0JP5/Qdu+uGhBsi5Nko6MFKlymmbzc+TmrGNi/5W/ZbnR4apGXJ/vx8HmIMR3B6Hm7qz9E9rsSaC6dn1jWG3uqsLkkRSF83qyW7P2B0HisH8gq9rPbSewu3IkRNsLVn9ies8pmfuTXAYMkOmsgeTOLIbKVTSZWzvp7463SG5uO+/kgZWdzp3XdbirOxmDays4H2zbj62PIsgbZZmY3nNKp7w9aO/qZ0BYoMJGDZR7s++aNXeQM2VP6s+/uZCZzdRQBZJsrjYHcpr2l52KzS9azRejysX5WjV3BReHNHUNtYM3quK7f5yaf7v3QhU/sGd6L2Qp5X2Xd1mWZVm8BvJ/shm0nXcWkIEAAAAASUVORK5CYII=',
				alt: '',
				draggable: false,
				'aria-hidden': 'true',
				style: { width: FOREST_ICON + 'px', height: FOREST_ICON + 'px', display: 'block', margin: '0 auto', pointerEvents: 'none' },
			}))
			const forestRail = h('div', {
				key: 'forest-rail',
				'data-forest-rail': '1',
				style: {
					position: 'absolute', right: ((railWidth - TREE_RAIL_WIDTH) / 2) + 'px', top: (FOREST_ICON + 5) + 'px',
					display: 'grid', gridTemplateColumns: 'repeat(' + TREE_RAIL_COLUMNS + ', ' + TREE_RAIL_SIZE + 'px)',
					justifyItems: 'center', gap: TREE_RAIL_GAP + 'px', pointerEvents: 'auto', zIndex: 2,
				},
			}, quickTrees.map((tree, index) => forestRailCell(tree, index, quickTrees.length, dotBase)))
			const forestRestRow = (tree) => h('button', {
				key: 'rest-' + tree.key,
				type: 'button',
				title: tree.title,
				onClick: () => switchTree(tree),
				style: {
					display: 'flex', alignItems: 'center', gap: '6px', width: '100%', padding: '3px 5px',
					border: 0, borderTop: '1px solid ' + C.line, background: 'transparent', color: C.text,
					textAlign: 'left', font: listPx + 'px/1.35 -apple-system,"Segoe UI","PingFang SC",sans-serif',
					cursor: 'pointer', pointerEvents: 'auto', overflow: 'hidden',
				},
			}, [
				forestDotOf(tree, 12),
				h('span', { key: 'name', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, tree.title),
			])
			const forestPanel = !forestOpen ? null : h('div', {
				key: 'forest-panel',
				ref: forestRef,
				'data-forest-panel': '1',
				'aria-label': '会话森林树根列表',
				onMouseEnter: keepForest,
				onMouseLeave: closeForestSoon,
				style: {
					position: 'fixed', right: (right + railWidth + 8 + Math.max(0, (TREE_RAIL_WIDTH - railWidth) / 2)) + 'px', top: (box.top + Z.pad) + 'px',
					width: '184px', maxHeight: Math.max(160, Math.min(440, window.innerHeight - box.top - 16)) + 'px',
					overflowY: 'auto', zIndex: 6, pointerEvents: 'auto',
					border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground,
					boxShadow: '0 4px 14px rgba(0,0,0,0.10)',
				},
			}, [
				h('div', {
					key: 'head',
					style: { padding: '4px 7px 3px', font: listPx + 'px/1.4 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
				}, forestAll ? '会话森林 · 双击收起全部' : '会话森林 · 双击展开全部'),
				restTrees.length === 0 ? h('div', {
					key: 'empty',
					style: { padding: '6px 8px 8px', font: listPx + 'px/1.5 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
				}, forestAll ? '没有其它树' : '常用树已显示在上方') : h('div', {
					key: 'rest-head',
					style: { padding: '3px 7px', borderTop: '1px solid ' + C.line, font: listPx + 'px/1.4 -apple-system,"Segoe UI","PingFang SC",sans-serif', color: C.muted },
				}, (forestAll ? '全部' : '其余') + '（' + restTrees.length + '）'),
				restTrees.length === 0 ? null : h('div', { key: 'rest', style: { paddingBottom: '2px' } }, restTrees.map(forestRestRow)),
			])

			/** 分支列表行首：复用宿主「在新对话中分支」的分叉符号。 */
			const branchListIcon = (size = 14) => h('span', {
				key: 'branch-icon',
				'aria-hidden': 'true',
				style: { display: 'inline-flex', flex: '0 0 auto', width: size + 'px', height: size + 'px', color: C.muted },
			}, h('svg', {
				width: size, height: size, viewBox: '0 0 16 16', fill: 'none', strokeWidth: 1,
				style: { display: 'block' },
			}, [
				h('path', { key: 'up', d: 'M1.01503 8.0001L5.6964 8.0001C6.41913 8.0001 6.78049 8.0001 7.12115 7.91951C7.4232 7.84804 7.71233 7.73014 7.97821 7.57C8.27809 7.38939 8.5364 7.13669 9.05303 6.63129L11.3281 4.40564', stroke: 'currentColor' }),
				h('path', { key: 'down', d: 'M1.01221 7.9999L5.6964 7.9999C6.41913 7.9999 6.78049 7.9999 7.12115 8.08049C7.4232 8.15196 7.71233 8.26986 7.97821 8.43C8.27809 8.61061 8.5364 8.86331 9.05303 9.36871L11.3281 11.5944', stroke: 'currentColor' }),
				h('circle', { key: 'top', cx: 12.4502, cy: 3.3079, r: 1.56962, stroke: 'currentColor' }),
				h('circle', { key: 'bottom', cx: 12.4502, cy: 12.6921, r: 1.56962, stroke: 'currentColor' }),
			]))
			const foldCard = foldList === null ? null : (() => {
				const node = foldList.node
				const targets = node.synthetic === 'branches' ? (node.hiddenBranches || []) : (node.hiddenNodes || [])
				const openTarget = (one) => {
					setFoldList(null)
					setFoldPinned(false)
					// 分支摘要里的分支：只在 rail 里展开，不切会话、不跳到分支最后一个节点。
					// 跳过分支 / 省略段才是"打开这一项"。
					if (node.synthetic === 'branches') {
						setAllMode(null)
						setExpandedBranches((now) => new Set(now).add(one.key))
						setCollapsedBranches((now) => {
							const next = new Set(now)
							next.delete(one.key)
							return next
						})
						return
					}
					markVisited(one.key)
					if (one.entry === undefined) { api.open(one.session.id); return }
					setBrowse(true)
					setClickFocus(true)
					setBrowseKey(one.key)
					setBrowseSession(one.session.id)
					if (one.session.id !== current) browsePending.current = one.session.id
					setScrollRow(0)
					api.jump(jumpTarget(one, current), one.entry.turn, one.entry.seq)
				}
				const item = (one, index) => {
					const entry = one.entry
					// 列表只留「图标 + 名称 / 摘要」；L1 / L2 / 压缩 / 话题这些状态牌
					// 在导轨形状和详情卡里已经表达过，列表里再塞一遍只会挤掉摘要。
					// 分支列表显示会话名（也就是分支摘要）；省略段仍显示「#编号 + 轮摘要」。
					// 图标走和导轨同一个 lookOf / dotStyle，所以展开前后形状、颜色、线型一致。
					const text = node.synthetic === 'branches'
						? branchTitleOf(one, tuned.summarySource)
						: (entry === undefined ? (one.session.title || one.session.id) : foldItemText(entry, one.no, tuned.summarySource))
					const openOne = () => openTarget(one)
					// 分支行只表示"这里能展开一条分叉"，不再画成某个节点的形状（那会被误读成轮次）。
					// 省略段仍画它对应的轮次图标。
					let icon
					if (node.synthetic === 'branches') icon = branchListIcon(14)
					else {
						const size = dotSizeOf(compressionStateOf(one), dotBase)
						const look = lookOf(one, spanAt(size), focusKey === undefined ? undefined : one.key === focusKey)
						icon = foldItemIcon(one, look, size, (1.5 * size) / dotBase, iconSizeFor(look.iconState), hotspot !== null && hotspot === one.key)
					}
					return h('button', {
						key: 'f' + index, type: 'button',
						style: { display: 'flex', alignItems: 'center', gap: '6px', width: '100%', padding: '4px 6px', border: 0, borderTop: index === 0 ? 0 : '1px solid ' + C.line, background: 'transparent', color: C.text, textAlign: 'left', font: listPx + 'px/1.45 -apple-system,"Segoe UI","PingFang SC",sans-serif', cursor: 'pointer', overflow: 'hidden' },
						onClick: openOne,
						title: text + (node.synthetic === 'branches' ? '（单击在 rail 中展开）' : '（单击打开）'),
					}, [icon, h('span', { key: 'text', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, text)])
				}
				// fixed 坐标：列表锚在标记旁边，而不是跟着 shell 的局部原点跑到左上角。
				// 列表贴着标记打开：横向用 foldAnchor 锚在标记边缘，纵向只下移几像素。
				// 不能再用 `right + railWidth + 8` —— 那会把列表甩到整条导轨左边，
				// 标记在第 0 列时要横穿整棵树，路上每压到一个节点都可能把列表换掉。
				const anchorTop = (Number.isFinite(box.top) ? box.top : 0) + treeTop + foldList.y + 4
				const popTop = Math.max(8, Math.min(window.innerHeight - 190, anchorTop))
				const maxHeight = Math.max(120, Math.min(420, window.innerHeight - popTop - 8))
				return h('div', {
					'data-fold-pinned': '1',
					'aria-label': '摘要列表',
					title: '单击打开这一项',
					style: { position: 'fixed', left: 'auto', right: foldAnchor(right, railWidth, foldList.x, dotSize / 2) + 'px', top: popTop + 'px', width: '280px', maxHeight: maxHeight + 'px', overflowY: 'auto', zIndex: 5, pointerEvents: 'auto', border: '1px solid ' + C.line, borderRadius: '7px', background: tipBackground, boxShadow: 'none' },
					onClick: (event) => event.stopPropagation(),
					// 进入列表 = 停在这个提示上，节点那边的切换表也要撤。
					onMouseEnter: () => { keepFold(); clearTimeout(restTimer.current) },
					onMouseLeave: closeFoldSoon,
				}, targets.map(item))
			})()
			const foldBackdrop = foldList === null || canHover ? null : h('div', {
				style: { position: 'fixed', inset: 0, zIndex: 2, pointerEvents: 'auto' },
				onClick: () => { setFoldList(null); setFoldPinned(false) },
			})
			const localPanel = local === null ? null : h(LocalPanel, {
				api,
				cards: panelCards,
				activeKey: local.key,
				title: local.session.title,
				onJump: (card) => { setLocal(null); api.jump(card.sessionId, card.turn, card.seq) },
				onClose: () => setLocal(null),
			})
			const back = browse
				? h('button', {
					type: 'button', 'aria-label': '回到整棵树最新一轮',
					onClick: exitBrowse,
					style: { position: 'absolute', right: 0, bottom: 0, width: '18px', height: '18px', padding: 0, borderRadius: '50%', border: `1px solid ${C.line}`, background: C.card, color: C.text, font: '11px/16px -apple-system,"Segoe UI",sans-serif', cursor: 'pointer', pointerEvents: 'auto', zIndex: 2 },
				}, '︾')
				: null
			// 分隔线：带子的左缘，一条细线，按住左右拖。松手把宽度写进设置（railBand）。
			// 平时就画一根淡线（不然找不到 —— 用户 找了半天）；压上去变实，拖的时候变强调色。
			// ⚠️ zIndex 要压在树内容（1~3）上面：树宽到带子左缘时，树那一层 pointerEvents:auto 会把它整个盖住；
			//    但要压在详情卡 / 编号 tip（5）下面，否则提示会被这条线切掉。
			const handleLine = (color, alpha) => `linear-gradient(to right, transparent 3px, ${color} 3px, ${color} 4px, transparent 4px)`
			const handle = band <= 0 && bandDrag === null ? null : h('div', {
				key: 'band-handle',
				title: `会话森林占位 ${Math.round(band)}px，拖动调整`,
				style: Object.assign({
					position: 'fixed', top: `${box.top}px`, height: `${box.height}px`, left: `${box.right - band - 3}px`, width: '7px',
					zIndex: 4, cursor: 'col-resize', pointerEvents: 'auto',
					background: handleLine(bandDrag !== null ? C.accent : C.line), opacity: bandDrag !== null ? 1 : 0.45,
					transition: 'opacity .12s ease',
				}, TAPPABLE),
				onPointerEnter: (event) => { event.currentTarget.style.opacity = '1' },
				onPointerLeave: (event) => { if (bandDrag === null) event.currentTarget.style.opacity = '0.45' },
				onPointerDown: (event) => {
					event.preventDefault()
					const right = box.right
					const width = box.width
					const move = (ev) => setBandDrag(bandWidth(right - ev.clientX, width))
					const up = (ev) => {
						document.removeEventListener('pointermove', move)
						document.removeEventListener('pointerup', up)
						const final = Math.round(bandWidth(right - ev.clientX, width))
						setBandDrag(final)
						setBandPending(final)
						if (api.settings && typeof api.settings.set === 'function') {
							Promise.resolve(api.settings.set('railBand', final)).catch((error) => warn('占位宽度没存进设置', error))
						}
					}
					document.addEventListener('pointermove', move)
					document.addEventListener('pointerup', up)
				},
			})
			const shell = h(
				'div',
				{
					// 这个记号只有一个用处：`isCovered` 打探针时认出"压在上面的是我自己"，
					// 否则导轨一压到探针上就会把自己判成被遮挡，然后来回闪。
					// ⚠️ 这个 ref **一定要挂上**。触摸设备上「戳到导轨外面去才关卡片」那条靠它认边界，
					//    ref 为 null 时那个判断整条落空，等于戳哪儿都算外面 —— 卡片上的 ＋ 永远按不出结果。
					ref: shellRef,
					[RAIL_MARK]: '1',
					style: { position: 'fixed', top: `${top}px`, height: `${height}px`, right: `${right}px`, width: `${railWidth}px`, zIndex: 40, pointerEvents: 'none' },
					onMouseLeave: release,
				},
				foldBackdrop,
				foldCard,
				localPanel,
				forestPanel,
				forestRail,
				forestButton,
				// 会话跑着时撤回记录读不了（见 src/host/rewind.js），树先按上一次读到的画，
				// 跑完自动重拉更正（hooks.js 的 rewindRetryDelay）。以前这里挂一个 ⏳ 提示，已去掉。
				h(
					'div',
					{
						// ⚠️ `overflow` 只在**被裁短**时开。常开会把"最左那列的字框往空当里借一点"（clipLeft < 0
						// 那条，见 rowSlots 的 lo）一起切掉；被裁短时 clipLeft 恒为 0，那会儿本来就不借，
						// 裁掉的正好是落在负坐标的列 —— 保证多出来的树不会画到聊天正文上。
						style: { position: 'absolute', right: 0, top: `${treeTop}px`, width: `${railWidth}px`, height: `${treeHeight}px`, pointerEvents: 'auto', overflow: capped ? 'hidden' : 'visible' },
						// hover intent：整条导轨只有这一个 mousemove 在做命中。
						//   · 还没开卡片 → 碰到点就立刻开（要跟手）
						//   · 已经开着  → 每次移动都把计时器清掉；只有**停住** restMs 才换目标
						// 所以从点走到卡片上的 ＋ 全程不会被抢：只要手还在动，谁都抢不走。
						onMouseMove: (event) => {
							// ⚠️ 触摸设备上这个 handler 必须整个歇着。iOS 为了兼容老页面，会在每次
							//    点击**之前合成一个 mousemove**；它会当场把卡片开在被戳的那个点上，
							//    紧接着的 click 一看"卡片已经停在我身上"就直接跳走了 ——
							//    两下点的规矩当场作废，等于什么都没改。
							if (!canHover) return
							// 指针在 n / 省略段标识上时，交给同一套折叠列表 hover intent；
							// 不许底下的节点详情 tip 同时起来抢热座。
							const target = event.target
							if (target && typeof target.closest === 'function' && (target.closest('[data-fold-tip]') !== null || target.closest('[data-action-tip]') !== null)) return
							// 固定住的折叠列表是热座：别的 tip 都不许起来。
							if (foldPinned) return
							// 指针离开说明热区，这个说明 tip 就收；它不参与详情卡的悬停计时。
							if (actionTip !== null) closeAction()
							// 卡片锁住时谁都别想换点，但计时器还是要按住（不然它自己会关）
							if (locked.current) return hold()
							const rect = event.currentTarget.getBoundingClientRect()
							const at = nodeAt(seats, event.clientX - rect.left, event.clientY - rect.top, hitW, rowH)
							hold()   // 连"换目标"的表一起撤（见上面 hold 的注释）
							// 热座：省略段列表开着时，路过的节点不许立刻抢走它。
							// 指针停在节点上 restMs 才换；一路走到列表里就由列表的 onMouseEnter 接管。
							if (foldList !== null && at === undefined) return
							const want = foldList !== null ? 'rest' : hoverNext(hover === null ? null : hover.node, at)
							if (want === 'keep') return
							// ⚠️ x 也要记：详情卡锚在**这个点**上，不是锚在整条导轨的左缘（见 cardAnchor）
							const seat = (node) => {
								closeAction()
								setFoldList(null)
								setFoldPinned(false)
								setHover({ node, x: xOf(node.column), y: yOf(rowOfNode(node)) })
							}
							if (want === 'now') seat(at)
							else restTimer.current = setTimeout(() => seat(at), tipDelay)
						},
					},
					parts,
					h(Detail, {
						tipBackground,
						summarySource: tuned.summarySource,
						node: hover ? hover.node : null,
						y: hover ? hover.y : 0,
						detachable: hover !== null && hover.node.canDetach === true,
						targets,
						// 合并：只要知道是哪两棵树就够了，不用指定接到哪个节点。
						// `group` 记在**被合并那棵树的树根会话**上，host 会顺带把指着它的人一起改指过来。
						onMerge: (target) => reshape(target.joined ? shapeOps.unmerge(target.root) : shapeOps.merge(target.root, here)),
						// 接回去：撤销一次分离。剪点本身就是被剪的那个节点，原样发回去即可。
						onJoin: (node) => reshape(shapeOps.heal(node.key)),
						onDetach: (node) => {
							const at = cutPointOf(node)
							if (at !== undefined) reshape(shapeOps.cut(at.key))
						},
						// 删除 = 归档整条支线（tree.js 的 deletePlan）。宿主没有归档服务就不给按钮。
						canDelete: api.canArchive === true,
						// 名单里有正在看的这条时**先切走**：宿主的当前会话一归档主视图就空了（escapeFrom 挑去处）。
						// 然后一条条归档（失败只告警），最后清掉悬停、催一次重拉。树上消失靠的是归档集
						// （archivedSessionIds）跟着宿主变，不用自己回显。
						onDelete: async (node, plan) => {
							if (!plan || plan.blocked !== undefined || !Array.isArray(plan.sessions)) return undefined
							if (plan.sessions.includes(current)) {
								const to = escapeFrom(node, plan, (listState.ids || []).filter((id) => !archived.has(id)))
								if (to !== undefined) await api.open(to)
							}
							await api.archive(plan.sessions, { stopActivity: plan.running === true })
							clearTimeout(closeTimer.current)
							setHover(null)
							setNonce((value) => value + 1)
							return undefined
						},
						// 卡片贴着那个点放，不贴整棵树的左边 —— 岔路一多，主干那列的卡片会被甩出去老远
						anchor: hover ? cardAnchor(railWidth, hover.x, dotSize / 2) : railWidth + CARD_GAP,
						railWidth, labels, hold, release, onLock, onDismiss: dismiss,
						favorites, favIcons, favColors, favoriteDefault, favoriteIconPx: dotSize, favoriteChars: readRecentChars('favoriteChar').slice(0, 5), favoriteImage: tuned.favoriteImage || '',
						treeIcons, autoRootIcon: autoRootOn,
						// 树图标独立于收藏：取消标记后仍保留，所以写的是 treeIcons 而不是 favIcons。
						onTreeIcon: (key, value) => { writeTreeIcon(key, value); setTick((value2) => value2 + 1) },
						// 卡片上那颗 ☆ 用**这个点自己的**颜色，不是全局那个黄 ——
						// 不然改完颜色，树上变了、卡片上没变，看着像没生效。
						starInk: starSkin(false, undefined, hover === null ? undefined : (favColors[hover.node.key] || (hover.node.root === true ? TREE_ROOT_FAVORITE : undefined)), theme).ink,
						// 色板里「恢复默认」那一格画的就是它 —— 不给的话那一格是个看不出颜色的空圈
						defaultInk: starSkin(false, undefined, undefined, theme).ink,
						onRename: (key, value) => { writeLabel(key, value); setTick((value2) => value2 + 1) },
						onFavorite: (key, on, style) => {
							writeFavorite(key, on)
							if (on) writeFavIcon(key, style || '')
							setFlash({ key, on })
							setTick((value2) => value2 + 1)
						},
						onFavIcon: (key, want) => {
							writeFavIcon(key, want)
							setTick((value2) => value2 + 1)
						},
						onFavColor: (key, want) => {
							writeFavColor(key, want)
							setTick((value2) => value2 + 1)
						},
						onFork: (node) => {
							const action = branchAction(node)
							if (action === 'none') return undefined
							// 按钮那边已经灰掉了，这里再挡一次：键盘、脚本、以后加的别的入口都走这条路
							if (forkBlockedWhy(node) !== '') return undefined
							// 站在拆出去的树上、点的又是**前缀**上的节点（它仍属旧会话）：新会话按血缘会
							// 掉回旧树，得认领到这棵（issue #4，见 graph.js 的【认领】）。
							// 点的是子树里的节点就不用：它的父亲本来就在这棵树里。
							const claim = !isRootKey(graph.owner) && node.tree !== graph.owner ? shapeOps.adopt : undefined
							if (action === 'fresh') {
								// 新对话没有血缘，得登记进当前这棵树（merge）；站在拆出去的树上还要认领（adopt）
								return api.fresh(workspaceOf(workspaceState, node.session.id), node.session.cwd, (id) => {
									const patch = Object.assign({}, here ? shapeOps.merge(id, here) : {}, claim ? claim(id, graph.owner) : {})
									return patch.session === undefined ? undefined : reshape(patch)
								})
							}
							// ⚠️ 切点传这一轮的 turn/end，不是 turn/start（forkCutSeq 的说明）：0.2 宿主按精确切点抄，
							//    传 turn/start 新分支就只剩一个空壳轮，模型从上一轮接着记。
							return api.fork(node.session.id, forkCutSeq(node.entry), claim ? (id) => reshape(claim(id, graph.owner)) : undefined)
						},
					}),
				),
				back,
				handle,
			)
			return typeof document === 'undefined' ? null : portal(h('div', { key: 'dsh-session-forest-root' }, shell), document.body)
		}

		// ===== pure.js =================================================

		/**
		 * 离线测试的出口。
		 *
		 * 浏览器半是个 `__ModuleLoader__` bundle，node 里没法直接 import，所以测试是这么干的：
		 * 塞一个假的 loader 和假的 react 骗 factory 跑完，再从 `exports.__pure` 把函数拿出来
		 * （见 test-kit.mjs）—— **测的是真代码，不是复制品**。
		 *
		 * 【加了新纯函数怎么办】往这张表里加一行。不加也能跑，只是测不到；
		 * 而测不到的代码，改坏了没有任何一条断言会响。
		 *
		 * 【组件也在这张表里】Detail / SettingsCard / Rail 这些画界面的也挂出去了 —— 测试用
		 * tests/kit/react-lite.mjs 那份极简 react 把它们真的挂起来、派事件、看结果
		 * （test-kit.mjs 的 `mount`）。所以"碰 react"不再是进不了这张表的理由；
		 * 真进不来的只剩直接 fetch 的那几处（net.js 会在 node 里没有 fetch 时抛）。
		 */

		const __pure = {
			// 选树、归组、节点上能做什么
			visibleTree, conversationOf, treeOf, treeOfSession, indexOf, keyOf, ROOT_KEY, rootKeyOf, treeKeyOf, isRootKey, shapeOps,
			// 两代宿主的会话列表差异：当前会话在哪、跑完未读在哪
			currentOf, withStatus,
			cutPointOf, cutSet, branchAction, forkBlockedWhy, forkCutSeq, isBranchHead, mergeTargets, blockedWhy, jumpTarget, isFocusedNode, breaksTopic, compressionStateOf, workspaceOf,
			// 删除 = 归档整条支线：删哪些、为什么删不了、删之前先切到哪
			deletePlan, deleteBlockedWhy, escapeFrom,
			// 图
			buildGraph, branchSpanOf, forestTrees, orderForestQuick, elide, fisheye, FADE, anchorNode,
			// 纵向行窗口：固定行高后算容量、焦点窗口和窗口内滚动
			rowCapacity, windowPlan, windowView, indexView,
			// 导轨下缘给「回到底部」按钮让出的高度
			JUMP_RESERVE, measureJumpReserve, withBottomReserve,
			// 左侧会话列表怎么折：算座位的纯函数，以及往宿主行上贴记号的那半（测试用假 DOM 喂它）
			foldHeads, foldRows, nextOpen, readOpenTrees, writeOpenTrees, OPEN_KEY,
			applyFold, clearFold, foldReport, sessionIdOf, unitOf, FOLD_ATTR, FOLD_BUTTON,
			// 画
			dotStyle, inkOf, inkFor, lineOf, fade, shapeSpec, preview, shapeOf, shapeBox, drawnWidth, shapeHeight, polyPoints, polyProps, roleOf, dashedOf, dotSizeOf, compressionShapeOf, specialShapeOf, subagentShapeOf, SUBAGENT_GLYPH, SHAPE_FIELDS, INK_FIELDS, LINE_FIELDS, LINES, isLine,
			// 形状怎么算出来的：面积、按面积配齐的放大倍数、正 n 边形、十字
			polyArea, growOf, regularPoly, crossPoly,
			SHAPES, THEME, ROLES, CUSTOM, PICTURE, ICON_EDGE,
			// 自定义字：上限、占几倍宽、该用多大字号
			GLYPH_STORE_MAX, GLYPH_MIN_SCALE, GLYPH_FIT_EM, glyphFit, glyphSpanFor, glyphIconStyle, isIconGlyph, spanOf, RARE_SHAPES, PICK_SHAPES, GLYPH_SPAN, GLYPH_PAD_X, GLYPH_PAD_Y, GLYPH_BOX, GLYPH_RADIUS, glyphGrow, glyphFont, emWidth, glyphEm, glyphBoxStyle,
			// 收藏：五角星的形状、配色、以及点下去那一下的动画
			STAR, STAR_COLOR, starPoly, starSkin, starAnimation, STAR_ANIM, STAR_ANIM_MS, favShape,
			// 形状：大方形 / 菱形 / 折两角，以及折痕画法
			FOLD2, foldLineProps,
			// 一个色值，按底色自己调明度 —— 明暗两边不再各写一版
			BACKDROP, CONTRAST_MIN, FILL_ALPHA, readable, onAccent, paint, relLuminance, contrastRatio, hexToHsl, hslToHex, fitContrast,
			// 节点上的用户标注（改名 / 收藏）
			readLabels, writeLabel, readFavorites, writeFavorite, nextFavorites,
			readFavIcons, writeFavIcon, nextFavIcons,
			readFavColors, writeFavColor, nextFavColors, isColor,
			// Unicode 覆盖的最近记录：新的在前、去重、最多 15 个
			nextRecentChars, readRecentChars, recentCharsKey, rememberChar, RECENT_CHARS_KEY, RECENT_CHARS_MAX,
			// 树级标注：树图标 / 最近树 / 每树最后会话
			readTreeIcons, writeTreeIcon, nextTreeIcons, TREEICONS_KEY,
			readRecentTrees, writeRecentTree, nextRecentTrees, TREE_RECENTS_KEY, TREE_RECENTS_MAX,
			// 最近访问工作区：设置卡补全范围和 LRU 共用 15 个
			WORKSPACE_RECENTS_KEY, nextRecentWorkspaces, readRecentWorkspaces, writeRecentWorkspace,
			// 大纲缓存：LRU 顺序与命中；设置卡的最近工作区补全
			cachedOutlinesCwds, backfillRecentWorkspaces,
			readTreeSessions, writeTreeSession, TREE_SESSIONS_KEY,
			// 详情卡里能离线测的那两件事：改没改过、这一下是不是输入法在拼字
			isDirty, isComposingKey, keepsCard, clampGlyph,
			// 焦点被宿主抢走时抢不抢回来
			shouldRefocus, LEAVE_MS, CARD_MARK, FAV_COLORS, FAV_SHAPES, FAV_DROP, PICK, GAP, favSwatch,
			// 配色与明暗
			PALETTE, paletteOf, themeFrom, isDark, isHex, hexOf,
			// 几何
			reachFor, segments, branchBus, branchTop, edgeOrder, nodeAt, hoverNext, railLayout, railRight, railRoom, fitBand, shrinkToLane, trimRuns, MIN_RUN, cardAnchor, foldAnchor, CARD_GAP, rowSlots, boxShift, glyphShift,
			// 版式上的共处：正文栏右缘在哪、聊天是不是被别的插件盖住了、容器里挂的是不是别的页签
			contentRightOf, isCovered, otherViewShown, RAIL_MARK,
			// 宿主自带轮次导轨的样式识别与隐藏（0.3 起样式标签改挂 data-path）
			nativeRailCssOf, hideNativeRail,
			// 指针：能不能悬停、手指戳一下算什么、WebKit 上必须补的那几条样式
			tapNext, hasHover, overRail, watchViewport, TAPPABLE, NO_ZOOM,
			// 撤回的重拉节奏；会话列表的指纹（0.2 宿主上 updatedAt 不跟回答走，得把 running 算进去）；跑完之后的补拉
			isRewindPending, rewindRetryDelay, listStamp, runningCount, settleDelay, tagOutlines,
			// 工作区大纲缓存：切回来先画上次的，再后台重拉
			OUTLINES_CACHE_LIMIT, cachedOutlines, rememberOutlines, clearOutlinesCache,
			// 现在看到的是第几轮：按位置挑，以及点击之后的钉住
			pickActiveTurn, pinActiveTurn, unpinActiveTurn, pinnedTurn, settlePin, nudgePin, PIN_SLACK, PIN_SETTLE_MS,
			// 当前会话：宿主主视图选择优先，列表推断兜底；列表滞后时从工作区成员表拿 cwd
			currentFromSelection, workspacePathOf,
			// 滚动的热路径：视口指纹（同样内容不许再 setState）、兜底轮询间隔
			viewportKeyOf, ACTIVE_TURN_POLL_MS, CHAT_BOX_POLL_MS, frameCoalescer, subscribePin, pinActiveTurn, unpinActiveTurn,
			// 森林层的树卡片：按输入指纹缓存，指纹一样就返回同一个对象引用
			forestCardsOf, forestKeyOf, forestCacheStats, resetForestCache, sessionFieldsOf, mainTitleOfTree, titleOfTree, statusOfTree,
			// 未读节点读过之后的三段式节奏
			readPhase, readAnimation, nextReadBoundary, READ_ANIM, READ_HOLD_MS, READ_FADE_MS, READ_MELT_MS,
			// 设置（SETTINGS_NS 同时是 0.2 宿主眼里的 entry id，测试要核它）
			SETTINGS_NS, settingsStore, scaleZ, DOT_STEPS, LANE_STEPS, ICON_STEPS, ICON_OVERRIDES, dotPxOf, laneSpacingOf, lanePitchOf, iconSizeOf, iconSizeText, FIELDS, SETTING_SECTIONS, SHAPE_ROWS, SPECIAL_SHAPE_ROWS, FAVORITE_CSS_BY_TYPE, favoriteCssCandidates, favoriteStyleOf, INK_ROWS, shapeLayersOf, isCharValue, isImageValue, branchMarkText, summaryFontOf, topicBoundaryOn, Z, C,
			ROW, ROWS, DOT, LANE, ICON, BRANCH, BRANCH_COLUMNS, WHEEL, WHEEL_STEPS, TIP, TIP_DELAY_STEPS, TIP_OPACITY_STEPS, TIP_FONT_STEPS, tipFontOf, listFontOf, tipFontText, ROW_STEPS, ROW_COUNTS, rowText, rowsText, rowSpacingOf, rowPitchOf, visibleRows, tipDelayOf, tipOpacityOf, tipBackgroundOf,
			// 给树留的带子：档位、读数、实际宽度的夹法、往宿主 DOM 上垫 padding 的那段样式
			BAND, BANDS, bandText, bandWidth, installBand,
			stepsAway, layersAway,
			// 组件：离线测试用 react-lite 挂起来测交互（tests/test-card.mjs 是例子）
			Detail, NameField, FavIconRow, TreeIconField, HexField, MergeList, SettingsCard, LocalPanel, SidebarLocalView, Rail, branchTitleOf, foldItemText, foldItemIcon,
			// 根节点图标：四字两行选词 / 按树去重 / 单树手填 / 全局图标的优先级；以及根部向上让位
			TWO_LINE, GLYPH_BOX2, GLYPH_LINE_MAX, ROOT_FONT_SCALE, ROOT_LABEL_FONT, ROOT_LINE_HEIGHT, ROOT_PAD_Y, rootBadgeHit, rootBadgeOf, stackedFontOf,
			firstGlyphOf, countsForLane, rootBadgeStyleOf, rootBadgeTopOf, rootLookGlyphOf, rootNodeGlyphOf, rootIconOf, rootLabelOf, rootLabelsOf, cleanTitleOf, graphemesOf, forestCellIcon,
			ROOT_VERBS, NOUN_SKIP_WORDS, GLUE_WORDS, LABEL_BREAK, rootLetUpOf, railTopOf,
			SUMMARY_SOURCE_DEFAULT, SUMMARY_SOURCE_HDL, turnSummaryOf,
			CARD_TEXT_MAX, CARD_FONT_MAX, CARD_FONT_MIN, fitCardText, cardHeaderText, sortPanelCards,
			panelState, publishPanelState, subscribePanel,
			panelHover, panelHoverLabel, publishPanelHover, subscribePanelHover,
			panelFocus, publishPanelFocus, subscribePanelFocus,
		}

		// ===== apply.js ================================================

		/**
		 * 装配：宿主 API 的转调层 + 往 slot 上挂组件。
		 *
		 * 这是浏览器半唯一碰宿主服务（`ctx.sessions` / `ctx.slots` / `ctx.workspaces`）的地方，
		 * 别处一律只用下面这个 `api` 对象。插件自己不碰会话数据，全是转调。
		 */

		const inject = ['slots', 'sessions', 'workspaces']

		/**
		 * 转调宿主 API 的统一外壳：**出了事只告警，绝不让异常冒到 React 渲染里去**。
		 *
		 * 导轨是常驻组件，一个没接住的异常就是整条导轨白屏 —— 而它只是个旁观者，
		 * 宿主 API 哪次抽风都不该由它来陪葬。
		 * @param what - 人话，说清楚是哪件事没成
		 * @param run - 真正要干的事
		 * @returns run 的结果；失败就是 undefined
		 */
		async function attempt(what, run) {
			try {
				return await run()
			} catch (error) {
				warn(what, error)
				return undefined
			}
		}

		/**
		 * 插件体。
		 * @param ctx - 浏览器根 context
		 */
		function apply(ctx) {
			// ===== 两代宿主在浏览器半的三处分岔（DESIGN.md「宿主 0.2：浏览器半的三处搬家」）=====
			//
			// 0.1.5 的"当前会话 / 打开会话 / 跑完未读"全在 `ctx.sessions` 上；0.2（桌面版起）
			// 拆到了三个服务：当前会话看列表项的 `retainedBy.mainView`（tree.js 的 currentOf），
			// 打开会话是 `uiWorkspace.openSession`，跑完未读是 `uiSession.sessionStatus`。
			// 这两个服务都用 `ctx.inject` 可选地接：0.1.5 没有它们，回调永远不跑，走老路。
			// **认服务，不认版本号** —— 宿主哪天把这几样搬回来，这里一行都不用改。
			const hosted = { open: undefined, status: undefined, selection: undefined }
			// 状态表的订阅者。Rail 装上时服务可能还没到，所以订阅先记在这儿，服务到了再接过去并通知一次。
			const statusFans = new Set()
			const tellStatusFans = () => {
				for (const fn of [...statusFans]) fn()
			}
			// 当前会话的订阅者。0.3 宿主把主视图选择放在 `uiWorkspace.selection`，
			// 它可能领先于（甚至暂时不在）`sessions.list` 快照里，不能只靠列表反推。
			const selectionFans = new Set()
			const tellSelectionFans = () => {
				for (const fn of [...selectionFans]) fn()
			}
			try {
				ctx.inject(['uiWorkspace'], (scoped) => {
					hosted.open = (id) => scoped.uiWorkspace.openSession(id)
					const selection = scoped.uiWorkspace.selection
					if (selection !== undefined && selection !== null && typeof selection.getSnapshot === 'function' && typeof selection.subscribe === 'function') {
						hosted.selection = selection
						scoped.effect(() => selection.subscribe(tellSelectionFans), 'dsh-session-forest: 当前会话转发')
						tellSelectionFans()
					}
				})
				ctx.inject(['uiSession'], (scoped) => {
					hosted.status = scoped.uiSession.sessionStatus
					scoped.effect(() => hosted.status.subscribe(tellStatusFans), 'dsh-session-forest: 会话状态转发')
					tellStatusFans()
				})
			} catch (error) {
				warn('接 0.2 宿主的会话服务失败，按 0.1.5 的路走', error)
			}
			/**
			 * 切到某条会话：有 `uiWorkspace` 就走它，否则走 0.1.5 的 `sessions.open`。
			 * @param id - 会话 id
			 */
			const open = (id) => (hosted.open !== undefined ? hosted.open(id) : ctx.sessions.open(id))

			const api = {
				list: ctx.sessions.list,
				workspaces: ctx.workspaces.list,

				/**
				 * 每条会话的实时状态（0.2 宿主：`Map<id, {running, completionUnread}>`），
				 * 用来标"别的分支跑完了你还没看"。0.1.5 没有这张表（那时 `completed` 就在列表项上），
				 * 快照永远 undefined。做成转发器而不是直接放服务：Rail 拿到 api 时服务可能还没到。
				 */
				status: {
					getSnapshot: () => (hosted.status === undefined ? undefined : hosted.status.getSnapshot()),
					subscribe: (fn) => {
						statusFans.add(fn)
						return () => statusFans.delete(fn)
					},
				},

				/**
				 * 宿主当前主视图的选择（0.2/0.3 的 `uiWorkspace.selection`，形如 `{sessionId?}`）。
				 * 没有这个服务（0.1.5）时快照是 undefined，调用方退回 `currentOf(listState)`。
				 */
				selection: {
					getSnapshot: () => (hosted.selection === undefined ? undefined : hosted.selection.getSnapshot()),
					subscribe: (fn) => {
						selectionFans.add(fn)
						return () => selectionFans.delete(fn)
					},
				},

				/** 切到某条会话。 */
				open: (id) => attempt('打开会话失败', () => open(id)),

				/** 切到某条会话并滚到第 `turn` 轮。 */
				jump: (id, turn, seq) =>
					attempt('跳转失败', async () => {
						open(id)
						const binding = ctx.sessions.binding(id)
						if (binding && binding.session && typeof binding.session.loadThrough === 'function') {
							await binding.session.loadThrough(seq)
						}
						await new Promise((resolve) => setTimeout(resolve, 60))
						const row = document.querySelector(`[data-chat-turn="${turn}"]`)
						if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'start', behavior: 'smooth' })
						// 末尾几轮都短时滚不到那么远（容器到底了），按位置算会判成更靠后的那轮 ——
						// 你点的是哪轮树上就亮哪轮，直到你自己再滚动（见 hooks.js 的钉住那段）。
						pinActiveTurn(turn)
					}),

				/**
				 * 在某一轮之后开岔路。**故意只有一行有效逻辑** —— 原生 fork 的两个缺陷
				 * 由 host 半在 `agent/created` 里接管，在这儿补会被原生分支按钮绕过。
				 *
				 * `born(id)` 在新会话建好、**切过去之前**跑：Rail 用它把"在拆出去那棵树的前缀上
				 * 开的分支"认领到那棵树。要赶在 open 之前 —— open 之后导轨立刻按新会话重画，
				 * 认领还没落地的那一帧画的就是旧树。
				 * @returns 新会话 id
				 */
				fork: (id, atSeq, born) =>
					attempt('开分支失败', async () => {
						const made = await ctx.sessions.fork({ sessionId: id, atSeq, increaseTitle: true })
						if (typeof born === 'function') await born(made)
						open(made)
						return made
					}),

				/**
				 * 在同一棵树里新开一条对话。
				 *
				 * ⚠️ 新会话归到哪个工作区看的是 `workspaceId`，**不是 cwd**：侧栏按
				 *    workspace.sessionIds 这张显式成员表分组，只传 cwd 建出来的会话谁都不认领，
				 *    于是掉进"未分组"。宿主自己的新建按钮就是 create({ workspaceId })。
				 *    查不到归属时才退回 cwd（至少工作目录是对的）。
				 *
				 * `born(id)` 同 fork：登记进当前这棵树 —— 这是"空节点底下能有好几条对话"的唯一来源。
				 * dsh 不给新建会话任何父子关系，不自己记就永远各自成树。补丁由 Rail 拼
				 * （`shapeOps.merge`，站在拆出去的树上时再加一条 `shapeOps.adopt`）。
				 * @returns 新会话 id
				 */
				fresh: (workspaceId, cwd, born) =>
					attempt('新建对话失败', async () => {
						const id = await ctx.sessions.create(workspaceId ? { workspaceId } : cwd ? { cwd } : {})
						if (typeof born === 'function') await born(id)
						open(id)
						return id
					}),

				/**
				 * 宿主有没有"归档会话"这个服务。两代都有 `ctx.workspaces.archiveSession`，但认服务不认版本号：
				 * 没有它卡片就整个不画删除按钮（删除 = 归档整条支线，见 tree.js 的 deletePlan）。
				 */
				canArchive: typeof ctx.workspaces.archiveSession === 'function',

				/**
				 * 归档一批会话（卡片上的「删除」）。**一条条归，哪条失败只告警、不拦后面的** ——
				 * 删一条支线删到一半停下来，比全删了或全没删更难解释。
				 *
				 * `stopActivity`：0.2 宿主上归档正在跑的会话会被拒（`workspace/session-active`），
				 * 带上它宿主先停掉那一轮；0.1.5 没有这个选项，多传一个参数无害。
				 * @param ids - 会话 id（`deletePlan` 给的名单）
				 * @param options - `{stopActivity}`
				 * @returns 真归档掉的条数
				 */
				archive: async (ids, options) => {
					let done = 0
					for (const id of ids || []) {
						const ok = await attempt(`归档会话 ${id} 失败`, async () => {
							await ctx.workspaces.archiveSession(id, options && options.stopActivity === true ? { stopActivity: true } : {})
							return true
						})
						if (ok === true) done += 1
					}
					return done
				},

				/**
				 * 改树形关系。补丁一律由 `shapeOps` 造（见 tree.js），别自己拼字段。
				 * @param patch - `shapeOps.*` 的产物
				 * @returns 打完补丁的完整形状；失败是 undefined（调用方据此决定要不要回显）
				 */
				reshape: (patch) => attempt('改树形失败', () => postJson('/shape', patch)),

				/**
				 * 点树根时重生成森林摘要和原生标题。会话 id 只送当前这棵树，host 自己判断谁有变动。
				 * @param ids - 当前树的会话 id
				 * @param model - 空 = 沿用会话命名模型；否则 provider/model
				 * @returns {updated, unchanged, skipped, failed}；失败是 undefined
				 */
				branchSummaries: (ids, model) => attempt('重生成分支摘要失败', () => postJson('/branch-summaries', { sessions: ids, model: model || '' })),
			}

			api.settings = settingsStore(ctx)

			/** 设置卡的「开始重构」：沿用 hooks 里那份可测试的分批补全。 */
			const backfillRecent = (model, onProgress) => backfillRecentWorkspaces({ model, onProgress })

			// ===== 右侧栏局部页（宿主 0.2 有 sidebarRight 时）=====
			//
			// 有服务就开成停靠页；没有（0.1.5）api.localView 返回 false，Rail 退回浮层。
			// 这里用 ctx.inject 可选接：没有服务时根 fiber 照样能起，导轨不会因为缺一个服务消失。
			let sidebarRight
			api.localView = (params) => {
				if (sidebarRight === undefined) return false
				try {
					sidebarRight.openTab('dsh-session-forest-local', { params: params || {} })
					return true
				} catch (error) {
					warn('打开右侧栏局部页失败，退回浮层', error)
					return false
				}
			}
			try {
				ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scoped) => {
					sidebarRight = scoped.sidebarRight
					scoped.effect(() => scoped.sidebarRightTabs.register({
						id: 'dsh-session-forest/local',
						kind: 'dsh-session-forest-local',
						priority: 'extension',
						title: () => '对话局部',
					}), 'dsh-session-forest: local tab type')
					scoped.effect(() => scoped.slots.inject('sidebar.right.pane.tab', () => scoped.slots.register({
						name: 'sidebar.right.pane.tab',
						key: 'dsh-session-forest/local',
						inject: () => ({ api }),
					}, SidebarLocalView)), 'dsh-session-forest: local tab body')
				})
			} catch (error) {
				warn('接右侧栏失败，局部详情继续用浮层', error)
			}

			// 自诊断钩子（window.__dshTree）是 Rail 每帧覆盖上去的，**它是个全局变量，
			// 没人替我们收**。插件被停用之后还留在那儿的话，敲出来的是停用那一刻的陈年数据，
			// 而看的人完全不知道它已经不更新了 —— 调试工具骗人比没有更糟。
			ctx.effect(() => () => {
				if (typeof window !== 'undefined') delete window.__dshTree
			}, 'dsh-session-forest: 自诊断钩子')

			// ⚠️ 必须挂 `shell.overlay`，**不能**挂 `conversation.session.*`。
			//    宿主把 conversation.session.header.utilities 声明成 `scope: 'session'`
			//    （见 dsh-client-ui-conversation 的 slot 注册），切会话时整个 session 子树
			//    连同我们的组件一起卸载重挂：box / activeTurn / 缓存的树全部清零，outlines
			//    还要重新 fetch —— 导轨真的会"消失再出现"，机器越卡越明显。
			//    shell.overlay 是 `scope: 'root'`，由 AppFrame 常驻渲染，切会话只是 current 变了。
			ctx.effect(
				() =>
					ctx.slots.inject('shell.overlay', () =>
						ctx.slots.register({ name: 'shell.overlay', id: 'dsh-session-forest', order: 90, inject: () => ({ api }) }, Rail),
					),
				'dsh-session-forest: rail',
			)

			// 设置卡片。两代宿主挂的地方不同（DESIGN.md「设置：两代宿主」）：
			//   · 0.1.5：设置 → 插件 → 插件配置，一个 `<ul>` 按 namespace 派发
			//     `settings.plugin.item`。host 没注册 namespace 的话宿主根本不会派发这个 key，静默缺席。
			//   · 0.2（桌面版起）：那个插槽没了，宿主按 Config 在插件管理页自动出一张表单（能用，
			//     但没有色板和形状预览）。我们另外在设置导航里挂一节「会话森林」（`settings.section`），
			//     还是原来那张卡。哪代宿主就走哪条：认服务，不认版本号。
			try {
				ctx.inject(['settingsScope'], (scoped) =>
					scoped.slots.inject('settings.plugin.item', () =>
						scoped.slots.register({ name: 'settings.plugin.item', key: SETTINGS_NS, inject: () => ({ store: api.settings, onBackfillRecent: backfillRecent }) }, SettingsCard),
					),
				)
				ctx.inject(['configForms'], (scoped) =>
					scoped.slots.inject('settings.section', () =>
						scoped.slots.register(
							{ name: 'settings.section', id: SETTINGS_NS, order: 60, label: () => '会话森林', inject: () => ({ store: api.settings, section: true, onBackfillRecent: backfillRecent }) },
							SettingsCard,
						),
					),
				)
			} catch (error) {
				warn('设置卡片注册失败', error)
			}
		}

		exports.apply = apply
		exports.inject = inject
		// 纯函数出口，仅供离线测试（cordis 只读 apply/inject）
		exports.__pure = __pure
		return module.exports
	},
})
