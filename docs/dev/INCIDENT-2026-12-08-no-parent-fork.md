# 0.2.2 的无父 fork：一次完整排查记录（2026-12-08）

> 症状：在会话里点「分支」，插件画出来的是一条**新的树**，不是原来那棵树里的新分支。
>
> 结论：宿主 0.2.2 起普通 fork 不再写 `parentSession`（也不写替代字段），插件整棵树都靠这条边连起来。
> 修法：按 fork 继承前缀自动认父（`src/host/parent-infer.js`）。设计理由在
> [DESIGN.md](DESIGN.md) 的「宿主 0.2.2：普通 fork 是独立 Session（无父边）」。
>
> 这份文档留的是**怎么查出来的**：先后顺序、被推翻的假设、每条证据在哪。下次宿主升级出同类问题，按 §2 的顺序再走一遍。

---

## 1. 症状与第一反应

用户的原话是「本地 DSH-session-forest 似乎有问题，当在会话中分支时，会生成新树而不是新分支。最近几次都这样。」

「最近几次」是关键：说明以前是好的。先怀疑两件事 —— 宿主升级（读日志的一方换了）、插件升级（自己算错了）。
本机当时装着 0.1.2（2026-12-05 装的），历史备份里还有 0.1.0 / 0.1.1 的整份源码。

## 2. 排查顺序

### 2.1 先看盘上的数据（不要先看代码）

会话日志是 zstd 多帧（追加写），直接 `zcat` 只能读到第一帧。用 `zstandard` 逐帧解，读每条会话的
header（第一条记录）就够了：

```python
# 扫 $DSH_HOME/sessions/<cwd 桶>/<session-id>/session.v4.jsonl.zstd 的首行
o = json.loads(lines[0])
print(o.get('id'), o.get('parentSession'), o.get('isSeeded'), o.get('origin'))
```

Windows 侧 `C:\Users\86177\.dsh\sessions`（当时 165 条）的结果分两段，切得干干净净：

| 时间 | 会话 | 类型 | parentSession |
|---|---|---|---|
| 2026-09-30 | `session-5d1f0c30` | 普通 fork | `session-071ac6d8…` |
| 2026-10-25 19:23 | `session-dc735a93` | 普通 fork | `session-bdd401cb…` ← **最后一条带父的普通 fork** |
| 2026-11-17 01:52 | `session-9123276e` | 普通 fork | **无** |
| 2026-11-18 / 11-21 / 12-05 / 12-07 / 12-08 | 共 8 条 | 普通 fork | **全部无** |
| 2026-12-06 | `session-3abcdaab` | `origin: subagent` | 有（`session-1871bfba…`） |

无父的那种 header 长这样，只有 `isSeeded`，一点父的痕迹都没有：

```json
{"type":"session","version":4,"id":"session-15854304-…","createdAt":1796661642889,
 "cwd":"F:\\tools\\a5procc","isSeeded":true,"delegationDepth":0,"agentPreset":"worker"}
```

**这一步就把「插件算错」排掉了**：日志里根本没有那条边，插件不可能画得对。

### 2.2 再看宿主代码（asar 解包）

桌面版的代码打在 `resources/app.asar` 里，asar 头是 `[u32 4][u32 headerSize][u32 headerStrSize][u32 ?]`
后面的 JSON（现代 electron-builder 的 asar 头 16 字节，不是老文档里的 8 字节，多试两次就出来了）。

`0.2.2-rc.5` 的 `fork()`（`dsh-api-session-controller/lib/index.js`，源码同 `src/commands.ts`）：

```js
await this.ctx.agents.create({
  sessionId: childId, seed,
  inheritedEventCount: SessionLogOffset(boundary + 1),
  meta: {
    ...source.header.cwd === void 0 ? {} : { cwd: source.header.cwd },
    isSeeded: true,                    // ← 就这些，没有 parentSession
    ...agentPreset === void 0 ? {} : { agentPreset },
  },
})
```

浏览器的 `lineage.ts` 也改了：只有 `session.origin === 'subagent'` 才缩进，其余一律当树根。

asar 里的升级说明把话说死了（`docs/upgrade-guide/v0.2.1-rc.3/independent-session-forks/guide.zh.md`）：

> 普通 fork 复制选定历史并独立继续运行。它们省略 `SessionHeader.parentSession` 及客户端的
> `parentSessionId`，**不写入替代来源字段**。

### 2.3 第一次判断错了：文档目录名不是生效版本

第一版结论写的是「0.2.1-rc.3 起引入」，依据就是上面那份文档所在目录。用户一句
「这应该是在从 wsl 本地化到 win 侧时造成的。你可以查看一下 wsl 侧的版本」把它推翻了。

WSL 侧（`~/.npm-global/lib/node_modules/@deepseek-ai/dsh`，2026-10-31 从 0.2.1-rc.2 升到 **0.2.1-rc.5**）：

```js
meta: {
  ...,
  parentSession: source.header.id,     // ← 0.2.1 线还在写
  isSeeded: true,
}
```

客户端 `flattenLineage` 也还是「有 `parentSessionId` 就缩进」，不看 `origin`。
盘上数据完全对得上：WSL 的 `~/.dsh/sessions` 里 11-14、11-19、11-22、11-23（6 条）、11-30、12-02 的普通
fork **全部带父边**。

