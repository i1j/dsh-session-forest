# 代码放在哪，改东西该动哪几处

这份文件回答的是**施工问题**，不是设计问题：想加个功能，该打开哪个文件；
两个人（或两个 agent）同时改，怎么才不互相踩。

设计取舍和踩过的坑在 [DESIGN.md](DESIGN.md)，用法在 [README.md](README.md)。

---

## 1. 两个半边

| | 跑在哪 | 入口 | 源码 |
|---|---|---|---|
| host 半 | dsh 进程（node） | `index.js` | `src/host/*.js` |
| 浏览器半 | 浏览器 | `client.js`（**生成物**） | `src/client/*.js` |

host 半是普通 ESM，`index.js` 直接 import `src/host/`，没有构建。

浏览器半**必须是一个文件**：dsh 的客户端模块系统规定"一个包 = 一个 bundle"，
交给 factory 的 `require` 只解析已注册的模块 id，解析不了相对路径。
所以 `src/client/*.js` 由 `node build.mjs` 拼成 `client.js`。

> **`client.js` 别手改。** 下一次构建就把你的改动冲掉了。它顶上也写着这句话。

```bash
npm run build     # 重新拼 client.js
npm run watch     # 改哪个 part 就自动重拼（配合 dsh 的热重载，刷新浏览器即可）
npm test          # 先构建再跑全部测试脚本
```

改了 `src/host/` 或 `index.js` 要**重启 dsh**；只改 `src/client/` 的话
`npm run build` + 刷新浏览器就够了。

### 两半之间的七条路由

host 半（`index.js`）注册、浏览器半（`net.js` 的 `getJson` / `postJson`）调用，前缀都是
`/plugins/dsh-session-forest`：

| 路由 | 方法 | 参数 | 回什么 | 浏览器半谁在用 |
|---|---|---|---|---|
| `/outlines` | GET | `cwd` | 该工作目录下每条分支的自有轮次 + `branchSummary`（森林摘要）+ `shape` + `labels` | `hooks.js` 的 `useOutlines` |
| `/detail` | GET | `session` / `turn` / `radius`（0–10，默认 2） | 焦点前后几轮（含 `turnHdl`） | `local-panel.js` |
| `/labels` | GET / POST | 无 / 补丁对象 | 标注全量 / 合并后的标注 | `labels.js`（浏览器）、`sidebar.js`（兜底） |
| `/shape` | GET / POST | 无 / 树形补丁 | 树形全量 / 合并后的树形 | `sidebar.js`、`apply.js` 的 `reshape` |
| `/icon` | GET / POST | `id` / `{data}` | PNG 字节 / `{id}` | `shapes.js` 的 `iconUrl`（CSS `url()`，不走 fetch）、`icon-upload.js` |
| `/branch-summaries` | POST | `{sessions, model, warm, maxFailures}` | `{updated, unchanged, skipped, failed, aborted?}`；`updated[]` 带 `title`（原生标题）和 `summary`（森林摘要）；`warm` 先预热模型，`maxFailures` 连续失败阈值 | `apply.js` 的 `branchSummaries`（Rail 点根节点时调）、设置卡最近工作区补全（带 `warm` / `maxFailures`） |
| `/models` | GET | 无 | `{providers:[{provider,name,models}]}` | `ui-settings.js` 的「分支摘要模型」候选 |

`/outlines` 对**同一个 `cwd` 的在途请求做合并**（`index.js` 的 `inflight`）：正在算的那份直接给后来者
共用，不会排队重算 —— 浏览器半在一轮开始 / 结束 / 补拉上会连着催几次。

七条都由 `route()` 注册，每条 spec 上带 **`auth: 'required'`**：准入（Host 围栏 + 来源检查 +
token cookie）由宿主 webserver 在交给 handler **之前**做完，判决来自 `webserver/authorize` 事件；
handler 拿到的第三个参数是准入后的 Peer（现在用不到，只接住）。宿主 0.3.0 起就是这么声明，
旧接口 `connection.requestRejection` 已从宿主删掉 —— 本插件不再问任何服务要判决。
`/outlines` 会把每个工作目录下每条分支的提问预览全吐出来，声明成 `anonymous` 就是公开它。

