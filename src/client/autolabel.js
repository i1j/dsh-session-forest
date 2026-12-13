/**
 * 根节点自动图标：清洗 → 取「一个动词 + 一个名词」→ 整批按显示顺序去重。
 *
 * 【为什么单独一份】这段规则和画界面无关，只跟"标题里哪四个字值得当图标"有关；
 * 而它最容易被改坏的地方恰恰是**看不见**的：三棵同名前缀的树撞成一个标签时，
 * 界面上只是两个根节点长得一样，没人会报错。所以规则全在这里，测试
 * `tests/test-root-label.mjs` 一条一条钉着。
 *
 * 【规则是 T15 卡里定死的，别自由发挥】
 *   1. 清洗：去 markdown 标记 / 代码块 / URL / 路径 / @提及 / 括号补充 / 标点 / 行首编号；
 *   2. 动词：`ROOT_VERBS` 小词表，最长匹配优先，命中位置越前越好；
 *   3. 名词：动词之后第一段实词（跳 `NOUN_SKIP_WORDS` 里的虚词与标点），取前 2 个 grapheme；
 *      动词**后面**没有实词时（「迁到 0.3.0」这种），退到动词前面那段实词的开头 2 字；
 *   4. 四字 = 动词一行 + 名词一行（`char2:` 的 `动词|名词`）；不足四字按降级链走；
 *   5. **不做词频打分**：宿主机没有分词器，2-gram 打分在中文上会切出「话森」这种半个词，
 *      宁可"动词表 + 第一个实词"这种可预测的规则。
 *
 * 【去重】范围是同一屏森林里的树根，按显示顺序先到先得；冲突依次尝试
 * `换名词窗口（右移 1 字，最多 3 次）→ 换动词（下一个命中的词）→ 降成两字（动词那行）→ 降成单字`。
 * **不许加数字后缀**（和分支标识 `N` 撞意思）。手填的图标若是 1–4 个字的文字，也由调用方
 * 放进 `taken` 占位（看起来一样就是一样糟）；全局 `char:` / `img:` 不参与抢占。
 * 全都占满时宁可**不给标签**（空串 → 退回全局根节点形状），也不硬塞一个重名的。
 *
 * @module autolabel
 */

/**
 * 动词表（T15 卡原文）。匹配时**最长优先**，位置越前越好。
 *
 * 故意收窄到"改代码 / 改东西"这一族：它是这个插件用户真正会写的东西。
 * 表里没有的词就当名词的一部分 —— 宁可给出一个可预测的偏题标签，也不要靠 2-gram 乱切。
 */
export const ROOT_VERBS = [
	'修复', '适配', '迁移', '升级', '合并', '拆分', '重构', '优化', '追加', '新增',
	'删除', '移除', '回退', '排查', '验证', '测试', '清理', '对齐', '导出', '导入',
	'安装', '调整', '修改', '整理', '补齐', '实现', '支持', '复现', '定位', '记录',
	'归档', '打开', '关闭', '搜索', '显示', '记住', '恢复', '改成', '换成',
	// 「迁」单独列出来：卡里的例子「把宿主围栏迁到 0.3.0」只有「迁」，表里只有「迁移」就认不出
	'迁',
	'改', '加', '删', '写', '读', '装', '换', '补', '查', '修', '拆', '合',
]

/**
 * 取名词时要跳过的虚词与语气词（T15 卡原文）。
 *
 * 只在**找名词**这一步用：动词之后、名词之前的那串虚词要跳过（「修复**了**会话森林」），
 * 动词表本身的匹配不受它影响。
 */
export const NOUN_SKIP_WORDS = ['了', '的', '一下', '吧', '呢', '啊', '然后', '再', '就', '都', '也', '又', '里', '上', '下']

/**
 * 汉语里的"胶水字"：它们本身不构成名词，只表示对象 / 方向 / 处置。
 *
 * T15 卡里给的例子「把宿主围栏迁到 0.3.0」→ `迁|宿主` 逼出来的：动词后面只有
 * 「到 0.3.0」（没有实词），真正的名词在动词前面，而它前面还挂着一个「把」。
 * 所以这两处都要能剥掉胶水字 —— 这张表就是为此存在，不是新的分词器。
 */
export const GLUE_WORDS = ['把', '到', '在', '给', '让', '使', '对', '向', '从', '于', '用', '为', '与', '和', '并', '及', '或', '将', '被', '由', '往', '朝']

/** 默认一个标签最多几个字。设置里的 `autoRootIconChars` 只能是 1 / 2 / 4。 */
export const ROOT_LABEL_CHARS = 4

