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
export const ROOT_VERBS = [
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
export const NOUN_SKIP_WORDS = ['了', '一下', '吧', '呢', '啊', '然后', '再', '就', '都', '也', '又', '里', '上', '下']

/**
 * 汉语里的"胶水字"：它们本身不构成名词，只表示对象 / 方向 / 处置。
 *
 * T15 卡里给的例子「把宿主围栏迁到 0.3.0」→ `迁|宿主` 逼出来的：动词后面只有
 * 「到 0.3.0」（没有实词），真正的名词在动词前面，而它前面还挂着一个「把」。
 */
export const GLUE_WORDS = ['把', '到', '在', '给', '让', '使', '对', '向', '从', '于', '用', '为', '与', '和', '并', '及', '或', '将', '被', '由', '往', '朝']

/**
 * 客套前缀：用户打字时的开场白，不是内容。
 *
 * 只在**标题开头**剥（「帮我看看…」→「看看…」）；出现在句子中间的「帮我」不算前缀，
 * 那里按普通字处理。按卡里的说法，这几个和 `NOUN_SKIP_WORDS` 是一族。
 */
export const COURTESY_PREFIXES = ['麻烦你', '请你', '帮我', '帮忙', '麻烦', '我想', '我要', '请']

/** 默认一个标签最多几个字。设置里的 `autoRootIconChars` 只能是 1 / 2 / 4。 */
export const ROOT_LABEL_CHARS = 4

/** 四字模式下一行几个字。 */
export const LABEL_LINE_CHARS = 2

/** 两行标签的分隔符（和 `char2:` 形状值里的一致）。 */
export const LABEL_BREAK = '|'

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
export function graphemesOf(text) {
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
export function rootLabelOf(title, opts) {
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