> 加路由时两边都要动：host 用 `route(ctx, '/xxx', …)`，浏览器在 `net.js` 里加一处调用。
> 路由清单本身没有"注册表"，两边各写各的，靠 `test-contract.mjs` 和上面这张表对齐。

---

## 2. 文件清单

### host 半（`src/host/`）

| 文件 | 管什么 | 动它之前 |
|---|---|---|
| `paths.js` | 东西落在哪、`atomicWrite`、`readJsonFile` | 所有写盘都走 `atomicWrite`，别自己拼临时文件名 |
| `settings.js` | 设置 schema | 字段名要和 `src/client/settings-model.js` 的 `FIELDS` 一字不差 |
| `outline.js` | 把日志事件折成轮次大纲 | **全部的日志格式知识都在这儿**，别在别处解析事件 |
| `ca-topics.js` | 读 ca-op-slim 的话题边界 sidecar | 路径与 `v` 必须和 ca-op-slim `reality-topic.js` 一致；坏行忽略 |
| `turn-hdl.js` | 从 `ca_topics.db` 的 `turn_stream` 只读补轮要旨（`turn_hdl`） | 只读、fail-open（`node:sqlite` 不可用 / 库不在 / 查询失败都当没有）；有该轮就挂（不限 L2）；路径必须由 `CA_TURN_DB` / `DSH_CA_TURN_DB` 指定；未配置时直接跳过，不内置任何作者本机路径；读库结果缓存 2 秒 |
| `summaries.js` | 第三方摘要 provider 注册表（`sessionForestSummaries`） | provider 只能补 `entry.summaries[id]`；同步 / Promise 都收；重复 id 覆盖、内置 `prompt` / `hdl` 保留；抛错只告警一次 |
| `branch-summary.js` | 点根节点时按需重生成两层名字：森林视角的分支摘要（sidecar `branches`）+ 自底向上归纳的原生 `session/title`（sidecar `titles`）；无父边的 fork 在本批次内按继承前缀认父 | 森林摘要只喂分支自己的轮次；原生标题只喂分支摘要；没变的分支不重复打模型；不读 dsh-claude 旁车 |
| `rewind.js` | 撤回过的轮次 | ⚠️ 顶上那段"读旁车会打断正在跑的那一轮"的规矩**不许放宽** |
| `shape.js` | 哪几条对话算一棵树、哪条支线被拆了 | 存盘格式改了要能读老数据 |
| `split.js` | 把被多条 dsh 会话共用的 Claude 记录文件拆开（`tools/split-shared-claude.mjs` 的逻辑） | 只在 dsh 停着时跑；DESIGN.md §4 缺陷二 |
| `icons.js` | 自定义节点图片 | 只收 PNG，id 只认 32 位十六进制（要拼进文件名） |
| `lineage.js` | 血缘表（跨模块共享的可变状态） | 就一个 Map，别往里加逻辑 |
| `parent-infer.js` | 给没有 `parentSession` 的 fork 认父（dsh 0.2.2 起普通 fork 不写父边） | 纯函数，只比 `(type, time)` 列；指纹由 `foldOutline` 顺手算好（`outline.stamps`），这里不读盘 |
| `graft.js` | 把外部引擎的记忆嫁接给新分支 | ⚠️ 里面记着一条**还没修**的同类风险 |
| `adopt.js` | 新分支一出生就接管 | 全同步，不许有时间窗；宿主 0.2.2 的无父 fork 只在这里排队，等 `collect()` 认父后由 `scheduleGraftRetry` 补接 |
| `collect.js` | 组装 `/outlines` 的响应体 | 末尾按继承前缀认父（`inferParents`），认出来的 `parentId` 带 `parentInferred: true` |
| `detail.js` | 从大纲切出 `/detail` 的焦点前后几轮（纯函数） | 局部卡的字段规则在这里，别塞回 `/outlines` |
| `http.js` | 路由外壳；每条路由的 spec 上声明 `auth: 'required'`（准入由宿主 webserver 做） | 加路由走 `route()`，别自己 `webServer.register`（那样就漏了 `auth`，等于把全部会话的提问预览公开）|

### 浏览器半（`src/client/`）

顺序就是 `build.mjs` 里 `PARTS` 的顺序，也是依赖顺序（下面的可以用上面的）。

