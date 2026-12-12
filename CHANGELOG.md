# 变更记录

## 0.1.5 — 2026-12-13

- 兼容 dsh 0.2.3 的信任围栏：handler 接收宿主在派发前判过的 `peer`，有 `peer` 直接放行；
  老宿主继续走 `connection.requestRejection(req)`；只有 `admit(facts)` 的宿主按 webserver
  事实形状兜底；任何拿不到判决的分支（含 `admit()` 返回 `{}` 或抛错）一律 503，不 fail-open。
  503 的错误体带判定现场，端侧没有控制台时也能看出是哪一步拒的。
- 新增 `tests/test-fence.mjs`，钉住 peer / requestRejection / admit 三种宿主形态与 handler 接线。
- 触摸端「提示字号 / 列表字号」的「自动」由「比对话正文小一号」改为与对话正文同号
  （量不到正文时仍回落 13px）。
