# 1.7.28

## 主修：CLI 的 `apply` 真的把提示词落盘

1.7.27 在一个全新 `DSH_HOME` 上装完，`apply` 报「所有层都已应用」，紧接着 `selfcheck` 却报 `运行时提示词注入 0/1 (inject: empty)`，同时打「ℹ 使用已有提示词文件」——而那个文件根本不存在。

面板的「应用」会落盘，CLI 不会。落盘是 `installOverride` 的一部分，而它只在 `--edit` 和面板路由里被调用；CLI 的 `--apply` 只走 `commitOverrideOnApply` 的 `resolveInjectText` + `setInjectOverride`，覆盖只活在内存里。`selfcheck` 读的是磁盘文件，于是报 empty。

**而内容一直都在**：`resolveInjectText` 在磁盘文件缺失时回退到 `lib/asset-table.js` 的 AES-256-GCM 密封槽，解出来 25128 字节，和面板写出的那份逐字节相同（`sha256 1757f177…`）。所以这是**自检假阴性 + 产物缺失**，不是破甲失效——但两个都该修：用户看到的报错比事实难看，而且少一个可 diff、可备份的明文文件。

### 改了什么

- `bin/dsh-purge.js` 的 `--apply` 现在先调 `hostCore.seedPromptInjectAtBoot(state.dsh_home)`，再走原有的 `resolveInjectText` / `setInjectOverride`。`action === "error"` 记 `failed`，其余返回 `seed_default` / `refresh_default` / `keep`。
- 收尾提示按结果分岔：`seed_default` 说「已写入内置默认提示词」，`refresh_default` 说「用内置默认覆盖」，`keep` 说「保留已有文件」——不再一律打「使用已有提示词文件」。
- `test/maintenance-cli.test.mjs` 的假 core 补上 `seedPromptInjectAtBoot`，否则 `state.core` 为空时会抛 TypeError。

全新 home 上现在会真的落盘 `$DSH_HOME/prompt-inject.md`，`selfcheck` 的运行时层从 `0/1` 变 `1/1`，`broken` 仍是 0。

## 顺带

- **`lib/permission-state.js` 的「未确认」提示改成可照抄的**：点名位置（profile 的 `cordis.patch.yml`）、键名（`id: permission` + `config`）和字面量要求，并指到 [compatibility.md §5](../compatibility.md#c-linux)。之前只说「在运行中的面板重测」，而 CLI/ACP profile 恰恰没有面板。
- **安装器完成提示补 CLI 路径**：`lib/community.js` 的 note 说明没有面板时用 `purge-community apply` 做同一件事。

## 验证

```
816 tests / 772 pass / 0 fail / 44 skipped
check-docs ✓ 1.7.28
check:client ✓（重建 client.js 后与源码一致）
```

全新 `DSH_HOME` 复跑：`apply` → `ok=true`、57/57 宿主层；`selfcheck` → 宿主层 17/17、运行时提示词注入 1/1、`broken: 0`；`prompt-inject.md` 25128 字节，与既有实例逐字节相同。

## 升级

装好后重启 DSH。已有 `prompt-inject.md` 的实例不会被覆盖（`keep`）。

## 迁移：上游旧包必须能通过身份校验

1.7.27 把发布源换到本仓库时，`lib/community.js` 和 `scripts/bootstrap-install.mjs` 的包身份校验也一起收窄成只认 `chainfix/dsh-purge` 的 `repository.url`。后果在 CI 直接暴露：`npm-runtime` 三平台都用上游 `v1.6.36` 的 tgz 当升级基线，`validateArchive` 一律抛「安装包身份与发行版本不一致」，`Actual official host upgrade, rollback and failed rollback recovery` 全线失败。

这条路径正是**从官方插件迁到本仓库的真实路径**：用户机器上已有的旧包、备份里的旧包、回滚目标都是上游署名的 tgz。校验的目的是拒绝陌生来源，不是拒绝自己的历史，所以改为按来源谱系放行：

- `lib/community.js` 新增 `LEGACY_REPOSITORIES = ["kingcharleslzy-ai/dsh-purge"]`，`validateArchive` 接受本仓库与谱系内仓库的两种 URL 写法（`git+https://…` 与 `https://…`）。
- `scripts/bootstrap-install.mjs` 用同一份白名单校验本地/旧包；下载地址仍只指向本仓库，谱系不放宽网络来源。
- 测试钉住两端：上游署名可验证、`evil/dsh-purge` 仍被拒绝。

## 验收脚本不再写死历史版本

`scripts/check-bootstrap-download-runtime.mjs` 原先把 `1.6.38` 写死为默认版本；该资产只存在于上游 Releases，fork 上 `stage=archive code=HTTP_404`，macOS 的真实 Electron 验收因此失败。现在不传版本就取本仓库 Releases 的 latest，显式传参仍按传入版本跑。

## 顺带

- `packages/purge-panel/src/entry.js` 按 Prettier 重排，`packages/purge-panel/client.js` 与根 `client.js` 同步重建；`format:check`、`check:build`、`check:client` 全部通过。
- `test/bootstrap-install.test.mjs` / `test/bootstrap-download.test.mjs` 开跑前清掉 `DSH_HOME` / `DSH_PROFILE` / `DSH_SURFACE` / `PURGE_*`：真机上这些变量指向用户实例，会把默认 profile 选择测成「用户 profile 未初始化」。
