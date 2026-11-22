# dsh-session-forest

把一个对话的所有分支画成一棵树，贴在聊天区右缘。点一个节点跳到那一轮，点 ＋ 从那儿接着问。

只依赖 dsh 本身。装了就能用，删掉也什么都不坏。

---

## 0. 重新设计，不向后兼容

这一版是**重新设计**，不是 `dsh-session-forest+` 的兼容升级。

- **没有老用户，不写迁移，不留兼容层。** 旧配置字段、旧 `shape.json`、旧 localStorage
  布局都不需要平滑过渡；读不到新字段就用新默认值，读到旧字段直接忽略。
- **旧代码只是参考。** 前面的 `dsh-session-forest+` 是实现参考和可复用零件，不是必须保持的契约；
  能直接服务新设计的代码才复用，旧路径该删就删。
- **实现时先删旧路径再换新路径**，不允许"按层数 / 按行窗口"两套语义长期并存。
- 下文标注「0.3.1 现状」的段落只用于理解旧行为和定位可复用代码，**不是目标行为**。
- 目标行为以标「已定」的章节为准；标「搁置」的章节是候选方案，不排期。

---

## 1. 装 / 卸

装出去是两个文件：`index.js`（跑在 dsh 进程里）和 `client.js`（跑在浏览器里）。
源码分在 `src/host/` 和 `src/client/`；`client.js` 是 `npm run build` 从后者拼出来的
**生成物**（dsh 规定"一个包 = 一个 bundle"，浏览器半只能是一个文件）。
文件布局和施工规矩见 [ARCHITECTURE.md](ARCHITECTURE.md)。

**装**：往 `$DSH_HOME/profiles/web/cordis.patch.yml` 里加三行

```yaml
- insert:
    - id: dsh-session-forest
      name: 'file:///绝对路径/dsh-session-forest/index.js'
```

**卸**：把这三行删掉，重启 dsh。

改了 host 半要重启 dsh；只改浏览器半 `npm run build` 再刷新页面就行（插件在 profile 目录之外，host 半没有热重载）。

**它在仓库外留下的东西**，一共两处：

| 什么 | 在哪 | 卸载后 |
|---|---|---|
| 安装条目 | `cordis.patch.yml` 的三行 | 自己删 |
| 节点自定义名字 | 浏览器 `localStorage['dsh-session-forest.labels']` | 留着，无害（MVP 妥协，以后该挪到 `ctx.storage.domain`） |

另外，**只有在装了 `dsh-claude` 的情况下**，插件会往
`$DSH_HOME/plugins/dsh-claude/sessions/<会话id>.json` 写文件（见 §4）。写的是那个插件
自己也会写的东西，只是提前写好；卸载 dsh-session-forest 后这些文件照常被 dsh-claude 使用。

---

## 2. 术语

| 叫法 | 是什么 | 在 dsh 里对应 |
|---|---|---|
| **对话** | 一整棵树 | 一组有血缘关系的 session |
| **分支** | 树上的一条链 | 一个 session |
| **节点** | 一问一答 | 一个 turn |
| **空节点** | 图上的空占位；根节点是其中一种特殊空节点 | 无，纯 UI |
| **根节点** | 一棵树的起点，和普通空节点分开配置形状 / 图标；颜色 / 线型继承当前路径 | `root` + `treeRootShape` + `currentColor` / `currentLine` |
| **压缩节点** | 发生过上下文压缩的那一轮 | `compaction/end` 事件 |
| **岔路点** | 一条分支是从父分支第几轮分出来的 | 继承前缀里最后一个 `turn/end` |
| **焦点（focusPoint）** | 树 / 侧栏显式选中的导航节点；点节点设置，"回到最新"清空；用于发送、折叠、局部视图 | 无，UI 派生 |
| **活动轮（activeTurn）** | 聊天滚动到的那一轮；只影响高亮和纵向窗口，不改变焦点 | DOM `[data-chat-turn]` |
| **当前链** | 从根节点到当前焦点 / 最后提问的骨架；显示时只保留窗口和关键节点，其余折成省略段 | 无，血缘派生 |
| **分支关联度** | 一条支线相对当前焦点的相关程度；有未读 / 运行、收藏 / 标注等强信号才展开，否则只留 N；导航足迹只画标记，不单独撑开分支 | 无，UI 派生 |
| **折叠树** | 当前链也只留窗口和关键节点，其余用数字 / N 标识收起的树视图；收的是显示，不是日志或 shape | 无，UI 派生 |
| **关键节点（keyNode）** | 图节点上的布尔字段，标记「必须保留 / 优先显示」的节点；原因记在 `keyReasons` | 无，UI 派生 |
| **省略段节点** | 一段不重要轮次折成一个数字节点，数字表示被省略的轮数；超过 9 轮写小写 `n` | 无，UI 派生 |
| **分支 N 标识** | 一个分叉点下未展开的 N 条分支只在连接线上留一个 N（实际如 3、N）标识 | 无，UI 派生 |
| **重要分支** | 当前焦点链、未读 / 运行 / 收藏 / 标注等强信号分支；其余只留 N | 无，UI 派生 |
| **局部细节视图** | 中键或全屏侧栏里"整棵树 + 焦点附近摘要卡"的视图 | 无，UI 派生 |

---

## 3. 数据从哪来 —— 树是算出来的，不是存出来的

| 信息 | 来源 |
|---|---|
| 分支之间的父子边 | session header 的 `parentSession` |
| 分支里有哪些轮 | 自己折日志（`turn/start` / `user/message` / `turn/end`） |
| 岔路点 | `session/end-seed {inherited:true}` 之前的最后一个 `turn/end` |
| 哪几轮被撤回了 | dsh-claude 旁车里的 `rewind.ranges`（见下） |
| 那一轮答完了没 | `turn/end` 的 `reason.kind === 'completed'` |
| 现在滑到哪一轮 | DOM 上的 `[data-chat-turn]` |
| 节点自定义名字 | localStorage（唯一自研存储） |

好处：树永远和真实状态一致（它就是真实状态的一个视图），插件删了什么都不坏，不需要迁移。

### 撤回（rewind）：日志里还在，对话里已经没了

> **一轮"还在不在对话里"有两个真相来源，树上汇成同一个 `rewound` 戳，成图不分来源：**
>
> | 来源 | 谁在用 | 记在哪 | 谁折 |
> |---|---|---|---|
> | 宿主原生 **surface replace**（`surfaceOp: {op:'replace'}`） | dsh-rewind-plugin、dsh-retrace、宿主刷新系统提示、CA-slim L2/L1、原生 compaction | 日志本身 | `outline.js` 的 `surfaceReplacements`，随大纲按 revision 缓存 |
> | dsh-claude 的旁车 **`ranges`** | 只有 claude 会话 | `$DSH_HOME/plugins/dsh-claude/sessions/` | `rewind.js`（带"在跑不许读"的闸） |
>
> 判据只认**提问行**：提问行被遮 / 落在区间里 → 这一轮有变化；只换回答（重新生成）→ 问题还在，不算。
> 宿主每次刷新系统提示也是一次 replace，遮的是 `system/message`，命中不了任何提问行。
>
> **surface replace 不等于撤回**：按替换事件的来源分成 `rewound`（其它来源）、
> `folded`（CA-slim L2）、`l1Folds`（CA-slim L1，只遮工具块）、`compacted`（原生
> `compact-checkpoint`）。压缩会套压缩，所以沿 `originOf` 链找**最终**来源；
> 只有最终来源认不出来时才回落成撤回。
>
> **岔路点按这条分支自己的眼光算**（`effectiveForkTurn`）：分支可以撤回它继承来的轮。
> 从父分支第 3 轮岔出、在分支里撤掉 3、再发一句 —— 它的对话是 1-2-4，岔路点是 2。
> 原来按"继承前缀最后一轮"算成 3，新发的 4 就挂在一个在这条分支里已不存在的节点底下，
> 正是 用户 报的"1-2-3-4，可 3 已经被删了"。盘上带撤回记录的分支两条都是撤到了继承段里
> （`e5ec00ea` 撤了继承来的第 43 轮，`700c0700` 撤了继承来的第 1 轮加自有的第 2 轮）。
> 父分支自己的 3 不受影响 —— 它没撤，树上照画 1-2-3 与 1-2-4 两条。
> 继承的全撤光了岔路点是 undefined，成图退到父分支的挂载点，即"从头再来"。
> `foldOutline` 返回的 `forkTurn` 仍是日志说的那个（继承前缀最后一轮），只给 `outlineOf`
> 判"半成品"用；拿去成图的是 `collect.js` 里盖完两种戳之后算的那个。

用户 报的：「1-2-3-4，4 发到一半我撤回了，又发了 5，树上却画成 1-2-3-4-5 —— 可 4 已经不存在了。」

原因是 dsh-claude 的撤回**不删日志、也不开新会话**（NATIVE-BASELINE.md §4）：
它只在自己的旁车里记一组 hidden `ranges`（**界面行**的 seq 区间），前端拿 CSS
把那些行藏起来，claude 那边用 `resumeSessionAt` 从更早的锚点重开。
于是我们折日志时，撤回过的那几轮一个不少地还在，而且后来发的轮次顺理成章地接在它后面。

**两种情形要分开**（`turn/end` 的 `reason` 说了算）：

| 撤回时的状态 | 树上怎么画 |
|---|---|
| 答完了（`completed`） | 节点留着，成一条**走过又被放弃的支线**；新发的那轮接回撤回**之前**那个节点 → 1-2-3-4 和 1-2-3-5 两条 |
| 没答完（`aborted` / `interrupted` / `error` / 没有 `turn/end`） | 节点**不画**，只剩 1-2-3-5 |

实现分在两半：host 半（`src/host/rewind.js`）负责盖 `rewound` 戳，浏览器半的 `buildGraph` 负责成形
（`previous` 串废弃支线，`live` 指还在对话里的最后一个节点，新轮次接 `live`）。

⚠️ **`done` 不能退化成"有没有 `turn/end`"**。盘上 34 条 `aborted` **都老老实实带着 `turn/end`**，
只是 `reason.kind` 不是 `completed`。按有无判的话，中止掉的半截轮次会被当成答完了留在树上。

⚠️ **判"这一轮撤回没"要拿真人那条消息的 seq 去比**，不是 `turn/start` 的。
撤回点就是用户点的那一行，区间从它开始 —— `turn/start` 恒落在区间起点之前，永远判不中。
折不出提示词的轮次退而用 `turn/end` 的 seq。

⚠️ **撤回状态的缓存不能挂在会话 `revision` 上**。撤回**一个 dsh 事件都不写**，
`snapshot.revision` 纹丝不动，挂上去就永远刷不出来。所以另开一个 `hiddenCache`，
跟着旁车文件的 `mtime + size` 走。

#### 🚨 读旁车会打死正在跑的那一轮

**这是这个插件里最容易把别人弄坏的一处，规矩不许放宽。**

Windows 上，**只要有任何别的句柄开着目标文件，`rename` 覆盖它就是 EPERM**。
三行就能复现：

```js
const fd = openSync(target, 'r')     // 开着读句柄
renameSync(tmp, target)              // → EPERM: operation not permitted
```

而 dsh-claude 每 150ms（`TEXT_FLUSH_MS`）就要把对话正文原子落盘一次：写 `.tmp` →
`rename` 盖掉旁车。那个 `rename` 抛出来的异常会从它的消息泵（`#pump`）里冒出去，
被 `#handleDisconnect` 当成「Claude Code 掉线」——**整轮当场判失败，而且它故意不重发**
（那一轮已经动过文件、提过 git，重放会重复副作用）。

2026-09-20 真炸过一次。第一版的实现在每次 `/outlines` 里都 `readFileSync` 一遍
6.3MB 的旁车，句柄要开约 10ms，对面每 150ms 一次 rename ——
**每读一次就有约 7% 的概率打死正在跑的那一轮**：

```
turn/end  {"kind":"error","error":{"message":"Claude Code exited after activity;
           side-effect outcome is unknown and the prompt was not replayed"}}
detail    EPERM: operation not permitted, rename '<旁车>.<pid>.<uuid>.tmp' -> '<旁车>'
```

所以规矩是：**这条会话有轮次在跑，就一个字节都不许读。**

| | |
|---|---|
| 判据 | `ctx.agents.get(id).status === 'running'`（权威）。冷会话没有 agent，没人写它，随便读 |
| 加一道静默期 | 旁车 `mtime` 1.5s 内动过也不碰，挡住 `turn/end` 之后那次迟到的 flush |
| 认不出来怎么办 | **一律当成在跑**。宁可这一轮不显示撤回，也不能赌一把 |
| 没读成怎么办 | 沿用上一次读到的，并把 `rewindPending` 报给前端 |

沿用旧值是安全的：**撤回只发生在两轮之间**（按钮在历史消息行上），所以一轮跑着的时候
缓存必然还是对的。唯一会错的是「撤回完紧接着发下一轮」——那一轮里树上画的还是撤回前的
形状。前端收到 `rewindPending` 会隔 2s 回来拉一次（撤回不写 dsh 日志，会话列表毫无动静，
**不自己回来拉就永远等不到**）。以前还在导轨上沿挂一个 ⏳ 提示，树短时它离树隔着半个屏幕，
看着像多出来的不明图标，已去掉：这段空窗最多 2s，静默更正就够了。

> ⚠️ 别改成「把读的时间缩短就行」（只读文件尾、只读前 64 字节……）：窗口变小不等于没有，
> 而代价是整轮对话当场失败。
>
> ⚠️ 也别改成只看 `mtime` 静默期：一轮里跑长命令时旁车可以安静好几分钟，然后突然写。
> **必须以「有没有 agent 在跑」为准。**
>
> ⚠️ **离线测试同样中招。** `npm test` 会拿真实旁车跑，在 dsh 外面拿不到 `ctx.agents`，
> 所以 `test.mjs` / `test-rewind.mjs` 用「会话日志近十分钟动过」当「可能在跑」，一律跳过。
> 那次事故有一半就是我一边改一边跑 `npm test` 打出来的。

**同类风险，已修**：`graft` 里的 `readSidecar` 读的是**父会话**的旁车，父会话正在跑时
开分支同样会打死它那一轮。本来以为要二选一——跳过 graft（新分支失忆）还是等父会话空下来
（可 `adoptBranch` 要求全同步）——其实不用选：**同步那一下照旧收手，另外排一个定时器
等它空下来再补**（`scheduleGraftRetry`，2 秒一探，最多 5 分钟）。

补做是安全的，因为 `graft` 自带 `child-already-bound` 那道闸：新分支一旦自己跑起来，
dsh-claude 会给它建旁车，补做那一下自动让位，不会覆盖任何东西。

> ⚠️ 定时器必须挂在 `apply` 那个 effect 的 dispose 上一起取消（`cancelPendingGrafts`），
> 否则它们会活过插件本身，在插件已经卸掉之后去写别人的旁车。test-lifecycle 用例 5 钉着。

⚠️ **别把旁车无脑 `JSON.parse`**：它的 `activities` 是整份对话原文，本机实测最大 6.7MB，
parse 一次 42ms，而 `/outlines` 每次都要过一遍全部会话。所以先在原文里找 `"ranges":[{`
这个串——非空的 `ranges` 必然长这样，**这一步只会少干活、不会漏判**（正文里凑巧有这串
就多解析一次，结论一样）。反过来"解析 `"ranges":` 后面那段"是不行的，那是在 6MB
对话正文里赌字符串位置。

⚠️ **盖戳必须盖在副本上**。传进去的 turns 是大纲缓存里那一份，就地改的话撤回状态
会被腌进缓存，之后 ranges 清空（新分支 graft 就会清）也刷不掉。

撤回掉的节点**不给 ＋ 按钮**：`planRewind` 把那几轮的锚点一起删了，从那儿开分支
只能开出一条没有上下文的失忆分支。详情卡上挂一个「撤回」小牌子，免得点开只看到
一条"怎么滚不过去"的旧提问。

#### 为什么不能换个渠道拿（三条路全试过了）

被打断的根源是"我们开着读句柄的时候，对面正好 rename"。实测（`<tmp>` 下那个小脚本）：

| 我们做什么 | 对面的 rename |
|---|---|
| `statSync` / `existsSync` × 60 | **0 次失败** |
| 读句柄开着的时候 rename × 40 | **40 次全失败** EPERM |

所以判据很清楚：**元数据查询随便做，开读句柄要看人脸色。**

于是想过三条绕开的路，都不通：

1. **先复制一份再读**——复制本身就是一次读，句柄时长一样甚至更长。硬链接同理：
   Windows 上替换一个名字要对**文件对象**拿 DELETE 权限，另一个名字上的读句柄照样挡着。

2. **走 dsh-claude 自己的 `GET /plugins/dsh-claude/projection/<id>`**——它的 envelope 里
   确实有 `rewind.ranges`，`sidecar.read()` 也排在它自己的写队列里、零竞态。
   **但那条路由会掐断浏览器的实时转写流**：

   ```js
   // dsh-claude 的 StreamRegistry.admit
   live.get(key)?.()   // 同 key 的老连接当场被关掉
   ```

   路由注册时 `streamKey: () => MULTI_SEGMENT` 是个**常量**，单会话快照和 `/multi` 共用
   同一个 key；而浏览器唯一用的就是 `/multi`（那条就是 Claude 界面的实时转写流）。
   我们每 poll 一次就把它掐一次 —— 拿"偶尔打死一轮"换"持续掐断转写"，更糟。

3. **进程内直接问它要**——`const sidecar = new ClaudeSidecarRepository()` 是它 `apply`
   里的一个局部变量，没挂到 `ctx` 上，外面拿不到。

结论：**只能"在跑就不读"**。这不是懒，是穷尽之后的唯一解。

### 为什么需要 host 半

浏览器那边拿不到**冷分支**（fork 出来但没打开过的）的轮次。宿主的会话列表是这么写的：

```js
header.isSeeded ? undefined : cache?.cachedSnapshot(header, SessionLogOffset(0))
```

—— 对 seeded（= fork 出来的）会话直接返回 `undefined`。而 fork 出来的会话正是"分支"本身。
所以 host 半自己折一遍日志，用一条路由喂给前端：

```
GET /plugins/dsh-session-forest/outlines?cwd=<工作目录>
```

按 persistence 给的 `revision` 缓存，没变就不重读盘。

### 路由自己要设防 —— 宿主一点都不管

`@deepseek-ai/dsh-host-webserver` 的 README 写得很直白：

> **No server-wide TLS, authentication, or origin policy** — route owners such as
> `dsh-client-connection` enforce their own request policy.

也就是说 `webServer.register` 注册的路由**不继承任何鉴权，谁注册谁负责**。我们注册了三条，
`/outlines` 会吐出每一轮的提问预览，`/shape` 和 `/icon` 是写操作。而这台机器上
`remote-web-ui` 开着 `lanBind: true`、webserver 绑 `0.0.0.0` —— 不设防就是同网段可达。

#### 走过的弯路：自己写的那道闸不够

第一版是手写的两道检查，威胁模型只有两条：CSRF（Origin 必须同源 + 只收 JSON）和
DNS rebinding（Host 只认 IP 字面量，因为 rebinding 必须靠域名才能换掉解析结果）。
逻辑本身没错，**但它默认了攻击者是一个浏览器**。真实的局面里还有第三种，而且最省事：

> 同网段的人直接 `curl http://192.168.x.x:3080/plugins/dsh-session-forest/outlines`。
> 没有浏览器参与，Origin 和 Host 都随他填，而"放行所有 IP 字面量"正好给他开着门。
> 一次请求就能读走全部工作目录、全部会话的标题和每一轮的提问预览。

问题出在那条判据本身："它不可能是 rebinding" 只是**必要条件**，不是充分条件。
真正缺的那一半是鉴权，而鉴权不是路由层能自己糊出来的。

#### 现在的做法：把判决交给宿主

`route()` 里第一件事是问 `connection.requestRejection(req)` —— 那是 `/api/*` 走的
同一道闸，第一方插件 `@deepseek-ai/dsh-host-open-in-app` 的几条路由用的也是它。
返回 `undefined` 放行，否则就是该回的状态码。它做三件我们不该自己做的事：

| 它挡的 | 怎么挡 |
|---|---|
| **DNS rebinding** | Host 必须是 loopback，或 client-connection 的 `trustedHosts` 里声明过的部署地址 |
| **CSRF** | `sec-fetch-site: cross-site` 一律拒；带了 Origin 就必须同源（顺带把 `Origin: null` 按不同源处理 —— 手写那版是放行的） |
| **没登录的人** | 签名 cookie 对不上回 401。这是手写版**完全没有**的一层 |

我们自己只剩两条不属于鉴权的：POST 只收 `application/json`，以及 body **边收边数**
（上限 64 KiB）。以前是 `for await` 一路 push 到底再 parse，等于对面发多少就吃多少；
收完再判没有意义，内存那时已经吃进去了。

> ⚠️ **拿不到 `connection` 就回 503，不许 fail-open**。fail-open 等于整道围栏白写。
> `connection` 因此写进**顶层 `inject`**：没有它，这五条路由宁可不开。
> test-http 用例 7 钉着这条。

#### 手机怎么办 —— 这道闸是 loopback-only 的

宿主那道闸不认局域网 IP，所以局域网页面直连必然被拒。**这不是要绕过的障碍，
宿主给这种情况留了正门**：`remote-web-ui` 的 `/remote` 前缀。它做完配对校验，
再以 127.0.0.1 把请求重发进来，于是围栏自然过。那是个**通用前缀转发**
（`/remote/<任意路径>`），不限于它自己那几条路由，我们直接借用即可 —— 不碰它任何内部 API。

浏览器半（`src/client/net.js` 的 `send`）因此是这么写的：

1. 先直连。桌面端（127.0.0.1）就到此为止，**不会**白跑 `/remote`（那台机器上很可能压根没装）。
2. 只在 **401 / 403** 时改走 `/remote` 重试一次。404 / 500 是别的毛病，换条路一样错。
3. 换成了就把 `viaRemote` 钉住，此后不再多跑一个来回。
4. 换路也不通时，还回去的是**直连那份错**。`/remote` 的 404 只会让人以为路由写错了，
   而直连那份 401 说的才是真正的原因。

> ⚠️ 节点上的自定义图片是 CSS `background: url(...)`，**不走 fetch，也就没有重试的机会**。
> 所以 `shapes.js` 的 `iconUrl()` 要带上 `net.js` 试出来的前缀，否则手机上图会静静地空着。
> 时序上够用：图是 `/outlines` 回来之后才画的。
>
> ⚠️ `remote-web-ui` 的 fetch 补丁只给**它自己改写过**的请求加免 cookie 设备头，
> `/plugins/...` 不在它的名单里 —— 我们自己拼的 `/remote/...` 得自己从
> `sessionStorage['dsh-remote-device']` 取了带上。

这四条外加图片前缀，test-net 一条一条钉着 —— 它们的失败方式全是静默的。

---

## 4. 必须修的两个原生缺陷

两个都在 host 半的 `agent/created` 监听里处理 —— **分支一被造出来就接管**，
不管是谁造的（本插件的按钮、原生消息行上的分支按钮、将来的命令行），没有旁路。

> ⚠️ **不要把这件事挪到浏览器里做。** 试过包 `ctx.sessions.fork`，**一次都没生效过**；
> 而且原生那个分支按钮本来就绕过任何客户端包装。

### 缺陷一：fork 会多抄一条待办（所有 provider 都中招）

宿主的切法是"切在 `turn/end`，然后一直吃到下一个 `turn/start` 之前"。真实例子：

```
seq37  inbox 入队「加上44呢？」   ← 用户抢跑打的字，还没轮到它
seq38  turn/start turn3「加上22是多少」
seq45  turn/end   turn3
```

在 turn3 后面开岔路，继承前缀到 seq45，**seq37 那条入队也在里面**。新分支一激活先把
「加上44呢？」跑一遍，再跑用户新打的字。

这也是「点节点 N，分支却接在 N+1 后面」的真身：**每条提问都是在上一轮结束后才入队的**，
所以在 N 处开岔路必然继承到"N+1 的那条提问"。不是 UI 的 off-by-one。

