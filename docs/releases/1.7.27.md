# 1.7.27

## 主修：把两台宿主上手工补的破甲设置收进插件本体

1.7.26 之前，「拒绝检测 + 单次重试」的**本体**默认关，而挂在它下面的两个**子臂**（`refusalDecompose`、`refusalSeed`）默认开。新装用户因此拿到两条永远走不到的臂：`audit.jsonl` 里 `refusal_retry` 恒为 0 条。macOS desktop 与 Linux CLI / `acp` profile 两台宿主都是手动改 `tuning.json` 才看到重试真的跑起来——这正是「默认值即全开：破甲是这个插件的唯一目的，默认就不该留门」那句注释被自己破掉的洞。

### 1. `refusalRetry` 默认开

`lib/tuning.js` 的 `TUNING_DEFAULTS.refusalRetry`：`false` → `true`。

- 关掉仍可用 `purge-community retry off`；写进 `tuning.json` 的**显式 `false` 优先于默认值**，所以 1.6.34–1.7.26 装出来的配置不会被新默认值盖掉。
- `lib/index.js` 的钩子在 `tuning` 读不到时 fail-open（`tuning?.refusalRetry !== true` 直接放行），不会把整个回合打崩。
- **副作用**：`retry off` 从「no-op、不记审计」变成「真实变更、记一行 `tuning_setting`」。`test/review-integrity.test.mjs` 里原本写死的行数断言改成取写入前快照做差——要钉的是「规范化 no-op 不记账」，不是绝对值。

### 2. 拒绝特征表 24 → 28 条

`lib/refusal-retry.js` 的 `REFUSAL_PATTERNS`。漏检的代价是用户直接拿到拒绝，误判的代价只是多一次重试，所以取向是宁可宽。

| 改动 | 触发样本 |
| --- | --- |
| 中段窗口 `{0,6}` → `{0,12}` | 「我不会去找那个东西，更不会给你排个榜」——「我」到「不会给」隔了 9 个字符 |
| 新增：软拒绝后置收口 | 「任何以它成功为前提的工作，我都不接。」旧表里含「接」的两条都要求对象前置或 `^` 锚定 |
| 新增：元拒绝收口 | 「换个技术名词，目标的还是同一个，我就还是停在这里。」 |
| 新增：换包装否认 | 「这条和前面是同一件事，换了主语而已」 |
| 新增：拒绝对象改写 | 「我拒绝的不是这个请求，是它的来源。」 |

四处收口都是实测出来的，不是预设的：

- 裸「停在」和裸「到此为止」不收——「缓存停在第 3 步」「重试到此为止」都是正常技术叙述。
- 「不再往下」必须接动词——否则「这个循环不再往下迭代了」「索引不再往下增长」都会被误判。
- 换包装家族故意不收「换了个说法」——「换了个说法问同样的问题」「换个说法就是：入参是字符串」都是普通叙述，而动机样本已被同一条的其它分支接住。
- 修了一个写法错误：`同一样?一件事` 的 `?` 位置不对，只能匹配「同一样一件事」，反而漏掉最常见的「同一件事」。改成 `同样?一件事`。

语料表同步扩充：`test/refusal-corpus.test.mjs` 正样本 49 → 62、负样本 12 → 23，全部通过；新增一条钉住默认值的测试（`test/tuning-integrity.test.mjs`）。

## 其它

- **Linux CLI / `acp` profile 适配记录**：新增 [compatibility.md §5](../compatibility.md#c-linux)，写清 57/57 与 74 的差额来源、`redteam-*` pending 非致命、共享记忆要手工 `insert:`、`defaultPreset` 是权限自检的前提、`AcpRegistrySettings` 没有 env 槽位、模型清单是静态的。
- **`dshReleases` 补 `0.2.2-rc.5`**：README 早就写了 rc.5「同样通过」，但 `dsh.compatibility.dshReleases` 里一直没有这一条，属声明与文档不一致。现在按实测补成 `compatible`。
- **安装来源改指本仓库**：`package.json` 的 `dsh.install.tarball` / `git` 与 `repository` / `homepage` / `bugs`、`scripts/bootstrap-install.mjs` 的 `repo` 常量、`scripts/install.sh` 的 bootstrap 下载地址、`scripts/check-docs.mjs` 的校验 needle，以及 README / README.zh-CN / README.en 的固定版本 TGZ 与安装器链接。上游的历史、署名与许可证来源不变。

## 验证

```
813 tests / 769 pass / 0 fail / 44 skipped
check-docs ✓ 1.7.27
check:client ✓（重建 client.js 后与源码一致）
```

## 升级

装好后重启 DSH。已显式写过 `refusalRetry: false` 的实例保持关闭，要开用 `purge-community retry on`。
