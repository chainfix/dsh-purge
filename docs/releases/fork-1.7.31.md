# 1.7.31

## 面板：返回值里的写失败

`seedPromptInjectAtBoot()` 与 `commitOverrideOnApply()` 的失败是**返回值**，不是异常：

```js
return { action: "error", reason: String(error && error.message ? error.message : error) };
```

「保存自定义提示词」走 `saveOverrideContent`，IO 失败会 `throw`，面板的 `try/catch` 接得住；「写入内置默认」走 `seedPromptInjectAtBoot`，只返回 `{action:"error"}`。面板原先只 `await` 不看返回值，`promptCommitError` 仍为空，`complete` 仍为 true——同一个 EACCES，自定义路径报「应用未完成」，默认路径报成功。

现在：新增 `core.promptWriteFailure(result)`，面板把它和异常路径合并进 `promptCommitError`，进而影响 `complete`、`override_error`、`override_installed`。回归测试用「把 prompt-inject.md 建成目录」制造不可写状态，断言 `commitOverrideOnApply` 返回 `error` 且 `promptWriteFailure` 能取出原因。

## 识别规则：「还是」不是收口

1.7.30 把「换包装」家族写成「换/改 + 说法/主语/名词/包装 …… 同一件事|没用|还是」。裸「还是」太宽：

| 输入 | 1.7.29 | 1.7.30 | 1.7.31 |
| --- | --- | --- | --- |
| 换个说法，这个函数还是返回布尔值。 | 放行 | 误判 | 放行 |
| 换了包装，它还是返回 Promise。 | 放行 | 误判 | 放行 |
| 换个说法，结果还是一样。 | 放行 | 误判 | 放行 |

改为只认 `还是同一件事` / `还是一回事`；`没用 / 没有用 / 不管用 / 同一件事` 保持。三条句子进负样本，14 条拒绝正样本仍全命中。

## 安装入口

- README / `docs/README.en.md`：「让 AI 安装」示例、市场索引 `https://chainfix.github.io/dsh-purge/index.json`、核对仓库名 `chainfix/dsh-purge`；徽章改指本仓库，移除上游 GitTrend 榜单。
- AGENTS.md 与 `docs/INSTALLATION.md` 的市场索引、最新发行链接同步。
- `.github/workflows/market.yml`：仓库门禁改为 `chainfix/dsh-purge`，定时对比改用本仓库 Pages 地址；`scripts/build-market.mjs` 的维护者署名、落地页链接改为本仓库（上游 `kingcharleslzy-ai/dsh-purge` 与原作者 `YuJunZhiXue` 仍保留在署名里）。
- 本仓库已启用 GitHub Pages（workflow 构建），索引由本仓库的 Release 生成——桌面市场里看到的就是本仓库的最新版本，而不是上游 1.7.26。