所以生效点是 **0.2.2 线**，不是文档目录上写的 0.2.1-rc.3；本机 Windows 11-12 已在跑 `0.2.2-rc.2`
（`~/.dsh/logs/startup-2026-11-12…log` 里 `dshVersion: '0.2.2-rc.2'`），11-17 出现第一条无父 fork，时间吻合。
更细的 rc 定位不了 —— 本机只剩 rc.5 的 asar 和安装包缓存。

**教训**：升级文档放在哪个版本的目录里，不代表那个版本就改了行为。以**代码**和**盘上的数据**为准；
两份安装共存时，直接对比两边的 `fork()` 实现是最快的。

### 2.4 插件到底有哪几处吃这条边

```
src/host/collect.js:87        parentId: header.parentSession          （/outlines 的边）
src/client/graph.js:545       heads = 过滤(parentId 缺失或父不在列表)  （每条都以自己为树根）
src/client/tree.js:199        treeOf / 后代：顺 parentId 爬到根
src/client/fold.js:73         headOf：顺 parentId 爬到根
src/host/adopt.js:155,176     lineage.set(...) / graft(..., header.parentSession, ...)
src/host/graft.js:95          !parentId → bad-request
src/host/branch-summary.js:577  子树标题归纳按 header.parentSession 建 childrenOf
```

一处缺边，画树、graft、分支摘要三处同时塌 —— 这解释了为什么症状是「新树」，而不是「树但不缩进」。

## 3. 根因

宿主 0.2.2 把普通 fork 改成「独立 Session」：子会话是父日志的一个**拷贝前缀 + 自己的后续**，
header 里不再记来源。插件（以及宿主自己的侧栏）都靠那条边，于是每条 fork 都成了树根。

## 4. 修法：按继承前缀认父

依据是 `buildForkSeed` 的实现：父日志的前 N 条被**原样**抄进子日志（事件对象直接进 seed，`time` 都不改，
只有 seq 重排成 `0..N-1`），后面紧跟一条 `session/end-seed {inherited: true}`，它的 seq 就是 N。

于是判据只有一条：**子分支的前 N 条 `(type, time)` 与某个候选会话的前 N 条逐条相同**。
`foldOutline` 顺手把整份日志的 `(type, time)` 列记进 `outline.stamps`（seq 必须连续，否则整列作废，
免得拿错位的列比出个假父），`src/host/parent-infer.js` 在这列上做匹配：

1. 只有 `isSeeded === true` 且没有 `parentId` 的会话才认，宿主自己写的父一律不动；
2. 候选必须**先出生**，且前 N 条逐条相同；
3. 候选的 `seedLength` **正好等于** N（说明它在同一个切点被截断）是**兄弟**，有别的候选时让位；
4. 同级里取最早创建的那条（祖孙同一切点时挂点相同）；
5. 认不出来就保持无父 —— 多一棵树可以接受，接错一条父边不行。

三个消费方各自接上：`collect.js` 认父后写 `parentId`（带 `parentInferred`）并同步 `lineage`；
`adopt.js` 在分支出生时没有父边就排队，等 `lineage` 认出来再 graft（30s 上限）；
`branch-summary.js` 在它自己那一批会话里用同一套 `inferParents`。

## 5. 验证

```
node tools/lint.mjs     → 9 条规矩全过
node tests/run.mjs      → 35 个文件全过（新增 tests/test-parent-infer.mjs 8 组用例）
node build.mjs --check  → client.js 与 src/client/ 一致（浏览器半没动）
DSH_HOME_REAL=… node tests/test-branch.mjs
                        → 读到 170 个真实会话 / 17 个分支，断言 A、C 通过
```

真实盘回归（`tmp/verify-real.mjs`，读 `C:\Users\86177\.dsh\sessions`）：170 条会话里认出 10 条无父 fork，
与手工在 `shape.json` 里合并过的 `session-15854304 ← session-3f838ffc` 一致；两组兄弟
（`c4231d5e` / `b29a9b58` ← `8b0affcf`，`e82d8ab9` / `7d8eb03d` ← `82f75a3d`）**没有**互相认错。

## 6. 边界

- 父日志被清理、会话是从别的机器搬来的、或者被迁移截断过 —— 认不出来，那条分支保持无父（界面上单独一棵树）。
  这是有意的：宁可多一棵树，也不要接错一条父边。
- graft 只等 30 秒（`PARENT_WAIT_TRIES`）：fork 完打开树的话一两拍就到了，等不到就当这条分支不要外部引擎的记忆。
- 父子在同一个切点分家、父也没有更长的自有轮次时，两边挂谁都一样（继承段完全相同）；规则取最早创建的那条，
  是稳定的，不代表语义上更「对」。

## 7. 宿主再升级后怎么复查

1. 扫一遍盘上的 header：新出来的 fork 里 `parentSession` 缺失率应该是 100%（0.2.2 线）；
2. `npm test`：`tests/test-parent-infer.mjs` 的用例 6 会盯住「认不出来就保持无父」，用例 7 盯住「不额外读盘」；
3. 如果哪天宿主又改回写父边（或换了替代字段），先看 `graft` / 分支摘要是否又要改 —— 认父是**兜底**，
   不是首选：`inferParents` 只处理没有 `parentId` 的会话，宿主写了父就完全不碰。

回滚点：改前整份插件在 `C:\Users\86177\.dsh\backups\forest-pre-infer-20261208-020041\`。