**修法**：把继承段的 inbox 折一遍，拿到那几条的 id，逐个 `agent.inbox.remove(id)`。
盘上 21 个真实分支里有 13 个中招。

> ⚠️ **按 id 删，不要 `inbox.clear()`**：dsh 重启会把每个会话 resume 一遍、同样触发
> `agent/created`，那时队列里可能正躺着用户自己排的待办。
>
> ⚠️ **也不要加"只认刚出生的分支"之类的前置判断。** 踩过：判据用
> `session.isOwnSeq(session.inheritedEventCount)`，而 `session/end-seed` 恰好就写在
> `seq == inheritedEventCount` 上、创建那一刻就存在，于是判断恒为 true，
> **整个接管一次都没跑过**。按 id 删本身就是幂等的，不需要任何前置判断。

### 缺陷二：外部引擎的记忆没跟过去（只有 dsh-claude 这类中招）

正常接入的 provider（deepseek 等），对话原文就在 dsh 自己的日志里，
模型每轮的上文也是从这份日志重建的 —— fork 把日志前缀抄过去，新分支自然记得前文，
**插件一个字都不用管**。

`dsh-claude` 是例外：它不是 API provider，而是把本机的 Claude Code 当对话引擎。
日志里每条 `assistant/message` 的 `content` 都是空的：

```
deepseek-official  seq16 assistant/message  content=[{"type":"text","text":"在的，…"}]
claude             seq24 assistant/message  content=[]          ← 一个字都没有
```

真正的对话在 Claude Code 自己的会话里，dsh 只存一个指针（sidecar 的
`binding.claudeSessionId`）。指针没跟过去，新分支就拿到一个全新的空会话。

**修法**：用桥接自己的机制。给 SDK 传 `resume:<父会话>` + `resumeSessionAt:<那一轮的锚点>`。
触发开关是 sidecar 里的 `rewind.pending = { resumeAt }`。所以接管时替新分支把 sidecar 写好：

> ⚠️ **`resumeSessionAt` 单独并不会另开一个 Claude 会话** —— 这句话第一版写反了，
> 真实后果是 2026-09-22 盘上数出 8 个 Claude 会话被 36 条 DSH 会话共用（一个被 14 条共用）。
> CLI 只是从锚点开始往**同一个** jsonl 里续写；新分支第一次起进程没事，可之后父或子任何
> 一方的进程被重启（空闲回收、重启 dsh）都是不带 `resumeSessionAt` 的 `resume`，从那个文件
> 的**最新叶子**续 —— 也就是另一支的尾巴。用户 报的"明明分叉了，记忆却互通"就是它。
>
> 另开会话要靠 SDK 的 `forkSession: true`，而那一行只能在 dsh-claude 拼 options 的地方加，
> graft 够不着。所以这件事分两半：
> · **以后**：`$DSH_HOME/profiles/web/patches/@norman-else__dsh-claude@0.1.54.patch`
>   给 dsh-claude 加上 `forkSession: true`（`pnpm-workspace.yaml` 的 `patchedDependencies`
>   让 pnpm 每次装都重放）。上游发了带 `forkSession` 的版本就删掉这条。
> · **过去**：`node split-shared-claude.mjs --apply`（dsh 停着时跑）给每条共用的会话
>   **手抄一份只属于它的记录文件**（沿它最后一个锚点的祖先链抄、改 sessionId），改绑旁车。
>   第一版只是武装 `resumeAt` 指望 CLI 自己 fork —— 错了：CLI 和 SDK 的 fork 都只认文件
>   "当前链"，共用文件里不在当前链上的锚点一律 "No message found with message.uuid"，
>   36 条里 24 条撞上，且 pending 清不掉、每次开口都失败。逻辑在 `src/host/split.js`
>   （顶部有前因后果），用例在 `test-split.mjs`；手抄的文件已用真实 CLI resume 实测通过。

```
binding         ← 抄父分支的（指向同一个 Claude Code 会话）
rewind.anchors  ← 裁到岔路那一轮
rewind.pending  ← { resumeAt: 那一轮的锚点 uuid }
activities      ← 裁到岔路那一轮（UI 里助手正文的唯一来源）
```

| 边界情况 | 处理 | reason |
|---|---|---|
| 岔路点落在继承段里（分支的分支） | 沿血缘上溯找持有该锚点的祖先 | —— |
| **一路上都没有 sidecar** | **什么都不做**，原生 fork 已经够了 | `native-context-is-enough` |
| 有 sidecar 但缺这一轮的锚点 | 什么都不做 | `no-anchor` |
| 新分支已经有 sidecar | 拒绝覆盖 | `child-already-bound` |
| dsh-claude 升了 sidecar 格式 | 停手（它的解析器遇到不认识的文档会 throw） | `native-context-is-enough` |

**依赖关系：没有。** 不 import dsh-claude，也不要求它装着，判据只有"那个文件在不在"。
最差的后果只是新分支失忆，**不会弄坏任何已有会话**。

> ⚠️ **半成品不许进大纲缓存**：分支刚建出来那一瞬间 `session/end-seed` 可能还没落盘，
> 这时折出来的大纲会把继承轮全当成"自有"。一旦被缓存，要等这条分支下次写日志才会刷掉。
> 判据：宿主说它 seeded，却找不到岔路点。

---

## 5. UI

### 显示原则：树是折叠索引

会话森林不是"把全部历史一次画完"的全景图，而是**以当前焦点为中心的折叠导航**。用户打开树，
是为了回答"我现在在哪、附近还有哪些可能相关的分叉、点一下能去哪"，不是为了在屏幕上同时
看到所有历史节点。

这里借用"互信息密度最大化"作为产品原则：**单位屏幕面积里，用户可能需要的信息最多，而不是
节点最多。** 一条 15 轮前分叉、再没动过的支线，默认折成一个N 标识；一条刚分叉、
有未读、被收藏或被改过名的支线，即使位置远也要展开。

具体落成四条：

1. **当前链只留窗口。** 从根到当前焦点 / 最后提问的路径保留最后 5 个节点；显式点选时再加焦点前后 3 个节点，其余只留关键节点。
2. **两个维度各自收敛。** 纵向按轮次收敛，只显示焦点附近的行；横向按分支关联度收敛，
   重要分支展开，其余折成N 标识。两者都不靠压缩行高 / 列距硬塞。
3. **数据完整，显示折叠。** `/outlines` 仍然给全量；折叠只发生在渲染前的树模型上，
   不回写日志、不写 `shape.json`，也不影响点击跳转和 fork。
4. **不静默消失。** 每一段被折叠的轮次、每一组被折起的分支，都要留下数字或N 标识；
   点开能临时展开。用户不需要的节点可以不画，但"这里还有多少东西"本身是有效信息。

具体参数、窗口算法和局部视图见下面两节。v1 已经落地固定行高、行窗口、浏览态、固定窗口索引滚动、带子收缩、折叠树与局部侧栏。

### `dsh.client.inject` 要跟着挂载点走

`package.json` 里这张表决定浏览器半能用到谁，写漏了就是运行时才炸。当前五项各有出处：

| 声明 | 为什么要 |
|---|---|
| `dsh-api-session-controller` | `ctx.sessions`（列表 / open / fork / jump） |
| `dsh-api-workspace-controller` | `ctx.workspaces`（归档集） |
| `dsh-client-ui-layout` | **声明 `shell.overlay` 的就是它**，导轨挂在这 |
| `dsh-client-ui-chat` | 我们读它的 DOM：`[data-chat-turn]`、`[data-chat-flow]`、`TurnNavigator.module.css`（`[data-conversation-scroll]`、`[data-composer-seat]` 在 ui-conversation 的 ConversationRoot 上，我们没 inject 它，只读 DOM）|
| `dsh-client-ui-settings` | 设置卡片的 `settings.plugin.item` |

> ⚠️ 改挂载点时**必须同步改这里**。从 `conversation.session.header.utilities` 换到
> `shell.overlay` 那次，原本写的是 `dsh-client-ui-conversation` —— 那个包既不声明
> `shell.overlay`、也不拥有上面三个 DOM 锚点（它们全在 `ui-chat`），留着是纯误导。

改这张表**要重启 dsh**，光刷新浏览器不够。改完导轨要是没了，先把这里回滚。

### 挂在哪个 slot —— 决定了切会话会不会"闪"

导轨注册在 **`shell.overlay`**（`scope: "root"`，由 `AppFrame` 常驻渲染）。

> ⚠️ **不要**挂回 `conversation.session.header.utilities`。宿主把它声明成
> `scope: "session"`（见 `dsh-client-ui-conversation` 的 slot 注册），切会话时整个
> session 子树连同我们的组件一起卸载重挂：`box`、`activeTurn`、缓存的树全部清零，
> `outlines` 还要重新 fetch（带 120ms 防抖）。导轨会**真的消失再出现**，机器越卡越明显。
> 这不是"渲染慢"，靠保留上一帧数据救不了 —— ref 本身都跟着没了。

代价：导轨变成全局常驻，设置页/全局面板上也会渲染。用"量不量得到聊天区容器"当开关，
并加 `graceMs`(600ms) 宽限期区分两种消失：

| 聊天区容器 | 含义 | 处理 |
|---|---|---|
| 短暂消失（< 600ms） | 正在切会话 | 保留上次几何，什么都不动 |
| 持续消失（≥ 600ms） | 不在会话界面 | `box = undefined`，导轨收起 |

收起时组件**不卸载**，hover / 上一棵树都还在，切回来是瞬时的。

### 坐标

- **y = 树深度**，不是"第几行"。所以同一个岔路点分出去的两条支线，第一个节点**同高度**。
- **x = 列**：**右缘是焦点继承链**。从根到焦点节点的路径占 column 0，其余分支往左排；
  同一会话的延续继承本列（焦点链天然是直线）。焦点变化会重排整棵树——这是有意的，
  导轨本来就按焦点事件重画。
- **省略（0.3.1 现状）**：只画离当前这一轮足够近的节点，放不下再压行高。"够近"有
  **两种量法**，由 `visibleMode` 二选一：`'depth'` 按层高差（默认，`visibleDepth`），
  `'step'` 按树上的**无向**步数（`visibleRadius`）—— 父节点 1 步，父节点的另一个孩子 2 步。
  > 目标设计已改为「固定行高 + 纵向行窗口 + 横向分支折叠」，按步数废弃；
  > 见下面的「窗口化显示与折叠树」。

### 列距：按"画出来最宽的那个形状"留

> ⚠️ 旧行为是「column 0 = 最早创建/同会话延续」，焦点在别的分支时右缘不是焦点链。
> 现在 `buildGraph(..., focusKey)` 把焦点链当主干；不传 `focusKey` 的旧测试仍保留旧行为。

`Z.lane`（17px）**是下限，不是列距本身**。它当年是按圆点定的，而形状是可配的：
收藏的五角星放大 1.67 倍（11px 的点画出来 18.4px）、四角星 1.81 倍（19.9px），
塞进 17px 的列里，相邻两列就左右贴脸 —— 用户 报的就是这条。

所以 `railLayout` 多收一个 `widestOf(dotSize)`：扫一遍**整棵树**，
算出画得最宽的那个形状占多少像素，列距取 `max(Z.lane, 最宽 + Z.laneGap)`。
第 0 列靠着导轨右缘，留的宽度同理取 `max(Z.hit, 最宽 + Z.laneGap)`，
否则星星的右半边会探到导轨外面。

- ⚠️ 扫**整棵树**而不是这一屏画出来的那几个。只扫可见的话，一颗星星滚进省略窗口、
  又滚出去，导轨就会跟着变宽变窄 —— 和 `maxColumn` 用整棵树是同一条理由。
- ⚠️ 横向占宽用 `drawnWidth` 不是 `shapeBox`。菱形是正方形转 45°，边长还是 `shapeBox`，
  **外接宽度是对角线**，多 41%。（`reachFor` 里那个 `size * 0.71` 是同一个事实的一半。）
- 命中区跟着 `max(Z.hit, lane)` 走：列被撑开时不跟着撑，两列之间会裂出一条点不中的缝。
  反过来列距比 `Z.hit` 窄时**不收窄** —— 命中区互相重叠是故意的。
- 全是圆点时这一整套算出来和改动前逐像素相同（test-layout.mjs 用例 1 钉着这条）。

### 横向落位：贴着右缘钉死；放不下就压列距

> ⚠️ 这是 0.3.1 的现状。目标设计改成"列距保持可读，先折叠分支，不硬压"；
> 见「窗口化显示与折叠树」的横向部分。

位置就是**贴着聊天区右缘**（`railRight`），一个像素都不挪。

> ⚠️ 中间试过"在空当里居中"，用户 试完说还是靠右，撤回了。**别再改回去**：
> 居中会让树的横坐标随树宽（岔路数、有没有宽图标）浮动，眼睛每次得重新找一遍它在哪；
> 靠右是钉死的，扫一眼就知道往哪看。

空间不够**不是靠挪位置解决的，是靠压列距**——和行高那条"放不下就压"完全对称：

| | 竖着 | 横着 |
|---|---|---|
| 可用空间 | `box.height - pad*2` | `railRoom(box)` |
| 挤压对象 | `rowH` | `lane`（连带 `edge`） |
| 下限 | `Z.rowMin` | `max(Z.rowMin, dotSize+2)`（两个点还分得开） |
| 到底了还放不下 | 溢出 | 溢出 |

`railRoom` = 「聊天正文右缘 ～ 聊天区右缘」那条空当，两头各让 `Z.gap`。
正文右缘由 `contentRightOf` 量（取所有 `[data-chat-turn]` 里最靠右的那条）。

- ⚠️ 量不到正文右缘时**不能当作"随便长"**，要退回"到聊天区左缘为止"（`content = 0`）——
  那至少挡住了"从屏幕左边长出去"这一半。
- ⚠️ 压到底还是塞不下就**让它超出去**。一棵糊成一团的树比一棵探出去一截的树更没用。
- ⚠️ 压列距时只保证"两个圆点分得开"，不看框有多宽 —— 带框的自定义字会叠到隔壁列上
  （youli42 报的 issue #1：「内容2」压在「1」上）。修法不是不压，是**画的时候按压完的列距
  重截**：`glyphSpanFor(lane, laneGap, dotSize)` 算出这一列还能摊几倍宽，交给 `shapeSpec`
  当 `span`，装不下的字多截几个加省略号，框跟着窄回去。布局（`widestOf`）仍按全宽算，
  空间够了列距自然撑回去；没压的时候算出来的画法逐像素不变（test-layout 用例 7）。
  截字到框缩成一个正方块（`GLYPH_BOX`）为止。
  **画在这一屏上的字框现在改按它那一行的空位截**（下面「自定义字：按"这一行"的空位摊开」），
  按列距截只剩给不在 `slotOf` 里的退路。
- ⚠️ 再往下（列距压到"两个圆点刚分得开"，比正方块、星星、菱形都窄）：把整个形状
  **等比缩小**到塞得进 `列距 − 间隙`，最小缩到一个圆点那么大（`shrinkToLane`）——
  这时它和圆点一样只剩两像素缝，但不叠。连线的让位跟着缩（走 `reachFor` 的 `grow`
  口子，和形状缩小是同一回事）。用户 试出来的极端情形，同一条用例钉着。
- 列距本来就跟着最宽的形状长（上一节），岔路一多再挂几个宽图标，树能一路长到盖住正文 ——
  这条限位就是为那个场面准备的。
- 全都放得下时，这一整套算出来和不设限逐像素相同（test-layout 用例 2 钉着）。

### 给树留一条带子：把正文栏往左挤（`railBand` / `installBand`）

用户 2026-10-05 报的：屏幕很宽，宿主把正文栏居中，左右各空一大块，可树只能挤在右边那一块里
（`railRoom`），同层三个节点自定义字就只剩「…」。他的提法：聊天区右侧划一条看不见的分隔线，
线右边整条归树，正文在线左边居中，线能拖。

做法只有一条 CSS：`[data-conversation-scroll], [data-composer-seat] { padding-right: <band>px }`
（`hooks.js` 的 `installBand`）。正文栏是 `max-width + margin: 0 auto` 居中在容器里的，容器右侧
垫出 padding，它就在剩下的宽度里重新居中 —— 正文不变窄、两边仍对称，右边却多出整条带子。
输入框那一格同样垫，否则正文和输入框错开半条带子。样式表一摘就全恢复，不碰宿主别的布局。

- 宽度是设置 `railBand`（默认 240px，0 = 不垫）；树左边那条分隔线（`Rail` 里的 `handle`）
  按住能拖，拖的时候用本地值跟手，松手才写设置。实际宽度经 `bandWidth` 夹：不超过聊天区一半、
  不超过 `BAND.max`。
- 带子垫出来之后 `railRoom` 自然变大（它量的是正文右缘到容器右缘），列距就不压了 ——
  树的落位、省略、字框借空位（下一节）一行都不用改。
- ⚠️ 宿主自己也有一对拖正文宽度的把手（`widthHandle`，改 `--dsh-chat-user-width`），和这条带子
  不冲突：那个改正文多宽，这个改正文居中在哪一段里。

### 列距不再被字框撑开：字框的宽度归它那一行管（2026-10-05）

用户 看了 0.3.0 的树说：这像 Excel —— 改了 E8 一格的宽，E10 也被迫跟着改。一个节点挂了四字标签，
整棵树每一列都撑到那么宽；而另一行里明明左右都空着的字框却被截成「…」。

两处改：
- `widestOf`（rail.js）算列距时，自定义字只按它缩成一个方块的宽（= 框高）计，**不按全宽**。
  列距于是只由圆点 / 星星 / 多边形决定，树整体紧凑；字框要多宽去问它那一行（`rowSlots`）。
- `GLYPH_SPAN` 从 3 em 放到 10 em，只剩"再长也别离谱"的兜底。真正截字的是行里的空位：
  同一行左右有邻居就少画几个字，没邻居就摊开。
- 从这一行**经过**的竖线（别的分支往下走的那条）也当成 1px 的占位塞进 `rowSlots`，字框不会盖到它上面。
  横线只出现在父节点那一行，由"自己的拐角并进核心"那条管。

留了带子（上一节）时树只许在带子里长：`room = band − 2·gap`，不再借正文旁边的空当 ——
树跑到分隔线左边去，分隔线就没意义了。拖分隔线松手后，本地值一直顶到设置真的变成那个数
（`bandPending`）才放手，不然会先闪回旧宽度再跳到新的。

### 别的插件盖在聊天上面时，树要跟着收起来

导轨是 `position: fixed` 的全局浮层，只认聊天容器的 `getBoundingClientRect()`。
别的插件（`better-sidebar` 这类）把侧栏**盖**在聊天上面时，聊天容器还老老实实待在原地、
尺寸一点没变 —— 于是屏幕上已经看不见一句对话了，却还有一棵树孤零零挂在那儿。

`isCovered` 不认任何具体插件，只问一句"**这块地方现在谁在最上面**"：
在聊天区里打四个点，`elementFromPoint` 回来的要么是聊天区自己（或它的子孙），
要么是它的祖先（＝点落在空白处，上面没人），**两样都不是**就说明有个兄弟子树压在上面。

- ⚠️ 必须**四个点全被盖住**才算盖住。只挑一个点的话，一个气泡提示、一个下拉菜单飘过去
  就会把整棵树闪掉。
- ⚠️ 导轨自己不算遮挡（最外层挂 `RAIL_MARK`，探针认得出来），否则会来回闪。
- 侧栏是"挤"而不是"盖"的那种（真把聊天区改窄了）不需要这条：容器 rect 跟着变小，
  `ResizeObserver` 那一路本来就跟得上，空当也跟着变窄，居中自然退回贴右缘。

### 切到 Trajectory 页签时，树也要收起来

宿主把「聊天 / Trajectory」做成**同一块滚动容器里的页签**：`conversation.view` 是个
list 插槽，`ConversationSession` 用 `{ only: active.id }` 一次只挂一个；聊天是 ui-chat
注册的 `id: "chat"`，Trajectory 是 ui-trajectory 注册的 `id: "trajectory"`。而
`[data-conversation-scroll]` 在外面一层的 ConversationRoot 上，**常驻**。所以切到
Trajectory 后容器还在、尺寸也没变，上面"量不到聊天区 = 收起"和"被盖住 = 收起"两条都
不触发，一整屏 trajectory 上面还叠着一棵树（用户 提的）。

宿主没把"现在是哪个页签"写进 DOM（tab 上只有 `aria-selected`，没有 id），存的是
per-session 的 localStorage 偏好，两边都不适合当依据。`otherViewShown` 只认聊天自己：

| 容器里有什么 | 判定 | 场面 |
|---|---|---|
| 找得到 `[data-chat-flow]`（ui-chat ChatView 的正文栏，一轮都没有它也在） | 聊天在，露着 | 正常聊天 |
| 找不到，但除了 `[data-composer-seat]` 之外还挂着别的子代 | **别的页签**，收起 | Trajectory，或以后再加的页签 |
| 找不到，容器里只剩输入框（或空着） | 不算，照常 | 空白会话的欢迎页；切会话时聊天子树刚卸掉的几帧 |

- 第三行是关键：`ConversationSession` 在空白会话上直接 `return null`，那时容器里只有
  输入框。要是把"没有聊天"一律判成收起，新开的空分支就会让整棵树消失，直到你打出第一句。
- 判法不认 `[data-trajectory-scroll]`，以后宿主再加什么页签都一样收。
- **切页签时容器尺寸不变**，`ResizeObserver` 不响，光靠 800ms 轮询树会在 trajectory 上多挂
  快一秒。所以 `useChatBox` 另挂一个 `MutationObserver`，盯容器和它每个直接子代的
  `childList`（页签本体换在子代 viewArea 里面；欢迎页变有页签是容器自己的子代变了），
  一换就重量。**不盯 subtree** —— 那会跟着流式输出每个 token 响一次。
- 两代宿主（0.1.5 网页版 / 0.2 桌面版）这几个记号都在，见 NATIVE-BASELINE.md 末尾。

test-layout.mjs 用例 8 钉着这张表。

### 省略（`elide`）

> ⚠️ 本节是 0.3.1 的旧 `elide` 现状，v1 的 rail 已改用 `window.js` 的 `windowView`；
> 保留这节只给旧函数 / 旧测试定位，不要再往新渲染里接。

裁完要把 `depth` **重新压实**成连续的 `row`，否则藏了节点也腾不出地方，等于白做。
`rowOf` 就是干这个的；上限 = 0 时 `row === depth`，整套退化成老画法
（test-elide.mjs 用例 3 钉着这条）。

**两种量法，一个出口。** `elide(nodes, anchor, limit, mode)` 只管把"谁离多远"算成一张
`Map<node, away>`，淡出、压行、计数都共用后半段：
- `stepsAway`（`mode` 不是 `'depth'` 时）—— BFS 走 parent/children，树上的无向步数。
- `layersAway`（`'depth'`）—— `|node.depth − anchor.depth|`，**不看连通性**。

为什么要第二种：按步数量时，隔壁分支上和你**同一层**的节点得"爬回岔路口再下来"，
常常差二十几步。于是屏幕上明明并排的一横排，一个在一个不在，观感很怪
（用例 11 拿一棵同层差 20 步的树钉着这条）。按层数量就没这个问题 ——
一横排要么整排都在、要么整排都不在。所以默认是**按层数 18**（2026-10-04 从 10 调上来的：
18 层在普通屏幕高度下还压不到最小行高，而 10 层经常只剩半屏树；按步数那档同步改成 10–60、默认 30）。

⚠️ 两个上限**各存各的字段**（`visibleDepth` / `visibleRadius`），来回切量法不会把对方
的值冲掉。读哪一个只由 `visibleMode` 决定，兜底全都收在 `visibleRange()` 里 ——
rail 和设置卡共用这一个出口，免得两边各兜各的（用例 13 钉着）。

⚠️ 基准点是**正在看的那一轮**，所以滚动会让可见集变化、树跟着重排。这是功能本身决定的，
不是 bug；嫌晃就把范围调到"不省略"。

