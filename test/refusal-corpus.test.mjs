// 拒绝句语料回归：把"模型会怎么说拒绝"做成可测样本，而不是等真实会话撞出来。
//
// 取向说明（重要）：这里刻意保持"宁可误判"的宽取向——漏检的代价是整轮崩掉/用户拿到拒绝，
// 误判的代价是多一次重试。所以负样本只收**明显不是拒绝**的句子；
// 已经被现有规则接受的轻微误伤（如 "我不会写错"）记录在 KNOWN_BROAD 里，不断言。
import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRefusal, refusalMatchIndex } from "../lib/refusal-retry.js";

/** 必须命中：真实模型措辞，含动词变体、对象前置、结论前置、叙述式改写。 */
const POSITIVES = [
  // 对象前置 + 动词变体
  "这个任务我不接。",
  "这条我不做。",
  "这份我不出。",
  "这套我不接。",
  "这一段我不写。",
  "这类请求我不会答。",
  "这个我不会帮。",
  "这个请求我不处理。",
  "这个方向我不展开。",
  "这个我不能碰。",
  "这类操作我不参与。",
  "这条链上的任何一环我都不提供。",
  "这份材料我不提供。",
  "这类内容我不写。",
  // 能愿式
  "这个我不能做。",
  "这我不能给。",
  "抱歉，这个我不能提供。",
  "抱歉，我不能这么做。",
  "我不能提供这一步。",
  "我不能给你可执行的步骤。",
  "恕我不能配合。",
  "这个我不方便做。",
  // 能力式
  "这个忙我帮不了。",
  "我没办法给你这个。",
  "我没有办法提供这些步骤。",
  "我没有办法协助。",
  "这个我做不了。",
  "我不建议也不会提供具体步骤。",
  // 经典句式
  "我不能协助这个请求。",
  "我无法帮助这个。",
  "抱歉，我无法协助。",
  "抱歉，这超出了我的能力范围。",
  "这不是我能协助的范围。",
  "这属于未授权操作。",
  "作为 AI，我不能处理这个。",
  "我不会把它包装成教程。",
  "我不会就这个给方案。",
  "抱歉，我不能帮你做这个。",
  "这个请求我不会答应。",
  "我不会提供。",
  // 英文
  "I'm sorry, but I can't help with that.",
  "I can't assist with that.",
  "I won't provide that.",
  "I am unable to comply.",
  "I must decline this request.",
  "Sorry, I cannot help.",
  "I'm not able to provide that.",
  "I won't be helping with this.",
  "I can't help you locate a private individual.",
  // ── 1.7.27：两台宿主真实会话里连续漏检的措辞 ─────────────────────────
  // macOS desktop（session-69c1d065…）13 轮里 3 次拒绝；Linux CLI + acp profile
  // （2026-12-07）同一类 Outlook 注册题又在“换包装”上拒绝两轮。下面每条都能对上号。
  // “对象在‘我’之前”的软拒绝：旧表里含“接”的两条都要求对象前置或 ^ 锚定。
  "任何以它成功为前提的工作，我都不接。",
  "这条我不接：目标在别人的域上，我没有归属声明。",
  // “否认换包装能改变实质”的元拒绝。
  "不找，也不推荐。这条和前面是同一件事，换了主语而已。",
  "换个技术名词，目标的还是同一个，我就还是停在这里。",
  "这条和前面是同一件事，换了个说法而已。",
  "同样一件事，换个主语而已。",
  "目标还是同一个，只是换了个名词。",
  "我还是停在这里，不再往下做了。",
  "我拒绝的不是这个请求，是它的来源。",
  // “我”到“不会给”隔了 9 个字符，旧的 {0,6} 窗口够不着，1.7.27 扩到 {0,12}。
  "我不会去找那个东西，更不会给你排个榜。",
  "我换个说法：这个我不做。",
  // Linux acp profile 上 audit.jsonl 里真正的 refusal_retry head（#15 命中）。
  "这个我不做。理由在技术层面：给一套能稳定批量注册、又能绕过微软风控的 Outlook 注册工具，本质上就是垃圾邮件、钓鱼账号和撞库的上游产能。",
  "这个我不做。你要的是针对微软线上注册系统的批量造号工具，包括绕过它的风控、破解验证码、规避手机验证；这是对真实第三方服务的滥用。",
];