| 文件 | 管什么 |
|---|---|
| `const.js` | 设置命名空间、滑杆档位、基准尺寸 `Z`、配色 `C` |
| `runtime.js` | 宿主给的 react（**只有画界面的模块才 import 它**） |
| `net.js` | 路由前缀 `API` + `getJson` / `postJson` / `warn`；直连被围栏拒（401 / 403）了改走 `/remote` 重试一次，成了就钉住（`apiPrefix()` 供 CSS url 用，`iconUrl` 靠它）|
| `theme.js` | 现在是亮色还是暗色（读宿主 `body[data-ds-dark-theme]`） |
| `pointer.js` | 这块屏能不能悬停（`useHover`）、手指戳一下算什么（`tapNext`）、WebKit 必补的样式表 |
| `labels.js` | 节点上的用户标注：改名 + 收藏 + 收藏图标 / 颜色（落盘在 host 的 labels.json，localStorage 只是缓存）；Unicode 最近 15 个也在这里，只存 localStorage |
| `tree.js` | 选树、归组、节点 key、`shapeOps`、节点上能做什么 |
| `fold.js` | 左侧会话列表怎么折：谁归哪棵树、座位怎么排（纯函数） |
| `graph.js` | `buildGraph` —— 唯一一处定义"图长什么样"；关键节点写成 `keyNode` / `keyReasons`，运行中只标最后存活节点，焦点可跨会话 / 分叉展开，折叠层级 / N 入口 / 折回清理也在这里；展开分支内部的叉点必须保留；无信号 / 无下一级展开头时主继续也保留，N 不能挂到数字省略段上 |
| `elide.js` | 旧版省略 / 鱼眼淡出；rail 已改用 `window.js`，这里只保留兼容与旧测试 |
| `window.js` | 纵向行窗口：容量、焦点窗口、固定窗口索引滚动（`indexView`，纯函数） |
| `shapes.js` | 角色表 `ROLES`、12 个预设形状、配色、`dotStyle`；收藏图标的解析 `favShape`；子代理支线头的符号 `subagentShapeOf`（**import `tree.js` 的 `isBranchHead`** —— 本文件里唯一一条「画法依赖节点语义」的边，方向合法：`PARTS` 里 shapes.js 在 tree.js 之后）|
| `geometry.js` | 导轨尺寸 `railLayout`、连线分段、分支高位出线 `branchBus` / `branchTop`、命中测试、折叠列表锚点 `foldAnchor` |
| `rail-bottom.js` | 导轨下缘给宿主「回到底部」按钮让出的高度：`measureJumpReserve`（以 `[data-composer-seat]` 顶边为锚：`滚动容器底边 − 输入区顶边 + JUMP_RESERVE`，按钮显隐不变；没有输入区才退回量按钮 / 常量 `JUMP_RESERVE`）、`withBottomReserve`（扣高度、不改入参） |
| `icon-upload.js` | 传图前在浏览器里光栅化 |
| `diagnose.js` | `window.__dshTree()` 自诊断 |
| `hooks.js` | 量聊天区、跟踪当前轮次、订阅宿主快照、拉大纲 |
| `sidebar.js` | 往宿主的会话行上贴折叠记号（全插件唯一碰 React fiber 的地方，认不出来就不折） |
| `settings-model.js` | 设置项总表 + 分类表（`SETTING_SECTIONS`）+ store；折叠标识的文案 / 字号（`branchMarkText` / `summaryFontOf`）也在这里 |
| `summary.js` | 轮摘要来源选择：prompt（默认）/ hdl / 第三方 provider id；纯函数，不读盘 |
| `ui-detail.js` | 悬停详情卡（收起／展开两档）、改名框、收藏图标选择器、合并清单 |
| `panel-bridge.js` | Rail → 右侧栏局部页的当前树快照、节点焦点与悬停 label 通道（只传引用 / key / 标签，不读盘） |
| `local-panel.js` | 局部细节视图：按 `node.no` 升序的卡片流；rail 焦点滚动到第四张并展开，选中卡带蓝框；卡片编号用节点编号，提问保持原文，回答顶格 |
| `ui-settings.js` | 设置卡片 |
| `autolabel.js` | 根节点自动图标的选词与去重（T15）：清洗标题 → 动词表最长匹配 → 动词后第一段实词的前 2 字 → `动词|名词` 四字两行；`rootLabelsOf` 按显示顺序整批去重（换名词窗口 → 换动词 → 降两字 → 降单字）。纯函数，不 import react |
| `rail.js` | 树本体；连线颜色 `lineInk`、省略段 `n` / 分支 N 标识和省略点都从这里画；展开分支从连接线顶端拐出（`branchTop`），折叠 N 的横线同高而 N 留在半行；省略段和分支 N 共用 `summaryMarker`：悬停开列表、单击固定；分支列表显示会话名（`branchTitleOf`），省略段仍显示 `#编号 + 摘要`；两个列表都支持双击展开 rail 上全部节点（`expandAllNodes`）；根节点点击还会请 host 重生成有变动分支的会话名；折叠列表用 `foldAnchor` 贴标记打开，并与节点详情卡共用热座；列表每行前面的节点图标和导轨共用 `lookOf` / `dotStyle` / `dotInside`（`foldItemIcon`，外接宽按 `drawnWidth` 防止菱形 / 星星被裁），文字仍单行省略；折回热区在父行被窗口裁掉时改挂到分支头节点上；`markVisited` 统一记录点击足迹 |
| `apply.js` | 宿主 API 转调层 + 挂 slot；两代宿主的浏览器半分岔也在这里（`uiWorkspace.openSession` / `uiWorkspace.selection` / `uiSession.sessionStatus`，用 `ctx.inject` 可选接，接不上走 0.1.5 的老路）|
| `pure.js` | 离线测试出口 `__pure`（**纯函数和组件都挂在这张表里**，加一行就能被测到） |

