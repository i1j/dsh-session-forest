# docs/

这个目录是公开仓库的技术文档入口。读代码前先看 [AGENTS.md](../AGENTS.md) 的上手部分；
施工、设计、宿主基线、协作流程和待办分别在下面几份里。

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE.md](dev/ARCHITECTURE.md) | 两个半边、五条路由、模块分工、测试地图、改哪里 |
| [DESIGN.md](dev/DESIGN.md) | 设计取舍、踩过的坑、为什么不能改回去 |
| [NATIVE-BASELINE.md](dev/NATIVE-BASELINE.md) | 宿主 0.1.5 / 0.2 的接口基线、压缩与 fork 的差异 |
| [WORKFLOW.md](dev/WORKFLOW.md) | 多 agent 协作、任务卡格式、四道门 |
| [BACKLOG.md](dev/BACKLOG.md) | 待办卡与已完成记录 |
| [INCIDENT-2026-12-08-no-parent-fork.md](dev/INCIDENT-2026-12-08-no-parent-fork.md) | 一次完整排查记录：宿主 0.2.2 的无父 fork 怎么被发现、怎么修、怎么验证 |

根目录的 [README.md](../README.md)（中文） / [README.en.md](../README.en.md)（English）是用户用法说明，
不属于技术文档。图片素材（banner 与界面截图）直接放在本目录；项目图标与 App 图标在 [`../assets/icon/`](../assets/icon/)，README 顶部用 `icon-app.png`。

> 仓库文档与代码同版本维护；公开仓库的读者只需要本目录，不依赖仓库外的私有笔记。
