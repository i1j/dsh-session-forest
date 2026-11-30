/**
 * 轮摘要显示源的选择：默认用户提问首句，其次是 CA 的 turn_hdl，或者别的插件注册的 id。
 *
 * 这里只做**纯选择**，不读盘、不碰 react；host 把可选的摘要挂在 `entry.summaries[id]`，
 * CA 的轮要旨仍在 `entry.turnHdl`。两条内置来源：
 *   · prompt —— 用户提问的首句（host 的 outline.js 已截好），默认；
 *   · hdl    —— CA-slim 的 turn_hdl；没有就退回 prompt。
 * 其它 id 先查 `entry.summaries[id]`，查不到也退回 prompt。
 */

/** 默认来源：用户提问首句。 */
export const SUMMARY_SOURCE_DEFAULT = 'prompt'

/** 内置来源：CA-slim 的轮要旨。 */
export const SUMMARY_SOURCE_HDL = 'hdl'

/**
 * 取这一轮要显示的摘要文字。
 * @param entry - 轮次大纲
 * @param source - 设置里的 summarySource；空值按默认
 * @returns 单行摘要；没有提问时返回空串
 */
export function turnSummaryOf(entry, source) {
	const item = entry === undefined || entry === null ? {} : entry
	const id = typeof source === 'string' && source.trim() !== '' ? source.trim() : SUMMARY_SOURCE_DEFAULT
	const custom = item.summaries && typeof item.summaries === 'object' ? item.summaries[id] : undefined
	if (typeof custom === 'string' && custom.trim() !== '') return custom.trim()
	if (id === SUMMARY_SOURCE_HDL) {
		const hdl = typeof item.turnHdl === 'string' ? item.turnHdl.trim() : ''
		if (hdl !== '') return hdl
	}
	return typeof item.prompt === 'string' ? item.prompt : ''
}
