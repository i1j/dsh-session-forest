/**
 * 路由外壳（src/host/http.js）的用例。
 *
 * 为什么单独测它：七条路由现在共用这一层壳，它错一次就是七个接口一起错。
 * 而它又是**最不容易在界面上看出来**的那种错 —— 比如 405 回成 200、
 * 出错体不是 `{error}`（浏览器半的 `net.js` 就指望这个字段说人话）、
 * 图片走了 JSON 编码（那是一屏乱码，不是一张图）。
 *
 * 【0.3.0-rc.1 起围栏换了主人】宿主的 `webServer.register` 自己按 spec 里的 `auth`
 * 做准入：`webserver/authorize` 事件由 `dsh-client-connection` 判 Host 围栏 + 来源检查 +
 * token cookie，没人判时 `required` 回 503、`anonymous` 放行。旧接口
 * `connection.requestRejection` 已经从宿主代码里删掉了 —— 本插件只声明 `auth: 'required'`，
 * 不再二次求判决。所以下面的假 ctx **故意没有 connection 服务**：用例跑得通，
 * 就说明路由真的不依赖那个旧接口。
 *
 * 不起真的 HTTP 服务：`route()` 要的只是 `ctx.webServer.register`，
 * 给个假的就能把 spec 和 handler 抠出来，再喂一个假的 req/res。
 *
 * @module test-http
 */

import { check, report } from './test-kit.mjs'
import { inject } from '../index.js'
import { HttpError, MAX_BODY_BYTES, raw, route } from '../src/host/http.js'

/**
 * 假 ctx：把注册进来的 spec 按路径收起来（auth 也在 spec 上，见用例 1）。
 * @returns `{ctx, specs}`
 */
function fakeCtx() {
	const specs = new Map()
	const ctx = {
		effect: (run) => run(),
		webServer: {
			register: (spec) => {
				specs.set(spec.path, spec)
				return () => {}
			},
		},
	}
	return { ctx, specs }
}

/**
 * 假 req/res，跑一次请求。
 * @param handler - route 注册进去的那个
 * @param method - HTTP 方法
 * @param url - 请求行里的 url
 * @param body - 请求体原文
 * @param headers - 请求头覆盖项（键名小写，Node 就是这么给的）
 * @param peer - 宿主准入后传进来的第三个参数（0.3.0 起 handler 是 `(req, res, peer)`）
 * @returns `{status, headers, text, json}`
 */
async function call(handler, method, url, body, headers, peer) {
	const chunks = body === undefined ? [] : [Buffer.from(body)]
	const req = {
		method,
		url,
		// 真请求都带 Host，这里照抄一份。准入归宿主管，路由自己不再看它。
		headers: {
			host: '127.0.0.1:3080',
			...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
			...headers,
		},
		async *[Symbol.asyncIterator]() {
			for (const chunk of chunks) yield chunk
		},
	}
	const out = { status: 0, headers: {}, text: '' }
	const res = {
		writeHead: (status, headers) => {
			out.status = status
			out.headers = headers || {}
		},
		end: (payload) => {
			out.text = Buffer.isBuffer(payload) ? payload.toString('binary') : String(payload === undefined ? '' : payload)
		},
	}
	await handler(req, res, peer)
	try {
		out.json = JSON.parse(out.text)
	} catch {
		out.json = undefined
	}
	return out
}

const { ctx, specs } = fakeCtx()
const seen = []
route(ctx, '/demo', {
	GET: ({ query }) => ({ cwd: query.get('cwd'), who: 'get' }),
	POST: ({ body }) => {
		seen.push(body)
		return { ok: true, got: body }
	},
})
route(ctx, '/boom', {
	GET: () => {
		throw new HttpError(404, '没有这张图')
	},
	POST: () => {
		throw new TypeError('我自己写错了')
	},
})
route(ctx, '/bytes', { GET: () => raw({ 'content-type': 'image/png' }, Buffer.from([0x89, 0x50])) })

