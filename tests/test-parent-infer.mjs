/**
 * 认父：把"没有 parentSession 的 fork"按继承前缀接回原来的树。
 *
 * 【为什么要测】dsh 0.2.2 起普通 fork 不写 `parentSession`，插件只能自己认爹。
 * 认错了就是把两条不相干的对话画成一棵树，比现在（多一棵树）更难看 —— 所以这里
 * 把每种"会认错"的场面都钉一遍：兄弟分支、祖孙同一切点、日志被截断、seq 错位。
 *
 * 阅读顺序：
 *   第1步  指纹：继承段长度怎么来，resume 的 end-seed 为什么不算
 *   第2步  比对：逐条 (type, time) 相等才算"拥有这段"
 *   第3步  选父：兄弟让位给真正拥有这段的那条；都不满足时按创建时间兜底
 *   第4步  端到端：真的跑一遍 collect()，看 /outlines 里的 parentId 有没有接上
 *
 * 跑法：node tests/test-parent-infer.mjs
 *
 * @module test-parent-infer
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, report, tick } from './test-kit.mjs'
import { adoptBranch, cancelPendingGrafts } from '../src/host/adopt.js'
import { collect } from '../src/host/collect.js'
import { lineage } from '../src/host/lineage.js'
import { sidecarPath } from '../src/host/paths.js'
import { foldOutline } from '../src/host/outline.js'
import { inheritedPrefixOf, inferParents, ownsPrefix, pickParent } from '../src/host/parent-infer.js'

/**
 * 造一条事件。
 * @param seq - 序号（连续，等于下标）
 * @param type - 事件类型
 * @param time - 时间戳
 * @param data - 数据
 * @returns 事件对象
 */
const ev = (seq, type, time, data) => ({ seq, type, time, data: data === undefined ? {} : data })

/**
 * 一条会话自己的前 7 条（创建到第一轮答完）。fork 会把它们原样抄进子分支。
 * @param t0 - 起始时间戳
 * @returns 事件数组
 */
function base(t0) {
	return [
		ev(0, 'permission/preset', t0, { preset: 'auto' }),
		ev(1, 'sandbox/mode', t0 + 1, { mode: 'danger-full-access' }),
		ev(2, 'approval/policy', t0 + 2, { policy: 'ask' }),
		ev(3, 'turn/start', t0 + 3, { turn: 1 }),
		ev(4, 'user/message', t0 + 4, { source: { kind: 'user' }, content: [{ type: 'text', text: '问一句' }] }),
		ev(5, 'assistant/message', t0 + 5, { content: [{ type: 'text', text: '答一句' }] }),
		ev(6, 'turn/end', t0 + 6, { turn: 1, reason: { kind: 'completed' } }),
	]
}

/**
 * 一轮"自己的对话"。
 * @param seq - 本轮 turn/start 的 seq
 * @param time - 起始时间戳
 * @param turn - 轮号
 * @returns 事件数组
 */
function turn(seq, time, turn) {
	return [
		ev(seq, 'turn/start', time, { turn }),
		ev(seq + 1, 'user/message', time + 1, { source: { kind: 'user' }, content: [{ type: 'text', text: `第${turn}问` }] }),
		ev(seq + 2, 'assistant/message', time + 2, { content: [{ type: 'text', text: `第${turn}答` }] }),
		ev(seq + 3, 'turn/end', time + 3, { turn, reason: { kind: 'completed' } }),
	]
}

/**
 * 把一段日志变成 fork：继承段 + `session/end-seed{inherited}` + 自己的事件。
 * @param inherited - 继承来的事件
 * @param own - 自己后面跑出来的事件（seq 要接着继承段往下数）
 * @param time - end-seed 的时间戳
 * @returns 事件数组
 */
function fork(inherited, own, time) {
	const cut = inherited.length
	return [...inherited, ev(cut, 'session/end-seed', time, { inherited: true }), ...own]
}