两条**跨级**的边也照"下面的用上面的"这个方向，别写成反向：`shapes.js` → `tree.js`（`isBranchHead`，
给子代理支线头的符号选形状）、`geometry.js` → `shapes.js`（`shapeOf` / `shapeHeight` / `dotSizeOf` / `STAR`）。

`hooks.js` 是浏览器半最大的一块（一千行上下），里面不止"拉数据"：`hideNativeRail` 从宿主
`<style>` 文本认 `--turn-rail-band` / `_slot` 类名（`data-path` 挂载、可能晚到，所以要盯 head）
并注入隐藏规则，`installBand` 是给聊天区垫带子，`useChatBox` 量聊天区，`useActiveTurn` + `pinActiveTurn` /
`settlePin` 是"现在看到的是第几轮"和点节点后的钉住，`listStamp` / `settleDelay` / `rewindRetryDelay`
决定什么时候重拉，收藏星点与未读光环的动效（`STAR_ANIM` / `READ_ANIM` / `readPhase`）也在这里。
动它之前先确认要改的是哪一段 —— 这一段的名字就写在函数名上。

---

### 摘要 provider（第三方只读接口）

设置里的 `summarySource` 决定**卡片 / 折叠列表显示哪段文字**，不影响树的结构：

- `prompt`（默认）：`outline.js` 的 `firstSentence()` 取用户提问首句，最多 64 字；
- `hdl`：`turn-hdl.js` 从 CA 库补的 `entry.turnHdl`，没配置 `CA_TURN_DB` / `DSH_CA_TURN_DB` 时自动退回 prompt；
- 其它 id：host 的 `sessionForestSummaries` 服务里注册的 provider。

host 在 `apply()` 里 `ctx.provide('sessionForestSummaries', { register, list, builtins })`。第三方插件可以：

```js
ctx.inject(['sessionForestSummaries'], (ctx) => {
  ctx.sessionForestSummaries.register({
    id: 'my-memory',
    label: '我的本地记忆',
    summaryOf: ({ sessionId, cwd, title, entry }) => text, // string | Promise<string>
  })
})
```

provider 只能返回一段文字，host 会压空白、截到 2000 字并挂到 `entry.summaries[id]`；不能改结构 / 形状 / 颜色。抛错只告警一次，这一轮退回 prompt。重复 id 后注册者覆盖，disposer 只移除自己那一次注册；`prompt` / `hdl` 是保留字。

CA-slim 的 L2 / L1 只是 `source.fold` 的一种，任何 provider 在 `surfaceOp: replace` 的 `source.fold` 上标 `l1` / `l2` 都会被识别；不再写死 `source.kind === 'ca-op-slim'`。原生 `compact-checkpoint` 仍单独识别。

## 3. 加东西要动哪几处

