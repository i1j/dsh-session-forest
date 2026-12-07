/**
 * 没有父边的分支，按"继承前缀"把父找回来。
 *
 * 【为什么需要】dsh 0.2.2 起普通 fork 不再往 header 写 `parentSession`（0.2.1 线还写，
 * 见 DESIGN.md「宿主 0.2.2：普通 fork 是独立 Session」）。于是每条 fork 在 `/outlines`
 * 里都是一条无父会话，浏览器半只能把它画成一棵新树的树根 —— 用户看到的就是"分支变成了新树"。
 *
 * 【凭什么能找回来】fork 的 seed 是**把父日志的前 N 条原样抄过来**的（`buildForkSeed`：
 * 事件对象直接进 seed，`time` 都不改，只有 seq 重排成 0..N-1），紧随其后才是
 * `session/end-seed{inherited:true}` 和它自己的事件。所以拿子分支的继承段去比同一批会话的
 * 前 N 条：整段逐条对上的那条就是父。
 *
 * 【只比 (type, time)】正文、消息 id 可能在格式迁移里被重写，而 `time` 是从父那一条复制来的；
 * 类型一起去比，免得"同一毫秒两条不同类型"凑出假匹配。
 *
 * 【匹配到多条怎么办】两种张冠李戴的场面会同时命中：
 *   · 兄弟分支：两条 fork 从同一轮的同一个切点岔出去，继承段逐字节相同；
 *     真正"拥有"这段的是那条**没有在切点被截断**的会话（它的 seedLength 不等于这个长度）。
 *   · 祖孙同一切点：爷爷和父在同一个切点分家，子又从那个切点岔出去 —— 画出来的挂点相同。
 * 先挑"自己长过切点"的，再按创建时间取最早（祖辈先出生，父在中间，兄弟在后）。
 *
 * ⚠️ 父日志被清理、截断或者跨机迁移后这里认不出来，只维持"无父"：浏览器半照旧画成新树根，
 *    比接错一条父边好。
 * ⚠️ 这里全部是纯函数，不读盘：指纹由 `foldOutline` 顺手算好（`outline.stamps`）。
 *
 * @module parent-infer
 */

/**
 * 一条分支的继承段指纹。
 * @param outline - `foldOutline` 的结果
 * @returns `{length, times, types}`；不是 fork、日志里还没有 end-seed、或者 seq 不连续时 undefined
 */
export function inheritedPrefixOf(outline) {
	if (outline === undefined || outline === null) return undefined
	const length = outline.seedLength
	const stamps = outline.stamps
	if (!Number.isInteger(length) || length <= 0 || stamps === undefined) return undefined
	if (stamps.times.length < length || stamps.types.length < length) return undefined
	return { length, times: stamps.times.slice(0, length), types: stamps.types.slice(0, length) }
}

/**
 * 这个候选会话的前 length 条，是不是逐条等于那段继承前缀。
 * @param stamps - 候选的整份 `(times, types)` 列
 * @param prefix - 继承段指纹
 * @returns 逐条相同就 true
 */
export function ownsPrefix(stamps, prefix) {
	if (stamps === undefined || stamps === null) return false
	const times = stamps.times
	const types = stamps.types
	if (!Array.isArray(times) || !Array.isArray(types)) return false
	if (times.length < prefix.length || types.length < prefix.length) return false
	for (let i = 0; i < prefix.length; i += 1) {
		if (times[i] !== prefix.times[i]) return false
		if (types[i] !== prefix.types[i]) return false
	}
	return true
}

/**
 * 给一条无父分支找父。
 *
 * 候选里排除自己和比自己晚出生的（父一定先出生）；同分时按 id 定序，
 * 保证同一份日志每次算出来的结果一样（前端拿它当节点 key 的一部分）。
 * @param child - `{id, createdAt}`
 * @param prefix - `inheritedPrefixOf` 的结果
 * @param candidates - 同批会话：`[{id, createdAt, seedLength, stamps}]`
 * @returns 父会话 id；认不出来时 undefined
 */
export function pickParent(child, prefix, candidates) {
	if (prefix === undefined || child === undefined || !Array.isArray(candidates)) return undefined
	const matched = []
	for (const one of candidates) {
		if (one === null || one === undefined || one.id === child.id) continue
		if (typeof one.createdAt === 'number' && typeof child.createdAt === 'number' && one.createdAt > child.createdAt) continue
		if (!ownsPrefix(one.stamps, prefix)) continue
		matched.push(one)
	}
	if (matched.length === 0) return undefined
	// seedLength 正好等于继承长度 = 这条候选自己也是在同一个切点上被截断的分支（兄弟）。
	// 有"自己长过切点"的候选时，兄弟全部让位。
	const owners = matched.filter((one) => !(Number.isInteger(one.seedLength) && one.seedLength === prefix.length))
	const pool = owners.length > 0 ? owners : matched
	pool.sort((left, right) => (left.createdAt || 0) - (right.createdAt || 0) || String(left.id).localeCompare(String(right.id)))
	return pool[0].id
}

/**
 * 一批会话里，把所有"本该死有父、但 header 里没有"的分支认回父。
 *
 * 只认 `isSeeded === true` 且还没有 `parentId` 的；已经有父的（0.2.1 线写的日志、
 * 子代理 fork）一律不动。
 * @param sessions - 已经带 `id / createdAt / parentId / isSeeded` 的会话
 * @param outlines - `id → foldOutline 结果`
 * @returns 认回来的 `[{id, parentId}]`，按输入顺序
 */
export function inferParents(sessions, outlines) {
	const out = []
	if (!Array.isArray(sessions)) return out
	const candidates = sessions.map((one) => {
		const outline = outlines === undefined ? undefined : outlines.get(one.id)
		return {
			id: one.id,
			createdAt: one.createdAt,
			seedLength: outline === undefined || outline === null ? undefined : outline.seedLength,
			stamps: outline === undefined || outline === null ? undefined : outline.stamps,
		}
	})
	for (const one of sessions) {
		if (one.isSeeded !== true) continue
		if (one.parentId !== undefined && one.parentId !== null && one.parentId !== '') continue
		const prefix = inheritedPrefixOf(outlines === undefined ? undefined : outlines.get(one.id))
		if (prefix === undefined) continue
		const parentId = pickParent({ id: one.id, createdAt: one.createdAt }, prefix, candidates)
		if (parentId !== undefined) out.push({ id: one.id, parentId })
	}
	return out
}