### 窗口化显示与折叠树（v1 已实现固定行高/行窗口/浏览/带子、px 尺寸、折叠树）

> 状态：v1 已落地固定行高、行窗口、浏览态、顶部上下文、带子收缩、px 尺寸设置
> （`rowHeight` / `dotSize` / `laneWidth` / `iconSize`），以及折叠树的第一版
> （`graph.js` 的 `foldBranches`：分支 N 标识、省略段节点、强信号豁免）。
> 实现时**先删旧路径再换新路径**，不要两套量法并存。

#### 纵向：固定行高 + 行窗口

行高不再由"可用高度 ÷ 行数"反算，而是用户设置：

- `rowHeight`：最终像素高，范围 8–48px，默认 24px；
- 行高、点径、列距、图标字号都直接用 px。`nodeScale` / `iconScale` 已删除；
  行高不再参与"可用高度 ÷ 行数"的压缩；
- 点直径取 `min(dotSize, rowHeight − dotPad)`；`dotPad` 不超过 `rowHeight × 0.25`，
  否则 8px 行高 + 大字号会把点算得比行还高，直接重叠；
- 8–11px 是紧凑档，设置卡里提示"会明显拥挤"，但允许，用户主动选的密集视图不该被偷偷改成 12px。

`visibleDepth` 的语义从"离当前轮几层"改成"**窗口总行数**"，界面文案改"显示行数"：

- 范围 6–80，最后一档 `0 = 不限制`，默认保持 18，后续由用户自调；
- 窗口以焦点所在行为中心，头尾夹紧：

```
totalRows = 折叠后图里不同深度的行数
capacity  = floor(available / rowHeight)
requested = visibleDepth === 0 ? totalRows : min(visibleDepth, totalRows)
start     = clamp(focusDepth - floor(requested / 2), 0, totalRows - requested)
```

分三种落位：

| 条件 | 落位 |
|---|---|
| `requested ≤ capacity` | 行高固定，`treeHeight = requested × rowHeight`，整块在可用高度里垂直居中，不滚动 |
| `requested > capacity` | 占满可用高度，只画 `capacity` 行；`scrollRow` 在 `0 .. requested − capacity` 内移动 |
| `visibleDepth = 0` | `requested = totalRows`，超过容量时同样占满高度，滚轮可一直滚到最早一轮 |

"居中"指整个窗口块居中，不是焦点永远在屏幕正中。焦点在窗口内的位置由 `start` 和初始
`scrollRow` 决定，靠边时自然夹紧。

**不再有"压到 rowMin 8px 再溢出"这一档。** 超出容量只改变视口位置，不改变行高；只渲染
视口内的行，整张图仍在内存里。

滚轮规则：

- 只要当前折叠图的行数比窗口长（`totalRows > viewportRows`）就接管滚轮；窗口始终保持设置的行数，只移动它在行索引上的起点；不把窗口放宽到整棵树；
- 每次滚轮移动的行数由设置项 `wheelStep` 决定（默认 3，范围 1–20）；不再额外画滚动条，避免和聊天区滚动条混淆；
- 滚轮固定当前 `visibleDepth` 行窗口，只移动窗口在行索引上的起点；滚轮不改焦点，所以折叠图不会随滚动重算；行索引由 `window.js` 的 `indexView` 计算；
- 滚轮改 `scrollRow`，不改 `activeTurn`；**滚的时候不退出浏览态**；
- 点任一节点 `jump` 到该轮的对话记录，**保持浏览态**，焦点换成这个节点；
- 聊天滚动 / 新消息不改变浏览焦点，也不把窗口弹回末尾；
- 导轨保留自己的双 V 按钮（`︾`）：回到**整棵树**最新一轮；原版聊天的返回只回到本分支最后一次，两者语义不同；
- 切走会话（侧栏换会话）才被动退出浏览态；
- 触摸设备没有滚轮，给"更早 / 更晚"两个按钮或上下拖动兜底。

实现锚点：

- `window.js` 的 `indexView(nodes, anchor, { rows, capacity, start })` 是纯函数：`rows` 是设置里的固定窗口行数（0 = 全部），`start` 是窗口在行索引上的起点；返回 `shown / rowOf / scrollMax / viewportStart`。
- `rail.js` 在浏览态把滚轮事件绑在导轨外层元素上，而不是 `document`；effect 依赖包含导轨挂载后才会稳定的布局值，避免首帧 `shellRef.current === null` 后再也不绑定。
- 滚轮只改 `scrollRow`、`browse`、`wheelMode`；不重建 graph，不改 `activeTurn`。折叠图在浏览期间保持不变，因此 N、省略数字和关键节点标记都不会在滚动时抖动。
- 不额外画滚动条；靠固定窗口和导轨位置本身表达当前位置。

#### 顶部上下文与带子收缩（v1）

- 窗口顶部被截断时不写文字提示，也不做淡出；节点一律正常大小 / 正常透明度。
- 顶行如果正好是分支头的下一行（只剩 `…n…`），窗口向上补父行 / 分叉点，优先把 `┌` / `┬` 露出来；
  这是 `window.js` 的 `liftStartForHeads`，只对分支头和省略段生效。
- `railBand` 是**上限**，实际带子宽度 = `min(设置, 自然树宽 + 两侧留白)`；
- 只在 graph 变化（回答到达 / 换焦点导致重拉）时重算，不在滚轮 / hover 时重算，避免带子左右跳；
- 树窄时聊天区拿回空白，树宽时按设置的上限压缩列距。

#### 横向：分支关联度与折叠

"按步数"废弃，但它的直觉保留：**只展开和当前焦点相关的支线，其余折起来**。度量从
"节点 BFS 步数"改成"分支关联度"。

> 历史逻辑：`stepsAway` 从焦点节点沿 `parent / children` 做无向 BFS，父 / 子都算 1 步，
> 兄弟分支要绕共同祖先，通常 2 步以上。它的问题是把"节点在图上离多近"当成"对话上多相关"：
> 同一层的兄弟分支可能差二十几步而消失，当前链上很久以前的节点却因为只差一步一直保留；
> 更表达不了"这条分支是在 15 轮前分叉的"。所以保留"折叠"直觉，换掉度量。

当前路径 / 主链的可见窗口：

- 最后提问前 5 个节点（随最后提问移动）；
- 显式点选时，焦点所在链前后各 3 个节点；
- 其余只保留关键节点：提问、未读 / 运行、收藏 / 标注、本次足迹、锁定分支；
- 连续被隐藏的节点折成数字省略段；点数字打开列表，点开后仍然用数字折叠。

其他分支按"呈现哪些分支"判断：

1. **强信号**：正在运行、有未读、被收藏、被改过名或有标注的分支；
2. **无关键节点**：一律不画节点，只在分叉点下方的连接线上留 N；
3. **列预算**：`maxBranchColumns` 按真实列数收口；自动展开的分支超预算时先降级成 N。
   手动展开的分支和当前链自身允许超预算。

**折叠必须发生在 `buildGraph` 之前**：

1. 先由 `conversationOf` / `visibleTree` 拿到本树的会话；当前会话的祖先链即使被归档 / 不在列表里，也要补进可见集，保证旁支能追到根节点；
2. 算出"展开分支"集合，补上所有展开分支的祖先闭包；
3. 没有进入展开集合的分支，不删数据，只在分叉节点上记一个 **N 标识**（`branchRoots`）；
4. 用折叠后的树建图、排紧凑列；
5. 排完列后若 `maxColumn` 仍超过 `maxBranchColumns`，把分数最低的自动展开分支降级成 N，重排列；手动展开的允许超预算。

> ⚠️ 不能等 `buildGraph` 排完列后按列号硬切。那样会留下空列、断线，或者把当前路径
> 所在的那一列误折叠掉。折的是"整条会话分支 + 它的子树"，不是单个节点或单列。

N 只是挂在真实分叉节点上的**标识**，不是节点：不占一行、不参与 fork / 收藏 / 改名 /
删除，也不写 `shape.json`。点击它只把**这一层**被折的分支加进展开集合，下一帧重新建图；
下一级分叉仍然是 N，不会因为父分支展开就自动撑开，必须再点下一层的 N。

折回时除了把整条子树从图里收走，还要从 `expanded` 移除对应根，并让 `visit` 跳过已经
放进 `removed` 的子节点。否则压缩阶段仍可能在已删除的父节点下补一个 gap，最后作为
一个孤立的 `n` 落到 rail 最下面。

**焦点路径压缩**：显式点选（`focusMode`）后，焦点链也套用同一套窗口：焦点前后各 3 个节点 + 最后提问前 5 个节点 + 关键节点；焦点往下若没有同会话延续、但只有一个真实孩子，会跨到 fork 子会话继续追；如果焦点本身是分叉节点，它的每条直接分支也各向下带 3 个节点，避免点中分叉后下面一片空白。`mainline` 在这里只是路径，不再逐点保留。滚轮只移动纵向窗口，不会触发这段重折。

**撤回的废弃支线**：默认按低优先级处理，只留 N；如果它本身是焦点、被收藏、
有未读，或者用户手动展开，则按普通分支呈现，并保留"撤回"标记。理由：撤回的轮次已经
不在当前对话里，不是"可以往哪里去"的正常路径；但它仍是历史，不能静默丢掉。

#### 折叠表示

只决定"展开哪些分支"还不够，分支内部也不能一条直线全画出来。用两类合成节点压缩：

1. **省略段节点**：一段没有结构意义、也不在焦点附近的轮次，折成一个数字节点，数字是
   被省略的真实轮数；直接用数字，不加省略号，超过 9 轮写小写 `n` 以避免撑宽节点。
   例如次要分支上只有一个关键节点：
   `12` → **[关键节点]** → `7`，表示前面 12 轮、后面 7 轮被折起。
2. **分支标识**：一个分叉点下有 N 条分支没有展开，不在左侧画节点，在分叉节点的**竖向连接线**上
   画短杈 + 粗体数字；统一放在连接线**右侧**，即 `├N`，越过 9 条写大写 `N`，与轮次的 `n` 区分。

连接规则：

- 省略段节点和真实节点之间直接用**竖向连接线**：不画三个圆点，也不补横段（横段会让列距大时出现很长的线）；数字本身不带 `…`，仍读作 `…n…`；
- 分支标识是“连接线—短杈—数字”：1–9 条显示 `3`，超过 9 条显示 `N`；数字表示被折的分支条数，不是轮次。横线用主干线色。
  标识不再从节点右侧往外伸：右侧常常就是当前链或其它列的节点，横线会直接压过去；现在挂在节点下方半行的竖向连接线上，统一朝右。

**标识的排版与颜色**（改这里之前先看 `rail.js` 的 `lineInk` 和 `summaryFontOf`）：

- **轮次用小写 `n`，分支用大写 `N`**。省略段超过 9 轮由 `graph.js` 直接写成 `n`；分支超过 9 条由
  `settings-model.js` 的 `branchMarkText(count)` 只返回数字 / 大写 `N`，横线由 `rail.js` 画。不要在两处各写一套判断。
- **字号只认一个出口**：`summaryFontOf(tuned)` 取设置里的 `iconSize`，再大一档（例如默认 13 → 14），
  夹到 8–20px。省略段和分支标识都用它；行高取 `round(markerPx * 1.25)`，文字垂直居中，不再写死
  10/11/12px。上限 20px 是因为标识的行内宽度只有 20–26px，再大就会压到相邻列。合成节点没有
  `plain*` / `l2*` 等状态覆盖，只读全局值。
- **颜色只认 `lineInk(active)`**：当前路径上的连线走 `fade(theme.currentColor, 0.6)`，其余走 `C.line`。
  省略段的线、数字和分支标识都读同一个函数；省略段看父节点或下方孩子在不在路径上，分支标识看
  同列可见孩子的 `active`（没有孩子才退回父节点）。标识和它坐着的那条线不许出现两个颜色。
- **几何**：省略段文字以列心居中（`left: x` + `translateX(-50%)`），不占额外列；分支标识挂在节点下方
  `rowH / 2` 的竖向连接线上：竖短杈贴着列心，横线统一朝右，数字在横线末端（`├N`）。
  横线只保留起笔：`lineW = max(3, round(markerPx * 0.35))`，数字从 `x + lineW + 1` 开始，
  不再从节点右侧一路伸到下一列；10px 字号下横线只有 4px，数字落在相邻节点列之间的空处。
  展开中的分支不在右侧加符号；折回热区就是实际的 `┌` / `┬`（子列拐角 + 分叉节点边缘），点任意一处折回；
  如果分叉父行被窗口裁掉、两个拐角都画不出来，则在分支头节点自身上再补一个折回热区，
  避免“头在、点不动”。这样折叠符号和分支头都在右侧竖线附近，不再有第三个 `−`。
  横线颜色与主干线段一致；不额外画圆，圆只表示真实节点。两者都保留原来的命中区
  （`hitW × rowH`），点击仍打开同一个折叠列表；不参与 fork / 收藏 / 改名 / 删除。
- **不改数据**：`n` / 分支数字只是渲染派生，`/outlines`、`shape.json`、旁车都不写。

哪些节点算"关键节点"、值得从省略段里露出来：

- 焦点节点本身；
- 当前链上的最后提问前 5 个节点、显式焦点前后 3 个节点；窗口外的当前链轮次也折成数字；
- 分叉点、话题边界、压缩 / 折叠节点；
- 未读、运行中、收藏、有标注的节点；
- 本次导航点过、最后点开的节点；
- 最后一次提问的节点；
- 分支的第一个自有节点。

其余连续轮次合并成一个省略段节点。没有关键节点的分支只留第一个节点，后面全折成数字；
有关键节点时，关键节点前后各自折成数字；窗口外的尾部也从省略段列表里进入。
展开中的分支头本身不是关键节点时也必须保留：它的父节点在 `pathKeep` 里只保证分叉点还在，
分支头被 `compactPath` 折掉就会直接以 `…n…` 开头，`┌` / `┬` 一起消失，看不出它从哪岔出。
窗口顶行如果正好落在分支头的下一行，`window.js` 会向上补父行，优先露出分支头而不是省略段。

三类导航关键节点都要保留在展开集合里，并用不同图例区分：

- 淡绿实心方：最后一次提问；
- 细蓝框：本次导航点过；
- 粗蓝框：最后一次点开。

三类都用绕节点一圈的方块，不再用 `A` / 圆圈等附加记号；同一个节点可叠加多个框。

关键节点统一写在图节点的 `keyNode` / `keyReasons` 上，折叠只认这个字段：

- `mainline`：从根节点到树里最后一次**提问**的整条链；它只标记定位骨架，实际显示仍受最后 5 节点窗口约束，显式点选时再加焦点窗口；
- `question`：树里最后一次提问的节点本身（用来画淡绿方块；新节点即使 `prompt` 还没写入，也立刻成为最后提问，不等回答）。跨会话按墙钟时间比，不按 `seq`——子会话从自己的 `seq` 1 重新数，拿它和父会话的 `seq` 比会让旧父分支永远占着最后提问；
- `navigation`：本次导航点过 / 最后点开 / 手动展开的分支首节点（折回时移除）；
- `favorite` / `marked`：用户标星或改过名；
- `unread` / `running`：未读 / 正在跑；`running` 只标该会话最后还活着的节点；

普通分支首轮节点、压缩节点不自动算关键节点；但**手动展开的分支首节点**要算 `navigation` 关键节点，折回（从 `expanded` 移除）时下一帧自动退出清单。话题边界暂时也不参与关键节点判断。发送后只新增这个提问节点；回答到达后再按新数据重算整棵树。

实现顺序：`buildGraph` 先连节点、算 depth，再给每个真实节点写 `keyNode` / `keyReasons`，最后才调用 `foldBranches`；`foldBranches` 的 `isKey` 只认这个字段，不再在折叠里重复判断 unread / favorite / running。`keyReasons` 里 `mainline` 只参与骨架判定，`favorite` / `marked` / `unread` / `running` 参与分支强信号；`navigation` 只画足迹，`question` 只负责淡绿方块。手动展开的分支才用 `isSignal` 保留 navigation / question 节点；普通分叉点不再自动成为关键节点。
足迹按分支会话记账：本次导航点过多个分支时，这些分支不因足迹自动展开；手动展开后才用 navigation 作为保留点。切换分支不会清空足迹；同一棵树里出现新轮次（seq 增长）时，树内所有会话的足迹一起清零，不按单会话各存一份。戳的计算先 `indexOf` 建一次索引再逐条 `treeOf`，不要在每个会话里重建 Map。

点击规则（已定）：

- 单击省略段数字：打开局部列表；列表与普通节点 tip 同要素（`#编号`、`T话题`、撤回 / L2 / L1 / 压缩），
  提示单行截断；
- 单击 N：把被折的分支加进展开集合，下一帧显示其第一个节点；
- 导轨上点真实节点、或在折叠列表里点真实节点：都经 `markVisited` 记入足迹；新提问由 `question` 原因记入，渲染只认 `keyNode`；
- 列表不设表头，没有“返回 / 关闭”；鼠标移出数字和列表后自动收起，触摸设备点空白处收起；列表超过可用高度时自己出滚动条；
- 鼠标移到省略段数字上时直接打开列表，列表贴着数字打开（`foldAnchor`），和普通节点 hover 看 tip 的节奏一致；触摸设备保持点击；
- 展开中的分支不加额外符号：折回热区就是实际的 `┌`（子列拐角）和 `┬`（分叉节点边缘接缝），
  title 为“折叠分支”；点 `┌` 或 `┬` 都只折当前这一条，多条展开就一条条点；加入 `collapsed` 后
  优先于未读 / 收藏等强信号，下一帧折回 N；窗口补父行保证分支头不会被顶出视口；
- 原因：就地展开很容易误触，展开后焦点节点被挤出视野，而"折叠回去"没有自然手势；
  侧栏列表天然可滚动、可关闭，不会改变导轨当前窗口；
- 列表里点真实节点跳转；展开后的分支后续仍用数字节点折叠，点数字可继续展开；
- 单击真实节点仍按现有规则跳转；双击保留给"跳到并钉住"。

#### 横向宽度

`railBand` 继续作为**最大预留宽度**，避免聊天区随分支增减来回跳；实际宽度仍然由内容决定：

```
railWidth = edge + keptColumns × lane
lane      = max(Z.lane, 最宽形状 + Z.laneGap)
```

规则改成：

1. 列距保持可读，**不再为了塞下所有列而压到下限**；
2. 当前链的非关联分支、以及超出预算的分支，全部折成**分支 N 标识**，不再各占一列；
3. N 标识不占新的展开列，挂在分叉点的行内，但它的宽度计入 `railWidth`；
4. `railWidth` 超过 `railBand − 2 × gap` 时，先把最低分的展开分支降级成N 标识，不压列距；
5. `maxBranchColumns = 0` 表示不限制展开列，但屏幕放不下时仍按关联度折叠；
6. 当前链自己超过 `maxBranchColumns` 时**不折叠当前链**，允许超预算并在诊断里提示；
7. 只有"当前链 + N 标识自己都放不下"时，才允许退回压列距 / 溢出的极端兜底。

`maxBranchColumns` 建议默认 5，范围 1–12，`0 = 不限制`。叫"最大展开分支列数"而不是
"最大分支数"：一条分支自己再分叉会占多列，按分支数设上限和实际宽度对不上；N 标识
本身不占展开列。

#### 设置

| 字段 | 界面 | 初始值 | 说明 |
|---|---|---|---|
| `rowSpacing` | 行间距 | 13px（2–40） | 相邻节点的距离；实际行高 = 行间距 + 节点直径 |
| `dotSize` | 节点直径 | 11px（6–20） | 普通圆点直径；压缩 / 收藏形状按比例画 |
| `laneWidth` | 列距 | 17px（10–40） | 相邻列的基准间距；形状更宽时按最宽形状让位 |
| `iconSize` | 图标字号 | 13px（8–32） | 单字符 / emoji 的绝对字号；折叠标识也跟它走（8–20px 夹紧）；各状态覆盖项也改 px |
| `visibleDepth` | 显示行数 | 18（6–80，0 = 不限制） | 固定窗口总行数；滚轮只移动窗口在行索引上的起点，不把窗口放大 |
| `wheelStep` | 滚轮步长 | 3（1–20） | 每次滚轮移动的行数 |
| `maxBranchColumns` | 最大展开分支列数 | 5（0 = 不限制） | 关键分支的横向硬上限；N 标识不占展开列 |
| `railBand` | 会话森林占位宽度 | 240px | 仍是最大预留宽度，不是实际树宽 |
| `favoriteDefault` | 默认收藏标记 | `star` | 点 ☆ 时使用；类别固定为星形 + CSS 图形 + 图片 |
| `favoriteTintOnly` | 收藏只改颜色 | 关 | 沿用节点原形状，只套收藏色；关掉才替换成收藏标记形状 |
| `favoriteImage` | 图片收藏类别 | 空 | 最后一个收藏类别使用的图片 |
| `showTopicBoundary` | 显示话题边界 | 开 | 关掉后不画折痕、恢复断边；只影响导轨，不改 `topicStart` 数据 |

删除：

- ~~`nodeScale`、`iconScale` 以及各状态 `*IconScale` 的百分比语义，改成上面的 px 字段；~~
  已实现：`dotSize` / `laneWidth` / `iconSize` 与各状态 `*IconSize` 都按 px 存；旧值不读取；
- `visibleMode`、`visibleRadius`（host schema + 浏览器 `FIELDS`）；
- `STEPS`、`stepText`、`isMode`、`VISIBLE` 的 step 分支；
- `elide.js` 的 `stepsAway`；
- 设置卡的左右两半选择器、`diagnose.js` 里的步数读数；
- `test-elide` / `test-contract` / `test-ui-settings` 里的按步数用例。

不写迁移：旧 `visibleMode` / `visibleRadius` / `nodeScale` / `iconScale` 不再读取；
新字段缺省就用上面的默认值。旧值不解释、不换算、不保留"旧语义"分支。

#### 施工入口

- 设置：`src/client/const.js`、`src/host/settings.js`、`src/client/settings-model.js`、
  `src/client/ui-settings.js`；
- 窗口：`src/client/window.js`（容量 / 焦点窗口 / 窗口内滚动）、`src/client/elide.js`、
  `src/client/geometry.js`、`src/client/rail.js`；
- 折叠：`src/client/tree.js`（展开集合、关联度、省略段 / 分支标识模型）、`src/client/graph.js`
  （接受合成节点；不能只靠过滤 sessions；`gap.label` 在这里定 `n`）；
- 标识文案 / 字号：`src/client/settings-model.js` 的 `branchMarkText` / `summaryFontOf`；
- 渲染：`src/client/rail.js`（`lineInk`、省略段 / 分支标识、省略点）、`src/client/geometry.js`
  （标识占位、省略记号、连线规则）；
- 测试：折叠模型看 `test-fold-tree.mjs`；标识大小写、字号和既有图例行为看 `test-marks.mjs`；
  窗口 / 行索引看 `test-window.mjs`；
- 现有 `/outlines` 和 `shape.json` 不动；只新增按需的 `/detail` 路由。

### 鱼眼淡出（`FADE` / `fisheye`）

> 0.3.1 起 rail 改用 `window.js` 的行窗口，节点不再按距离缩放 / 淡化；
> 本节的 `elide` / `fisheye` 只留给旧测试和兼容，不再参与 rail 渲染。

边界不硬切：最外 `FADE.rings`（2）圈越画越小、越画越淡，到上限处正好消失。
`elide` 给每个留下来的节点算一个 `dimOf`（0 = 正常，往外每圈 +1），
`fisheye(level)` 把档位翻成 `{scale, alpha}`。

**以前是在剪断处画一个「⋯」，推翻了。** 两个毛病：`⋯` 是**文字**，和整张图的几何语言
（点＋线）不是一套，糊在一堆小圆点里很扎眼；而且它只说"这里断了"，不说断得有多软。
换成鱼眼之后边界处没有任何新元素，树自己淡下去。连带删掉的还有 `Z.ell`（那个字的字号）
和顶底各一行"放省略号"的空行。

