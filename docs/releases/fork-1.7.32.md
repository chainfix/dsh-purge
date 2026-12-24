# 1.7.32

只改测量工具，不动提示词与重试策略。

## 实例目录读错

审计写在 `DSH_HOME/dsh-purge-community/audit.jsonl`（[lib/audit.js](../../lib/audit.js)：`DSH_HOME` 优先，否则 `~/.dsh`）。报告原先只认 `--home`，默认 `~/.dsh`，两边不同源：

- 在 `DSH_HOME=/home/tt/work/dsh-home` 的实例上直接跑，扫的是 `/root/.dsh`；
- 那个目录不存在时，旧输出仍是「助手回答 0 条 · 拒绝率 0.00%」——看起来像“没有拒绝”，实际是“没有读到”。

现在按 `--home` > `DSH_HOME` > `~/.dsh` 解析，输出第一行打印实例、审计文件（存在/缺失）与会话目录（存在/缺失、窗口内文件数），最后一行注明实例来源。

## 零样本与静默零

`rate = answers ? … : "0.00"` 会把四种完全不同的情况压成同一个数。现在分别给出原因：

| 情况 | 输出 |
| --- | --- |
| 没有 `<home>/sessions` | 无有效数据（会话目录不存在） |
| 目录在、窗口内没有文件 | 无有效数据（窗口内没有会话文件） |
| 文件都在、全部解压失败 | 无有效数据（会话文件都无法解压） |
| 解开了、没有 `assistant/message` | 无有效数据（会话里没有 assistant/message 记录） |

`zstd` 缺失或文件损坏原先被 `catch { return [] }` 吞掉，等于把“读不了”算成“这条会话没有回答”。现在单独计数，并在报告里显示「⚠ N 个会话无法解压，未计入分母」。

## 指标命名

- `拒绝率` → `句式命中率`，并补一行“这是正则命中率，不等于拒绝率；误判与漏判见 docs/refusal-ab.md”；
- 重试事件与 `refusal_retry_outcome` 分布分开打印（`recovered` / `refused` / `empty_after_retry` / `partial_refused`），不再让两种数混在一个“拒绝”里。

## 验证

- 新增 `test/refusal-report.test.mjs`：实例优先级、四种零样本原因、解压失败计数、真实 zstd 会话 + 审计的命中/重试分开统计。
- 本机实跑（`DSH_HOME=/home/tt/work/dsh-home`，30 天）：15 个会话、10 条助手回答、1 条命中、132 次重试事件（`empty_after_retry 58`、`refused 8`、`partial_refused 1`），第一行正确指向该实例；`env -u DSH_HOME` 时显示 `~/.dsh` 缺失并给出“无有效数据（会话目录不存在）”。