/** 四字模式下一行几个字。 */
export const LABEL_LINE_CHARS = 2

/** 两行标签的分隔符（和 `char2:` 形状值里的一致）。 */
export const LABEL_BREAK = '|'

/** 一个标签最多试几个动词（去重时"换动词"的深度）。 */
const VERB_TRY_MAX = 3

/**
 * 把一段文字切成用户眼里的"一个字"。
 *
 * 用 `Intl.Segmenter` 而不是 `[...text]`：ZWJ 组合 emoji、带变体选择符的符号按码点切会剩半个。
 * 老环境没有 Segmenter 就退回码点（`firstGlyphOf` 同款兜底）。
 * @param text - 原文
 * @returns grapheme 数组；空串 / undefined 给空数组
 */
export function graphemesOf(text) {
	const raw = String(text === undefined || text === null ? '' : text)
	if (raw === '') return []
	try {
		if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
			const out = []
			for (const one of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(raw)) out.push(one.segment)
			return out
		}
	} catch {
		/* 老环境 / 被裁掉的 Intl：下面按码点兜底 */
	}
	return [...raw]
}

/**
 * 能当标签用的 grapheme：空白不算字。
 *
 * 「👨‍👩‍👧 一家人」这种标题里，emoji 和后面的字之间那个空格不是内容；算进去的话
 * 标签尾巴上会挂一个看不见的空格。
 * @param text - 原文
 * @returns 去掉空白后的 grapheme 数组
 */
