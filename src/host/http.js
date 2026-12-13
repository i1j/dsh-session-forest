/**
 * 七条路由共用的壳：读 body、发 JSON、报错怎么变成状态码。
 *
 * 【为什么单独一份】以前三个 `webServer.register` 各自写了一遍
 * "`for await` 收 chunk → `JSON.parse` → try/catch → `writeHead`"，
 * 三处的出错码还不一样（500 / 400 / 400）。加第四个路由时只能挑一份抄 ——
 * 抄哪份都不对，因为没人说得清哪份是对的。
 *
 * 现在的约定：
 *   · handler 返回什么就发什么（对象 → JSON 200）
 *   · 要发别的（图片字节、别的状态码）就返回 `raw(...)`
 *   · 抛 `HttpError` → 用它带的状态码；抛别的 → 500（那是我们自己的 bug）
 *
 * 浏览器那边的对应物是 `src/client/net.js`，两边约定好错误体一律是 `{error: string}`。
 */

/** host 半七条路由的公共前缀。改这里要连着改 `src/client/net.js` 的 `API`。 */
export const API = '/plugins/dsh-session-forest'

// ===== 信任围栏 =====
//
// ⚠️ 宿主的 webserver **不带任何鉴权**，这是它 README 的原话：
//   “No server-wide TLS, authentication, or origin policy — route owners such as
//    `dsh-client-connection` enforce their own request policy.”
// 谁注册谁负责。我们注册了七条：`/outlines` 会把每一轮的提问预览全吐出来，
// `/shape` 和 `/icon` 是写操作。
//
// 【现在的做法：在 spec 上声明 auth，判决留给宿主】
// 宿主 0.3.0（迁移说明见 `v0.2.2-rc.2/connection-page-peer/guide.zh.md`）把准入从
// “一个可以来回问的服务方法”改成了 **`webServer.register` spec 上的一行声明**：
// `auth: 'required' | 'anonymous' | 'deny'`（也可以给同步选择器）。宿主在把请求交给
// handler **之前**自己判，判决来自 `webserver/authorize` 事件 —— `dsh-client-connection`
// 在那儿查三件事：
//   · Host 必须是 loopback 或 `trustedHosts` 里声明过的部署地址（挡 DNS rebinding）
//   · `sec-fetch-site: cross-site` 一律拒；带了 Origin 就必须同源（挡 CSRF ——
//     顺带把 `Origin: null` 也按不同源处理）
//   · 然后才是浏览器鉴权：签名 cookie 对不上回 401
// 没人给判决时 `required` 回 503、`anonymous` 放行。所以我们只写 `auth: 'required'`，
// 不自己碰任何密码学，也不在 handler 里二次求判决。
//
// 【为什么当初要问宿主要判决，现在为什么可以不问】见 DESIGN.md「路由自己要设防」。
// 一句话版的来龙去脉：手写过 Host / Origin 两道闸，判据“它不可能是 DNS rebinding”
// 等于放行所有 IP 字面量，挡不住同网段一条 curl 读走全部提问预览；于是改成向宿主的
// connection 服务要判决、拿不到就 fail-closed 回 503（当时 fail-open 等于围栏白写）。
// 0.3.0 把这个服务方法删了（`lib/index.js` 里一处不剩），准入下沉到 webserver 自己 ——
// 判据和以前那套一模一样，只是不再由调用方触发：**声明 `required` 就是申请了同一道闸**。
// 所以现在没有“拿不到判决”这个状态可言，收手写闸的旧理由仍然成立：自己判必然漏。
//
// ⚠️ 这道闸是 loopback-only 的（网页版还会按 Host / 来源判），**手机不会因此被锁在门外**：
//    局域网页面的请求本来就该走 `remote-web-ui` 的 `/remote` 通道 —— 宿主在那头做完配对校验，
//    再以 127.0.0.1 重发进来。浏览器半的 `src/client/net.js` 负责在直连被拒（401 / 403）时
//    改走那条路。两边是一对的，改一边记得改另一边。

/** POST body 上限。形状数据只有几十字节，64 KiB 已经宽得离谱，纯粹是防喂爆内存。 */
export const MAX_BODY_BYTES = 64 * 1024