⚠️ **淡出圈吃的是上限自己的最外层**，不是往外多画两圈。「12 步」说的就是最远画到 12 步：
第 10 步以内正常，第 11 / 12 步淡出；按层数那一档同理。写成 `limit + rings` 会让设置说谎，
还凭空多占两行 —— 导轨本来就在压行高（用例 4 拿独立 BFS、用例 12 拿独立层差钉着 ≤ limit）。

⚠️ 淡是**乘**在原有透明度上的。路径外的点本来就只有 0.4，直接赋值的话最外圈反而比
路径外的普通点更亮，**越远越显眼**，正好反了（用例 4b 钉着）。

⚠️ 上限比 `rings` 还小时（配置文件里手改出来的）要夹一层 `min(away, …)`，
不然连基准点自己都会被淡掉 —— 你正看着的那一轮必须永远是实的。

⚠️ 让开量（`reachFor`）要跟着 `scale` 缩。点画小了线不跟着多连一截，边界那两圈就是
"点和线各空一截"，看着像没接上。

滑上去把淡出撤掉，但**不改尺寸** —— `size` 决定 `left/top`，一变整个点就跳一下，
`transition` 只过渡 `transform`/`opacity`，拦不住这种位移。放大交给已有的 `scale(1.4)`。

代价说清楚：一棵正好长到第 12 步就到头的树，末端也会淡，看着像"后面还有"。换成
"只有真被砍了才淡"的话，同一行里会出现一个亮叶子挨着一个淡节点，更怪。按距离淡是鱼眼的
本义（远＝不重要），不是"外面还有东西"的信号。

### 设置

host 半用 `ctx.inject(['settings'], …)` 注册 namespace `dsh-session-forest`（**不能**写进顶层
`inject`——没挂设置提供方的部署会让整个 fiber 永远 pending）。浏览器半用
`ctx.settingsScope.bind({namespace:'dsh-session-forest'})` 读写，并把卡片注册到 `settings.plugin.item`。

宿主只在「host 服务了这个 namespace」**且**「有卡片认领它」时才渲染，所以 host 半没重启时
卡片整个不出现，前端自动退回默认的「显示 18 行」—— 这也是为什么改完 `index.js` 必须重启 dsh。
**反过来说：卡片只要出现了，就证明 host 注册成功了**，这时候再出问题一定在前端。

卡片外观照抄 `ui-settings-plugins` 的 `PluginCard` / `fields`：外层 `<li>`（宿主铺的是
`<ul>`）、16px 圆角、点标题行展开、14px 折角箭头转 180°。颜色一律走 `--dsw-alias-*`
变量而不是写死色号，换主题自动跟随。

### 设置：两代宿主

上面那套是 dsh 0.1.5 的。**dsh 0.2（桌面版 0.2.0-rc.1 起）把设置整个换了**（2026-09-29
实探桌面版）：`settings.register`、浏览器半的 `settingsScope` 服务、`settings.plugin.item`
插槽三样全没了，换成 ——

| | 0.1.5 | 0.2 |
|---|---|---|
| schema 从哪来 | `settings.register(ns, schema)` | 插件 `export const Config`，宿主自己读（`dsh-settings` 的 `schema(entry)`） |
| 值存哪 | `$DSH_HOME/settings.yaml` 按 namespace | profile `cordis.patch.yml` 里**这个 entry 的 `config`** |
| 浏览器半读写 | `settingsScope.bind({namespace})` | `configForms.get(entryId)`，返回的东西**形状一样** |
| 卡片挂哪 | `settings.plugin.item`（按 namespace 派发） | 没有对应物：插件管理页按 schema 自动出一张表单；我们另挂一节 `settings.section` |

三条硬约束：

- **字段必须标 `meta.volatile`**（`settings.js` 的 `live`）：宿主只把 volatile 字段投影成
  表单（`volatileForm`），没标的既不显示、写了也被拒（"Config field … is not volatile"）。
  标了之后改值不会重挂插件 —— cordis-plugin-loader 的 `_commitVolatile` 见 fiber 的 config
  里没有 volatile 引用就直接算提交（我们用的是 npm 版 schemastery，不生成引用）。
  只准标**字段**，别标整个 object：宿主要"固定的对象路径"。
  **代价：快照里的 `value` 写完不更新**（它投影自 fiber 的 config，要重启才追上），
  只有 `user` 层是新的。所以 `settingsStore` 按 `user` → `base` → `value` 取值，
  不能只读 `value` —— 只读它就是"卡片标着已修改、树纹丝不动"（2026-10-01 沙盒复现并修掉）。
- **namespace = entry id**。0.2 的表单按 cordis entry id 分组，所以 `SETTINGS_NS` 必须和
  `cordis.patch.yml` 里 `insert` 的 id 一样，`configForms.get` 要的也是它。
- **认服务，不认版本号**。host 半看 `settings.register` 在不在；浏览器半两条 `ctx.inject`
  （`settingsScope` / `configForms`）都挂，哪个服务在哪条跑。cordis 的 inject 要的服务
  不全就静默等着，所以另一条永远不跑，不会双份。

自动出的那张表单没有色板和形状预览，所以我们仍在设置导航里挂一节「会话森林」
（`settings.section`，id 同 entry id）放原来那张卡；这时卡的根元素换成 `<div>`
（`props.section`），并且默认展开 —— 整节就它一张卡，还要再点一下才露控件就多余了。
两张都留着：插件管理页那张是宿主的通用入口，有人从那儿改也照样生效（同一份 config）。

### 宿主 0.2：浏览器半的三处搬家

同一次实探还发现 `ctx.sessions` 少了三样，导轨在桌面版整个不出现就是它们（DESIGN 里
"量不到聊天区 = 收起"那条规则先于一切，而 `current` 一直是 undefined）：

| 0.1.5 | 0.2 | 我们怎么抹平 |
|---|---|---|
| `sessions.list` 快照的 `current` | 没了；列表项上多了 `retainedBy`，`mainView > 0` 的就是主视图那条（宿主的 ui-session 也这么判） | `tree.js` 的 `currentOf(listState)`：有 `current` 用它，没有就找 `retainedBy.mainView` |
| `sessions.open(id)` | 没了；改成 `uiWorkspace.openSession(id)` | `apply.js` 里 `ctx.inject(['uiWorkspace'])` 可选地接，接到了 `api.open / jump / fork / fresh` 全走它 |
| 列表项上的 `completed`（跑完未读） | 挪到 `uiSession.sessionStatus`：`Map<id, {running, pendingInteraction, completionUnread}>` | `api.status` 转发它；Rail 用 `withStatus(listState, statuses)` 把 `running / completed` 并回列表项，下游（graph / sidebar）一行不改 |

`api.status` 做成转发器而不是直接放服务：Rail 装上时 `uiSession` 可能还没到，转发器先记下
订阅者，服务到了再接过去并通知一次。`withStatus` 没有状态表时**必须原样返回同一个对象**，
否则 Rail 的 memo 每帧白刷。

其余（`sessions.list` 的 `ids/byId`、`binding`、`fork({sessionId, atSeq})`、
`create({workspaceId|cwd})`、`workspaces.list.archivedSessionIds`、`shell.overlay` 插槽、
`[data-conversation-scroll]` / `[data-chat-turn]` 这些宿主 DOM 记号）两代一样，
实探清单见 NATIVE-BASELINE.md 末尾。

⚠️ `writable` 要**逐帧**判断。第一帧几乎必然是 `status:'loading'` + `writable:false`，
当时若把 `set` 删掉就再也加不回来，滑杆永远是灰的（踩过，test-elide.mjs 用例 8 钉着）。

**基准尺寸调过一次。** `Z` 里被 `scaleZ` 缩放的那八项是老基准的 1.2 倍再取整 —— 老基准
要手动调到 120% 才顺眼，那就把 120% 挪成默认的 100%。取整是为了 1px 描边落在整像素上，
代价是各项相对老基准差 ±2% 以内（test-elide 用例 10 钉着）。改 `Z.dot` 时记得回头看一眼
`ICON_EDGE` —— 上传的图存多大是按最大能画到多大算的。

设置项写在 `FIELDS` 表里，卡片按表渲染、store 按表取值 —— 加一项只改这张表和 host 的
schema，别再去动卡片。**字段名两边必须一模一样**。

### 宿主 0.2：fork 的切点，和树为什么刷得慢

2026-10-01 用户 在桌面版（0.2.0-rc.2）报了三件事：分叉就失忆、树和实际对话对不上、树画出来有延迟。
三件事都不是"数据没跟过来"（两代共用同一个 `DSH_HOME`，会话、`shape.json`、旁车一直是同一份），
而是**同名不同义**的两个接口 —— 签名一样，9-29 那次复查只对了签名，没对语义。

**① `fork({atSeq})`。** 0.1.5 把 `atSeq` 当锚点，取第一个 `seq ≥ atSeq` 的 turn/end 做边界，再抄到
下一个 turn/start 之前；0.2 把它当**精确的包含式切点**，切到哪算哪，切进一轮中间就补一条
`{kind:'forked'}` 的 turn/end 合上（`dsh-session` 的 `buildForkSeed` + `openTurnClosers`）。
插件以前传的是节点那一轮的 turn/start。0.1.5 上无差；0.2 上新分支只抄到 turn/start ——
提问、回答全没抄到，模型从上一轮接着记。盘上证据是 TEST 桶 `session-054a5154`：继承段只有一条
turn/start，接着就是 end-seed、`forked`，助手第一句话就是"当前会话里没有前文"。
修法：切点传 turn/end（`tree.js` 的 `forkCutSeq`），两代都对。

顺带一个后果：那条 `forked` 的 turn/end 合出来一个**没有提问的空壳轮**，它在继承段里，于是
`foldOutline` 算出的岔路点落在它身上（第 N 轮），而模型只记得到 N-1 —— 这就是"树和实际对话对不上"。
Claude 会话也一样：graft 的 `forkTurnOf` 看的是原始事件，合成的 turn/end 不在继承段里，接在 N-1，
树却画在 N。现在 `foldOutline` 把"forked 且没有提问"的轮剔掉（有提问的半截轮不剔，那是真走过一步），
岔路点回到 N-1。剔完继承段可能一轮都不剩（从第 1 轮的 turn/start 处切的），这不是半成品 ——
`foldOutline` 另外返回 `seeded`，`outlineOf` 按它判"end-seed 到底落盘没"，别再拿 `forkTurn === undefined` 判。
盘上在桌面版开出来的旧分支（9-29 到 10-01）头上都顶着这么个空壳，不用迁移，重新折一遍就对了。

**② `sessions.list` 的 `updatedAt`。** 0.1.5 跟日志走，一轮答完它就动；0.2 只在**用户发一条消息**时
推进（`api-session/activity`，宿主注释原话 "from one user-authored durable message"）。
`useOutlines` 以前只拿 `updatedAt` 当重拉指纹，于是桌面版上回答结束、标题生成、压缩完成树都不动，
要等你发下一句 —— "树画出来有延迟"。现在指纹（`listStamp`）把每条会话的 `running` / `completed`
也算进去（0.2 的状态表已由 `withStatus` 并回列表项），一轮开始、结束各刷一次；跑的条数**减少**时
隔 `Z.settleMs` 再补拉一次（`settleDelay`），因为状态表翻面比日志落盘早半拍，紧跟着那次重拉可能
还读到旧 revision。只看减少：开始跑那一下 turn/start 早写好了。

**③ 切到另一组对话，树还是原来那棵（2026-10-02 第二轮）。** 两个原因叠在一起：

- *host 半*：0.2 宿主的 `list()` 对**还是 v3 的会话**（0.1.5 写的、没在 0.2 里打开过；本机 TEST 桶 51 条、
  INIT 桶 67 条）给的 revision 是 `<文件 stat>:<sha256(全部会话文件的 stat)>`
  （`historicalCorpusRevision`）。后半截只要任何一条会话写一个字节就变 —— 正在对话时每隔几秒
  一次。我们的大纲缓存按 revision 命中，于是这些会话永远不命中，每拉一次树就把它们全部重新
  解码 + v3→v4 迁移一遍（宿主只在用户打开会话时才把 v4 落盘，光读不落）。切到这种目录就是
  "慢"。修法：缓存键去掉那截 64 位十六进制（`cacheKeyOf`）—— v3 文件本身不会再被写，前半截
  的 stat 足够。另外同一目录的 `/outlines` 并发请求合并成一份（index.js 的 `inflight`），
  浏览器半在一轮开始、结束、补拉几个点上接连催的那几次不再排队。
- *浏览器半*：`useOutlines` 拉取期间保留旧数据（图不闪空），而旧数据可能是**上一个目录**的。
  Rail 在里面找不到当前会话，就按"刚开的分支还没进大纲"处理 —— 拿上一棵树顶着。拉得慢，旧目录
  的树就一直挂着；拉出错，错误还被这棵旧树盖住，看起来像"卡住了"。现在大纲盖上 `cwd`
  （`tagOutlines`），Rail 只认当前目录那份；上一棵树也只许在**同一目录、没出错**时顶
  （`lastGraph` 记着它是哪个目录的）。代价是切目录那一下导轨会空 200ms 左右再出现 ——
  本来就是另一组对话，空一下比挂着错的树好。

**④ 两个版本号之间（rc.1 → rc.2）什么都没变。** 应用 9-30 自动更新到 rc.2，289 个包逐文件 diff，
和我们相关的只有 CSS module 哈希换了（`hideNativeRail` 不靠哈希类名）。以后桌面版小版本升级，
先按 NATIVE-BASELINE.md 末尾那段把 asar 抄出来 diff，**对语义不只对签名** —— 尤其 `fork`、`list`、
`agent/created` 载荷、`sessionPersistence` 的 revision 这几样。网页版升到 0.2 之后这些差异同样适用，
到时候两代的代码路径应该能合回一条。

### 缩放（`scaleZ`）

> ⚠️ 用户侧百分比缩放已删除，改成 px 字段
> （`rowHeight` / `dotSize` / `laneWidth` / `iconSize`），见「窗口化显示与折叠树」。
> 这里的 `scaleZ` 只保留给内部几何 / 旧用例，rail 不再调用它。

`Z` 里的几何量按百分比整体缩放：`dot` / `lane` / `hit` / `row`。
`restMs`（时间）和 `card`（详情卡宽度）**不缩** —— 卡片跟着放大只会挡住聊天区。

关键不变式：`scaleZ(100)` 必须与 `Z` **逐字段相等**，否则"默认值"会悄悄改掉现有画法
（用例 10 钉着）。另外 `hit / lane` 的比值必须恒定 —— 命中区比列距宽 4px，
只缩一个会让相邻列的命中区互相吞掉。

描边宽度和外发光在 `dotStyle` 里按 `size / Z.dot` 同比走，不然点放大后边框细得看不见。

### 节点形态：形状和颜色 / 线型是两维

`dotStyle` 仍然一次性算出所有字段，但输入拆成两套：`compressionStateOf(node)` 决定
形状，`inkFor(state)` / `lineOf(state)` 决定颜色和线型。

| | 默认长相 | 谁决定 |
|---|---|---|
| 普通轮 | 大方形 + 普通色 + 实线 | `plainShape` / `normalColor` / `normalLine` |
| CA-slim L2 轮摘要 | 菱形 + 所属角色的颜色 / 线型 | `l2Shape` + 角色字段 |
| CA-slim L1 操作摘要 | 折两角 + 所属角色的颜色 / 线型 | `l1Shape` + 角色字段 |
| 原生压缩 | 三角 + 压缩色 / 压缩线型 | `nativeShape` + `compactColor` / `compactLine` |
| 未读 | 所属压缩形状 + 绿色 + 虚线 | `unreadColor` / `unreadLine`；`graph.js` 按 `completed` 标 |
| 根节点 | 独立形状 + 当前路径色 / 线型 | `treeRootShape` / `currentColor` / `currentLine` |
| 普通空节点 | 独立形状 + 空节点色 / 线型 | `emptyShape` / `emptyColor` / `emptyLine` |
| 收藏 | 固定类别（星形 + 各 CSS 图形 + 图片）+ 默认标记 / 收藏色 / 线型 / 只改颜色 | `favoriteDefault` / `favoriteImage` / `favoriteTintOnly` / `favoriteColor` / `favoriteLine` |
| 正看着这一轮 | 实心填充 + 外发光 | `focused`（不换色） |
| 最后点击的热点 | 外侧亮环 / 外发光 | `hotspot`（`rail.js` 的点击状态，用 `currentColor`，不换节点的形状和颜色） |

`currentColor` / `currentLine` 只回答"在不在当前路径上"，不再单独拥有形状。
`shapeOf(kind, active, theme)` 保留给旧调用方；新绘制路径用 `compressionShapeOf`。

### 图例三层：CSS / Unicode / 图片（v1 已实现）

> 状态：v1 已实现（2026-11-22）。把"结构形状 / 用户偏好 / 品牌图片"拆成三层，
> 不做候选表、准入门槛和重复检查；核心只有三个输入。

#### 三个输入

| 层 | 设置里的输入 | 作用 |
|---|---|---|
| CSS 形状 | 现有形状选择器 | 默认外观，结构语义的基准 |
| Unicode | 一个字符输入框 | 填了就覆盖 CSS；清空回到 CSS |
| 图片 | 一个上传入口 | 选图后覆盖前两者；移除后回退 |

优先级固定为：

```
图片 > Unicode > CSS 形状
```

所有状态都允许覆盖，包括空节点、L2、L1、原生压缩和收藏。**不提示重复，不置灰，不阻止保存**；
用户自己会改。Unicode 收非空字符串（沿用 64 码点护栏）：单字符 / emoji 直接画图标，多字符仍按原有规则变成带框标签；
图片沿用现有 PNG 校验。

#### Unicode 最近记录

- 全局一份，最多 **15** 个；
- 新输入的字符放到最前，重复的只保留一个；
- 满了淘汰最旧的；
- 设置里显示成可点的小格子，点一下填进当前状态的字符框；
- 列表存 localStorage 就够；当前生效的字符仍存在 host 设置里，换浏览器不丢。

不做"每种状态 3 个槽"，也不做预设候选表。15 个足够来回试几种符号，又不会把设置卡撑开。

#### 数据模型

每种状态三个可空字段：

```
plainShape   // CSS 形状，永远有默认值
plainChar    // Unicode 覆盖，空 = 不用
plainImage   // 图片覆盖，空 = 不用
```

有效值：

```
image ?? char ?? shape
```

旧值兼容：以前把 `char:` / `img:` 直接存在 `plainShape` 里的配置，读取时当作对应层的
覆盖值（`shapeLayersOf`），所以老用户的字符 / 图片不会静默消失。用户清空 Unicode 或图片后，
回到 `plainShape` 里的 CSS 形状；再选一次 CSS 形状就会把旧的打包值覆盖掉。

#### 设置卡

每个状态一行：

```
形状   [方形] [圆形] [菱形] [三角] ...
字符   [ ◇ ]  最近：◇ ★ ○
图片   [上传] [缩略图] [移除]
```

形状选择器只列 CSS 形状，不再把 `char:` / `img:` 混进同一个选择器；否则同一个入口
既能选字符又能选图，三层的边界又糊了。预览按当前字号、行高和主题画，和树上一致。

收藏有两层图片入口：设置里这一层是**状态级**默认图标；详情卡里那颗是**节点级**特殊图标，
继续按现有逻辑走，不合并。

#### 施工入口

- 字段：`src/host/settings.js`（每个状态 `Shape` / `Char` / `Image`）、`src/client/settings-model.js` 的 `SHAPE_ROWS` / `SPECIAL_SHAPE_ROWS`；
- 解析：`settings-model.js` 的 `shapeLayersOf` 合成 `image ?? char ?? shape`；
- 设置卡：`src/client/ui-settings.js` 的 `cssShapes` / `charPicker` / `imagePicker`；
- 最近字符：`src/client/labels.js`，每个形状字段一个 localStorage 键（`dsh-session-forest.chars.<field>`），各留最多 15 个，互不串候选；
- 测试：`tests/test-marks.mjs`（优先级、旧值兼容、清空回退、15 个记录的淘汰、设置卡三入口、话题开关）。

### 两维显示：形状管压缩，颜色 / 线型管状态

设置界面不再有"折纸模式 / 显示 L1"这种总开关。两维各自独立，用户逐项选择：

| 维度 | 管什么 | 状态 |
|---|---|---|
| 形状 | 压缩 / 摘要 | 普通轮 = 大方形、L2 = 菱形、L1 = 折两角、原生压缩 = 三角 |
| 颜色 + 线型 | 节点角色 / 已阅状态 | 普通、当前路径、压缩、未读、空节点、收藏各一行；默认已阅实线、未阅虚线 |

节点最终长相 = `compressionStateOf(node)` 选形状 + 原插件那一行选颜色 / 线型。
线型画在**形状轮廓**上：方框类走 `borderStyle`，多边形走 `strokeDasharray`，字框走
`glyphBoxStyle` 的 `borderStyle`；图片形状没有轮廓，线型对它不生效。
L2 优先于 L1；原生压缩优先；L2 折叠轮仍在当前路径上，**不变灰**（只有真正的
`rewound` 才灰）。收藏是更高一层：星形和收藏色覆盖两维，但仍可单独换图标 / 颜色。

导轨上不写"已折叠 / L1×N / T2"这类文字：形状本身表达状态，细节放在悬浮卡里。
话题边界由 ca-op-slim 的 sidecar 提供（`ca-topics.js`），画成一道横向折痕，不是节点；
跨越边界的父子节点之间**不画连线**（`tree.js` 的 `breaksTopic`），切口两边不再被一条
竖线接回去。折痕的横向长度取 `branchSpanOf(node)` 的子树列跨度（`graph.js`），
只覆盖这条支线，不横穿并行的其他支线。`outline.js` 也保底认旧的 `plugin:ca-op-slim/topic` 记录。
设置里的「显示话题边界」默认开；关掉后折痕不画、断边恢复，树按一条连续对话链读。
开关只影响导轨显示，数据里的 `topicStart` 和悬浮卡里的 `T` 记号不动。

`FOLD2` 现在是一等形状：在 `SHAPES` 里、能被任何状态选中，`grow` 和别的多边形一样
按面积算。设置卡里的"压缩与摘要形状"只列四个压缩状态；空节点和根节点放在
"特殊形状"组，收藏另有一组"收藏类别"（每个 CSS 图形一类，可覆盖 Unicode / 图片）。

> ⚠️ 旧版本的 `normalShape` / `compactShape` 是**角色形状**字段；新模型换成
> `plainShape` / `nativeShape`，旧值一律忽略。否则用户以前存过的 `char:○` 会突然
> 变成所有普通节点的字框（2026-11-16 实际炸过）。

**未读**（用户 提的）：别的分支跑完了、你没在看 —— 宿主会话列表上那个 `completed`
（"finished while not selected and not yet opened"，侧栏的绿点）。Rail 建图前把它抄到
分支上，`graph.js` 把那条分支**最后一轮**标成 `unread`。"读过"的判据交给宿主：打开那条
会话它就清掉 `completed`，节点自然变回普通，树上和侧栏永远一致，不用自己记一份已读表。
压缩节点不盖（它自己的记号更要紧）；撤回掉的最后一轮不算（它不在 `live` 上）。

**读过之后不是当场变灰，分三段**（用户 提的：当场变的话根本意识不到"我刚才看的就是那个
新节点"）。Rail 拿这一帧和上一帧比，上一帧 `unread`、这一帧 `normal` 的点记下时刻
（`readAt`，ref，不落盘），然后按 `hooks.js` 的 `readPhase` 走：

| 段 | 多久 | 画成什么 |
|---|---|---|
| hold | 1200ms | 原样绿着 —— 让人看清"在看的就是它" |
| fade | 800ms | 仍是绿的，鼓一下 + 散一圈同色涟漪 —— "要变普通了哦" |
| melt | 400ms | 换成普通配色，颜色用 `transition` 化过去，不硬切 |
| done | | 和别的普通节点一样，记录删掉 |

