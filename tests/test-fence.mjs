/**
 * 鉴权围栏（`rejectionOf`）的三代宿主形态回归。
 *
 * 【为什么单独一个文件】2026-12-11 的 0.1.3 事故：dsh 0.2.3 把
 * `connection.requestRejection` 换成了 `admit(facts)`，还把判定挪到派发之前。
 * 插件仍按旧接口判，`typeof requestRejection !== 'function'` 恒真，七条路由全部 503。
 * 这份用例把三种宿主形态各钉一遍，再钉住 handler 真的把第三个参数 `peer` 传了下去 ——
 * 只测纯函数不测接线的话，少传一个参数同样会全灭。
 *
 * 判定顺序（DEC-0008）：`peer` → `requestRejection` → `admit` → 503。
 * 任何一步拿不到判决都必须拒绝，绝不允许 fail-open。
 *
 * @module test-fence
 */

import { check, report } from './test-kit.mjs'
import { fenceNoteOf, rejectionOf, route } from '../src/host/http.js'

/** 一个够用的 Node 请求替身：admit 的分支会读 headers / method / url / socket。 */
function fakeReq(overrides) {
	const socket = { remoteAddress: '127.0.0.1' }
	return {
		method: 'GET',
		url: '/plugins/dsh-session-forest/demo',
		headers: { host: '127.0.0.1:3080' },
		socket,
		async *[Symbol.asyncIterator]() {},
		...overrides,
	}
}

console.log('用例 1：宿主已经放行（peer 存在）→ 直接放行，不再问 connection')
{
	let asked = 0
	const ctx = {
		connection: {
			requestRejection: () => {
				asked += 1
				return 403
			},
		},
	}
	// connection 里两个方法都没有也一样：peer 就代表 webserver 在派发前判过了。
	const bare = { connection: {} }
	check(rejectionOf(ctx, fakeReq(), {}) === undefined, '有 peer 时必须放行，哪怕 requestRejection 会回 403')
	check(asked === 0, `有 peer 时不该再问 connection，实际问了 ${asked} 次`)
	check(rejectionOf(bare, fakeReq(), { id: 'p1' }) === undefined, 'connection 两个方法都没有时，有 peer 也必须放行')
	check(fenceNoteOf() === '', '放行时判定现场该是空的')
	console.log('  peer 存在 → undefined；connection 一次都没问')
}

console.log('用例 2：没有 peer、有 requestRejection → 原样照办（0.1.5 / 0.2.2）')
{
	const req = fakeReq()
	const seen = []
	const open = {
		connection: {
			requestRejection: (request) => {
				seen.push(request)
				return undefined
			},
		},
	}
	check(rejectionOf(open, req) === undefined, 'requestRejection 回 undefined 时该放行')
	check(seen.length === 1 && seen[0] === req, 'requestRejection 必须收到原始 Node 请求')

	const denied = { connection: { requestRejection: () => 401 } }
	check(rejectionOf(denied, fakeReq()) === 401, 'requestRejection 回 401 时该原样返回 401')
	check(fenceNoteOf().includes('requestRejection() → 401'), `503/401 的现场该说明是老接口判的，实际「${fenceNoteOf()}」`)
	console.log('  undefined → 放行；401 → 401；入参是原始 req')
}

