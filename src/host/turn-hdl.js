/**
 * L2 轮要旨（turn_hdl）：从 CA 的 turn_stream 只读补到节点上。
 *
 * CA-slim 把 4B 生成的轮级短名写在：
 *   ca_topics.db 的 turn_stream 表，Elm='affair' 的**每轮首行**，
 *   args_json.turn_hdl。
 *
 * 这里只做三件事：
 *   1. 只读打开 CA 库（node:sqlite 不可用 / 库不在 / 查询失败都 fail-open 成空）；
 *   2. 按 session 读回 Map<turn, turn_hdl>；
 *   3. 只要 CA 生成了 turn_hdl 就挂到该轮上（不限 L2），普通轮也显示轮要旨。
 *
 * 路径必须由环境变量 CA_TURN_DB 或 DSH_CA_TURN_DB 指定。
 * 没有配置时直接跳过（不猜作者本机的目录，也不影响其它功能）。
 *
 * @module turn-hdl
 */
import { createRequire } from 'node:module'

/** 默认不猜路径：CA 库位置必须由 CA_TURN_DB / DSH_CA_TURN_DB 指定。 */
export const DEFAULT_TURN_DB = ''

/** 读库缓存时长：collect 每 120ms 左右拉一次，没必要每次都读 SQLite。 */
export const TURN_HDL_CACHE_MS = 2000

const SQL = "SELECT turn, json_extract(args_json, '$.turn_hdl') AS hdl " +
	"FROM turn_stream WHERE session_id = ? AND Elm = 'affair' " +
	"AND json_valid(args_json) AND json_extract(args_json, '$.turn_hdl') IS NOT NULL " +
	"ORDER BY turn, seq"

let ctor
let probed = false
let handle = null
let handlePath = ''
let openedFailed = false
let warned = false
const cache = new Map()

/** 取 node:sqlite 的 DatabaseSync；宿主没有时返回 null，不抛。 */
function sqliteCtor() {
	if (probed) return ctor
	probed = true
	try {
		const require = createRequire(import.meta.url)
		const module = require('node:sqlite')
		ctor = typeof module?.DatabaseSync === 'function' ? module.DatabaseSync : null
	} catch {
		ctor = null
	}
	return ctor
}

/** @returns {string} 当前 CA 库路径 */
export function turnDbPath() {
	const env = process.env.CA_TURN_DB || process.env.DSH_CA_TURN_DB
	return typeof env === 'string' && env !== '' ? env : DEFAULT_TURN_DB
}

/**
 * 用一个已经打开的库读某会话的轮要旨。抽出来是为了测试不必碰真实 SQLite。
 * @param db - 有 prepare(sql).all(sessionId) 的库句柄
 * @param sessionId - 会话 id
 * @returns {Map<number,string>} turn → turn_hdl；坏行 / 空值忽略
 */
export function readTurnHdlsFromDb(db, sessionId) {
	const out = new Map()
	if (db === undefined || db === null || typeof db.prepare !== 'function') return out
	let rows
	try {
		rows = db.prepare(SQL).all(String(sessionId))
	} catch {
		return out
	}
	if (!Array.isArray(rows)) return out
	for (const row of rows) {
		const turn = Number(row && row.turn)
		const hdl = row && typeof row.hdl === 'string' ? row.hdl.trim() : ''
		if (!Number.isInteger(turn) || hdl === '' || out.has(turn)) continue
		out.set(turn, hdl)
	}
	return out
}

/**
 * 按会话读轮要旨；带 2 秒缓存，读不到返回空 Map。
 * @param sessionId - 会话 id
 * @param options - { log?, ttl?, now?, db? }，db 给了就绕过缓存（测试用）
 * @returns {Map<number,string>}
 */
export function readTurnHdls(sessionId, options = {}) {
	const id = typeof sessionId === 'string' ? sessionId : ''
	if (id === '') return new Map()
	const direct = options.db
	if (direct !== undefined) return readTurnHdlsFromDb(direct, id)
	const now = Number.isFinite(options.now) ? options.now : Date.now()
	const ttl = Number.isFinite(options.ttl) ? options.ttl : TURN_HDL_CACHE_MS
	const hit = cache.get(id)
	if (hit !== undefined && ttl > 0 && now - hit.at <= ttl) return hit.map

	const path = turnDbPath()
	if (path === '') return new Map()
	const Ctor = sqliteCtor()
	if (Ctor === null) {
		if (!warned) {
			warned = true
			options.log?.warn?.('dsh-session-forest: node:sqlite 不可用，L2 轮要旨改用原提问')
		}
		return new Map()
	}
	try {
		if (handle === null || handlePath !== path) {
			if (handle !== null) {
				try { handle.close() } catch { /* ignore */ }
			}
			handle = new Ctor(path, { readOnly: true })
			handlePath = path
			openedFailed = false
		}
	} catch (error) {
		if (!openedFailed) {
			openedFailed = true
			options.log?.warn?.(`dsh-session-forest: 读不到 CA 轮要旨库 ${path}（改用原提问）：${String(error && error.message ? error.message : error)}`)
		}
		return new Map()
	}
	const map = readTurnHdlsFromDb(handle, id)
	if (map.size > 0 || ttl > 0) cache.set(id, { at: now, map })
	return map
}

/**
 * 只要该轮有 turn_hdl 就挂 turnHdl；没有的轮保持原对象。
 * @param turns - 大纲轮次
 * @param hdls - Map<turn,string>
 * @returns 新数组（不修改输入）
 */
export function withTurnHdl(turns, hdls) {
	const map = hdls instanceof Map ? hdls : new Map()
	const list = Array.isArray(turns) ? turns : []
	return list.map((entry) => {
		if (entry === undefined || entry === null) return entry
		const hdl = map.get(entry.turn)
		if (typeof hdl !== 'string' || hdl.trim() === '') return entry
		return { ...entry, turnHdl: hdl.trim() }
	})
}

/** 测试用：清掉句柄 / 缓存 / 一次性告警。 */
export function resetTurnHdlCache() {
	if (handle !== null) { try { handle.close() } catch { /* ignore */ } }
	handle = null
	handlePath = ''
	openedFailed = false
	warned = false
	cache.clear()
}