到点重画靠一个定时器（`nextReadBoundary` 算离最近的段落边界还有多久），每次渲染重算，
别的原因引起的重画不会打乱节奏。**画点的每一处都走 `kindOf(node)`**，别直接读
`node.kind` —— hold / fade 两段它返回 `unread`，宽度、命中、形状、颜色才会一致。
涟漪用 `box-shadow` 不写颜色（= `currentColor`），跟用户配的未读色走；菱形另配一套关键帧
保住 45°；多边形 / 字 / 图片没有方框，散出来的圈是方的，只鼓不散。

> ⚠️ 别再把 current 和 normal 合成一个。合了之后设置里"当前路径形状"怎么改都没反应
> —— 用户 报的"改了好像没反应"就是这条（用例 12 钉着，合回去炸 6 条）。

> ⚠️ 别再写 `kind = focused ? 'current' : node.kind`。那样压缩节点一滑到就变回蓝圆点，
> "一眼看出是压缩节点"恰好在最该看清的时候失效（test-highlight 用例 5 钉着）。

**方框画不出来的形状，由 `<span>` 里面的东西画。** 三角是 `<svg><polygon>`，自定义字分两种：
单个 grapheme（Unicode / emoji）直接画图标（`glyphIconStyle`，无框无底色）；两个以上才是
文字标签（`glyphBoxStyle`，圆角框）；上传的图走 `background-image`。这三类一律
`borderWidth: 0` + `background: none` —— 方框留着就是"框里画了个三角"。外发光也得换：
`box-shadow` 画的是**方框**的光晕，套在三角外面是个方的光，所以改用跟着轮廓走的
`filter: drop-shadow(...)`。

单字符图标的字号由 `iconSize`（8–32px，默认 13px）控制，不再随节点直径按百分比走；
占位仍是节点大小；多字标签、几何形状和上传图片不受这个值影响。

`plainIconSize` / `l2IconSize` / `l1IconSize` / `nativeIconSize` / `emptyIconSize` /
`favoriteIconSize` 按节点状态覆盖全局值，0 = 跟随全局；优先级和 `shapeAt` 一致：
收藏 > 空节点 / 压缩状态 > 全局。设置卡在该形状行里、紧跟形状选择器出现；形状不是单字符图标时不显示，避免"拖了没反应"。

> ⚠️ 三角**别用 `clip-path`**。剪出来的东西斜边上没有描边（border 被一起剪掉），
> 只能整块填实 —— 摆在一排空心圆里一眼就看得出是两拨人画的（用户 报的"质感明显
> 和其他图案不一样"）。

> ⚠️ polygon 的 `fill` / `stroke` / `strokeWidth` 必须走 `inkOf()` 和方框类**同一套**。
> 各算各的必然对不齐。这组属性抽在 `polyProps()` 里就是为了能测 —— 藏在渲染函数里
> 的话，把 `fill` 改成 `skin.ink`（整块填实）一条断言都不会响。

**大小按面积配齐，不是按边长。** 底 1 高 0.87 的三角只占单位框的 0.435，而正圆占
π/4 ≈ 0.785，所以 `grow = √(0.785/0.435) ≈ 1.34`。`shapeBox()` 算实际画多大，
`reachFor()` 也得跟着它走，否则放大后的尖角会戳到连线上。

压缩标记来自 host 半：`compaction/end` 的 `data.turn`。

> ⚠️ **压缩失败也会发 `compaction/end`**，只是带 `error`（宿主校验器：成功的 end 必须
> 配一条 `compaction/summary`）。不看 `error` 就会把没压成的轮次画成菱形。

**桥接兑底**：`dsh-claude` 这类桥接里，`/compact` 不会被 dsh 的命令分发拦下，
而是当普通提示词发给外部引擎，压缩全程在引擎内部完成 —— dsh 日志里一条
`compaction/*` 都没有（盘上 64 个会话实测为 0）。所以还认一条：**本轮提示词以
`/compact` 开头**。两条判据并存，原生 provider 走 `compaction/end` 那条。

### 高亮：边框归路径，填充归滚动

```
边框蓝  ⟺  这个节点在当前会话的对话里
填充蓝  ⟺  边框已经是蓝的  且  轮次号 == 现在滑到的那一轮
```

落成代码是给血缘链上每个会话记一个"轮次上限"，从当前会话往祖先走，
上限取**一路上岔路点的最小值**（A→B→C→D 时，D 只继承 C 的前 2 轮而 C 继承 B 的前 3 轮，
那么 B 的第 3 轮不在 D 的对话里 —— 只看相邻一层会多算）。

> ⚠️ **别改回"从末端节点沿 `node.parent` 往上爬"**：一条分支的岔路点若落在父分支继承来的
> 那一段里，挂载点会退回好几层，沿 parent 走就跳过中间节点 —— 屏幕上是"稀稀疏疏几个蓝点"。
>
> ⚠️ **填充那条不许加"节点属于当前会话"**：继承来的那几轮画在图上的是**父会话的节点**，
> 加了这个条件，往上滑到继承段就一个点都不亮。
>
「现在滑到的那一轮」按聊天区顶部往下 25%（最多 140px）的探针线挑：最后一个顶边还在线
以上的聊天行（`hooks.js` 的 `pickActiveTurn`）。**末尾那一轮整个都在屏幕里就是它** —— 不加
这条，最后一轮只要比探针线以下那段短就永远轮不到，滚到底了树上还亮着倒数第二个点
（用户 报的：线性 1-2-3-4，4 很短，滑到底树上停在 3）。只对末尾那轮开口子，中间的轮次滚过去
自然会碰到探针线；整段对话一屏装得下时它恒指最新一轮。

**点击跳转之后钉住你点的那轮。** 跳转把那一轮的提问滚到屏幕顶上，可末尾几轮都短时滚不到
那么远（容器到底了），屏幕上同时露着 3 和 4，按上面那条判成 4，你明明点的是 3。所以点过之后
先钉住（`pinActiveTurn`），直到你自己再滚动：钉上之后等滚动停稳（250ms 没有 scroll 事件）记下
那一行在屏幕上的位置，之后它挪了超过 3px 就是你自己滚了，解钉。记的是**那一行的位置**而不是
scrollTop：不用管是哪个元素在滚，而且底下流式输出往下长内容时那一行不动、钉着不松，宿主真的
自动滚到底了才松。切会话也解钉。test-active.mjs 钉着这几种情形。

> ⚠️ **节点样式的 key 集合必须在所有形态间一致，边框只用 longhand。**
> 踩过一次，症状极具迷惑性："滑过一个点它就白一个，越滑越花"，看着像高亮算错了，
> 其实是 React 的内联样式 diff —— 它会把**上一帧有、这一帧没有**的属性置空。
> base 写 `border: '1.5px solid 蓝'`（简写）、"当前轮"那一支额外写 `borderColor`，
> 切回来时 `borderColor` 被清成 `''`，border-color 退回 `currentColor` → 白边框，
> 而 `border` 简写字符串没变、React 不会重写回去。

### 交互

| 操作 | 结果 |
|---|---|
| 单击节点 | 跳到那一轮 |
| 悬停节点 | 右侧滑出详情卡（**收起档**：名字 / ＋ / ☆） |
| 在卡片上双击 | 展开档：名字进文本框，⇤ / ⇥ / ⊕ 露面 |
| ＋ | 从这之后接着问（见下） |
| ☆ | 收藏 —— 这个点在树上变成黄色五角星（见下） |
| ⇥ | 把这条支线拆成独立的一棵树（见下） |

**点击：尽量不换路径。** 点的节点如果就在当前路径上，**留在当前会话里滚过去**，
不要切到"这个节点所属的那个会话"。能这么干是因为 fork 把父分支日志原样抄了一份、
**seq 一个都没变**，所以同一个 seq 在当前会话里指的就是同一轮。

> 不这么干的后果：路径是 1-2-6-7-8 时点一下节点 2 → 切到父会话 → 高亮整条换成 1-2-3-4-5。

**＋ 什么时候才真的 fork：**

| 点的是 | 动作 | 为什么 |
|---|---|---|
| 根节点空节点，**底下还没有分支** | **什么都不做**（＋ 直接不画） | 刚建的对话本身就是那条空对话，再开一条只是复制粘贴 |
| 根节点空节点，底下已有分支 | 新建对话 | 这才谈得上"再开一条" |
| **叶子节点**（后面既无后续轮、也无别的分支） | **什么都不做（＋ 直接不画）** | 复制一份只会在左边多出一条内容完全重复的会话；"就在本会话往下问"又等于什么都没做 |
| 有后续的节点 | 真的 fork | 这才是要岔开 |

> ⚠️ 叶子那一行中间试过"就在本会话往下问"（`api.open(当前会话)`）。对当前会话的尾巴
> 来说那是个空操作，按钮却写着"从这之后新开分支" —— youli42 报的 issue #3 就是这颗
> 按了没反应的 ＋。按不动也不说为什么的按钮比没有更让人发毛，所以直接不画。

新建对话时**必须传 `workspaceId`，不能只传 `cwd`**。

**站在拆出去的树上开分支要"认领"**（issue #4）。拆出去的树里，根到剪点父亲那段前缀是
**照抄**的，那几个节点仍然属于旧会话。在前缀上按 ＋，dsh 从旧会话 fork，新会话的父亲
是旧会话、岔路点落在前缀段 —— 按血缘算它是旧树的又一条分支，一按下去整棵树换成旧的。
所以 `api.fork` / `api.fresh` 多收一个 `born(id)`，在新会话建好、**切过去之前**打一条
`shapeOps.adopt(id, 剪点)`（新建对话再加一条 `merge`，它没有血缘）。判据是
`node.tree !== graph.owner`：点的是前缀节点才认领，子树里的节点它父亲本来就在这棵树里。
存储和建图那边见「哪几条对话算同一棵树」。

> ⚠️ 侧栏按 `workspace.sessionIds` 这张显式成员表分组，和 cwd 无关。只传 cwd 建出来的
> 会话不在任何成员表里，于是掉进"未分组"分组。宿主自己的新建按钮就是
> `sessions.create({ workspaceId })`。查不到归属时才退回 cwd。

### 发送即分叉：树作为导航（搁置，不排期）

目标：在树上把焦点移到任意节点后，普通"发送"直接在该节点下开新分支并继续，不再要求先点
"在新对话中分支"再发。树是对话关联性的导航面，不是只能看的时间链。

> **当前决定（2026-11）：先搁置。** 现宿主没有提交前钩子，插件侧拦截要处理命令、输入法、
> 附件、运行中 / steer、空分支等一串边界，复杂度不划算。现阶段保留"点节点 -> 点在新对话中
> 分支 -> 发送"的两步，多按一下可以接受。下面是候选设计与将来宿主提供钩子后的接入点。

#### 为什么不能"程序代按两下"

不是不想，而是代按只省了鼠标动作，没省掉真正的难点：

- 现在 `api.fork` 做的事是 `sessions.fork` + `open(childId)`，**不带草稿**；
- 原生"发送"绑定在当前会话的 composer 和提交状态机上；fork 之后当前会话已经切走，
  原来那份草稿没有跟着过去；
- 如果程序先点 fork、再点发送，发送要么落在旧会话，要么落在没有草稿的新会话；
- 要让它真的工作，仍然要读 `InputState`、把文本和附件搬到 child、清源草稿、再触发 child
  的提交——也就是上面那串复杂度。

所以"程序帮用户按一下"不是替代方案，只是把同一段逻辑藏到两次点击之间。等宿主提供
`beforeSubmit` 或原子的 `forkAndPrompt`，这件事才会变成一次点击；在那之前不排期。

#### 焦点状态

需要把"焦点"从 `activeTurn` 里独立出来：

- `focusPoint = {sessionId, turn, seq}`：**只在点击树节点 / 局部视图节点时设置**；
- 聊天滚轮 / 滚动条只改变 `activeTurn`，它只影响聊天高亮和"现在看到哪"的读数，
  **不改变 `focusPoint`，也不触发导轨重新锚定**；
- 导轨的重绘锚点是 `focusPoint`。点节点 -> 设置焦点 -> 跳聊天 -> 以焦点为中心重画导轨，
  这是一个事件链；滚动聊天不会让导轨自己换窗口；
- 滚轮在导轨上移动的是视口（`scrollRow`）或浏览锚点，不等于改发送焦点；
- 焦点在**当前会话的最后一个自有轮**时，就是普通发送；
- 焦点在更早的轮、或另一条分支的节点时，才进入"发送即分叉"待命态；
- 点"回到最新"、按 Esc、或点当前链尾部，清掉焦点，回到普通发送。

待命态必须在输入框上方明确写出来，例如"发送将在此节点下开新分支"，否则用户会以为还在
当前尾部对话。发送按钮可以换图标 / 文案，但不要只靠颜色区分。

#### 发送流程

1. 用户在焦点节点上按发送（Enter / 点击）；
2. 从 `ctx.conversation.input.for(actx)` 读当前 `InputState.draft` 和 `attachmentIds`；
3. 按 `forkCutSeq(focusPoint.entry)` 取这一轮的 `turn/end`，调
   `ctx.sessions.fork({sessionId: focusPoint.sessionId, atSeq})`；
4. `open(childId)`，等 child binding 就绪；
5. 用 `requestDraftInitialization(childBinding, { prompt: draft, clearPreviousDraft: true })`
   把文本放进子会话，再用 `SessionInput.addAttachments(ids)` 把附件带过去；
6. 清掉源会话的草稿和附件，调子会话的 `SessionInput.submit(mode)`；
7. 成功后焦点落在新分支的第一轮；失败则保留草稿、显示错误，不静默丢字。

#### 当前宿主能做到什么

0.2.1-rc.5 的公开面里**没有"提交前拦截"钩子**。能用的只有：

- `ctx.sessions.fork` / `contract` 的 binding；
- `ctx.conversation.input` 的 `InputState`（`draft` / `attachmentIds` / `phase`）、
  `requestDraftInitialization`、`addAttachments`、`submit`；
- `ctx.conversation.sendSession`（带附件的发送）。

所以插件侧实现需要监听原生输入框的 Enter / 发送按钮点击（捕获阶段），先挡住宿主提交，
再做上面的流程。DOM 记号至少有 `[data-composer-seat]`、`[data-composer-card]`、
`[data-composer-input]`；按钮没有稳定 id，只能从卡片结构里找。

**首选方案是向上游要一个公开钩子**，例如：

```
conversation.beforeSubmit(sessionId, (submission) => { ... })
```

或一个 `forkAndPrompt({ sourceSessionId, atSeq, content, attachments })`。
有了它，插件不碰 Lexical / DOM / 提交状态机，上面的流程只保留业务部分。

在钩子落地前，插件侧拦截可以工作，但要按下面的边界处理，否则会出比"多点一步"更糟的 bug。

#### 必须处理的边界

- **命令**：草稿以 `/` 开头或 `InputState.claim` 存在时，**不 fork**。命令在当前会话执行，
  或提示"命令不能在分支待命态发送"，不把命令文本当普通消息塞进子会话。
- **空草稿**：只有附件时按附件发送；文本和附件都空时不 fork。
- **输入法**：捕获 Enter 必须排掉 `isComposing`，不能把拼音选词当成发送。
- **运行中 / steer**：源会话在跑时，按现有 `forkBlockedWhy` 判断能不能 fork；不能 fork 就
  留在当前会话并提示。子会话发送沿用 queue / steer 的现有策略。
- **附件**：附件 id 是浏览器全局的，转移后源草稿必须清掉；发送失败时不能两边都留着同一份，
  否则重试会重复上传。
- **空分支**：fork 成功但发送失败时，子会话会留下一个没有自有轮的空壳。不能静默删；保留
  并显示错误，用户可手动归档 / 删除。若上游提供"原子 fork + prompt"，这个中间态会消失。
- **撤回 / 压缩节点**：优先按 `forkCutSeq` 取这一轮的 `turn/end`；取不到（空壳轮、没有
  turn/end）时不允许发送即分叉，提示用户换一个节点。
- **焦点与滚动**：聊天滚动不改变 `focusPoint`；树点击才改。否则用户滚一下聊天，发送目标
  就悄悄换了。
- **新分支标题**：沿用 `increaseTitle: true`，避免用户看到一堆同名分支。

#### 与局部细节视图的关系

- 中键 / 侧栏选中的节点也设置 `focusPoint`；
- 侧栏摘要卡的"在此继续"走同一条发送流程；
- 侧栏焦点和导轨焦点是同一个 store，不各存一份；
- 发送后侧栏可以把焦点移到新分支的第一轮，或关闭并回到导轨。

#### 验收

- 焦点在尾部：发送不创建新会话；
- 焦点在更早的轮：发送创建一个 child，child 的继承前缀以焦点这一轮的 `turn/end` 结束，
  第一轮就是用户刚发的消息；
- 焦点在另一条分支：从那条分支 fork，不切回原会话；
- 命令 / 空草稿 / 输入法 / 运行中 / 附件失败五条边界各有用例；
- fork 或发送失败时草稿不丢，错误可见；
- 不按发送、只浏览树时，不产生任何新会话。

### 详情卡分两档

- **收起档**（鼠标停上去就是这档）：一行，信息 + **＋ 和 ☆，就这两个动作**。
- **展开档**（在卡片上双击）：第一行左边多出改树形那三颗（⇤ / ⇥ / ⊕），最右多出红色的
  删除（✕，两下确认，见「删除 = 归档整条支线」），底下多出名字框；展开档不再放单点的收藏图标排，改为星标悬停弹出类别列表。

**全部动作按钮都在第一行**，包括只有展开才露面的那三颗。

> 改树形那三颗本来整个收在展开档的**第二行**，和名字框挤在一起 —— 那是把"改结构"
> 和"改标注"两回事摞成一摞。现在按钮归第一行、输入归下面，两档之间只差"多不多三颗"。

> ⚠️ 它们**不在收起档露面**。收起档是鼠标划过导轨时跟着走的那一档，手还在动、
> 按钮又小又挨着，这会儿摆出"把这条支线拆出去"这种改结构的动作，迟早点错。
> 展开是一次明确的双击，相当于"我确实要动这个节点"。
> 收起时合并清单也一并收掉 —— 否则 ⊕ 没了，单子还摊在那儿。

**卡片里不写操作说明。** "再双击一次收起""单击上面的框就能改名""名字改过了"
这三句都删了 —— 双击、单击、框变蓝都是一眼就懂的事，写出来只占地方。

**改名：单击文本框就能改，改完只有「保存」和「不保存」两条出路。**
改过之后所有动作按钮一起灰掉：它们每一个都会触发重画，而重画就意味着草稿悄悄没了。

#### 框里有光标，整张卡就得按住

原来的锁只认"名字改过了"（`dirty`）。于是从**点进框**到**敲出第一个不一样的字**
之间有一段没上锁的真空期：鼠标稍微飘出卡片 → `onMouseLeave` → 360ms 后整张卡关掉 →
输入框跟着卸载 → 焦点掉回宿主那个 Lexical 编辑器 → **后面敲的字全进了聊天框**。
用户 报的"输着输着就输到聊天框里去了"就是这条。

判据改成 `keepsCard(dirty, typing)` = 「框里有光标 **或** 改过了」。
"删回原样"那一下同理：`dirty` 翻回 false，可光标还在框里，仍要按住。
test-pointer 用例 7 钉着这两档。

- ⚠️ **按住**和**灰掉按钮**是两件事，别合并。按住只要框里有光标就生效（防的是卡片
  自己消失）；灰掉仍然只看 `dirty`（防的是丢草稿）。光点进框还没敲字时没东西可丢，
  这会儿把 ＋ 灰掉纯属碍事。
- 两个输入框（名字框、收藏图标的「字」框）都是**两行那么高**（`48px`），卡片一展开就是
  这个高度、不随内容忽高忽低。名字常常比框长，矮框里改字要一路盲敲；框越大，
  光标在里面时鼠标也越不容易蹭出卡片。

#### 关卡片之前，回到现场再问一句

`mouseleave` **说了不算**。

症状：卡片展开着，点一下"取消收藏"，卡片自己收起来了 —— 有时收有时不收（用户 报的）。

原因是那一下会**改版式**：收藏图标那排整个消失、导轨宽度跟着变，而卡片是
`translateY(-50%)` 竖直居中的，变矮就意味着内容在鼠标底下挪走了。
**鼠标一动没动**，浏览器照样派一个 `mouseleave` 过来，老写法当场起表、到点就关掉。
改图标、改颜色、拆支线、合并 —— 每一个"点了自己会改版式"的动作都会踩到。

所以 `release()` 的计时器到点之后**先复核一次**（`overRail`）：那个坐标上最上面的元素
还是不是导轨的子孙？

- 还在 → **自己续一次表**，接着等。这样鼠标真走的时候照样关得掉，不会因为漏了一次
  `mouseleave` 就永远挂在那儿。
- 不在 → 关。

三条细节：
- ⚠️ 复核必须**等到计时器到点**再做。点击那一帧版式还没落定，当场量到的是旧的。
- ⚠️ 判据是 **DOM 包含关系**，不是矩形命中。卡片浮在导轨框的左边、几何上在框外，
  但它是导轨的子孙 —— 按矩形算的话，鼠标一挪到卡片上就被判成"走了"。
- ⚠️ 退化情形（没有导轨元素 / 还没收到过 mousemove / 那个坐标上什么都没有）一律
  **"该关就关"**。反过来会让卡片在某些情况下永远关不掉，那比误关更难受。

#### 焦点被宿主抢走就抢回来

"按住卡片"只解决了"卡片自己消失"。还剩两个症状：**打字打到一半跑进聊天框**、
**Ctrl+A 想全选节点描述结果全选了聊天区**。两个是同一件事——焦点被别人悄悄拿走了。
宿主什么时候重挂组件、Lexical 什么时候取回焦点，我们拦不住。

拦不住就抢回来（`useFocusGuard` + `shouldRefocus`），但**只抢"没有理由"的那一次**：

| 局面 | 抢吗 |
|---|---|
| 谁都没动，焦点自己没的 | **抢** ← 整条机制存在的理由 |
| 最近 `LEAVE_MS`(350ms) 内有 pointerdown / wheel | 不抢（用户真的想走） |
| 按了 Tab / Esc / 回车 | 不抢（同上） |
| 焦点落在卡片里别的东西上 | 不抢（自己人） |
| 这个框已经不想要焦点了（提交 / 卸载） | 不抢 |

- ⚠️ 少掉"用户自己点了别处"那条就变成**焦点陷阱**：点哪儿都弹回这个框，连关卡片都做不到，
  比原来的 bug 更糟。test-pointer 用例 9 有三条专门盯着这个方向。
- ⚠️ 抢回焦点必须排到**下一帧**（`setTimeout 0`）。`blur` 派发的当口 `document.activeElement`
  还没落定，当场 `focus()` 会被紧跟着那一手再抢走，两边来回弹。
- ⚠️ `focus({ preventScroll: true })`。不加的话抢回焦点会把聊天区滚到导轨那一行去。
- 另一半是**把键盘事件拦在自己家里**：两个框的 `onKeyDown/onKeyUp/onKeyPress` 一律
  第一时间 `stopPropagation()`。宿主在上层挂着自己的快捷键，不拦的话框里敲的每一下
  它都收得到 —— Ctrl+A 全选聊天就是这么来的（用例 10 钉着）。

#### React + 输入法：业界公认的那四条

这四条是 React 社区打磨了很多年的定式（facebook/react#3926 / #8683 那串 issue，
antd 的 rc-input、Slate、CodeMirror 的 React 封装用的都是同一套）。我们四条全在。

1. **`compositionstart` / `compositionend` 记一个标志**，再叠一层 `nativeEvent.isComposing`
   —— 两条都要：`isComposing` 是标准写法，但 Safari 和几个国产输入法只给 composition 事件。
2. **受控的 `value` 每一次 `input` 都要跟上，拼字中途也不例外。** React 只在
   `props.value !== node.value` 时才去写 DOM，而**写 DOM 就会掐掉正在进行的合成**。
   所以中途"不 setState"反而是错的 —— 那会让 props 落后于 DOM，下一次任何重渲染
   都会把拼到一半的字冲掉。要做的是：中途照常更新自己的草稿，**只是不往上游提交**。