console.log('用例 3：没有 peer、没有 requestRejection、有 admit → 按 webserver facts 形状调用')
{
	let admitted
	let received
	const ctx = {
		connection: {
			admit: (facts) => {
				received = facts
				return admitted
			},
		},
	}
	const req = fakeReq({ method: 'POST', url: '/plugins/dsh-session-forest/demo?cwd=D%3A%2Fx' })

	admitted = { rejection: 403 }
	check(rejectionOf(ctx, req) === 403, 'admit 回 {rejection:403} 时该返回 403')
	check(fenceNoteOf().includes('admit() → 403'), `503 的现场该说明是 admit 判的，实际「${fenceNoteOf()}」`)
	check(received !== req, '传给 admit 的必须是 facts，不能把 IncomingMessage 直接丢进去')
	check(received.url instanceof URL, `facts.url 必须是 URL 对象，实际 ${typeof received.url}`)
	check(received.url.href === 'http://127.0.0.1:3080/plugins/dsh-session-forest/demo?cwd=D%3A%2Fx', `facts.url 拼错了：${received.url.href}`)
	check(received.transport === 'http', `facts.transport 必须是 'http'，实际 ${received.transport}`)
	check(received.method === 'POST', `facts.method 丢了：${received.method}`)
	check(received.headers === req.headers, 'facts.headers 该原样带上请求头')
	check(received.socket === req.socket, 'facts.socket 该原样带上连接')

	admitted = { peer: {} }
	check(rejectionOf(ctx, req) === undefined, 'admit 回 {peer} 时该放行')
	check(fenceNoteOf() === '', 'admit 放行时判定现场该是空的')

	admitted = { rejection: 401 }
	check(rejectionOf(ctx, req) === 401, 'admit 回 {rejection:401} 时该返回 401')

	// `{}` 不是「放行」也不是「拒绝」，是宿主没给判决。拿不到判决一律 503（fail-closed）。
	admitted = {}
	check(rejectionOf(ctx, req) === 503, 'admit 回 {} 时没有判决，必须 503，绝不能 fail-open')
	check(fenceNoteOf().includes('admit() 没有给出 peer 或 rejection'), `判定现场该说 admit 没给判决，实际「${fenceNoteOf()}」`)

	admitted = null
	check(rejectionOf(ctx, req) === 503, 'admit 回 null 时必须 503')

	admitted = { peer: undefined }
	check(rejectionOf(ctx, req) === 503, 'admit 回 {peer:undefined} 时不算放行，必须 503')
	console.log('  facts 形状正确；{rejection:403} → 403；{peer} → undefined；{} / null / {peer:undefined} → 503')
}

console.log('用例 4：admit 抛错 → 503，并把抛错内容写进判定现场')
{
	const ctx = {
		connection: {
			admit: () => {
				throw new Error('宿主内部炸了')
			},
		},
	}
	check(rejectionOf(ctx, fakeReq()) === 503, 'admit 抛错时必须 fail-closed 回 503')
	check(fenceNoteOf().includes('admit() 抛错：宿主内部炸了'), `判定现场该带抛错内容，实际「${fenceNoteOf()}」`)
	console.log(`  admit 抛错 → 503（${fenceNoteOf()}）`)
}

console.log('用例 5：connection 缺席 / 两个接口都没有 → 503，绝不裸奔')
{
	check(rejectionOf({}, fakeReq()) === 503, '没有 connection 服务时必须 503')
	check(fenceNoteOf().includes('宿主没有 connection 服务'), `判定现场该说是缺 connection，实际「${fenceNoteOf()}」`)
	check(rejectionOf({ connection: {} }, fakeReq()) === 503, 'connection 在但两个接口都没有时必须 503')
	check(fenceNoteOf().includes('既没有 requestRejection 也没有 admit'), `判定现场该说是接口对不上，实际「${fenceNoteOf()}」`)
	console.log('  没有 connection / 接口对不上 → 503')
}

console.log('用例 6：handler 接线 —— 第三个参数 peer 真的传进去了')
{
	const handlers = new Map()
	const ctx = {
		effect: (run) => run(),
		connection: { requestRejection: () => 403 },
		webServer: {
			register: (spec) => {
				handlers.set(spec.path, spec.handler)
				return () => {}
			},
		},
	}
	route(ctx, '/fence', { GET: () => ({ ok: true }) })
	const handler = handlers.get('/plugins/dsh-session-forest/fence')

	/** 跑一次 handler，收下状态码与错误体。 */
	const call = async (peer) => {
		const out = { status: 0, text: '' }
		const res = {
			writeHead: (status) => {
				out.status = status
			},
			end: (payload) => {
				out.text = String(payload === undefined ? '' : payload)
			},
		}
		await handler(fakeReq(), res, peer)
		return out
	}

	// 宿主 0.2.3：webserver 判过、把 Peer 交进来。connection 即使还回 403 也不该再问。
	const admitted = await call({ id: 'peer-1' })
	check(admitted.status === 200, `有 peer 时 handler 该 200，实际 ${admitted.status}（${admitted.text}）`)

	// 老宿主：没有 peer，仍走 requestRejection，拒绝时错误体带判定现场。
	const denied = await call(undefined)
	check(denied.status === 403, `没有 peer 时 handler 该照旧 403，实际 ${denied.status}`)
	check(denied.text.includes('requestRejection() → 403'), `403 的错误体该带判定现场，实际 ${denied.text}`)

	// 判定现场不能串台：一次放行之后不该还留着上一条拒绝的理由。
	const again = await call({ id: 'peer-2' })
	check(again.status === 200, `再次放行该 200，实际 ${again.status}`)
	check(fenceNoteOf() === '', '放行后判定现场必须清空')
	console.log('  handler(req,res,peer)：peer → 200；无 peer → 403 且错误体带现场')
}

report()