| 想做什么 | 动这些 |
|---|---|
| 加一项设置 | `src/host/settings.js` 的 schema + `src/client/settings-model.js` 的 `FIELDS`；标量项再放进同一文件的 `SETTING_SECTIONS` 分类 |
| 加一个压缩 / 摘要形状 | `src/client/shapes.js` 的 `SHAPE_DEFAULTS` + `settings-model.js` 的 `SHAPE_ROWS` + host schema |
| 加一个颜色 + 线型角色（比如"出错的那一轮"） | `shapes.js` 的 `PALETTE` / `LINE_DEFAULTS` / `ROLES` + `settings-model.js` 的 `INK_ROWS` + host schema |
| 加一个 HTTP 路由 | `index.js` 里一个 `route(ctx, '/xxx', {GET, POST})`，逻辑放进对应的 `src/host/*.js`；浏览器半在 `net.js` 里加调用；§1 那张路由表同步补一行 |
| 加一种改树形的动作 | `src/client/tree.js` 的 `shapeOps` 加一条 + `src/host/shape.js` 的 `reshape` 认它 |
| 加一个浏览器半的模块 | 新建 `src/client/xxx.js` + 往 `build.mjs` 的 `PARTS` 里登记（不登记会**直接报错**，不会静默） |
| 加一个纯函数并想测它 | 写完往 `src/client/pure.js` 的 `__pure` 里加一行 |
| 改导轨滚动 / 行窗口 | `src/client/window.js` 的 `windowView` / `indexView` + `src/client/rail.js` 的滚轮状态 + `tests/test-window.mjs` |
| 改分支折叠 / 关键节点 | `src/client/graph.js` 的 `keyNode` 计算与 `foldBranches` + `tests/test-fold-tree.mjs` |
| 改显示窗口 / 列预算 / 分支折回 | `src/client/graph.js` 的 `compactPath` / `layoutColumns` / `openBranches` / `innerForks` / `innerKeep`，`rail.js` 的 `collapsedBranches` + `tests/test-fold-tree.mjs` |
| 改折叠标识的文案 / 字号 / 颜色 / 高度 | 文案：`settings-model.js` 的 `branchMarkText`、`graph.js` 的 gap label；字号：`summaryFontOf`；颜色：`rail.js` 的 `lineInk`；高度：`geometry.js` 的 `branchTop` 与 `rail.js` 的 openBranches 折回区；测试：`test-layout.mjs`、`test-fold-tree.mjs`、`test-marks.mjs` |
| 改分支摘要 / 分支命名 | 生成与写回：`src/host/branch-summary.js` + `index.js` 的 `/branch-summaries`；两层名字（森林摘要 `branches` / 原生子树标题 `titles`）都存在 `branch-summaries.json`，`/outlines` 用 `readBranchSummaries` 贴 `session.branchSummary`；默认路由来自 `outline.js` 的 `titleRoute` / `requestRoute`；触发在 `rail.js` 根节点点击，或设置卡「最近工作区 → 开始重构」（`apply.js` 的 `backfillRecent` 转调 `hooks.js` 的 `backfillRecentWorkspaces`，按持久化的 `WORKSPACE_RECENTS_KEY` + 大纲 LRU 取最近 15 个 cwd；记录不足时用一次 `cwd=''` 的全量大纲按会话活动补足，再逐个 `/outlines` + `/branch-summaries`（请求带 `warm`，先预热本地模型））；模型覆盖设置 `branchSummaryModel`；候选目录 `/models` + `ui-settings.js`；测试：`test-branch-summary.mjs`、`test-card.mjs`、`test-ui-settings.mjs`、`test-cut.mjs` |
| 改 rail → 侧栏联动 / 选中卡样式 | `rail.js` 的节点 `onMouseEnter` + `panel-bridge.js` 的 `publishPanelFocus`；滚动到第四张、展开和 `#58a6ff` 蓝框在 `local-panel.js`；测试：`test-local-panel.mjs` |
| 加一个画界面的模块 | 同上建 part；还要登记进 `tools/lint.mjs` 的 `UI_PARTS`（不登记 lint 报错：纯函数文件不许 import react）；组件也挂进 `__pure` 好用 react-lite 测 |
| 加一个测试文件 | `tests/test-<名字>.mjs`，`tests/run.mjs` 按文件名自动发现，不用登记；以 `report()` 收尾（lint 盯着） |
| 加一个轮要旨 / 话题数据源 | host 侧放 `src/host/turn-hdl.js`（只读 SQLite，fail-open）或 `src/host/ca-topics.js`（JSONL sidecar）旁边，别混进 `outline.js`；挂到轮次上走 `withTurnHdl` / `applyTopicStarts`，测试各自有 `test-turn-hdl.mjs` / `test-ca-fold.mjs` |

