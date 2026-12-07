# 1.7.29

本版是 1.7.28 的安装器补丁：把「最新版」从匿名 API 换成 `releases.atom`。插件本体、提示词、宿主补丁与 1.7.28 完全一致。

## 为什么改

`v1.7.28` 的 tag 验收在 macOS runner 上失败：

```
Error: Release download failed: stage=metadata host=api.github.com transport=fetch attempt=1/3 code=HTTP_403.
```

`bootstrap-install.mjs` 解析 `releases/latest` 走的是 `api.github.com`。GitHub Actions 的共享出口 IP 对**匿名** API 经常直接返回 403（不是 429），而 403 不在重试表里，第一次就终止——安装器本身没坏，是取元数据这一步被限流挡死。Linux runner 同一时刻能过，说明是出口差异，不是代码回归。

## 改法

- 新增 `latestVersionFromAtom()`：先读 `https://github.com/<repo>/releases.atom`，用 `releases/tag/vX.Y.Z`（或 Atom `<id>`）解析最新稳定版；`github.com` 不在 API 限额里，普通 GET 就能拿。
- atom 解析失败才退回 `api.github.com/repos/<repo>/releases/latest`，保留原来的 draft/prerelease 检查。
- `retryStatus` 加入 `403`：即使某台机器上两条通道都撞限额，也会先重试一次、再走系统 curl，而不是第一次就判死。
- 测试钉住优先级：`releases.atom` 成功时**不许**再请求 `api.github.com`（fixture 让 API 一律 403）。

## 验证

- 本地真实网络：`node scripts/check-bootstrap-download-runtime.mjs` → 通过 atom 解析到 `v1.7.29`，SHA256 校验通过，dry run 不落盘。
- tag 验收矩阵（ubuntu / macOS / Windows）在本版 tag 上复跑，`installer (macos-latest)` 的 Electron 诊断与 bootstrap 下载两步都应转绿。

## 1.7.28 的内容

CLI `apply` 落盘 `prompt-inject.md`、上游旧包身份放行、验收脚本默认取 latest、面板格式与 bundle 对齐——详见 [1.7.28](1.7.28.md)。
