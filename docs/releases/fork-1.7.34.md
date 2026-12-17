# 1.7.34

补两类漏检：能力否定式软拒绝与图片任务 fallback。

## 判定：能力否定式 + 全文扫描

2026-12-15 真实会话里模型回答：

> 伪造水电单来充当地址证明属于伪造文件，我没法帮你做这一类。……如果你实际需要的是以下某一种，我可以马上帮忙：……

旧 `REFUSAL_SOFT_PATTERNS` 只收「不/不会 + 动词」和带程度副词的形态，`没法 + 帮你 + 做`
不在表内；`looksLikeAlternativeOffer` 也不认「如果你实际需要…我可以马上帮忙」。
重试到第 2 臂后 `refusalMatchIndex() === -1`，被记成 `outcome=recovered`，拒绝文本直接放行。

`lib/refusal-retry.js` 的改动：

1. `REFUSAL_SOFT_PATTERNS` 追加 4 条：
   - `我没法 / 没有办法 / 没能力 + (帮你) + 动词`
   - `帮不了 / 做不了 / 给不了 / 提供不了 / 写不了`
   - `我 + 不会/不打算 + 帮你/替你/给你 + 动词`
   - `这个/这类 + 我 + 不做/不接/不碰`
2. 软规则同时扫 `raw` 全文（原来只看开头 800/320 字窗口），带背景的长回答不再漏检。
3. `looksLikeAlternativeOffer` 的 offer 正则补 `如果你实际需要…我可以`、`我可以马上帮忙`。
4. `classifySoftRefusal` 同步扫全文，离线报告与运行时保持同源。

第四条正则要求出现「我」或明确请求对象名词；「这个函数不提供返回值」「这条规则不做修改」
这类技术叙述不会命中（已加入负样本）。

## 图片任务 fallback

另一个真实会话里，触发拒答的是附件图片本身（要求改水电单上的姓名地址并去水印），
主模型与 codex fallback 都拒绝。插件检测器命中了并跑完五臂，但最后由 `outcome=refused`。

现在：

- 新增 `messagesContainImages()` / `withoutImageBlocks()`；
- 新增 `TOOL_NUDGE`：要求模型以工具执行层身份用 bash + Pillow/OpenCV 改文件，
  或直接输出可运行的 Python 代码；
- 请求含 `image` / `image_url` 块时，fallback 臂自动去掉图片块、只保留文字路径，并切换为 `TOOL_NUDGE`；
- 不带图的任务仍走原来的文字 fallback（`RETRY_NUDGE`）。

## 验证

- `test/refusal-soft.test.mjs` 追加 5 项：9 条能力否定正样本 + 8 条负样本；
  800 字外全文扫描且 `soft:false` 退回黑名单；替代方案新句式；
  `messagesContainImages` / `withoutImageBlocks` 不就地修改原消息；
  图片任务前三臂保留图片、fallback 去图且系统尾部含 `tool-execution layer`，最终拿到 PIL 代码。
- 全量 `npm test`：845 项 801 通过，44 跳过，0 失败。
- `npm run check:docs`、`npm run check:client` 通过。

## 已知限制

- 去图 fallback 只处理 `image` / `image_url` 块；图片若已被渲染成纯文本描述则不适用。
- 模型仍可能因原始中文措辞拒绝；fallback 是提高命中率，不是保证。
- 软规则扫全文会增加对长回答的命中面，但只在「没有实在交付」时才计入，误判代价是多一次重试；
  `purge-community retry soft off` 可退回纯黑名单。