const demo = specs.get('/plugins/dsh-session-forest/demo').handler
const boom = specs.get('/plugins/dsh-session-forest/boom').handler
const bytes = specs.get('/plugins/dsh-session-forest/bytes').handler

console.log('用例 1：注册的 spec 带 auth: required —— 围栏的唯一开关')
{
	check(specs.size === 3, `注册了 ${specs.size} 个路由，应该是 3 个`)
	check(
		[...specs.keys()].every((path) => path.startsWith('/plugins/dsh-session-forest/')),
		`路径前缀不对：${[...specs.keys()].join(' ')}`,
	)
	// ⚠️ 这一条一条都别删：`auth` 是准入的唯一开关。/outlines 会把每个工作目录下
	//    每条分支的提问预览全吐出来，声明成 anonymous 或漏掉声明（宿主内部默认值
	//    恰好也是 required，但那是它们的实现细节，不是我们声明过的契约）等于谁都能读。
	for (const [path, spec] of specs) {
		check(spec.auth === 'required', `${path} 的 spec 没写 auth: 'required'，实际「${String(spec.auth)}」`)
	}
	check([...specs.values()].every((spec) => spec.kind === 'exact'), '七条路由都是精确路径，别写成 prefix')
	console.log('  三个 spec 都带 auth: required、kind: exact、前缀正确')
}

console.log('用例 2：路径前缀、查询串、返回值直接当 JSON 发')
{
	const answer = await call(demo, 'GET', '/plugins/dsh-session-forest/demo?cwd=D%3A%2Fx')
	check(answer.status === 200, `状态码 ${answer.status}`)
	check(answer.json.cwd === 'D:/x', `查询串没解出来：${JSON.stringify(answer.json)}`)
	check(String(answer.headers['content-type']).includes('application/json'), '答复没标成 JSON')
	check(answer.headers['cache-control'] === 'no-store', '大纲这类东西不许被缓存')
	console.log(`  前缀自动加好；?cwd 解成 ${answer.json.cwd}；带 no-store`)
}

console.log('用例 3：POST 的 body 自动解析，空 body 当 {}')
{
	const answer = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '{"session":"s1","group":"t1"}')
	check(answer.json.ok === true, 'POST 没走到 handler')
	check(answer.json.got.session === 's1' && answer.json.got.group === 't1', `body 解错了：${JSON.stringify(answer.json.got)}`)
	const empty = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '')
	check(empty.status === 200 && JSON.stringify(empty.json.got) === '{}', `空 body 应该当成 {}，实际 ${empty.text}`)
	const broken = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '{不是 json')
	check(broken.status === 400, `坏 body 应该 400，实际 ${broken.status}`)
	check(typeof broken.json.error === 'string', '出错体必须是 {error: string}，浏览器半就指望这个字段')
	console.log(`  正常 body 解到 handler；空 body → {}；坏 body → 400「${broken.json.error}」`)
}

console.log('用例 4：没登记的方法一律 405，而不是当成 GET')
{
	const answer = await call(demo, 'DELETE', '/plugins/dsh-session-forest/demo')
	check(answer.status === 405, `DELETE 应该 405，实际 ${answer.status}`)
	const onlyGet = await call(bytes, 'POST', '/plugins/dsh-session-forest/bytes', '{}')
	check(onlyGet.status === 405, `没登记 POST 的路由收到 POST 应该 405，实际 ${onlyGet.status}`)
	console.log(`  DELETE → 405；往只读路由 POST → 405`)
}

console.log('用例 5：说好的失败用它自己的状态码，没说好的一律 500')
{
	const known = await call(boom, 'GET', '/plugins/dsh-session-forest/boom')
	check(known.status === 404, `HttpError(404) 应该出 404，实际 ${known.status}`)
	check(known.json.error === '没有这张图', `错误信息丢了：${known.text}`)
	const bug = await call(boom, 'POST', '/plugins/dsh-session-forest/boom', '{}')
	// ⚠️ 这一条是有意义的：把自己的 bug 也回成 400，就等于告诉用户"你传错了"，
	//    然后没人会去看服务端日志。500 才是"我这边坏了"。
	check(bug.status === 500, `没预料到的异常应该 500，实际 ${bug.status}`)
	console.log(`  HttpError → 404「${known.json.error}」；TypeError → 500`)
}