/** 带状态码的错误。handler 想回 4xx 就抛它，别自己写 res。 */
export class HttpError extends Error {
	/**
	 * @param status - HTTP 状态码
	 * @param message - 给用户看的一句话，会原样放进 `{error}`
	 */
	constructor(status, message) {
		super(message)
		this.status = status
	}
}

/**
 * 不是 JSON 的答复（现在只有图片）。
 * @param headers - 响应头
 * @param body - Buffer
 * @returns 一个 handler 可以直接返回的东西
 */
export function raw(headers, body) {
	return { __raw: true, headers, body }
}

/**
 * 回一段 JSON。
 * @param res - Node 响应
 * @param status - HTTP 状态码
 * @param value - 序列化后发出去的东西
 */
export function json(res, status, value) {
	res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
	res.end(JSON.stringify(value))
}

/**
 * 把请求体读成 JSON。空 body 当成 `{}`。
 *
 * ⚠️ 必须**边收边数**、超了当场停。以前是 `for await` 一路 push 到底再 parse ——
 * 那等于把对面发多少就吃多少，一条 `curl -T /dev/zero` 就能把 dsh 喂死。
 * 数完再判没有意义：内存那时已经吃进去了。
 * @param req - Node 请求
 * @returns 解析出来的东西
 */
async function readJson(req) {
	const chunks = []
	let size = 0
	for await (const chunk of req) {
		size += chunk.length
		if (size > MAX_BODY_BYTES) throw new HttpError(413, `请求体超过 ${MAX_BODY_BYTES} 字节`)
		chunks.push(chunk)
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
	} catch {
		throw new HttpError(400, '请求体不是合法 JSON')
	}
}

/**
 * 注册一个路由。
 *
 * 每条路由都在 spec 上写 `auth: 'required'` —— 这是围栏的**唯一开关**，宿主据此在
 * 交给 handler 之前做完准入（见文件顶「信任围栏」）。少了它，`/outlines` 就等于
 * 把每个工作目录下每条分支的提问预览挂在网上。
 *
 * @param ctx - 插件 context
 * @param path - `API` 之后那一段，比如 `/outlines`
 * @param handlers - `{GET, POST}`，签名都是 `({query, body}) => 答复`；
 *                   没登记的方法一律 405
 * @returns 交给 `ctx.effect` 的注册动作
 */
export function route(ctx, path, handlers) {
	return ctx.effect(
		() =>
			ctx.webServer.register({
				kind: 'exact',
				path: `${API}${path}`,
				// 宿主自己判 Host 围栏 / 来源检查 / token cookie；无人判决时 required 回 503。
				auth: 'required',
				// 第三个参数是宿主准入后的 Peer（0.3.0 起）。现在用不到，只接住不存。
				// 准入在宿主那边、早于这里 —— 未登录的请求根本走不到这几行，
				// 所以 405 不再是"先于鉴权的判断"，而只是"登录了但方法不对"。
				handler: async (req, res, peer) => {
					try {
						const method = req.method === undefined ? 'GET' : req.method.toUpperCase()
						const run = handlers[method]
						if (run === undefined) throw new HttpError(405, `${path} 不支持 ${method}`)

						if (method === 'POST') {
							// 只收 application/json。跨站已经由宿主的准入挡了，这条纯粹是
							// "别把不是 JSON 的东西喂进 JSON.parse"。
							const kind = String(req.headers?.['content-type'] || '')
							if (kind.length > 0 && !/^application\/json\b/i.test(kind)) {
								throw new HttpError(415, `POST 只收 application/json，收到「${kind}」`)
							}
						}
						// URL 要一个 base 才能解析，随便给一个不会被访问到的
						const url = new URL(req.url || '/', 'http://dsh.invalid')
						const answer = await run({
							query: url.searchParams,
							body: method === 'POST' ? await readJson(req) : undefined,
						})
						if (answer !== null && typeof answer === 'object' && answer.__raw === true) {
							res.writeHead(200, answer.headers)
							return res.end(answer.body)
						}
						return json(res, 200, answer)
					} catch (error) {
						// 自己抛的 HttpError 是"说好的失败"，别的都是 bug —— 后者报 500，
						// 好在浏览器控制台里一眼分得出是"你传错了"还是"我写错了"
						const status = error instanceof HttpError ? error.status : 500
						return json(res, status, { error: String((error && error.message) || error) })
					}
				},
			}),
		`dsh-session-forest: ${path}`,
	)
}
