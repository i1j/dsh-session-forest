/**
 * 读 ca-op-slim 的话题边界 sidecar。
 *
 * 为什么是 sidecar 而不是会话日志 / plugin record：
 *   · 宿主文档把 appendPluginRecord 留给 packages/experimental，外部插件不该调；
 *   · ca-op-slim 本地 node_modules 还钉着 0.1.7，没有这个导出；
 *   · 话题边界只是展示元数据，不该进模型可见 surface。
 *
 * ca-op-slim 在每次话题切换时往 `$DSH_HOME/plugins/ca-op-slim/topics/<base64url>.jsonl`
 * 追加一行；这里只读、只认 v=1、坏行忽略。文件不存在就是没开话题跟踪。
 *
 * @module ca-topics
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dshHome } from './paths.js'

/** 只认这个 sidecar 版本。 */
export const TOPIC_LOG_VERSION = 1

/**
 * 某个会话的话题 sidecar 路径。必须和 ca-op-slim 的 `topicLogPath` 一字不差。
 * @param sessionId - dsh 会话 id
 * @returns 绝对路径
 */
export function topicLogPath(sessionId) {
	const name = Buffer.from(String(sessionId ?? '')).toString('base64url')
	return join(dshHome(), 'plugins', 'ca-op-slim', 'topics', `${name}.jsonl`)
}

/**
 * 把 sidecar 的 JSONL 文本解析成 turn → topicStart。
 *
 * 一行一个 JSON；坏行跳过，不抛。同一个 turn 出现多次时后写的赢（追加顺序就是时间顺序）。
 * @param text - 文件内容
 * @param sessionId - 期望的会话 id；记录里的 sessionId 对不上就跳过
 * @returns Map<turn, topicStart>
 */
export function parseTopicLog(text, sessionId) {
	const starts = new Map()
	for (const line of String(text ?? '').split('\n')) {
		if (line.trim() === '') continue
		let record
		try {
			record = JSON.parse(line)
		} catch {
			continue
		}
		if (record === null || typeof record !== 'object' || record.v !== TOPIC_LOG_VERSION) continue
		if (typeof record.sessionId === 'string' && record.sessionId !== String(sessionId ?? '')) continue
		if (!Number.isInteger(record.turn) || !Number.isInteger(record.topicId)) continue
		starts.set(record.turn, {
			id: record.topicId,
			from: Number.isInteger(record.previousTopicId) ? record.previousTopicId : undefined,
			reason: typeof record.reason === 'string' ? record.reason : undefined,
			jaccard: Number.isFinite(record.jaccard) ? record.jaccard : undefined,
			at: typeof record.at === 'string' ? record.at : undefined,
		})
	}
	return starts
}

/**
 * 读出某个会话的话题边界；文件读不到 / 读坏了一律空 Map。
 * @param sessionId - dsh 会话 id
 * @param {{path?:string, read?:Function}} [options] - 测试注入
 * @returns Map<turn, topicStart>
 */
export function topicStartsOf(sessionId, options = {}) {
	const file = typeof options.path === 'string' && options.path !== '' ? options.path : topicLogPath(sessionId)
	const read = typeof options.read === 'function' ? options.read : readFileSync
	try {
		return parseTopicLog(read(file, 'utf8'), sessionId)
	} catch {
		return new Map()
	}
}

/**
 * 把话题边界盖到轮次大纲上。不存在的 turn 忽略；不改原数组。
 * @param turns - foldOutline / markRewound 之后的轮次
 * @param starts - topicStartsOf 的结果
 * @returns 带 topicStart 的新数组
 */
export function applyTopicStarts(turns, starts) {
	if (!(starts instanceof Map) || starts.size === 0) return turns
	return turns.map((entry) => {
		const topic = starts.get(entry.turn)
		return topic === undefined ? entry : { ...entry, topicStart: topic }
	})
}