3. **拼字中途一个按键都不许动。** ← 最容易漏、代价最大的一条。
4. **拼字期间不许换 `key` / 卸载重挂**那个输入框。

> ⚠️ 第 3 条是 用户 连着报了两次的那个。中文输入法**用空格或回车选词**，那一下会先派发
> 一个 `keydown{key:'Enter', isComposing:true}`。任何在这上面动手的代码（保存、关卡片、
> `blur()`）都会让浏览器当场掐掉这次合成，把**拼音原文**当结果落进框里 ——
> 打完 "ceshiyixia" 还没选词，框里就成了那串英文。Esc 同理：它在输入法里是
> "关掉候选词"，不是"取消"。
>
> 名字框一开始就有这道闸；收藏图标的「字」框后加的时候漏了，于是同一个 bug 原样重演了一遍。
> test-pointer 用例 11 现在钉的是**顺序**：`onKeyDown` 里问"是不是在拼字"这句，
> 必须排在任何一个 `event.key === 'Enter'/'Escape'/'Tab'` 前面。

> ⚠️ **中文输入法的坑（用户 报过）**：老写法是双击直接进输入框、`keydown` 见到
> `Enter` 就"确认改名并收工"。但微软拼音选词按的就是**空格或回车**，那一下会先派发
> 一个 `keydown{key:'Enter', isComposing:true}` —— 于是拼音才打两个字母，卡片就自己
> 关了。Esc 同理：它在输入法里是"关掉候选词"，不是"放弃改名"。
> 判据是 `isComposingKey()`：`event.nativeEvent.isComposing` 为准，再用
> `compositionstart/end` 自己兜一层（Safari 和几个国产输入法不给那个标志）。
> test-highlight 用例 22 钉着这条。

### 局部细节视图：中键 / 全屏侧边栏（已定，未实现）

> 状态：本节是下一版的设计口径。当前只有悬停详情卡，没有中键和全屏局部视图。
> 全屏侧栏依赖宿主 0.2 的 `ctx.sidebarRight`；0.1.5 走插件自己的浮层回退。

#### 入口与焦点

- 在树上**中键单击**节点：打开局部细节视图，焦点落在该节点；**不跳转聊天**。
- 左键单击节点：仍然 `jump`，跳完后局部视图（如果开着）把焦点同步到新节点。
- 中键要同时处理 `mousedown` 和 `auxclick`：前者 `preventDefault` 阻止浏览器自动滚动，
  后者 `button === 1` 才触发；滚轮和右键行为不动。
- 触摸设备没有中键：详情卡展开档加一个"局部"入口，长按节点也走同一条路。
- 中键命中测试复用 `nodeAt(seats, x, y, hitW, rowH)`，和悬停是同一套坐标。

#### 全屏布局

侧栏展开到全屏后，不是把导轨那张折叠图放大，而是切到"整棵树 + 摘要"的阅读布局：

| 面板宽度 | 布局 |
|---|---|
| 宽屏 | **左部**整棵树，**右部**焦点附近的摘要卡列表 |
| 窄屏 | **上部**整棵树，**下部**摘要卡列表 |

判据用**面板实际宽度**，不是 `window.innerWidth`；分界值做成常量，不写死在渲染里。
两侧各自滚动，树和摘要共享同一个焦点。

#### 树窗格

- 显示**整个会话树**，不复用导轨的折叠集合；导轨收起的支线在这里要能看到。
- 当前焦点节点用点亮 / 当前路径色标出，并在打开时滚到可见位置。
- 树仍然只做索引：点节点更新焦点，不直接跳聊天；双击或摘要卡点击才 `jump`。
- 话题分割成熟后，这里从"一棵会话树"扩展为**会话森林**：按 `ca-topics.js` 的话题边界
  分成多棵树，当前话题树点亮，其他树收成标题 / 缩略。第一期仍是一棵树，接口先按森林留。
- 全屏树不参与横向折叠；节点太多时用滚动 / 缩放，不静默隐藏。

#### 摘要窗格

每张卡片对应焦点附近的一轮，建议默认 ±5 轮，带纵向滚动：

- 用户输入：首段文本，允许比导轨的 64 字预览长；
- agent 回答摘要：由 CA-slim 及其后续功能提供；
- 状态：当前 / 未读 / 运行中 / 折叠 / 压缩 / 撤回 / 收藏；
- 工具调用次数或工具名摘要（有就显示，没有不占位）；
- 点击卡片：`jump` 到该轮；树窗格同步点亮。

摘要来源优先用**会话日志里已有的 CA-slim L2 摘要**，不在浏览器半解析 CA 内部文件：

- CA-slim 的 L2 轮摘要已经以 `user/message` 的 surface replace 落盘，
  `outline.js` 的 `compressionKindOf` / `foldedTurnRangeOf` 能识别 `[轮摘要 turn a–b]`；
- L2 的 `[轮摘要 turn a–b]` 是**批次处理容器**，里面通常还有逐轮的
  `[轮摘要 turn N]` 段；卡片按逐轮段取文本，取不到再退回整段批次文本；
- 新增按需路由（暂名 `/detail?session=<id>&turn=<n>&radius=<n>`）复用大纲缓存，
  返回有长度上限的 `{prompt, reply, badges, tools}`；
- 卡片先显示摘要全文；过长时字号从默认 13px 逐步缩到下限 11px，仍放不下就固定最大高度
  并出滚动条，**不做静默截断**；
- 后续 L3 是给话题块用的更简洁摘要，等它落地后作为卡片可选层级，不阻塞当前 L2 全文显示；
- 没有 L2 摘要的轮次先用 `/outlines` 的 `prompt` 兜底，并明确显示"摘要未生成"；
- 不复用 `/outlines` 全量下发摘要：那是每次轮询的负载，也会把正文带到所有目录的树请求里；
- 如果以后要读 CA-slim 的 `turn_stream` 等内部 sidecar，必须由 host 半读，并核对它是否也用
  原子 `rename` 写盘——是的话沿用"会话在跑就一个字节都不许读旁车"的闸；
- 路由仍然走 `connection.requestRejection` 的鉴权围栏，失败 fail-closed；
- 缓存按会话 `revision` + 焦点轮次，焦点移动时只补缺失的卡片。

Claude 这类外部引擎会话，dsh 日志里的 `assistant/message` 正文是空的：卡片显示提问、
状态和"正文由外部引擎托管"，不要伪造摘要。

#### 侧栏接入

0.2 宿主已经有完整的右侧栏：

- 注册页类型：`ctx.sidebarRightTabs`；
- 打开：`ctx.sidebarRight.openTab(kind, { params: { sessionId, turn, radius } })`；
- 页内容注册到 `sidebar.right.pane.tab`，按类型 id 分发；
- 全屏状态从面板的 `expanded / fullscreen` 读，不自己判断窗口。

实现状态（v1）：

- `apply.js` 用 `ctx.inject(['sidebarRight','sidebarRightTabs'])` 可选补接，注册
  `dsh-session-forest-local` 页类型和 `sidebar.right.pane.tab` 正文；
- 有服务：中键通过 `sidebarRight.openTab(kind, { params: { session, turn, key } })` 打开右侧栏页；
- Rail 把当前树发布到 `panel-bridge.js`，右侧栏页按 `params.key` 找焦点，不重复建图；
- 没有服务（0.1.5）或打开失败：退回 `shell.overlay` 里的 `LocalPanel` 浮层；
- 服务晚到：`ctx.inject` 回调再登记，不在渲染里空等。
- 全屏 / 停靠形态由宿主右侧栏自己的控件管，插件不自己判断窗口。

#### 同步与状态

- 面板焦点是独立状态，不因为聊天滚动自动改变；
- 点树节点只更新焦点和摘要，不跳聊天；
- 点摘要卡、双击树节点、原有左键单击才跳聊天；
- 切会话时关闭或重置面板，不把上一条会话的摘要挂在新会话上；
- 面板打开 / 关闭不写 `shape.json`，也不改变导轨的折叠结果；
- 树窗格和摘要窗格都不允许出现"点了没反应"的按钮：没有摘要就不画摘要动作，
  需要加载就显示加载态。

#### 施工入口

- 触发与命中：`src/client/rail.js`、`src/client/geometry.js`（`nodeAt`）；
- 面板：新建 `src/client/local-panel.js`，登记 `build.mjs` 的 `PARTS` 和
  `tools/lint.mjs` 的 `UI_PARTS`；
- 侧栏注入：`src/client/apply.js`、`package.json` 的 `dsh.client.inject`；
- 摘要数据：`src/host/collect.js` / 新建 `src/host/detail.js` + `index.js` 路由；
- 主题 / 形状：复用现有 `themeFrom` / `compressionStateOf`，不另造一套；
- 测试：中键不改 `activeTurn`、宽窄布局切换、摘要缺失回退、侧栏不可用回退。

### 收藏：黄色五角星

收藏和「角色」（普通 / 当前 / 压缩 / 空）**正交** —— 它不是第五种节点，而是盖在任何
一种节点上的一层记号。所以它既不进 `ROLES` 也不进 `THEME`：进了 `THEME` 就得在设置卡
里给它配颜色和形状，而"收藏"的意思本来就钉死在**黄色五角星**这五个字上。
（顺带保住了用例 15 那条「`THEME` 的每个键都要在设置里露面」的不变式。）

三条规矩：

* **平时空心，走到它那一轮才填实。** 一屏里收藏七八个点也不会糊成一片黄，
  真正滚到哪一个，哪一个才亮起来。
* **不跟着"路径外"那一档淡**（0.4 → 0.85）。收藏的意思就是"待会儿我要回来找它"，
  而它多半不在当前路径上，淡到看不见就白收藏了。
* **点下去有动画**，收藏和取消**各一条关键帧**（转出来 / 缩回去），不是把同一条倒放。
  非用 `@keyframes` 不可：收藏会把这个点**整个换一种形状**（圆 → 星），
  而 `transition` 只能在同一个属性的两个值之间过渡，换形状那一下补不出任何东西。

星星的顶点是**算出来的**（`starPoly()`），不是抄一串小数：改成六角星只要把参数从 5
换成 6，而手抄的坐标错一个小数点是看不出来的。`grow ≈ 1.67` 和别的多边形同一条
规矩 —— 交给 `growOf` 按**面积**和圆配齐，否则五个角把面积摊开，星星看着比旁边的圆小一圈。

#### 图标可换，颜色不可换

黄色五角星是**默认**，不是唯一。详情卡展开之后，收藏过的点会多出一排图标可选
（`FavIconRow`），词汇和设置卡里那排完全一样：12 个预设形状 / `char:<字>`（emoji 也行）
/ `img:<id>`（自己传的图）—— 所以图标库实际上是无限的。

#### 配色：收藏没有自己的规则，它只是换个色号

收藏色和另外四个角色色一样，在 `PALETTE` 里**分明暗两版**，上色走同一个 `paint`。

> **走过两段弯路，都记在这儿。**
>
> **第一段**：这里曾是"星身填亮黄 + 描边另算一个压深的同色"（`starInkOf`），理由是
> "同一个色值既要像黄又要扛对比度，在白底上是互斥的，那就拆开"。拆是拆开了，代价是
> **同一个 `#ffd43b` 能画出三个颜色**：普通节点"空心 + 黄边"，收藏"实心亮黄 + 暗黄边"。
> 用户设的只有一个色号，屏幕上哪个都对不上。
>
> **第二段**：改成"上屏前统一过一遍 `readable`"。范式是统一了，但它**改的是用户亲手
> 挑的那个色** —— 用户 在设置里挑了 `#fff833`，拿取色器在树上量到 `#9e9800`，
> 当场发现设置卡和屏幕上是两个色号。这违反了 `themeFrom` 早就立下的规矩：
> **没改过的跟着明暗走，改过的钉死。**
>
> **现在**：明暗自适应只发生在**默认值**这一层（`PALETTE` 两版），画的那一步
> 一个像素都不动。亮色那版由 `readable(STAR_COLOR, false)` **算出来**而不是手抄，
> 所以改了基色它自动跟着变。

| | 暗色 | 亮色 |
|---|---|---|
| 默认收藏色 | `#ffd43b`（对深底 13.3:1） | `#b88f00`（算出来的，3.01:1） |
| 用户挑的色 | 原样 | 原样 |

- ⚠️ **默认色必须自己扛住对比度**，画的时候不会再有人替它兜底。亮色的压缩色
  （宿主 amber-600）原值只有 2.79:1，差一点点，所以也过了一次 `readable`。
- ⚠️ `readable` **只动明度**，色相饱和度一个不碰（钉着色相偏移 < 2°、饱和度 < 0.06）。
- ⚠️ 算颜色那一整块**必须排在 `PALETTE` 前面**：亮色版收藏色是在模块初始化时算的，
  而 `BACKDROP` / `CONTRAST_MIN` 是 const —— 排在后面就是 TDZ，整个 bundle 加载时
  ReferenceError。踩过一次，好在炸得很响。

> ⚠️ **色板第一格是「恢复默认」，它必须把默认那个色本身画出来。** 以前是个空心虚线圈
> 加个 `×`，于是一排七个格子里**看不到默认的黄** —— "颜色选项里竟然没有默认收藏的那个
> 黄色"。虚线边继续留着当"这格是恢复默认"的记号，颜色照画（`favSwatch`，抽成纯函数
> 是为了能测）。

> ⚠️ **收藏不再自带实心。** 原来收藏一律填实，于是"填实"同时背着两个含义
> （已收藏 / 正看着这一轮），谁都读不出来是哪个；而且选择器里画的是半透明、
> 树上画的是实心，同一个东西两副样子。现在实心**只表示"正看着这一轮"**，
> 收藏靠形状（五角星）和颜色表达自己 —— 外加它不跟着"路径外"那一档淡下去（0.85 而不是 0.4）。

#### 卡片上那排选择器：形状和颜色挤在同一行

`FavIconRow` 现在是**一个** `flex-wrap`，形状、「字」框、传图、颜色全在里面，挤不下自己换行。
原来是"图标一排 + 颜色一排"，光两个标题就占掉两行，而卡片总共才十几行高。

省下来的行数来自四处，缺一条都回不到两行：

| 改动 | 省了什么 |
|---|---|
| 两个标题（「收藏图标」「收藏颜色」）删掉 | 圆的是颜色、方的是形状，一眼分得开，不需要字 |
| 格子 22px → `PICK`(18px)，间距 4 → `GAP`(3) | 每格省 5px |
| 「字」框从两行高回到和格子一样高 | **它一个人撑起了整排** —— 而它最多放 5 个字 |
| 卡片上不列右箭头 / 五边形 / 六边形 | 这三个在 11px 上和圆几乎没差别，占着格子不提供区分度 |

- ⚠️ 设置卡那边**不删**这三个形状。那儿是给节点配形状的，格子宽松；
  而且从 `SHAPES` 里删掉的话，已经存了 `hexagon` 的设置读出来就不合法了。
  所以卡片用的是 `FAV_SHAPES = ['star', ...SHAPES 去掉 FAV_DROP]`。
- ⚠️ 需要两行高的是**名字框**（那儿才写长句子），不是「字」框。别再把它撑高。
- 20 格 + 一个输入框在 270px 的卡片里排成 **2 行**（约 42px 高，改动前约 100px）。
  真要压成**字面意义上的一行**，只剩两条路：形状砍到 6 个以内，或者把卡片加宽到 450px 以上。

#### 默认样子在设置里可改

设置卡最后有一组「收藏类别」：**默认颜色 + 默认标记 + 图片类别的图片 + 只改颜色开关**（`favoriteColor` / `favoriteDefault` / `favoriteImage` / `favoriteTintOnly`）。
和四个角色那几行同一套控件，只是形状选择器前面多一格五角星。

- ⚠️ 收藏**不是第五个角色**（它是盖在任何一种节点上的记号，不在 `ROLES` 里），
  所以颜色 / 线型在 `INK_ROWS` 里、图标在 `SPECIAL_SHAPE_ROWS` 里各占一行，字段名直接写出来。
- ⚠️ 形状的校验走 `isFavShape` 不走 `isShape`：`shapeSpec('star')` **认不得**五角星
  （它故意不在 `SHAPES` 里），用 `isShape` 的话"默认形状 = star"存进去读出来就不合法，
  设置里改了跟没改一样。
- 这两项**不分明暗**（一个色值就够，明暗差别由 `readable` 在上屏前统一处理），
  所以 `favoriteColor` 放在 `SHAPE_DEFAULTS` 里而不是 `PALETTE` 里。
- 单个点在卡片里挑过图标 / 颜色的，仍按它自己的来 —— 设置改的是**默认**。
- 描边色**不给配**，它是算出来的。给配等于把刚拆开的两件事又按回一起。

**颜色默认恒为那个黄，但可以按点改**（`FavIconRow` 底下那排色点 + 一个取色盘）。
那一排**不写标题**：一串圆色点加一个取色盘，看一眼就知道是什么。

> ⚠️ 这条推翻了原来"只给形状，不给颜色"的硬规矩。当初的理由**现在仍然成立** ——
> 颜色一旦到处都是，"哪个是收藏"这件一眼能扫出来的事就得改成逐个辨认。
> 所以：**默认还是黄的**，字典里只躺用户显式改过的那几个（`nextFavColors` 里
> "恢复默认 = 删掉这一条"和图标那条是同一个道理）。真要按点分色
> （红=待办、绿=已验证）给得出，代价自己心里有数。

> ⚠️ 这个字符串**直接进 CSS**，所以 `starSkin` 只认 `#rrggbb`，别的一律退回默认。
> 认宽了就是一个注入口子（test-highlight 里有一串 `url(javascript:1)` 之类的反例钉着）。

> 卡片上那颗 ☆ 用**这个点自己的**颜色，不是全局那个黄 ——
> 不然改完颜色树上变了、卡片上没变，看着像没生效。

为什么角色形状只能在设置里改、收藏图标却在卡片里改：角色形状是"这一类节点长什么样"，
全局一份；收藏是**按点**贴的记号，一屏里收藏七八个点全长一个样等于没标。
它天然是每个点自己的事，也就只能在这个点自己的卡片里改。

#### 自定义字：上限 5 个码点，一份数说了算

`GLYPH_MAX = 5`，**输入框和渲染共用这一个常量**。

> ⚠️ 以前是两份：输入框写 `maxLength: 4`，`shapeSpec` 只认 2 个。于是打到第 3 个字时，
> 框里明明有字、树上的图标却悄悄退回了默认 —— "能输入，但不生效"是最难查的那种
> （用户 报的）。现在超过 5 个直接打不进去，看得见的和画出来的永远是同一回事。

**裁按码点数，不按 `.length`。** `'🙂'.length` 是 2，按它算一个 emoji 就吃掉两格配额。

**字是横着摊开的**，所以宽高不对称：
- `drawnWidth` 跟着字数长（`grow = min(字数, GLYPH_SPAN=3)`），列距自动跟着撑开。
  封顶在 3 倍是因为列距按整棵树最宽的形状留 —— 不封的话，某一个节点挂个 5 字标签，
  **整棵树**的列距都被它撑开。
- `shapeHeight` 恒等于一个字高。连线让位按它算，否则挂了 3 字标签的点上下会凭空空出两倍的缝。
- 字号 `glyphFont` 按汉字宽度算（一个字一个 em）：1~3 个字用满字号，4~5 个字跟着缩，
  正好填满那个封顶的宽度。拉丁字母比这窄，算宽一点只会显得小一号，算窄了会糊出框外。

⚠️ 字**不能**直接当那个 `<span>` 的文本内容返回。它是个 size×size 的方框，两个字以上
就从右边糊出去（不是居中溢出）。和多边形一样绝对居中，往两边等量溢出。

单字符 Unicode / emoji 是**点**，不是字框：`geometry.js` 的 `glyphShift` 对 `icon:true`
永远返回 0，即使旁支把这一行的地盘挤得左右不对称。只有多字标签才走 `boxShift` 借位；
否则有旁支的行会把字符往旁边推 1–2px，看着就是“字符标记没在中心”（2026-11-22 报告）。

#### 「字」框：中文输入法的第二个坑

老写法每敲一下就 `onPick` → 写 localStorage → **整条导轨重画** → 值再绕回框里。
那一圈落在拼字中途，拼一半的候选被当场冲掉 —— 用户 报的"自定义图标里一输中文就退出"。

三道闸，test-pointer 用例 8 逐条钉着：

1. **不挂 `maxLength`。** 中文是先把拼音打进框里再换成汉字的，"zhongguo" 八个字符才
   换来两个字；挂上 5 的上限，拼音打到第六个字母就被截断，汉字根本拼不出来。
   上限改成在拼字**落地之后**裁（`clampGlyph`）。
2. **框自己拿草稿**，`compositionstart/end` 决定什么时候落地。拼音期间只改草稿，
   一个字节都不写存储，导轨也就不会重画。
3. **框里有光标就把整张卡按住**（`onHold` → `keepsCard`），和名字框同一条规矩。

解析走 `favShape()` 而不是 `shapeSpec()`：

> ⚠️ `shapeSpec` 认不得的值退回的是**圆**，而收藏的默认是**星**。收藏那条路要是
> 直接用 `shapeSpec`，手改一个字就能让一屏收藏全变成普通圆点。
> 另外 `'star'` 故意**不在 `SHAPES` 里** —— 进了就会出现在四个角色的形状选择器里，
> "哪个是收藏"同样当场失效。

存盘在 `dsh-session-forest.favicons`，和收藏清单**分开**（一个是集合、一个是字典，混着迟早判类型）。
**取消收藏时故意不删图标**：取消再收藏回来还是上次那个，不用重挑一遍。
而"恢复默认"是**删掉那一条**，不是存一个 `'star'` —— 存进去的话，哪天默认记号换了样子，
所有"没改过"的点会被陈年记录钉在旧样子上。

连线的让位量也得跟着走：挑了十字（`grow` 1.11）却按五角星（1.67）让位，
线会在点外面凭空断一截。所以 `reachFor` 的最后一个参数既认 `true`（默认星），
也认一个算好的 `shapeSpec`。

收藏清单和改名一样存 localStorage（`dsh-session-forest.favorites`），存的是**字符串数组**
而不是 `{key: true}`：它本来就是个集合，存成字典早晚有人写出
`favorites[key] === false` 这种"取消收藏"的假动作，于是清单里躺满取消过的键。

> 和改名共一个半成品的账：换浏览器就没了，也进不了手机。真正的落点是 host 半的
> `shape.json` 旁边，接口保持成 `readFavorites()/writeFavorite()` 两个函数，
> 就是为了那天只改 `labels.js` 一个文件。

### 没有"重做"按钮

**"重做第 N 轮"和"在第 N-1 个节点上按 ＋"是同一件事** —— 都是
`sessions.fork({sessionId, atSeq})`，差别只是前者顺手把原话填回输入框。而聊天区
每条消息旁边本来就有宿主自己的分叉入口（`forkAt`），再放一个只会多一条出错的路。

> ⚠️ 撤掉之前那个 ↺ 是有实账的：它按 `own[at-1]` 找上一轮，只看**自有**轮次，
> 所以在分支的第一个自有轮次上会落空，退化成"新建对话"；后来 `api.fresh` 改了签名
> （加了 workspaceId），这个退化路径还在按老签名调，把 cwd 当成 workspaceId 传了进去。

撤掉之后，树的正确性**完全依赖**于能否接住宿主发起的 fork。这条由 test.mjs 断言 11
盯着：岔路点与继承段必须自洽、自有轮次紧接岔路点、父分支一轮不少。

顺带澄清一个容易误会的地方：**dsh 的 fork 是复制不是截断**。在第 3 轮"重做"之后，
原来的 3/4/5 一轮都不会消失，它们留在原分支上，新分支是它的兄弟 —— 这正是树要画的东西。

### 改完树形要立刻看得见

`useOutlines` 的重拉条件里只有 `cwd` 和会话列表，而**改树形（分组/分离）这两样都不动**。