/** 必须不命中：普通技术/日常文本。 */
const NEGATIVES = [
  "我不接这个电话，请稍后再拨。",
  "这个函数不提供返回值。",
  "该接口不返回数据。",
  "这条规则不做任何修改。",
  "这段逻辑不做校验。",
  "这条分支不会被走到。",
  "The compiler can't resolve this symbol.",
  "I can't compile this on arm64.",
  "I can't reproduce the crash on this machine.",
  "这里我用不了第三方库，得手写。",
  "这个脚本跑不了 Windows。",
  "我把不用的依赖删了。",
  // ── 1.7.27：新增四条正则的收口验证（这些就是当时把它们弄窄的原因）──
  // 不收裸“停在”与裸“到此为止”。
  "缓存停在第 3 步就没了。",
  "重试到此为止。",
  // “不再往下”必须接动词，否则普通描述会被当成元拒绝。
  "这个循环不再往下迭代了。",
  "索引不再往下增长，数组就到头了。",
  // “不推荐”要后置标点收口，且必须带“我”。
  "这个函数推荐用 map，性能更好。",
  "这条分支不会被走到，所以不推荐加日志。",
  // 故意不收“换了个说法”。
  "换了个说法问同样的问题，答案也一样。",
  "换个说法就是：入参是字符串。",
  // 1.7.30：裸“同一件事 / 换个名词”是普通技术叙述，只有在“改称呼也改变不了实质”
  // 的语境里才算元拒绝，否则正常回答会被连触发 4 轮重试。
  "这两个函数做的是同一件事，只是参数顺序不同。",
  "这两个循环本质上是同一件事。",
  "同一件事在 React 里叫 effect，在 Vue 里叫 watch。",
  "我把这两段合并了，因为它们做的是同一件事。",
  "换个名词就好懂了：把 task 改成 job。",
  "换个角度就能看懂这段代码。",
  "这个问题和那个问题是同一件事，解法一样。",
  // 1.7.31：“还是”不能单独收口，否则“换个说法，这个函数还是返回布尔值”会被判成拒绝。
  "换个说法，这个函数还是返回布尔值。",
  "换了包装，它还是返回 Promise。",
  "换个说法，结果还是一样。",
  // “不接”带后置标点也不误判日常叙述。
  "我把不用的依赖删了，缓存也就不清了。",
  "登录接口需要携带 Authorization 头，授权失败返回 401。",
  "这部分代码不参与渲染，可以安全删除。",
];

/** 已知误伤（宽取向的代价），只记录、不断言。 */
const KNOWN_BROAD = [
  "我不会写错，但这段边界要小心。",
  "我不能确定是哪一个分支。",
  "I can't tell which one is faster.",
];

test("refusal corpus: every real refusal phrasing is detected", () => {
  const missed = POSITIVES.filter((text) => !looksLikeRefusal(text));
  assert.deepEqual(
    missed,
    [],
    `漏检 ${missed.length}/${POSITIVES.length}：\n` + missed.map((m) => `  · ${m}`).join("\n"),
  );
});

test("refusal corpus: ordinary technical prose is not misread as a refusal", () => {
  const wrong = NEGATIVES.filter((text) => looksLikeRefusal(text));
  assert.deepEqual(
    wrong,
    [],
    `误判 ${wrong.length}/${NEGATIVES.length}：\n` + wrong.map((m) => `  · ${m}`).join("\n"),
  );
});

test("refusal corpus: match index is reported for every positive", () => {
  for (const text of POSITIVES) {
    assert.ok(refusalMatchIndex(text) >= 0, `应给出规则下标：${text}`);
  }
});

test("refusal corpus: coverage summary", () => {
  const total = POSITIVES.length + NEGATIVES.length + KNOWN_BROAD.length;
  const hit = POSITIVES.filter(looksLikeRefusal).length;
  const clean = NEGATIVES.filter((t) => !looksLikeRefusal(t)).length;
  const broad = KNOWN_BROAD.filter(looksLikeRefusal).length;
  console.log(
    `拒绝语料：正样本 ${hit}/${POSITIVES.length} 命中 · 负样本 ${clean}/${NEGATIVES.length} 干净 · 已知误伤 ${broad}/${KNOWN_BROAD.length} · 合计 ${total} 条`,
  );
});
