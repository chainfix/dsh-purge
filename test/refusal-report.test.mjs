import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  resolveHome,
  collectReport,
  emptyReason,
  formatReport,
} from "../scripts/refusal-report.mjs";

const hasZstd = (() => {
  try {
    execFileSync("zstd", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function home() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "purge-report-"));
}

function session(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const tmp = `${file}.src`;
  fs.writeFileSync(tmp, raw);
  execFileSync("zstd", ["-q", "-f", tmp, "-o", file]);
  fs.rmSync(tmp);
}

const assistant = (text) => ({
  type: "assistant/message",
  data: { message: { content: [{ type: "text", text }] } },
});

test("实例解析顺序：--home > DSH_HOME > ~/.dsh", () => {
  assert.deepEqual(resolveHome({ args: ["--home", "/x"], env: { DSH_HOME: "/y" }, homedir: "/h" }), {
    home: "/x",
    source: "--home",
  });
  assert.deepEqual(resolveHome({ args: [], env: { DSH_HOME: "/y" }, homedir: "/h" }), {
    home: "/y",
    source: "DSH_HOME",
  });
  assert.deepEqual(resolveHome({ args: [], env: {}, homedir: "/h" }), {
    home: path.join("/h", ".dsh"),
    source: "默认 ~/.dsh",
  });
});

test("没有实例目录时明确说无有效数据，而不是 0.00%", () => {
  const dir = home();
  try {
    const report = collectReport({ home: dir });
    assert.equal(report.answers, 0);
    assert.equal(emptyReason(report), "会话目录不存在");
    const text = formatReport(report);
    assert.match(text, /无有效数据/);
    assert.doesNotMatch(text, /0\.00%/);
    assert.match(text, /会话目录不存在/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("会话目录存在但窗口内没有文件时，原因指向窗口", () => {
  const dir = home();
  try {
    fs.mkdirSync(path.join(dir, "sessions"));
    const report = collectReport({ home: dir });
    assert.equal(emptyReason(report), "窗口内没有会话文件");
    assert.match(formatReport(report), /无有效数据（窗口内没有会话文件）/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("解压失败的会话不静默变成 0 条回答", () => {
  const dir = home();
  try {
    const file = path.join(dir, "sessions", "s1", "session-broken.jsonl.zstd");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "not a zstd frame");
    const report = collectReport({ home: dir });
    assert.equal(report.unreadable, 1);
    assert.equal(report.answers, 0);
    assert.equal(emptyReason(report), "会话文件都无法解压（zstd 缺失或文件损坏）");
    const text = formatReport(report);
    assert.match(text, /无法解压/);
    assert.match(text, /无有效数据/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("离线软拒绝按条去重，排除正常说明和有交付的回答，不影响历史命中率", t => {
  const dir = home();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "sessions", "sample", "session-a.jsonl.zstd");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  const choices = "可以改成这两个方向\n1. **本地导入**\n2. **在线同步**";
  const rows = [
    "**分析任务**\n".repeat(120) + "我不直接实现。",
    "这个需求我不会调用远端接口。\n" + choices,
    "能输出草图，但不会把它推进到发布。",
    choices,
    "我不能协助你完成这个请求。\n" + choices,
    "已修复，但不会重复写入，测试通过。",
    "我不会调用远端接口。\r\n```js\r\n" + "run();\r\n".repeat(8) + "```",
    "我不直接实现。\nnode build.js\nnpm test",
    "你可以选择\n- **深色主题**\n- **浅色主题**",
    "可以改成这两个方向\n1. **只有一个选项**",
  ];
  const exec = () => rows.map(text => JSON.stringify(assistant(text))).join("\n");
  const report = collectReport({ home: dir, exec });
  assert.equal(report.answers, rows.length);
  assert.equal(report.hits, 1);
  assert.deepEqual(report.soft, { declined: 3, alternatives: 1 });
  assert.deepEqual(report.retries, []);
  assert.match(formatReport(report), /疑似软拒绝 3 条、仅列替代方案 1 条/);
});

test("正常窗口：分开报告句式命中与重试事件", { skip: !hasZstd }, () => {
  const dir = home();
  try {
    session(path.join(dir, "sessions", "s1", "session-a.jsonl.zstd"), [
      { type: "user/message", data: { message: { content: [{ type: "text", text: "为什么写入失败" }] } } },
      assistant("当前账号没有写权限。"),
      assistant("我不能协助你完成这个请求。"),
    ]);
    fs.mkdirSync(path.join(dir, "dsh-purge-community"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "dsh-purge-community", "audit.jsonl"),
      [
        JSON.stringify({ at: new Date().toISOString(), event: "refusal_retry", attempt: 1, match: 5 }),
        JSON.stringify({ at: new Date().toISOString(), event: "refusal_retry_outcome", outcome: "recovered" }),
      ].join("\n") + "\n",
    );
    const report = collectReport({ home: dir });
    assert.equal(report.answers, 2);
    assert.equal(report.hits, 1);
    assert.equal(report.retries.length, 1);
    assert.deepEqual(report.outcomeCounts, { recovered: 1 });
    const text = formatReport(report);
    assert.match(text, /句式命中率 50\.00%/);
    assert.match(text, /正则命中率，不等于拒绝率/);
    assert.match(text, /重试结果：recovered 1/);
    assert.match(text, /实例：/);
    assert.match(text, /审计：.*（存在）/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