console.log('用例 6：图片走原样字节，不许被 JSON 编码')
{
	const answer = await call(bytes, 'GET', '/plugins/dsh-session-forest/bytes')
	check(answer.status === 200, `状态码 ${answer.status}`)
	check(answer.headers['content-type'] === 'image/png', `content-type 是 ${answer.headers['content-type']}`)
	check(answer.text === '\x89P', `字节被动过了：${JSON.stringify(answer.text)}`)
	console.log('  PNG 头两个字节原样出去，content-type 是 image/png')
}

console.log('用例 7：ctx 上没有 connection 服务，业务照常跑')
{
	// 宿主 0.3.0-rc.1 里 `connection.requestRejection` 已经删了，准入在 webserver 那边。
	// 以前这一条是反的（没有 connection 就 503），那是迁到 0.2 时 fail-closed 的写法；
	// 现在再 fail-closed 一次，就是七条路由全线 503、树一片空白 —— 用户看到的那次故障。
	const answer = await call(demo, 'GET', '/plugins/dsh-session-forest/demo?cwd=D%3A%2Fy')
	check(answer.status === 200, `没有 connection 时该照常 200，实际 ${answer.status}「${answer.text}」`)
	check(answer.json.cwd === 'D:/y', `业务没跑到底：${answer.text}`)
	// handler 的第三个参数是宿主准入后的 peer（0.3.0 起）。我们现在用不到它，
	// 但签名得接得住 —— 接不住的写法（比如把 peer 当成 res）会当场 500。
	const withPeer = await call(demo, 'GET', '/plugins/dsh-session-forest/demo', undefined, undefined, {
		principal: { kind: 'owner' },
	})
	check(withPeer.status === 200, `带 peer 的请求应该 200，实际 ${withPeer.status}「${withPeer.text}」`)
	console.log('  没有 connection 也 200；带 peer 参数的调用也 200')
}

console.log('用例 8：顶层 inject 不许再声明 connection')
{
	// `connection` 曾经是围栏，现在本包没有任何代码用它（grep 得到）。顶层 inject 声明的
	// 是"离不开的服务"：留着它等于跟宿主说"没有这个服务就别加载我" —— 真碰到那种组合时
	// fiber 永远 pending，插件静默不加载，日志里只有一句没人看的警告。
	check(inject.includes('webServer'), 'webServer 必须还在顶层 inject 里，否则七条路由注册不了')
	check(!inject.includes('connection'), `connection 已经没人用了，不该留在顶层 inject 里：${inject.join(' ')}`)
	console.log(`  inject = ${inject.join(' / ')}`)
}

console.log('用例 9：只收 JSON，且 body 有上限')
{
	const form = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '{"a":1}', {
		'content-type': 'application/x-www-form-urlencoded',
	})
	check(form.status === 415, `form 的 content-type 应该 415，实际 ${form.status}`)
	const noType = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '{"a":1}', { 'content-type': '' })
	check(noType.status === 200, '没写 content-type 的（curl 默认就不写）不该被拦')
	const charset = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', '{"a":1}', {
		'content-type': 'application/json; charset=utf-8',
	})
	check(charset.status === 200, '带 charset 的 application/json 应该放行')
	// ⚠️ 上限必须在收的过程中判。等收完再数就晚了 —— 内存那时已经吃进去了。
	const huge = await call(demo, 'POST', '/plugins/dsh-session-forest/demo', 'x'.repeat(MAX_BODY_BYTES + 1))
	check(huge.status === 413, `超长 body 应该 413，实际 ${huge.status}`)
	console.log(`  非 JSON → 415；无 content-type 放行；超 ${MAX_BODY_BYTES} 字节 → 413`)
}

report()