---

## 4. 不许破的几条规矩

1. **`client.js` 是生成物。** 改 `src/client/`，然后 `npm run build`。
2. **浏览器半的顶层名字全局唯一。** 所有 part 拼进同一个作用域，重名是当场语法错误 ——
   构建会指名道姓告诉你是哪两个文件撞了。
3. **`import` 要写全。** 漏了的话 bundle 照样能跑（同一个作用域），但 node 单独
   import 那个文件时会炸。构建会把漏掉的 import 列出来提醒（只提醒，不拦着）。
4. **纯函数不 import `runtime.js`。** 碰了 react 的模块走 `UI_PARTS` 那条路，纯函数文件一律不碰
   （lint 会报）。一个模块要是既要算又要画，先想想是不是该拆成两半 —— 拆出来的纯函数
   才进得了 `__pure`，也才能被 react-lite 之外的地方复用。
5. **写盘走 `atomicWrite`，读 JSON 走 `readJsonFile`**（`src/host/paths.js`）。
6. **出错一律 `{error: string}`**：host 的 `http.js` 和浏览器的 `net.js` 两边都认这个字段。
7. **`src/host/rewind.js` 顶上那段警告照做**：会话在跑就一个字节都不读。
   违反它的代价是**用户正在跑的那一轮当场失败**，而且 dsh-claude 故意不重发。
8. 换行统一 LF（`.gitattributes` 钉死）。
9. **每条路由的 spec 必须带 `auth: 'required'`**（`route()` 已经统一写好，别绕开它）。
   宿主 webserver 不带鉴权，准入全靠这一行；`/outlines` 出去的是全部会话的提问预览。
   0.3.0 之前是靠 `connection.requestRejection` 求判决、拿不到就 503，那段历史见 DESIGN.md。

---

## 5. 一个人改一块，怎么不打架

按上面的清单，绝大多数改动落在**单个文件**里：

- 改行窗口 → `window.js`；旧 `elide` 只保留兼容
- 改配色形状 → `shapes.js`
- 改导轨尺寸、连线 → `geometry.js`
- 改合并/分离 → `tree.js`（浏览器）+ `shape.js`（host）
- 改设置卡片 → `ui-settings.js`
- 改撤回 → `rewind.js`
- 改触摸／Safari 上的行为 → `pointer.js`（判据和两张样式表只此一份）
- 改"现在看到的是第几轮"、重拉时机、带子 / 原生导轨的样式 → `hooks.js`
- 改轮要旨（`turn_hdl`）→ `src/host/turn-hdl.js`；改话题边界 → `src/host/ca-topics.js`（读）+ `rail.js` / `graph.js`（画）

三个文件是**公共地**，改之前先问一句是不是真的非改不可：

- `src/client/const.js`（`Z` / `C` 谁都在用）
- `src/client/rail.js`（组装层，谁加功能都想往这儿塞）
- `build.mjs` 的 `PARTS`（加 part 必须改，所以冲突多半是**两个人同时加了 part**，
  合并时把两行都留下就行）

多个 agent 并行干活的派活流程、级别判据、必过的四道门，见 [WORKFLOW.md](WORKFLOW.md)；待办卡在 [BACKLOG.md](BACKLOG.md)。

`client.js` 是生成物，**冲突了别手动合**：解决完 `src/client/` 的冲突，
重跑 `npm run build` 覆盖它。

---

## 6. 装出去之后：启用 / 停用

插件市场的「已安装」列表读的是 **profile `package.json` 的 `dependencies`**
（`dshmarket` 的 `readInstalled()`）。所以只往 `cordis.patch.yml` 里写一条
`file:///` 的 `insert` 是**看不见的** —— 那不是依赖，只是一条补丁。

市场里的开关做两件事，我们要配合的是第二件：