export function usableOf(text) {
	return graphemesOf(text).filter((one) => one.trim() !== '')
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
export function cleanTitleOf(title) {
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
 * 一张词表从某个位置起最长能命中几个 grapheme。
 * @param parts - 已经切好的 grapheme 数组
 * @param at - 起点下标
 * @param table - 词表
 * @returns 命中长度；没命中为 0
 */
function wordAt(parts, at, table) {
	let best = 0
	for (const word of table) {
		const span = graphemesOf(word)
		if (span.length === 0 || span.length <= best || at + span.length > parts.length) continue
		if (parts.slice(at, at + span.length).join('') === word) best = span.length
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
 * 这个 grapheme 能不能当名词的第一个字：字母 / 汉字 / emoji 都算，数字和符号不算。
 * @param glyph - 一个 grapheme
 * @returns 能不能
 */
function nounLike(glyph) {
	return typeof glyph === 'string' && /[\p{L}\p{S}]/u.test(glyph)
}

/**
 * 跳过开头的虚词 / 胶水字 / 标点（这里已经只剩 grapheme）。
 * @param parts - grapheme 数组
 * @param at - 起点
 * @returns 跳完之后的下标
 */
function skipFiller(parts, at) {
	let cursor = at
	for (let guard = 0; guard < parts.length; guard += 1) {
		if (cursor >= parts.length) break
		const len = Math.max(wordAt(parts, cursor, NOUN_SKIP_WORDS), wordAt(parts, cursor, GLUE_WORDS))
		if (len === 0) break
		cursor += len
	}
	return cursor
}

/**
 * 动词之后第一段实词的前两个 grapheme。
 *
 * 紧跟其后的另一个动词（「修复迁移会话森林」）不是名词：跳过它再找。
 * @param parts - 清洗后的 grapheme 数组
 * @param hit - 动词命中
 * @returns `{glyphs, at}`；后面没有实词则 `undefined`
 */
function nounAfter(parts, hit) {
	let cursor = skipFiller(parts, hit.at + hit.len)
	for (let guard = 0; guard < VERB_TRY_MAX; guard += 1) {
		const len = wordAt(parts, cursor, ROOT_VERBS)
		if (len === 0) break
		cursor = skipFiller(parts, cursor + len)
	}
	const first = parts[cursor]
	if (!nounLike(first)) return undefined
	const glyphs = [first]
	const second = parts[cursor + 1]
	if (second !== undefined && nounLike(second)) glyphs.push(second)
	return { glyphs, at: cursor }
}

/**
 * 动词前面那段实词的开头两个 grapheme。
 *
 * 只在"动词后面没有实词"时才用（「把宿主围栏迁到 0.3.0」→ 宿主）。
 * @param parts - 清洗后的 grapheme 数组
 * @param hit - 动词命中
 * @returns `{glyphs, at}`；前面也没有则 `undefined`
 */
function nounBefore(parts, hit) {
	// 动词就在开头：它前面没有名词，别把动词自己当名词（「修复」→「修复|修复」就是这条）
	if (hit.at <= 0) return undefined
	// 先往回找到这段实词的起点：一路退，遇到虚词 / 胶水字就停
	let start = 0
	for (let at = 0; at < hit.at; at += 1) {
		const len = Math.max(wordAt(parts, at, NOUN_SKIP_WORDS), wordAt(parts, at, GLUE_WORDS))
		if (len > 0) start = at + len
	}
	start = skipFiller(parts, start)
	const first = parts[start]
	if (first === undefined || !nounLike(first)) return undefined
	const glyphs = [first]
	const second = parts[start + 1]
	if (second !== undefined && nounLike(second) && wordAt(parts, start + 1, GLUE_WORDS) === 0) glyphs.push(second)
	return { glyphs, at: start }
}

/**
 * 从 `from` 起连续几个 grapheme 的窗口（跳开头的虚词 / 胶水字）。
 * @param parts - 清洗后的 grapheme 数组
 * @param from - 起点
 * @param want - 要几个
 * @returns grapheme 数组（可能比 want 短）
 */
function windowOf(parts, from, want) {
	const start = skipFiller(parts, from)
	return parts.slice(start, start + want).filter((one) => nounLike(one) || /\p{N}/u.test(one))
}

/**
 * 一个标签所有能试的写法，按卡里的顺序排好。
 *
 * 四字：`动词|名词（名词窗口右移 0..2）→ 下一个动词的同一条链 → 动词后的 4 字窗口（2+2）
 *        → 动词单行 → 单字`；
 * 两字：`前两字 → 窗口右移 → 单字`；一字：每个字各试一次。
 * 同一串只留第一次出现的位置（去重、保序）。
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
	const pair = (left, right) => push(left + LABEL_BREAK + right)
	if (parts.length === 0) return out
	if (chars === 1) {
		for (const one of parts) push(one)
		return out
	}
	if (chars === 2) {
		if (parts.length >= 2) push(line(parts.slice(0, 2)))
		for (let at = 1; at + 2 <= parts.length; at += 1) push(line(parts.slice(at, at + 2)))
		push(parts[0])
		return out
	}
	const hits = verbHitsOf(parts)
	if (hits.length > 0) {
		// ① 动词 + 名词：名词窗口右移 0..2 个字（同位置先到先得，重名的靠右移让开）
		for (const hit of hits) {
			const found = nounAfter(parts, hit) || nounBefore(parts, hit)
			if (found === undefined) continue
			const head = graphemesOf(hit.verb)
			if (found.glyphs.length === 2) {
				pair(line(head), line(found.glyphs))
				for (let off = 1; off <= 2; off += 1) {
					const win = windowOf(parts, found.at + off, 2)
					if (win.length === 2) pair(line(head), line(win))
				}
			} else {
				pair(line(head), found.glyphs[0])
			}
		}
		// ② 名词缺 / 太短：动词后面的连续 4 字窗口（2+2）
		for (const hit of hits) {
			const win = windowOf(parts, hit.at + hit.len, 4)
			if (win.length === 4) pair(line(win.slice(0, 2)), line(win.slice(2)))
			else if (win.length === 3) pair(line(win.slice(0, 2)), win[2])
			else if (win.length >= 2) push(line(win.slice(0, 2)))
		}
		// ③ 降成两字（动词那行），再降成单字
		for (const hit of hits) push(hit.verb)
		for (const hit of hits) push(graphemesOf(hit.verb)[0])
	} else {
		// 动词缺：开头 4 字窗口（2+2）→ 3 字 2+1 → 2 字单行
		const win = windowOf(parts, 0, 4)
		if (win.length === 4) pair(line(win.slice(0, 2)), line(win.slice(2)))
		else if (win.length === 3) pair(line(win.slice(0, 2)), win[2])
		else if (win.length >= 2) push(line(win.slice(0, 2)))
	}
	// 降级链的最后两级：单行两字 → 单字（顺序不能反，否则「会话森林」的第二棵会只拿到「会」）
	if (parts.length >= 2) push(line(parts.slice(0, 2)))
	push(parts[0])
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
export function rootLabelOf(title, opts) {
	const opt = opts === undefined || opts === null ? {} : opts
	const chars = opt.chars === 1 || opt.chars === 2 ? opt.chars : ROOT_LABEL_CHARS
	const cleaned = cleanTitleOf(title)
	if (cleaned === '') return ''
	const taken = opt.taken instanceof Set ? opt.taken : new Set(Array.isArray(opt.taken) ? opt.taken : [])
	for (const candidate of candidatesOf(usableOf(cleaned), chars)) if (!taken.has(candidate)) return candidate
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
export function rootLabelsOf(keys, titleOf, opts) {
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
