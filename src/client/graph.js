/**
 * 把一棵会话森林摊成带 (column, depth) 坐标的节点图。
 *
 * 整个插件最核心的一步，也是唯一一处"图的形状"的定义。改之前先看 DESIGN.md §5，
 * 尤其是"右缘是焦点继承链、其余分支往左排"这一条。
 */
import { indexOf, keyOf, rootKeyOf, treeKeyOf, treeOf } from './tree.js'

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
export function buildGraph(sessions, currentId, cuts, adopted, tree, focusKey, foldOptions) {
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
export function forestTrees(sessions, groupOf) {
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
export function orderForestQuick(trees, membership, currentKey, max, slots) {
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
export function branchSpanOf(node) {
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