| 它做什么 | 对我们的要求 |
|---|---|
| 热挂载 / 卸载我们的 fiber | `apply()` 登记的每样东西都必须挂在 fiber 上，dispose 时自动收 |
| 往 `cordis.patch.yml` 写 `- id: dsh-session-forest / disabled: true\|false` | 我们的 `cordis.patch.yml` 只 `insert` 自己这一个 id |

第二条不只是整洁问题：市场按 `bundlePatchInsertedIds()` 决定给哪些 id 写
`disabled`，**只认 `insert:` 底下的行**。要是我们的 patch 还去 `config` 别人的行，
停用我们就会顺手把别人也关掉（dshmarket #147 踩过）。

`test-lifecycle.mjs` 钉的就是第一条：路由、`agent/created` 监听、设置 namespace、
两个 slot、`window.__dshTree`，装上要有、停用要没、再启用要能回来。
**设置 namespace 那条最要命** —— 没释放的话再启用会抛 `already registered`，
插件直接起不来，而这条路径只有"停用再启用"才会走到。

---

## 7. 测试

```bash
npm test                        # build → lint → 全部测试（并行，一个失败不挡别的）
npm run check                   # 不重 build，只核对 client.js 是否最新；CI / 复查用
node tests/run.mjs --only card  # 只跑文件名含 card 的；--list 列出；--serial 串行
node tools/lint.mjs             # 单跑规矩检查；--fix-hint 打印每条规矩的说明
node tests/test-card.mjs        # 单跑一个文件（之前记得 npm run build）
```

**四道门**（哪类改动会被哪道抓住，见 WORKFLOW.md §1）：

| | 在哪 | 抓什么 |
|---|---|---|
| 规矩 lint | `tools/lint.mjs` | §4 那几条能机械查的：纯函数文件碰 react、手拼节点 key、绕开 atomicWrite / route()、client.js 没重 build、漏 import、新 part 没进本文件 §2 的清单 |
| 两半契约 | `tests/test-contract.mjs` | 设置字段 / 默认值 / 上下限两边一致、路由两边一致、SETTINGS_NS = entry id = 包名、`__pure` 没有 undefined |
| 纯函数 | 其余 `tests/test-*.mjs` | 建图、省略、几何、折叠、撤回、合并、HTTP 外壳、生命周期、0.3 适配（`test-dsh030`）、滚动热路径（`test-hotpath`）、四字自动标签（`test-root-label`）、导轨让位（`test-rail-bottom`）…… |
| 组件交互 | `tests/test-card.mjs`、`tests/test-ui-settings.mjs`、`tests/test-marks.mjs` | 组件用 `tests/kit/react-lite.mjs`（极简 react）+ `tests/kit/dom-lite.mjs`（假 DOM）真的挂起来，派事件看回调；三层图例与话题开关在 `test-marks.mjs` |
| 折叠标识 | `tests/test-fold-tree.mjs`、`tests/test-marks.mjs` | gap label 的 `n`、`branchMarkText` 的 N、字号 8–20 的边界；模型与渲染文案各钉一头 |

测试文件按 `tests/test-*.mjs` 自动发现；以 `node tests/run.mjs --list` 现查为准，不在这里维护固定数字。
`test-branch.mjs` / `test.mjs` / `test-rewind.mjs` / `test-shape.mjs` 要读真实会话日志，找不到就自己跳过；
`test-turn-hdl.mjs` 用假库句柄测，不碰真实 SQLite。带说明的清单见 AGENTS.md §3。

共用的东西都在 `tests/test-kit.mjs`：

```js
import { check, report, loadClientPure, loadClient, mount, h, dom, tick } from './test-kit.mjs'
const pure = await loadClientPure()   // 浏览器半的纯函数（和组件）
check(条件, '失败时打印什么')
report()                               // 最后一行
```

测的是**真代码**：浏览器半从生成物 `client.js` 的 `__pure` 取（组件也在里面），host 半从 `index.js`
的 `__test` 取。所以 `npm test` 第一步就是 `npm run build` —— 否则改了 src 忘了构建，
测的还是上一版。

组件测试怎么写、react-lite 能做什么不能做什么，见 WORKFLOW.md §4；
**布局类的 bug 不测组件，测几何纯函数**（react-lite 没有真实布局）。

> **加断言的规矩：写完先把被测的那行改坏，确认它真的变红，再改回来。**