console.log('用例 1：继承段长度 = end-seed 那条的 seq；resume 的 end-seed 不算')
{
	const seeded = foldOutline(fork(base(100), turn(8, 200, 2), 107))
	check(seeded.seedLength === 7, `end-seed 在 seq 7，继承段该是 7 条，实际 ${seeded.seedLength}`)
	const prefix = inheritedPrefixOf(seeded)
	check(prefix !== undefined && prefix.length === 7, 'fork 该算得出继承段指纹')
	check(prefix !== undefined && prefix.times[0] === 100 && prefix.times[6] === 106, '继承段的时间戳要取前 7 条')

	const plain = foldOutline(base(100))
	check(plain.seedLength === undefined, '不是 fork 的会话没有继承段')
	check(inheritedPrefixOf(plain) === undefined, '没有继承段就不给指纹')

	const resumed = foldOutline([...base(100), ev(7, 'session/end-seed', 107, {})])
	check(resumed.seedLength === undefined, 'resume 留下的 end-seed（data 为空）不算 fork 切点')

	const broken = foldOutline([ev(0, 'permission/preset', 100), ev(2, 'turn/start', 101, { turn: 1 }), ev(3, 'turn/end', 102, { turn: 1, reason: { kind: 'completed' } })])
	check(broken.stamps === undefined, 'seq 不连续时 stamp 列直接作废，别拿错位的列去比')
}

console.log('用例 2：逐条 (type, time) 相等才算拥有这段')
{
	const parent = foldOutline(base(100))
	const prefix = inheritedPrefixOf(foldOutline(fork(base(100), turn(8, 200, 2), 107)))
	check(ownsPrefix(parent.stamps, prefix) === true, '父的前 7 条和继承段一模一样')

	const shifted = foldOutline(base(101))
	check(ownsPrefix(shifted.stamps, prefix) === false, '时间戳对不上就不是父')

	const retyped = foldOutline(base(100).map((event, i) => (i === 3 ? Object.assign({}, event, { type: 'step/start' }) : event)))
	check(ownsPrefix(retyped.stamps, prefix) === false, '同一毫秒但类型不同，不算')

	const short = foldOutline(base(100).slice(0, 5))
	check(ownsPrefix(short.stamps, prefix) === false, '候选比继承段短，不可能是父')
	check(ownsPrefix(undefined, prefix) === false, '没有 stamp 列（seq 错位的会话）直接不认')
}

console.log('用例 3：兄弟分支不抢父位，真正的父是"长过切点"的那条')
{
	const prefix = inheritedPrefixOf(foldOutline(fork(base(100), turn(8, 200, 2), 107)))
	const parent = { id: 'P', createdAt: 1, seedLength: undefined, stamps: foldOutline(base(100)).stamps }
	// 兄弟：和子分支从同一轮的同一个切点岔出去，继承段逐字节相同
	const sibling = { id: 'S', createdAt: 2, seedLength: 7, stamps: foldOutline(fork(base(100), turn(8, 300, 2), 107)).stamps }
	const child = { id: 'C', createdAt: 3 }
	check(pickParent(child, prefix, [sibling, parent]) === 'P', '有真正的父时不能认兄弟当爹')
	check(pickParent(child, prefix, [sibling]) === 'S', '只剩兄弟时也得接上（兜底，不然就是一棵孤立的新树）')

	// 祖孙同一切点：爷爷和父在同一个切点分家，子又从那个切点岔出去 —— 认最早的
	const grand = { id: 'G', createdAt: 1, seedLength: undefined, stamps: foldOutline(base(100)).stamps }
	const parentAtSameCut = { id: 'F', createdAt: 2, seedLength: 7, stamps: foldOutline(fork(base(100), turn(8, 250, 2), 107)).stamps }
	check(pickParent(child, prefix, [parentAtSameCut, grand]) === 'G', '同一切点时取最早创建的那条（挂点相同）')
}

console.log('用例 4：父一定是先出生的；认不出来就返回 undefined')
{
	const prefix = inheritedPrefixOf(foldOutline(fork(base(100), turn(8, 200, 2), 107)))
	const later = { id: 'L', createdAt: 9, seedLength: undefined, stamps: foldOutline(base(100)).stamps }
	check(pickParent({ id: 'C', createdAt: 3 }, prefix, [later]) === undefined, '比自己晚出生的候选不算父')

	const stranger = { id: 'X', createdAt: 1, seedLength: undefined, stamps: foldOutline(base(900)).stamps }
	check(pickParent({ id: 'C', createdAt: 3 }, prefix, [stranger]) === undefined, '整段对不上就没父（父日志被清掉的情况）')
	check(pickParent({ id: 'C', createdAt: 3 }, prefix, [{ id: 'C', createdAt: 3, seedLength: 7, stamps: stranger.stamps }]) === undefined, '候选里的自己不算')
	check(pickParent({ id: 'C', createdAt: 3 }, undefined, [stranger]) === undefined, '没有指纹就什么都不做')
}