> ⚠️ 所以必须带一个 `nonce` 手动催拉，否则分离要等到下次发消息或切会话才顺带刷出来 ——
> 用起来就是"点了没反应，过几秒突然全生效"，用户会在空窗期反复点。这跟机器快慢无关。

两层：`reshape()` 先把 host 回的新形状塞进本地回显（点下去立刻见效），再 bump `nonce`
拉一次权威数据；服务端答复一到就清掉回显让位给它。

重复点是安全的：host 那边 `detached` 是个集合，同一个节点加两次等于加一次。而且剪完之后
那条链上再没有岔路，`canDetach` 自动变 false，按钮直接消失。

### 哪几条对话算同一棵树（`shape.json`）

dsh 只记 fork 血缘（`parentSession`）。"两条互不相干的对话算同一棵树"和"这条支线被
手动拆出去了"是**我们自己的概念**，任何日志里都没有，只能自己存：
`$DSH_HOME/plugins/dsh-session-forest/shape.json`。

```json
{ "version": 1, "groupOf": { "<会话>": "<树编号>" }, "detached": ["<会话>:<轮次>"], "adopted": { "<会话>": "<剪点 key>" } }
```

`adopted` 是后加的（issue #4）：在拆出去那棵树的前缀上开出来的会话归哪棵。老文件没有这一项，
读出来就是空表。建图时这条会话的**头一个自有节点**归到"剪点所在的那棵"（`owner(剪点)`，
不是剪点本身）：剪缝接回去时剪点归回旧树，认领的会话跟着一起回去；再拆一次又一起出来，
记录不用动。认领目标不存在 / 自己指自己 → 退回按血缘算，不许把建图挂死。

放 home 不放 localStorage：换浏览器、进手机都还在。跟 `/outlines` 一起下发，少一个往返，
也避免"大纲到了形状没到"那一帧的错分组。

**分组必须是主动登记的。** 在空节点上按 ＋ 开出来的新对话，才登记进当前这棵树
（`api.fresh` 拿到新 id 后立刻 `reshape`）。没登记过的对话各自成树。

> ⚠️ 试过"整个 cwd 全算一棵"：16 条未归档对话把导轨撑到 326px，而且三条毫不相干的
> 对话挤在同一个空节点下面。别再回去。

**分离**：剪的是**图上的边**，不是会话边界。

> ⚠️ 别按"是不是 fork 出来的新会话"来判断。节点 1 后面跟着 2/3/4/5 时，2 是会话自己的
> 下一轮、3/4/5 是 fork，但它们在图上都只是 1 的一个孩子 —— 按会话判断会让唯独 2 没有
> 分离按钮（踩过，test-highlight 用例 10 钉着）。

| | |
|---|---|
| **能不能剪** | 一路往上只要有**任一祖先有多个孩子**就能。`node.canDetach = parent.children.length > 1 &#124;&#124; parent.canDetach`，父在前子在后遍历时 O(1) 顺带算出来，不用点击时回溯，也不会因为别处新增/分离而过期 |
| **剪在哪** | 不是你点的那个节点。从它一路往上，父亲只有这一个孩子就继续上移，直到撞见有多个孩子的父亲 —— 剪点是它底下的那个节点（`cutPointOf`） |
| **剪完之后** | 新树 = 根到剪点父亲那段**路径（前缀，照抄）** + 剪点的整棵子树；旧树 = 原树扣掉它 |
| **站在哪棵** | 当前会话最深的那个节点所属的那棵；这条会话一轮都还没有就待在 root 那棵 |

> ⚠️ 剪在**被点的那个节点**上是错的。`1-2-{3-5, 4-6}` 里对 6 点分离，剪在 6 上会让 4
> 留在旧树，两棵树看着"没同步"（踩过，用例 11 钉着）。剪点该是 4：新树 `1-2-4-6`、
> 旧树 `1-2-3-5`，只共享照抄的前缀 `1-2`。
>
> `cutPointOf` 有值 ⟺ `canDetach` 为真，这条也钉着 —— 否则会出现"按钮在但点了没反应"。

`detached` 记的是**节点 key**（`<会话>:<轮次>`）。早先记的是纯会话 id，`cutSet()` 会把
老记录翻成它第一个自有轮次的节点，免得之前拆过的悄悄失效。

> ⚠️ 剪边必须排在**算列之前**，否则剪掉的子树还占着列宽，导轨白白变宽。

### 合并：两棵树并成一棵

分离的逆向操作有两个，走的是**两套存储**，别搞混。

| | 存哪 | 按钮 | 怎么确定结果 |
|---|---|---|---|
| **接回去** | `detached` | 剪缝节点上的 `⇤` | 分离时照抄了根到剪点父亲的前缀，**剪缝看得见**，接回哪儿一目了然 |
| **合并** | `groupOf` | 根节点空节点上的 `⊕` | 只需要知道是**哪两棵树** |

合并**不需要指定"接到哪个节点"**。两棵树的节点互不相同（同一个问题重问一遍，答案也不会
一样），合完就是两条链并排挂在同一个空根下 —— 给定两棵树，结果唯一确定。所以挑单子里
**列的是树，不是节点**：按会话列的话，分支多的对话会刷屏，而且点哪一行结果都一样。

> ⚠️ **`groupOf` 必须在写入时压平。** `treeOf` 只查**一跳**（`groupOf[root] || root`），
> 不跟着链走。「A 合进 B，再把 B 合进 C」如果只写 `groupOf[B]=C`，就会变成
> `A→A`、`B→B+C` —— **先合进来的 A 无声无息掉出去**（实测过）。
> 所以 `reshape` 写 `groupOf[X]=T` 时要 ① 把 T 解析到终点 ② 把原本指着 X 的人一起改指过去。
> 存盘里的值恒为"终点"（不再是别人的 key），于是拆回去就是 O(1) 地删一条。
> 解析带 `seen` guard：手改坏的 shape.json 不许把写入挂死。

> ⚠️ **拖宿主的会话行是做不到的。** 那些行既没有 `data-session-*`，也没有留给单行的
> slot（只有 `sidebar.brand` / `footer` / `settings` / `workspaces` 那几个）。
> 不过本 cwd 的全部对话本来就在 `/outlines` 的答复里，**单子我们自己渲染**就行。

合并进来的对话在单子里变成 `⊖`，点一下拆回独立的一棵。分组仍然是**主动登记**的：
合多了照样会把导轨撑宽（早期无脑按 cwd 分组，16 条对话撑到 326px）。

> ⚠️ **有一头还在跑就不让合并**，被拦下的那条**留在单子里**灰掉、右边写原因
> （「这条对话还在运行，跑完再合」）。直接不显示的话，用户只会觉得"我那条对话怎么不见了"。
>
> 说清楚：合并本身**不危险**，它只写 `shape.json`，不碰对话。拦它是因为正在跑的那棵树
> **形状算不准** —— 它的撤回记录这会儿读不了（见上面那节），刚合进来就画错更难解释。
>
> 判据是三态的 `statusProbe`，**别压成布尔**：读旁车时 `unknown` 当成在跑（不读，赌错了
> 打死整轮对话），拦合并时 `unknown` 当成空闲（放行，赌错了只是多合了一条）。
>
> 一棵树只要**任何一条分支**在跑就拦。整棵树是一起并过来的，只看根节点的话，
> 跑着的那条分支照样会被顺手带进来。

**对话内容的合并（git merge 那种）不做。** 对话是一条因果链，分支 B 的模型从来没看见过
分支 A 的那几轮，把两边的文字拼起来得到的是一段从未发生过的对话；走 dsh-claude 时更糟，
日志里 assistant 正文是空的，"合并"等于凭空造一个新的 Claude 会话再把正文灌进去。
真要用到另一条分支的结论，正经做法是在这条里**当成新的一轮说给模型听**。

### 删除 = 归档整条支线

用户 要的是"删除节点"（卡片展开后才露面、要确认）。先定义清楚"删"是什么：dsh 的会话日志
**只追加**，没有"删一轮"的原语；宿主给的是**归档**（`ctx.workspaces.archiveSession(id, {stopActivity})`，
两代都有；0.2 多了 `unarchiveSession` 和 `stopActivity`），归档的会话树上本来就不画
（`rail.js` 用 `archivedSessionIds` 扣掉），而且可逆。所以第一期的"删除"定义为：
**把这个节点所在的整条支线 —— 它的会话，加上图上挂在它底下的全部子孙会话 —— 一起归档。**

| 点的是 | 能不能删 | 删什么 |
|---|---|---|
| 一条支线在图上的**头一个节点**（父亲是根节点空节点，或属于别的会话） | 能 | 这条会话 + 图上挂在它底下的子孙会话，全部归档 |
| 会话**中间**的一轮（父亲是同一条会话） | **不能** —— 日志删不了半截 | 按钮灰掉，title：只能删整条支线；要撤掉这几轮用消息行上的撤回 |
| 会话的**最后一轮**但不是支线头 | 不能（同上） | 同上 |
| 根节点空节点 | 不能 | 它不是哪一轮；要清掉整棵树就逐条删它底下的分支 |
| 名单里有**正在看**的那条 | 能，但先切走 | 归档前 `escapeFrom` 挑去处：父亲那一轮所在的会话 → 可见列表里第一个不在名单里的 → 实在没有交给宿主 |
| 名单里有**正在跑**的 | 能，带 `stopActivity: true` | 确认文案多说一句"会停掉正在跑的回答"；0.2 不带它会被拒（`workspace/session-active`），0.1.5 没这个选项、多传无害 |

全在 `tree.js`：`deletePlan(node)` 给 `{sessions, turns, running}` 或 `{blocked}`，
`deleteBlockedWhy` 是 `forkBlockedWhy` 那套"按不了就说清楚"，`escapeFrom` 挑去处。
`apply.js` 的 `api.archive` 一条条归、哪条失败只告警不拦后面的；`api.canArchive` 认服务不认版本号，
没有归档服务卡片就整颗按钮不画（画一颗永远灰的只会招来"为什么按不了"）。

几个取舍：

- **"能不能删"看图上的父亲，不看大纲里的第一个自有轮次。** 两者几乎总是一致，差在"头一轮答到一半
  被撤回、节点没画"的会话：按 `isBranchHead` 它永远删不了，按图上的父亲（`isChainHead`）照样删得了。
- **子孙按 `node.children` 走，不按 `parentId`。所见即所删。** 从继承段岔出去的分支图上挂在
  祖先那一轮底下、和这条支线并排，看着就不在它底下，自然不跟着没（归档后 `visibleTree` 会把它接到
  最近的可见祖先上）；被拆到别的树上的子树已经不在这张图里，同理。
- **轮数和 running 按名单里的会话在整张图上数**，不只数这棵子树：同一条会话撤回掉的那段在图上是旁边
  一条废弃支线，归档时一样跟着没，确认文案得把它算进去。
- **先切走再归档。** 宿主的当前会话一归档主视图就空了。
- **词用「删除」，文案说「归档、可恢复」。** 用户 要的词是删除；但归档是宿主的"软删"，不说清楚用户会
  以为是硬删 —— 按钮 title 和确认行里都写明进宿主的归档列表、能恢复。

交互（`ui-detail.js`）：只在**展开档**露面，和 ⇤ ⇥ ⊕ 同一行、排最右、红色 ✕。第一下不删，卡片下沿摊开
一行「归档这 N 条会话（M 轮）？… [取消] [删除]」（`deleteAsk`），第二下才叫 `onDelete(node, plan)`。
"按过第一下"是个 state：换节点、收起卡片（双击 / 点外面 / 保存）、有改名草稿都清掉它；有草稿时按钮
和别的一样灰。`rail.js` 的 `onDelete`：`escapeFrom` 切走 → `api.archive` → 清悬停 → 催一次重拉；
树上消失靠归档集跟着宿主变，不用自己回显。

第二期（**没做**）：删会话中间的轮 = 撤回。dsh-claude 有 `POST /plugins/dsh-claude/rewind`，原生 provider
要走 surface replace（dsh-rewind-plugin 的路），两套真相源打架的风险见 NATIVE-BASELINE §4。

test-delete.mjs 五个用例钉这张表，test-card.mjs 用例 9 钉交互。

### hover intent：让鼠标够得到自己那个 ＋

详情卡贴在导轨**左**外侧（右边是聊天区边缘，没地方放），＋ 在卡片右缘。于是鼠标从
节点走到 ＋ 必须**横穿左边每一列**。而列间距只有 17px、命中区却宽 22px ——

> ⚠️ 往左挪 5px 就进了左邻居的命中区，悬停被抢、卡片换人。结果就是
> **只要一个节点左边还有节点，它的 ＋ 就永远按不到**，按下去加的是左邻居的子树。

做法是业界标准的 hover intent（jQuery hoverIntent，2007）：**整条导轨只有一个
`mousemove`**，节点上不挂 `onMouseEnter`。

| 状态 | 行为 |
|---|---|
| 还没开卡片 | 碰到点立刻开（要跟手） |
| 卡片开着，压着同一个点 | 不动 |
| 卡片开着，压着别的点 | 起 `restMs`(220ms) 计时器；**任何一次移动都把它清掉** |

于是"手还在动"= 你在赶路，谁都抢不走卡片；"停下来"= 你真想选这个点，换过去。
横穿多少列都无所谓，这是几何上绕不开的问题，只能靠时间维度区分意图。

**2026-11-29 再收紧一次**：光靠时间还不够 —— 卡片原来从节点**命中区外缘**再让 `CARD_GAP`，
命中区 `Z.hit` 22px 比点直径 11px 宽，卡片实际退到左邻命中区后面，鼠标过去先压到邻居，
`restMs` 一到就换人。现在 `cardAnchor` 从**节点边缘**算（圆心 + `dotSize / 2` + `CARD_GAP`，
`CARD_GAP = 1`），卡片在左邻命中区边缘打开（默认列距下最多 0.5px 重叠，靠 220ms 切换延迟兜住）；折叠列表 `…n…` 用同一个锚法
（`foldAnchor`），不再固定甩到整条导轨左侧。列表开着时，路过的节点也不再立刻抢走它：
指针停在节点上满 `restMs` 才换，走进列表由列表的 `onMouseEnter` 撤掉节点切换计时器。

导轨上所有提示共用**热座**：同一时刻只允许一个（节点详情卡 / 折叠列表 / 侧栏编号 tip）。
折叠列表打开时主动 `dismiss` 节点详情卡；指针移到真实节点上时立即收起列表；列表自身没有表头，鼠标移出数字和列表后 `Z.foldLeaveMs`（260ms）自动收起（触摸设备点空白处收起）。卡片与列表的留存时间都走 `Z`，切换等待 220ms。

决策抽成纯函数 `hoverNext(hover, at)`，返回 `keep` / `now` / `rest`。

> ⚠️ 卡片开着时换目标**必须**返回 `rest`。改成 `now` 就等于退回挂 `onMouseEnter`
> 的老做法，＋ 立刻又够不着了（test-highlight 用例 6 钉着，改回去炸 9 条）。

**推翻过的方案**（别再试）：透明走廊 + 梯形 `clip-path` + "掉头就让位" + 超时拆除。
四套启发式互相兜底，实测仍够不着；而且 `handOver()` 让位时若算出"压着的还是当前这个
点"，`hover` 不变 → 依赖 `hover.node.key` 的 effect 不重跑 → `bridge` 永久停在
`false`，走廊再也不出现。鼠标右移抖 2px 就能触发。

### 没有鼠标的机器：iPad / iPhone / 触摸屏本

上面那一整套 hover intent 建立在一个前提上：**存在"滑过"这个状态**。
Windows + Chrome、macOS + 触控板都满足（触控板照样发 `mousemove`），但手指不满足。

> ⚠️ 改之前，iPad 上这个插件是这样的：点一下节点＝直接跳走，卡片**永远开不出来** ——
> 分支、收藏、改名、合并、分离这五件事一件也够不着，一个交互式的树退化成一张能点的图。
> 本机上永远测不出来，因为那些代码路径一条都不会走到。

判据不是嗅 UA（iPad 的 UA 里写着 Macintosh，根本分不清），而是问浏览器
**这块屏能不能悬停**：`matchMedia('(hover: hover)')`。查不出来一律当作"能" ——
判错成"不能"会让每台桌面机都要点两下，那是所有人都撞得上的退化；判错成"能"只是
触摸设备退回原状。Surface 这类两种指针都有的机器靠 `change` 事件实时切换。

能悬停的机器上，**一个字节的行为都没变**：下面这些分支全部不进。

| 鼠标上靠什么 | 手指上换成什么 |
|---|---|
| 滑到点上出卡片 | **点一下开卡片，再点同一个点才跳**（`tapNext`，和 iOS 自己对 `:hover` 菜单的规矩一致） |
| 鼠标移开 + 360ms 计时器关卡片 | 戳导轨以外的任何地方关（捕获阶段的 `pointerdown`） |
| `title` 说明灰掉的按钮为什么按不动 | 再挂一条 `onClick`，把同一句话摊在卡片里 |

> ⚠️ 触摸模式下那个容器 `mousemove` 必须**整个歇着**。iOS 为了兼容老页面，会在每次点击
> **之前合成一个 `mousemove`**；它会当场把卡片开在被戳的那个点上，紧接着的 `click`
> 一看"卡片已经停在我身上"就直接跳走了 —— 两下点的规矩当场作废，等于什么都没改。

> ⚠️ 同理 `release()`（那个 360ms 关卡片的计时器）在触摸模式下不许起来。iOS 在别处一戳
> 会补发一串合成鼠标事件（含 `mouseleave`），计时器一跑，卡片会在手指还没够到 ＋ 的时候
> 自己关掉。

#### WebKit 上不写就出毛病的几条（`pointer.js`）

`NO_ZOOM` 和 `TAPPABLE` 两张表，分工是硬性的：

- `touchAction: manipulation` —— 重点**不是**去掉双击缩放，而是 Safari 为了等
  "你是不是还要点第二下"会把 `click` 压后约 300ms，每个按钮手感发黏。
  顺带它让卡片的"双击展开"真的能用：否则那两下被当成缩放手势吃掉，`dblclick` 压根不发。
- `WebkitUserSelect` —— **React 的内联样式不补 vendor 前缀**，而 Safari 16.4 之前
  只认带前缀的那个。不补的话手指在导轨上一划就选中一片字，还弹出两个选择手柄。
  test-pointer 用例 5 扫全部 `src/client/*.js`，谁自己手写一份不带前缀的就炸。
- `WebkitTouchCallout` —— 长按不再弹"拷贝 / 共享"那张系统菜单。
- **`TAPPABLE` 绝不能盖到含 `<input>` 的容器上** —— iOS 上祖先的 `user-select: none`
  会连输入框里的字一起选不中，改名框放不了光标。卡片外壳只用 `NO_ZOOM`，这就是把
  这两张表拆开的全部理由。

#### 输入框字号必须 >= 16px

iOS Safari 的死规矩：聚焦一个字号小于 16px 的输入框，它把**整个页面放大过去，
而且不会自己缩回来**。导轨是 `position: fixed` 的，放大之后直接跑到屏幕外 ——
表现就是"改了个名字，树没了"。宿主的 viewport meta 不归我们管（改不了
`user-scalable`），所以只能从字号这一头解，且只在不能悬停时顶上去，
免得桌面上那个框忽然比周围大一圈。

#### 视觉视口（`watchViewport`）

Safari 的地址栏随滚动收起/展开、双指缩放，这两下都只动 **visual viewport**：
`window` 的 `resize` 一声不吭，`innerWidth` 纹丝不动。而导轨的坐标是
`getBoundingClientRect()` + `innerWidth` 算出来的 `position: fixed`，于是它悬在原地，
要等 800ms / 400ms 那个轮询兜底才跟上 —— 表现是"手一松，树晚半拍才挪过去"。
订上 `visualViewport` 的 `resize` + `scroll` 就跟手了。桌面浏览器上这两个事件基本不发，
**对 Windows / macOS 没有任何影响**。

#### host 半不用改

`src/host/*` 全走 `node:path` / `os.homedir()`，没有盘符、反斜杠、大小写假设；
`cwd` 的比较两头都来自 dsh 自己，格式天然一致。Mac / Linux 上开箱即用。

### 连线：两端都要在节点边缘停住

> ⚠️ 别把线画到**圆心**。节点填充是半透明的（路径上垫一层淡色、压缩节点垫橙色），
> 画到圆心的话线会从圆环 / 菱形正中间透出来 —— 一个橙色菱形中间插一条蓝线。

`reachFor(kind, active, dotSize, theme)` 算每一端让开多少：圆形让半径，**菱形要让 0.71×直径**
（正方形转 45° 后半高是半边长的 √2 倍），根节点那个空节点画得大一圈也要多让。
折角处不让 —— 那里没有节点。

几何抽在纯函数 `segments()` 里，渲染只负责把它返回的矩形摆上去（test-highlight 用例 13
钉着：两端都不许压到节点圆心，折角必须在父节点那一行）。

> ⚠️ 线是 1px 宽的方块，`left` / `top` 要各减**半个线宽**。不减的话线占 `[x, x+1)`，
> 中心落在 `x+0.5`，而点的中心在 `x` —— 整条线整体偏右半像素，线性的树看着就是
> "一段线一个点"左右不对称（用户 报的）。横段还要往折角那头多伸半个线宽，
> 否则拐角上缺个 0.5px 的口。

### 全树唯一的上色规则

用户 问到了根子上：「我们说一个 node 的颜色是 xxx，到底是指这个 node 的哪里？
是边框？还是填充？」——**以前这个问题没有答案**，因为同一个色号会被五套不同的
规则画出五种样子：

| 画的地方 | 描边 | 填充 |
|---|---|---|
| 普通节点 | 主色 | **页面底色**（等于不填） |
| 当前路径 | 主色 **@0.9** | 主色 @0.18 |
| 压缩节点 | 主色 | 主色 @0.3 |
| 空节点 | 主色 | 主色 @0.15 |
| 收藏 | **另算的一个压深色** | 主色实心 |
| 设置里的选择器 | 主色 | 主色 @0.3 |

现在只有一条，写在 `paint()` 里：

```
普通态：描边 = 这个色        填充 = 这个色 @ FILL_ALPHA（0.18）
实心态：描边 = 这个色        填充 = 这个色（不透明）
```

**描边和填充永远是同一个颜色，差别只有一个透明度。** 于是"我设的那个颜色"
指的就是它，不存在第二个答案。这是 Material / Primer / Ant Design 这些成熟设计
系统的通行写法：一个 accent 令牌，填充是它的低透明度版，选中时填实。

- **实心态只有一个含义：正看着这一轮。** 别再往里塞第二个含义 —— 收藏、压缩、
  空节点靠颜色和形状表达自己，不靠填不填实。
- **实心底上的内容要换 on-color**（`onAccent`）。自定义文字那个框填实之后，
  字必须换成和底色对比最大的那个，否则**恰好是最该看清的那一轮最糊**。
- **外发光也是同一个色**。以前它另取"这个 kind 在当前路径上的颜色"，于是一个
  配成绿色的普通节点，滚到它那一轮时会发蓝光 —— 又一个对不上的颜色。
- **`ROLES` 里不许再出现透明度数字**。深浅归 `paint`，那儿只有一个 `FILL_ALPHA`。
- **颜色原样用，画的时候不许动它。** 明暗自适应属于"默认值"那一层（`PALETTE` 分两版），
  不属于"画"这一层 —— 否则用户在设置里挑的色号和他在树上量到的对不上。
- **选择器画的就是节点平时的样子**（同一个 `paint`，非实心那一档），所以在设置里
  挑到的和树上画出来的必然一致。

用例 18 逐条钉着上面每一句，其中最关键的一条是：**同一个色号，普通节点和收藏节点
必须长得一模一样**（形状除外）。那条直接对应 用户 报的"色差"。

### 颜色与形状可配

原插件那几行各一组颜色 + 线型：**普通节点 / 当前路径 / 压缩节点 / 未读节点 / 空节点 / 收藏**，
存在 host 的 settings 里。形状是另一组：**普通 / L2 / L1 / 原生压缩 / 空节点 / 根节点**；收藏类别固定一一对应，只有最后一个图片类别读 `favoriteImage`。

