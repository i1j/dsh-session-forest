/**
 * 局部细节卡的数据切片：从已折好的大纲里取焦点前后几轮。
 *
 * 单独一层纯函数，路由只负责鉴权、找 snapshot、调 outlineOf。
 * 这样 /detail 的字段规则能被离线用例钉住，不用起 HTTP。
 *
 * @module detail
 */

/**
 * 取焦点轮前后 radius 轮的摘要 / 提问 / 回答预览。
 * @param outline - foldOutline 的结果
 * @param turn - 焦点轮次
 * @param radius - 前后各取几轮；非法值按 2 处理，夹到 0..10
 * @returns {session?, title, turns}
 */
export function detailOf(outline, turn, radius) {
	const focus = Number.isInteger(turn) ? turn : 0
	const span = Number.isFinite(radius) ? Math.max(0, Math.min(10, Math.trunc(radius))) : 2
	const turns = ((outline && outline.turns) || [])
		.filter((entry) => entry.turn >= focus - span && entry.turn <= focus + span)
		.map((entry) => ({
			turn: entry.turn,
			seq: entry.seq,
			prompt: entry.promptFull || entry.prompt || '',
			answer: entry.answer || '',
			summary: entry.summary || '',
			...(typeof entry.turnHdl === 'string' && entry.turnHdl !== '' ? { turnHdl: entry.turnHdl } : {}),
			...(entry.summaries === undefined ? {} : { summaries: entry.summaries }),
			...(entry.folded === undefined ? {} : { folded: entry.folded }),
			...(entry.compacted === undefined ? {} : { compacted: entry.compacted }),
			...(entry.l1Folds === undefined ? {} : { l1Folds: entry.l1Folds }),
			...(entry.rewound === true ? { rewound: true } : {}),
		}))
	return { title: outline && outline.title, turns }
}