console.log('用例 5：链式 fork —— 子认最近的父，不认爷爷')
{
	// P0 自己跑了两轮；P1 从 P0 的第 2 轮切点岔出去，自己又跑了一轮；C 从 P1 的自有轮切出去。
	const p0 = base(100).concat(turn(7, 200, 2))
	const p1 = fork(base(100).concat(turn(7, 200, 2)), turn(12, 300, 3), 211)
	const c = fork(p1, turn(17, 400, 4), 311)
	const outlines = new Map([
		['P0', foldOutline(p0)],
		['P1', foldOutline(p1)],
		['C', foldOutline(c)],
	])
	const sessions = [
		{ id: 'P0', createdAt: 1, isSeeded: false },
		{ id: 'P1', createdAt: 2, isSeeded: true },
		{ id: 'C', createdAt: 3, isSeeded: true },
	]
	const found = inferParents(sessions, outlines)
	check(found.find((one) => one.id === 'P1')?.parentId === 'P0', 'P1 该认回 P0')
	check(found.find((one) => one.id === 'C')?.parentId === 'P1', 'C 该认最近的 P1，不能认 P0')
}

console.log('用例 6：端到端 —— collect() 把无父 fork 接到父上，已有父的不动')
{
	const home = mkdtempSync(join(tmpdir(), 'forest-infer-'))
	process.env.DSH_HOME = home
	const logs = {
		P: base(1000),
		C: fork(base(1000), turn(8, 2000, 2), 1007),
		D: fork(base(5000), turn(8, 6000, 2), 5007),
		E: base(9000).concat(turn(7, 9500, 2)),
		F: base(7000),
	}
	const snapshots = [
		{ header: { id: 'P', cwd: '/x', createdAt: 1, isSeeded: false }, revision: 'r1' },
		{ header: { id: 'C', cwd: '/x', createdAt: 2, isSeeded: true }, revision: 'r2' },
		{ header: { id: 'D', cwd: '/x', createdAt: 3, isSeeded: true }, revision: 'r3' },
		// 宿主自己写了父的那种（0.2.1 线 / 子代理），不许被改
		{ header: { id: 'E', cwd: '/x', createdAt: 4, isSeeded: true, parentSession: 'P' }, revision: 'r4' },
		// 日志里还没有 end-seed（分支刚建出来）—— 半步不让
		{ header: { id: 'F', cwd: '/x', createdAt: 5, isSeeded: true }, revision: 'r5' },
	]
	const ctx = {
		logger: { warn() {}, info() {} },
		agents: { get: () => undefined },
		sessionPersistence: {
			async list() {
				return snapshots
			},
			async open(id) {
				if (logs[id] === undefined) throw new Error(`unexpected open ${id}`)
				return { async read() { return { events: logs[id] } }, async close() {} }
			},
		},
	}
	const body = await collect(ctx, '/x')
	const byId = new Map(body.sessions.map((one) => [one.id, one]))
	check(byId.get('C')?.parentId === 'P', 'C 该被接回 P')
	check(byId.get('C')?.parentInferred === true, '认出来的父要打标，方便诊断')
	check(byId.get('D')?.parentId === undefined, 'D 的来源日志不在这批里，认不出来就保持无父')
	check(byId.get('E')?.parentId === 'P' && byId.get('E')?.parentInferred === undefined, '宿主自己写的父不许改、也不许打推断标')
	check(byId.get('F')?.parentId === undefined, '日志里还没有 end-seed 的分支不认父（等它写完再来）')
	check(body.sessions.map((one) => one.id).join(',') === 'P,C,D,E,F', '顺序仍按 createdAt')
	rmSync(home, { recursive: true, force: true })
}

