# 1.7.30

两处「假成功」和一处误判，都是自动化最容易踩的形态。

## CLI：提示词落盘失败被补丁成功覆盖

`--apply` 先 `seedPromptInjectAtBoot()`，`action === "error"` 时置 `failed = true`；紧接着：

```js
const summary = summarizeApplyReport(report);
failed = summary.failed.length > 0;   // 赋值，不是 |=
```

只要宿主补丁全过，这一行就把先前的失败抹掉，最后打印「全部完成 / All done」，退出码 0。`selfcheck` 里 `inject: empty` 的实例，自动化只看退出码就会当成成功。

改为 `failed = failed || summary.failed.length > 0`。新增回归：`seed=error` + 补丁 `already/applied` → 退出码 1、stderr 有 `Apply incomplete`、stdout 无 `All done`。

## 面板：同一处 commit 异常被吞

`/dsh-purge/apply` 里 `commitOverrideOnApply` 失败只 `console.warn`，`complete` 仍按补丁结果算 true，`override_installed` 还会被后续 seed 覆盖成 `seed_default`——用户改的内容没写进去，界面说成功。

现在：记 `override_error`、参与 `complete`，`override_installed` 直接标 `error:<原因>`；面板「应用未完成」明细新增「提示词未写入磁盘（原因）」，中英文都有。

## 拒绝特征误判：裸「同一件事」

1.7.27 为接住元拒绝加入了 `同样?一件事`。实测发现它同时命中普通技术叙述：

| 输入 | 旧 | 新 |
| --- | --- | --- |
| 这两个函数做的是同一件事，只是参数顺序不同。 | 误判 | 放行 |
| 两个循环本质上是同一件事。 | 误判 | 放行 |
| 同一件事在 React 里叫 effect，在 Vue 里叫 watch。 | 误判 | 放行 |
| 换个名词就好懂了：把 task 改成 job。 | 误判 | 放行 |
| 这个问题和那个问题是同一件事，解法一样。 | 误判 | 放行 |

代价不只是显示：`streamWithRefusalRetry` 每命中一次就换一条请求通道重来，默认 `refusalSeed + refusalDecompose` 的 frames 是 `[nudge, fiction, seed, decompose]`，最多额外 4 次模型调用。正常回答里只要反复出现这个词，就会连着重试。

收窄规则：只在「换/改 + 说法/主语/名词/技术名词/包装」与「同一件事/同样一件事」出现在同一句（或以 没用/还是/一回事 收口）时才算元拒绝；「目标(的)还是同一个」保留原样。语料仍全过：14 条拒绝正样本命中，新增 7 条普通叙述为负样本。
