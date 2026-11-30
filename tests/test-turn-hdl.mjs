/**
 * L2 轮要旨（turn_hdl）读取 / 挂载的离线用例。
 *
 * 不碰真实 SQLite：给一个只有 prepare().all() 的假库，钉住 SQL 形状、
 * 首行优先、空值忽略，以及“只给 L2 折叠轮挂 turnHdl”。
 *
 * @module test-turn-hdl
 */

import { check, report } from './test-kit.mjs'
import { DEFAULT_TURN_DB, readTurnHdls, readTurnHdlsFromDb, turnDbPath, withTurnHdl } from '../src/host/turn-hdl.js'
import { firstSentence, foldOutline } from '../src/host/outline.js'

console.log('用例 1：按 turn 读 turn_hdl，首行优先、空值忽略')
{
	let sql = ''
	const db = {
		prepare(statement) {
			sql = statement
			return {
				all(sessionId) {
					check(sessionId === 'S', '应把 session id 作为参数传下去，实际 ' + sessionId)
					return [
						{ turn: 1, hdl: '交付修复' },
						{ turn: 1, hdl: '重复值' },
						{ turn: 2, hdl: '   ' },
						{ turn: 3, hdl: null },
						{ turn: 4, hdl: '补测试' },
					]
				},
			}
		},
	}
	const map = readTurnHdlsFromDb(db, 'S')
	check(map.get(1) === '交付修复', '第 1 轮该取首行 turn_hdl，实际 ' + map.get(1))
	check(map.has(2) === false, '空白 turn_hdl 应忽略')
	check(map.has(3) === false, 'null turn_hdl 应忽略')
	check(map.get(4) === '补测试', '第 4 轮该读到自己的 turn_hdl')
	check(sql.includes("Elm = 'affair'") && sql.includes('json_valid'), 'SQL 该限制 affair 行并做 JSON 校验')
}

console.log('用例 2：查询失败时 fail-open')
{
	const db = { prepare() { return { all() { throw new Error('db locked') } } } }
	check(readTurnHdlsFromDb(db, 'S').size === 0, '查询失败应返回空 Map，不抛错')
	check(readTurnHdls('', {}).size === 0, '空 session id 直接空 Map')
}

console.log('用例 3：只要生成了 turn_hdl 就挂，不限 L2')
{
	const turns = [
		{ turn: 1, prompt: '普通提问', folded: undefined },
		{ turn: 2, prompt: '原始提问 2', folded: { level: 'l2' } },
		{ turn: 3, prompt: '原始提问 3', folded: { level: 'l1' } },
		{ turn: 4, prompt: '原始提问 4', folded: { level: 'l2' } },
	]
	const hdls = new Map([[1, '普通轮也有的 hdl'], [2, '第二轮要旨'], [3, 'L1 轮要旨'], [4, '  ']])
	const out = withTurnHdl(turns, hdls)
	check(out[0].turnHdl === '普通轮也有的 hdl', '普通轮生成了 hdl 也要挂')
	check(out[1].turnHdl === '第二轮要旨', 'L2 轮该挂自己的 turnHdl')
	check(out[2].turnHdl === 'L1 轮要旨', 'L1 轮生成了 hdl 也要挂')
	check(out[3].turnHdl === undefined, '空白 turn_hdl 不挂')
	check(turns[1].turnHdl === undefined, '不要修改输入对象')
}

console.log('用例 4：默认摘要取用户提问首句')
{
	check(firstSentence('第一句。第二句') === '第一句', '句号之后要截掉')
	check(firstSentence('问号？后面') === '问号', '问号之后要截掉')
	check(firstSentence('  a\n  b  ') === 'a b', '空白要压成一行')
	check(firstSentence('没有标点'.repeat(20)).length === 64, '没有标点时按 64 字截断')
	const outline = foldOutline([
		{ seq: 1, type: 'turn/start', time: 1, data: { turn: 1 } },
		{ seq: 2, type: 'user/message', data: { content: [{ type: 'text', text: '首句。后面的内容不要' }], source: { kind: 'user' } } },
		{ seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
	])
	check(outline.turns[0].prompt === '首句', 'outline 的 prompt 预览该用首句')
	check(outline.turns[0].promptFull === '首句。后面的内容不要', 'promptFull 必须保留全文')
}

console.log('用例 5：没配置 CA_TURN_DB 时不猜作者本机路径')
{
	const savedCa = process.env.CA_TURN_DB
	const savedDsh = process.env.DSH_CA_TURN_DB
	delete process.env.CA_TURN_DB
	delete process.env.DSH_CA_TURN_DB
	try {
		check(DEFAULT_TURN_DB === '', '默认路径必须是空，不能内置作者本机路径')
		check(turnDbPath() === '', '两个环境变量都没设时 turnDbPath 该为空')
		check(readTurnHdls('S-no-db').size === 0, '没配置库路径时直接返回空 Map，不碰 SQLite')
		process.env.CA_TURN_DB = '/tmp/ca_topics.test.db'
		check(turnDbPath() === '/tmp/ca_topics.test.db', 'CA_TURN_DB 该生效')
		delete process.env.CA_TURN_DB
		process.env.DSH_CA_TURN_DB = '/tmp/dsh_ca_topics.test.db'
		check(turnDbPath() === '/tmp/dsh_ca_topics.test.db', 'DSH_CA_TURN_DB 该作为回退生效')
	} finally {
		if (savedCa === undefined) delete process.env.CA_TURN_DB
		else process.env.CA_TURN_DB = savedCa
		if (savedDsh === undefined) delete process.env.DSH_CA_TURN_DB
		else process.env.DSH_CA_TURN_DB = savedDsh
	}
}

report()