console.log('用例 7：认父不额外读盘 —— collect() 第二遍命中大纲缓存也能接上')
{
	const home = mkdtempSync(join(tmpdir(), 'forest-infer2-'))
	process.env.DSH_HOME = home
	const logs = {
		P: base(1000),
		C: fork(base(1000), turn(8, 2000, 2), 1007),
	}
	const snapshots = [
		{ header: { id: 'P', cwd: '/y', createdAt: 1, isSeeded: false }, revision: 'r1' },
		{ header: { id: 'C', cwd: '/y', createdAt: 2, isSeeded: true }, revision: 'r2' },
	]
	let opens = 0
	const ctx = {
		logger: { warn() {}, info() {} },
		agents: { get: () => undefined },
		sessionPersistence: {
			async list() {
				return snapshots
			},
			async open(id) {
				opens += 1
				return { async read() { return { events: logs[id] } }, async close() {} }
			},
		},
	}
	await collect(ctx, '/y')
	const first = opens
	const second = await collect(ctx, '/y')
	check(opens === first, `revision 没变时不该重读日志，实际 open 次数 ${first} → ${opens}`)
	check(second.sessions.find((one) => one.id === 'C')?.parentId === 'P', '第二遍（吃缓存）也要接上父')
	rmSync(home, { recursive: true, force: true })
}

console.log('用例 8：认父之后再补接外部引擎上下文（宿主 0.2.2 的无父 fork）')
{
	const home = mkdtempSync(join(tmpdir(), 'forest-adopt-'))
	process.env.DSH_HOME = home
	const parentId = 'session-parent-claude'
	const childId = 'session-child-claude'
	mkdirSync(join(home, 'plugins', 'dsh-claude', 'sessions'), { recursive: true })
	// 父分支是 dsh-claude 托管的会话：真正的对话在它这份旁车里，日志里只有指针。
	writeFileSync(sidecarPath(parentId), JSON.stringify({
		schemaVersion: 1,
		revision: 0,
		activities: [{ turn: 1, text: '上一轮的回答' }],
		binding: { uuid: 'uuid-parent' },
		rewind: { ranges: [], anchors: [{ turn: 1, uuid: 'anchor-1' }], snapshots: [{ turn: 1, uuid: 'snap-1' }], pending: {} },
	}))
	const ctx = { logger: { info() {}, warn() {} }, agents: { get: () => ({ status: 'idle' }) } }

	/**
	 * 造一个"刚被 fork 出来"的假 agent：继承段 + end-seed，自己还没有任何事件。
	 * @param id - 会话 id
	 * @returns 假 agent
	 */
	const agentOf = (id) => ({
		session: {
			id,
			inheritedEventCount: 7,
			header: { isSeeded: true }, // 宿主 0.2.2：没有 parentSession
			snapshotEvents: () => fork(base(100), [], 107),
		},
		inbox: { remove: () => false },
	})

	// ① 一直认不出父：排到上限就收手，不写盘、不留定时器
	adoptBranch(ctx, agentOf('session-child-noparent'), { intervalMs: 5, parentWaitTries: 2 })
	await tick(40)
	check(existsSync(sidecarPath('session-child-noparent')) === false, '认不出父时不能瞎写旁车（宁可不接，也别接错）')
	check(cancelPendingGrafts() === 0, '放弃之后不该留着定时器')

	// ② 认父成功：collect() 写下 lineage 之后，下一拍把上下文接上
	adoptBranch(ctx, agentOf(childId), { intervalMs: 5, parentWaitTries: 50 })
	check(existsSync(sidecarPath(childId)) === false, '父边还没认出来时不该写子分支的旁车')
	lineage.set(childId, parentId) // collect() 认父时做的就是这一句
	await tick(60)
	const written = existsSync(sidecarPath(childId))
	check(written === true, '认父之后要补接上下文（否则 claude 类分支开局失忆）')
	if (written) {
		const document = JSON.parse(readFileSync(sidecarPath(childId), 'utf8'))
		check(document.binding && document.binding.uuid === 'uuid-parent', 'binding 要照抄父分支，resume 才接得上')
		check(document.rewind.pending.resumeAt === 'anchor-1', 'resume 锚点要指向父分支那一条')
		check(document.activities.length === 1 && document.activities[0].turn === 1, '前几轮正文要带过来，否则界面全是空回答')
	}
	check(cancelPendingGrafts() === 0, '接上之后定时器该自己收掉')
	rmSync(home, { recursive: true, force: true })
}

report()