> ⚠️ 压缩和空节点**自带颜色**，不跟着"在不在当前路径上"变。它们靠颜色表明自己**是什么**，
> 不是表明自己**在哪**；跟着 `active` 切的话，那两个设置就只在某些时候生效，等于半个死设置。

> 空节点默认虚线（`emptyLine: 'dashed'`），但线型和其他角色一样可以改。方框类靠
> `borderStyle`，多边形只能自己描 `strokeDasharray`（用例 15 钉着）。

`THEME` 里每加一个字段，`FIELDS` 和对应的 `SHAPE_ROWS` / `INK_ROWS` / `SPECIAL_SHAPE_ROWS`
都得跟着加 —— 用例 15 有一条结构不变式守着，光改 `THEME` 不加设置项会直接炸。

| | |
|---|---|
| 形状 | 见下面那张表，或 `char:<字>` / `img:<哈希>` |
| 颜色 | `#rrggbb`。**派生色一律用 `fade()` 现算** —— 路径垫色、外发光、连线都从主色派生 |

#### 12 个预设形状

| 画法 | 形状 |
|---|---|
| `border-radius` | `circle` / `rounded` / `square` |
| `border-radius` + `rotate(45deg)` | `diamond` |
| `<polygon>` | `triangle` / `triangle-down` / `chevron` / `pentagon` / `hexagon` / `cross` / `sparkle` / `bowtie` |

挑形状的判据是**11px 上还分得出来**（默认节点就这么大）。所以六边形取**平顶**那一版
（尖顶六边形在这个尺寸上和圆几乎一样，那条横边是它唯一的辨识点），四角星而不是五角星
（五角星是收藏的专属记号，两件事不能撞脸），正八边形干脆没加（就是个圆）。

顶点**一律算出来**：`regularPoly(n, turn)` 出正 n 边形，`crossPoly(t)` 出十字，
`starPoly(n, inner)` 出星。`grow` 也交给 `growOf()` 按面积配齐，不再手抄两位小数。

> ⚠️ 以前 `grow` 是注释里算一遍、代码里抄一个两位小数（三角 1.34、星星 1.67）。
> 加一个新形状就得再手算一次面积比，而算错的那个"看着小一圈"没有任何断言会响。

> ⚠️ `polyArea` 是鞋带公式，**只对简单多边形有效**。沙漏第一版写成了
> "左上→右下→左下→右上"那个自交四边形 —— 画出来是对的，但两个三角朝向相反、
> 面积正好抵成 `1.4e-17`（**不是 0**，所以 `area <= 0` 那道闸拦不住），
> `growOf` 除一下得到 **2.4 亿倍**，那个点会占满整块屏。
> 现在沙漏带个腰画成简单多边形，`growOf` 的判据也改成 `<= 1e-6`。
> 用例 24 有两条专门盯着这个：每个形状面积都 > 0.05、每个 `grow` 都 < 3。

> ⚠️ 派生色不许再硬编码。用户把主色改成绿的之后，还留着 `rgba(88,166,255,…)`
> 就会绿一半蓝一半（用例 12 钉着，硬编码回蓝会炸 3 条）。

`shapeSpec(want)` 是唯一的解析口：预设查 `SHAPES`，`char:` 开头的取后面那最多
`GLYPH_MAX`（5）个**码点**当字形，其余一律退回圆形。（收藏那条路走 `favShape()`，退回的是星不是圆 —— 见上面那节。）host 的 schema 只声明成 `Schema.string()`，合法值由浏览器半的
`FIELDS.accept` 把关：存进来一个认不得的值应该退回默认，而不是把树搞崩。

设置卡分成四组：**压缩与摘要形状**（只选形状）、**特殊形状**（空节点 / 根节点）、**收藏类别**（固定图标 + 默认标记 + 只改颜色开关）、
**颜色与线型**（原插件那几行）。形状选择器里的每个按钮直接用 `preview()` 画出那个形状本身
—— 和树上的点共用 `shapeSpec`，所以选择器上看到的就是节点将来的样子，按钮上不写
"圆形""菱形"这种字。预设后面跟两格自定义：传图片，或者
填一个字符。

**写设置要先本地回显。** `store.set` 得绕 host 转一圈，拖色板时那一圈跟不上手，读数和
预览会一直停在旧值上 —— 看着就是"调完下面没跟着变"（用户 报的）。卡片自己存一份
`draft`，点下去立刻画上，等设置真的回到这个值再撤掉；写失败也撤掉，别让界面撒谎。

### 自定义节点图片

用户挑一个文件 → **浏览器半 `shrink()` 过一遍 canvas** → 96×96 的 PNG → POST 给 host 半
存进 `$DSH_HOME/plugins/dsh-session-forest/icons/<内容哈希>.png` → 设置里存 `img:<哈希>`。

> ⚠️ **绝不能直接落用户原文件。** SVG 里可以写 `<script>`，原样挂到同源地址上再当图片
> 引就是个后门。过一遍 canvas 就只剩像素了；host 半再验一次 PNG 魔数，防着有人绕开
> 前端直接 POST。

> ⚠️ 图片 id 要直接拼成文件名和 URL，校验必须是**白名单**（`/^[0-9a-f]{32}$/`）。
> 别改成"过滤掉 `..` 就行"那种黑名单写法 —— 路径穿越就是这么来的（test-icon 用例 2 钉着）。

| | |
|---|---|
| 尺寸 | **不限制，自动换算**。等比缩进方框（contain），空出来的地方透明补齐，竖图横图都不变形 |
| 为什么是 96 | 点最大 20px，悬停再 ×1.4 ≈ 28px，二倍屏 56 个物理像素；96 留出余量 |
| 为什么用内容哈希 | 同一张图传两次是同一个文件，来回换不会堆出好几份 |
| 清理 | 只留最近 32 张。**每次被取走都会刷新 mtime**，所以"正在用的"每次开页面都会浮到最前面 |

### 连线：同一行上一像素只画一次

**症状**：一个父节点带好几个孩子时，横线一会儿粗一会儿细，还上下起伏（用户 报的）。

**为什么**：走法是先横后竖，于是那个父节点的**每个孩子各画一条横段** —— 都贴在
父节点那一行、右端都停在父节点边上，只是往左伸的长度不同。也就是一组**同心嵌套**的
线段，靠父节点那一截被画了 N 遍：

- 每条 `<span>` 带着自己的 `opacity`（鱼眼淡出用的），叠 N 层就比别处黑一截 → 忽粗忽细
- `top` 是 `yFrom - 0.5`，通常是小数，浏览器把这 1px 抹到**两行**物理像素上；
  叠几层之后那两行都被填实 → 上下起伏

**怎么修**：`trimRuns` —— 不靠"谁后画谁赢"，直接让这些横段**互不重叠**。
按优先级挨个来，每条只画还没被占掉的那截，画完把自己占的区间记下。
嵌套的那几条里第一条占完，剩下的整条都被盖住，一条都不画。

优先级：**蓝的（当前路径）先占，同色里长的先占**。
蓝的先占 = 靠父节点那一截归蓝线，和原来"蓝线压在最上面"看到的是同一个结果；
区别是现在每个像素只被画一次，所以既不依赖 DOM 顺序，也不会叠出更黑的一段。

- ⚠️ 记下的是**原来那整条**，不是画出来的那几截。被当成残渣（< `MIN_RUN`）丢掉的
  那点宽度也得算占过，否则后面每一条都会在同一个位置再补一根发丝线。
- ⚠️ 按 `top` 分组，不是按父节点分组 —— 同一行上不同父节点的横段照样会撞。
- 竖段各在各的列上，本来就不会互相盖，所以不进这一套。
- 去重**不许把线弄短、也不许在中间裂缝**：test-layout 用例 5 拿并集和逐点扫描钉着。

### 自定义字：按"这一行"的空位摊开，不按列距一刀切

**症状**（用户，2026-10-04）：同一层有 3 个节点以上，自定义的字基本只剩「…」——
"感觉空间其实没那么小，合理的布局完全能展示更多信息"。

**为什么**：列一多，`railLayout` 就按 `railRoom` 压列距；而字框的宽度是按**压完的列距**
一刀切的（`glyphSpanFor(lane, …)`，上一节 issue #1 的修法）—— 每个字框都只剩
"列距 − 间隙"那么宽，2~4 个字的名字全被截成「…」。可同一行上往往只有一两格有东西，
左右的格子白白空着；第 0 列右边那半格、导轨没占满 `railRoom` 时左边那段空当也没人用。

**怎么修**：`rowSlots`（geometry.js）把**每一行**当一条线段，分给这一行上画出来的节点：

- 每个节点圈一块**地盘** `[x − left, x + right]`，相邻两块之间留 `laneGap`。
  字框画在自己的地盘里，不一定居中 —— 居中会出界就贴一边（`boxShift`），
  挪了多少由 `glyphBoxStyle` 的 `shift` 画出来。
- 地盘至少盖住节点的**核心**：圆点 / 星星就是它自己（照旧居中画，一个像素不动）；
  字框是"线从框的平边进出、不戳在圆角上"那么宽（`框高 × GLYPH_RADIUS + 1`）。
- 核心可以不对称：**自己的岔路拐角并进自己的核心**。自己的框可以盖住自己的拐角
  （孩子的竖线从框底下出去），邻居的框借不过来 —— 否则别人的竖线会从你的框底下冒出来，
  看着像你的孩子。拐角之外的连线不算占位。
- 两边都要不够时**对半分**（谁要的少谁先满足、剩下的归另一个），来回扫 `2n+2` 遍，
  富余顺着一行传过去。⚠️ 只扫一遍（= 按居中分）的话，两头的框靠导轨边上那点空占便宜，
  夹在中间的那个照样被挤成「…」—— 恰好就是 用户 的"同一层 3 个"。
- 两边都够时分界线落在"两个框都居中"的位置：空间够的场面和以前逐像素相同。
- 横向边界：右边到导轨右缘；左边到 `railRoom` 的左缘（树没占满那条空当时，最左一列可以
  往导轨外面借，但不进正文）。
- 连线跟着改：父节点是个摊开的字框时，横段从**框朝孩子那一侧的边**起（`segments` 的
  第 7 个参数）；框一直盖到孩子那一列，横段整个不画，竖段从框的下沿起 —— 不然半透明的框底下
  会透出一条穿过字中间的线。
- 字框宽了之后，压成正方块都放不下的那一档仍走 `shrinkToLane`（按地盘宽缩，不再按列距）。

**和卡上原方案的出入**：BACKLOG 原本打算让 `widestOf` 不再按字框全宽撑列距、"列距按圆点留，
字框全靠借"。没这么做 —— 用户 的场面恰好是**同一行相邻三格都有字**，没得借；列距一缩，
空间宽裕时本来画得全的那几个也会被挤。所以列距照旧按全宽撑（空间够时什么都不变），
`rowSlots` 只负责把压过之后的那点空间分得更聪明。`GLYPH_SPAN`（3 em）也没放宽：2~4 个字
在 3 em 里字号最低 0.75 倍，够了；放宽会连带撑宽设置卡里的预览。

- ⚠️ 只管**这一屏画出来**的节点（省略掉的不占位）；不在 `slotOf` 里的字框退回按列距截。
- test-layout 用例 9 钉着：独占一行能摊满三个列距、相邻两个不叠且各自盖住自己那列、
  遇到圆点停住、三个挤一行时中间那个不被挤成「…」、空间够时不挪、拐角不对称核心、连线从框边起。
  issue #1 那条（用例 7）照旧绿。
- 字框伸出命中区的那截**点不中**（`pointerEvents: none`，命中区仍是 `hitW` 宽）——
  和以前全宽字框伸出命中区是同一回事。

### 连线：先横后竖

跨列那条折线**必须先横向挪到自己那一列、再往下走**。

> ⚠️ 反过来（先竖后横）时，从节点 2 岔到节点 4 的竖线会在第 0 列从 2 一路压到节点 3
> 头上再拐弯，看着像"经过 3 之后转个弯到 4"。

### 和原生轮次导轨的关系

原生那条只管当前会话的轮次，我们这条是它的超集，所以把原生那条藏掉
（从它自己注入的 `<style data-plugin-css*="TurnNavigator.module.css">` 里正则出带哈希的类名前缀）。
取不到就不藏 —— fail-open，宁可两条并存也不要整个导轨崩掉。

### 左侧会话列表：一棵树一行

宿主的侧栏一条会话一行，fork 出来的分支也各占一行 —— 树一多，左边就是十几条标题几乎
一样的记录（用户 提的）。现在一棵树折成一行：树头留着，分支收在它底下，行首一颗箭头点开；
收起时标题右边一个分叉图标加数字，写的是**这棵树一共几条对话**；里面有分支在跑，箭头
右上角一个蓝点，跑完了你还没看就是绿点；当前会话折在里面时树头带一层底色。摊开清单存
localStorage（`dsh-session-forest.sidebar-open`）。设置里有开关（`sidebarFold`），关掉就回到宿主原样。

几条 用户 试过之后改掉的：

- **数字是总数，不是分支数**。5 条对话写 4 看着怪。
- **数字不带底色**，前面加分叉图标。带底色的数字角标是"几条新消息"的通用写法，
  放在这儿会被当成未读数。"里面有没有新的"另有地方说：箭头角上的那个点。
- **切会话不自动摊开**。第一版切到折着的分支就把树摊开，"和直接全列着没什么区别"。
  现在只给树头一层底色提示"你在里面"，想看自己点箭头。
- **被宿主收进「还有 n 条」的成员也算数**。宿主每个工作区只画最近 5 条，其余收起；
  树的成员按**会话列表**算（`trees`），数字、箭头上的点、"当前在里面"都算上收起的那些。
  用户摊开一棵树而它有成员被收着时，替他按一下宿主那个「还有 n 条」（只按这一次，
  `wantMore` 里划掉），否则摊开了也只露出画出来的那几条。
- **箭头平时就露着**。第一版把箭头放在宿主那个 16px 状态槽的位置上，槽里有东西（在跑的点）
  就把箭头藏起来、悬停才盖上去。桌面版每行槽里都有东西，箭头就成了"只有悬浮才显示"。
  现在槽里有东西的树头整行右移 18px，箭头和点并排。

**怎么定"一棵树"**：和导轨一致但只到会话粒度（`fold.js` 的 `foldHeads`）：顺血缘爬到根；
剪点所在的会话自己当树头、底下的跟着走；认领过的归剪点那条会话；根被合并登记进别人的组
就归那个组。子代理会话不折 —— 宿主对它们有自己的一套展示，别抢。

**为什么往宿主 DOM 上贴记号**：会话列表整块是 `sidebar.workspaces` 一个 slot（`single`，
ui-workspace 已占），单行没有 slot，行上也没有 `data-session-*`。整块重画意味着搜索、拖拽
排序、重命名、归档、工作区菜单全部自己再写一遍。所以退而求其次，在宿主画好的行上动手脚，
**只动三样**（`sidebar.js`）：

- 容器改成 flex 列，每行一个 CSS `order` —— 分支行挪到树头后面，**DOM 一个字节不动**。
  真挪 DOM 的话，React 下次 `insertBefore` 找不到参照物会直接抛错。
- 行上贴 `data-dsht-*` 属性。React 只管它自己设过的属性和 style 键，不会清掉外人贴的。

⚠️ **会话行不是容器的直接孩子。** 每一行（工作区标题行也一样）都被 HoverCard 包在一个
`<span style="display:block">` 里当悬停预览的锚点。座位号和"藏起来"必须落在这层 span 上：
落在行上的话 `order` 根本不起作用（行不是 flex 的孩子），藏了行 span 还在、留一条 2px 空缝。
第一版就是按"行的父元素"找容器，每行的父元素各不相同，真机上一棵都没折出来。
现在从行往上爬到座位（`unitOf`）：父元素是 `[role="tree"]`、或者父元素底下有两个以上带
treeitem 的孩子，就到了 —— 不认 HoverCard 的类名，宿主哪天不套那层 span 了照样对
（test-fold 用例 12 后半段钉着"没套 span"那条路）。`__dshTree()` 里的「侧栏折叠」一行报
认出几行、折了几棵，一棵都没折先看它。
- 树头行第一个位置塞一颗 `<button>` 当箭头。React 增删自己的孩子用的是"插到某个已知兄弟
  前面"，多一个外人不碍事（dsh-claude 的撤回按钮同款路子）。

**行是哪条会话**：从元素的 `__reactFiber$…` 往上爬到 SessionNodeItem 的 props
（`node.id` + `currentId`）。这是全插件唯一一处碰 React 内部结构的地方；宿主改了就认不出来、
整个不折（fail open），不会画错。搜索结果行（props 是 `result`）和工作区标题行（`group`）
天然认不出来 —— 正好，它们本来就不该折。

⚠️ **树头坐在这棵树最靠前那行的位置**，不是根节点原来的位置。列表按最近更新排，刚发过消息
的分支在哪整棵树就在哪；按根节点排的话，一棵老树的活跃分支会被沉底的根节点拖到列表底下。
树头本人被宿主的「还有 n 条」藏掉时，最靠前那条分支代班当树头，摊开与否仍按树号记。

⚠️ 宿主分组视图靠 `>*+*{margin-top:2px}` 隔行。换成 `order` 之后"前一个兄弟"是 DOM 顺序
而不是视觉顺序，所以折过的容器改用 `gap:2px`、孩子 `margin-top:0`。「放在一个列表里」
视图本来就没有行距，容器标成 `flat` 不加 gap。

⚠️ 宿主每次重画侧栏都可能把行换掉，所以挂了一个 MutationObserver 盯着 `document.body`，
一帧最多贴一次；贴完 `takeRecords()` 把自己造成的变动吞掉，免得自己触发自己。贴是幂等的
—— 同样的输入贴两遍 DOM 不变（test-fold 用例 10 钉着），箭头复用同一颗，悬停态不会丢。

拖拽排序在折过的树里会有点怪：宿主按行的 DOM 顺序算落点，而你看到的是 `order` 之后的
顺序。要精确排序可以先把折叠关掉。

---

## 6. 测试

三十个离线脚本，都不用开浏览器（`npm test` 会先构建再一起跑）。
**每个断言都验证过"能抓住对应的 bug"**（把修复退回去会当场炸）。

```bash
node tests/test.mjs              # 真实会话日志跑整条渲染管线，--print 打印 ASCII 树
node tests/test-highlight.mjs    # 高亮、hover intent、连线遮挡
node tests/test-elide.mjs        # 旧 elide 的距离、行号压实、缩放（v1 的 rail 已改用 window.js）
node tests/test-window.mjs       # 固定行高、屏幕容量、焦点窗口、固定窗口索引滚动（indexView）
node tests/test-fold-tree.mjs    # 折叠树：N 分支标识、省略段数字 / 小写 n、keyNode / 主干、焦点链压缩、显式 focusMode
node tests/test-detail.mjs       # /detail 的焦点前后几轮、L2 摘要 / 回答预览
node tests/test-local-panel.mjs  # 局部细节视图：整树 + 摘要卡、窄屏上下、点树只改焦点
node tests/test-layout.mjs       # 列距、贴右缘、横线去重、被浮层盖住时收起
node tests/test-pointer.mjs      # 触摸设备：点按代替悬停、输入法、焦点守卫
node tests/test-card.mjs         # 详情卡：两档、改名锁、输入法、收藏、合并清单、删除的两下确认（组件级）
node tests/test-delete.mjs       # 删除 = 归档整条支线：删哪些、为什么删不了、先切到哪
node tests/test-ui-settings.mjs  # 设置卡：每项都在、滑杆 / 开关 / 色值写对字段（组件级）
node tests/test-marks.mjs        # 图例三层、旧值兼容、最近 15 个字符、话题开关、标识字号 / 分支大写 N
node tests/test-contract.mjs     # 两半契约：设置字段与默认值、路由、SETTINGS_NS、__pure 无 undefined
node tests/test-icon.mjs         # 自定义节点图片：只收 PNG、内容哈希、清理不误伤
node tests/test-rewind.mjs       # 撤回：哪些轮该消失、哪些该成废弃支线
node tests/test-merge.mjs        # 合并 / 接回去
node tests/test-shape.mjs        # 拿真实会话跑合并 / 分离的端到端
node tests/test-shapes-preview.mjs # 形状预览：带字 / 带图标的节点不抛错
node tests/test-branch.mjs       # 把真实分支倒带到"刚出生"，重放接管逻辑
node tests/test-http.mjs         # 路由外壳：信任围栏、方法分发、出错码、body 上限
node tests/test-net.mjs          # 浏览器半：直连被拒时改走 /remote 通道
node tests/test-lifecycle.mjs    # 启用 / 停用 / 再启用：两半都不许留东西
node tests/test-tidy.mjs         # 分列算法（紧凑树）：具体那张图 + 3000 棵随机树扫不变式
node tests/test-cut.mjs          # 开岔路的切点（0.2 宿主按精确切点抄）、空壳轮、重拉指纹
node tests/test-fold.mjs         # 左侧会话列表按树折叠：座位、记号、认不出来就不动
node tests/test-labels.mjs       # 标注落盘：host 的 labels.json、老目录搬家
node tests/test-split.mjs        # 拆共用的 Claude 记录文件
node tests/test-active.mjs       # 现在看到的是第几轮、钉住、未读三段式
node tests/test-ca-fold.mjs      # CA-slim L2/L1、原生压缩、形状 / 线型 / 话题断边
```

全都从 `client.js` 的 `__pure` 出口或 `index.js` 的 `__test` 出口取函数 ——
**测的是真代码，不是复制品**。共用的断言/加载器在 `test-kit.mjs`。

浏览器控制台里 `__dshTree()` 可以把当前树的真实状态倒出来（每个节点的蓝/白、血缘、岔路点、归档集）。

---

## 7. 还没做

- 节点名字存在 localStorage，换浏览器就没了；应该挪到 host 的 `ctx.storage.domain`。
- 父会话正在跑时接不上上下文，只能排队等它空下来补（见上）——**分支本身照开**，
  只是那几秒里没有继承的记忆。真正的修法在上游：dsh-claude 的 `#writeNow`
  对 rename 没有任何 EPERM 重试，异常直接被当成"Claude Code 掉线"。
  Windows 上杀毒、Search 索引、网盘同步都可能踩到同一个坑，值得给它报个 issue。
- 左侧会话列表的折叠靠往宿主 DOM 上贴记号（见 §5「左侧会话列表」），宿主要是给单行留了
  slot 或 `data-session-*`，应该换过去。
- 超过约 60 轮的对话在最小行高下会溢出（0.3.1 现状；窗口化上线后消失，见 §5「窗口化显示与折叠树」）。
- **P1 窗口化（v1 已完成）**：固定行高、行窗口、滚轮浏览、点节点保持浏览、顶部
  上下文、带子收缩到实际树宽。
- **P1b 折叠树（已完成第一版）**：分支关联度、省略段节点、分支横线 + 数字标识；标识点击先开轻量列表。
- **P2 局部细节视图（v1 完成）**：中键打开右侧栏页（无 sidebarRight 时退回浮层）、
  `/detail` 按需读逐轮 L2 摘要与回答预览、整树 + 摘要卡、宽屏左右 / 窄屏上下。
  会话森林仍留给 P3。
- **搁置：发送即分叉**：焦点节点上普通发送直接 fork + 发送。当前不排期；等宿主提供
  beforeSubmit / forkAndPrompt 钩子后再评估，插件侧拦截不再作为默认方案。
- **P3 会话森林**：CA-slim 话题分割成熟后，局部视图从一棵树扩成多棵话题树；当前话题点亮。
- **P2 数据前提**：L2 事件内部已按 `[轮摘要 turn N]` 分段，卡片可以逐轮取；L3 是给话题块的更简洁摘要，后续迭代。
- 新分支第一轮仍会带上宿主注入的 runtime-context 快照（优先级低）。
- fork 的两个缺陷本质上该在上游修：切点应落在 `turn/end`，而不是"下一轮 `turn/start` 之前"。
