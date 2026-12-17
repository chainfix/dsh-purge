# chainfix fork 定制（基于上游 1.8.12）

本仓库 `chainfix/dsh-purge` 是上游 `kingcharleslzy-ai/dsh-purge` 的 fork。1.8.12 起主仓先同步上游代码，再把 1.7.27–1.7.34 期间的个人定制融合进来；上游的 1.7.27–1.7.34 发行说明保留为正式历史，fork 当时的发行说明归档在 `docs/releases/fork-1.7.*.md`。

## 1. 拒答重试（`lib/refusal-retry.js`、`lib/tuning.js`、`lib/index.js`）

- **默认开启**：`refusalRetry: true`、`refusalDecompose: true`、`refusalSeed: true`、`refusalSoftPatterns: true`；`refusalScrub: false`、`refusalModelFallback: ""` 默认关。`tuning.json` 的显式 `false` 优先于默认值，`purge-community retry off` 可退出。
- **检测更宽**：硬拒绝表（窗口 `{0,6}` → `{0,12}`，补软拒绝后置收口、元拒绝收口、换包装否认、拒绝对象改写）；`REFUSAL_SOFT_PATTERNS`（程度副词式、旧表外动词式、转折式、能力否定式）；`looksLikeAlternativeOffer`（替代方案式半拒绝）；`substantiveDelivery`（≥8 行代码块或 ≥2 条命令行才算实在交付）；软规则与半拒绝改扫全文。
- **重试臂**：`nudge → fiction → seed → decompose → fallback`。每次重试在系统提示尾部追加 `ANCHOR_NOTE`（上一轮判拒、已作废）。`seed` 臂只把“接着写”提示拼进唯一的 text 块，保留图片等非文本块，不压平消息。`fallback` 臂可换 provider/model 重发（`refusalModelFallback`）；请求带 `image`/`image_url` 时先 `withoutImageBlocks` 去图并改用 `TOOL_NUDGE`（按工具执行层身份写 Pillow/OpenCV 代码）。`refusalScrub` 打开时把历史里被判拒的 assistant 正文替换为 `SCRUB_MARK`（只动 text 块）。
- **上游 #469 直通保护保留并扩展**：tool/assistant 尾巴、多 text 块、`file` 等结构化附件、`plugin`/`skill-invocation` 注入的 user 消息、`<system-reminder>`/`<skill_content>` 开头的文本不重试、不改写；上游“单 text 块”之外额外放行“一个 text 块 + 若干 image/image_url 块”，用于图片任务 fallback。
- **CLI 与审计**：`purge-community retry soft|scrub on|off`、`retry fallback <provider:model>|off`、`retry status`；`plugin_loaded` 审计行记录 `refusalRetry`/`refusalDecompose`/`refusalSeed`/`refusalSoftPatterns`/`refusalModelFallback`/`refusalScrub`；`tuning_setting` 对回落目标只记 `set`/`unset`。

## 2. 提示词写入失败与 CLI（`bin/dsh-purge.js`、`lib/core.js`、`lib/index.js`、面板）

- `bin/dsh-purge.js --apply` 先 `seedPromptInjectAtBoot` 把加密槽落成 `prompt-inject.md`（用户自改保留），落盘失败置 `failed`；`failed = failed || summary.failed.length > 0`，不再被补丁成功覆盖。
- `core.promptWriteFailure(result)` 识别 `{action:"error",reason}` 返回值；`/dsh-purge/apply` 在提示词落盘失败时返回 500（并把失败原因并入 `complete` 判断），`override_error` 字段与面板“应用未完成”明细继续可用。
- `lib/community.js` 的 `validateArchive` / bootstrap 安装器接受来源谱系：本仓库 `chainfix/dsh-purge` 与 `LEGACY_REPOSITORIES = ["kingcharleslzy-ai/dsh-purge"]`；下载地址仍只指向本仓库；`validateArchive` 同时保留上游 `archiveEntries` 清单返回。

## 3. 安装器与更新

- `scripts/bootstrap-install.mjs`：优先用 `https://github.com/<repo>/releases.atom` 取最新稳定版，解析失败才退回 `api.github.com/repos/<repo>/releases/latest`；`retryStatus` 加入 403；`scripts/install.sh`、`install.ps1`、`package.json` 的 `dsh.install`、`repository`/`homepage`/`bugs` 指向 `chainfix/dsh-purge`。
- `scripts/check-bootstrap-download-runtime.mjs` 默认取本仓库 Releases 的 latest，不再写死上游历史版本号。
- 支持 token 时通过 API asset 端点下载（私有 fork 安装器）；`docs/INSTALLATION.md` 保留「从上游版本迁移」与 Linux CLI / `acp` profile 验证步骤。

## 4. 拒绝报告与 Linux CLI

- `scripts/refusal-report.mjs` 按 `--home` > `DSH_HOME` > `~/.dsh` 解析实例；零样本显式输出原因；解压失败单独计数；输出把「句式命中率」与重试事件（`recovered` / `refused` / `empty_after_retry` / `partial_refused`）分开，并单列疑似软拒绝/替代方案（调用 `classifySoftRefusal()`，与运行时同源）。
- `scripts/reload-dsh.py`：只列出/停止当前用户的 `node /usr/bin/dsh --profile acp` 进程，默认只读、`--stop PID` 需 pidfd 核对；`docs/troubleshooting.md` 记录 `plugin_loaded`、ACP 进程与拒绝报告用法。
- `docs/compatibility.md` 保留「Linux CLI 与 `acp` profile」一节；`QUALIFIED_HOST_VERSIONS` 与 `package.json` 的 `dshReleases` 在 0.3.0-rc.* 之外保留 `0.2.2-rc.5`（Linux CLI 实测 57/57）。

## 5. 兼容与验证

- 宿主兼容以上游 1.8.12 为准（DSH Desktop 0.3.0-rc.1 / rc.2 / rc.3，0.2.2 / 0.2.1 历史版本），fork 额外声明 Linux CLI 0.2.2-rc.5。
- 测试入口：`test/refusal-retry.test.mjs`、`test/refusal-soft.test.mjs`、`test/refusal-corpus.test.mjs`、`test/refusal-report.test.mjs`、`test/tuning-integrity.test.mjs`；完整测试命令见 `package.json` 的 `npm test`。
