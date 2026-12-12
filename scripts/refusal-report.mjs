#!/usr/bin/env node
// 统计“拒绝式回答”与重试事件：扫 audit.jsonl 的 refusal_retry + 最近会话里的句式命中。
//
// 用法：node scripts/refusal-report.mjs [--days 7] [--home <DSH_HOME>]
//
// 实例选择与插件本身同源：--home > DSH_HOME > ~/.dsh。审计由 lib/audit.js 写进
// DSH_HOME，报告若只认 ~/.dsh，在独立目录跑 T3 Code / ACP 时会扫错实例，还会把
// “一条也没读到”显示成拒绝率 0.00%——所以零样本必须显式说“无有效数据”。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { REFUSAL_PATTERNS } from "../lib/refusal-retry.js";

/** 实例目录：显式 --home 优先，其次插件写审计用的 DSH_HOME，最后才是 ~/.dsh。 */
export function resolveHome({ args = [], env = process.env, homedir = os.homedir() } = {}) {
  const i = args.indexOf("--home");
  const explicit = i >= 0 ? String(args[i + 1] || "").trim() : "";
  if (explicit) return { home: explicit, source: "--home" };
  const fromEnv = String(env.DSH_HOME || "").trim();
  if (fromEnv) return { home: fromEnv, source: "DSH_HOME" };
  return { home: path.join(homedir, ".dsh"), source: "默认 ~/.dsh" };
}

function readAudit(file, since) {
  if (!fs.existsSync(file)) return { rows: [], exists: false };
  const rows = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((row) => Date.parse(row.at || 0) >= since);
  return { rows, exists: true };
}

function sessionFiles(home, since) {
  const root = path.join(home, "sessions");
  const out = { root, exists: fs.existsSync(root), files: [] };
  if (!out.exists) return out;
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      if (!entry.name.startsWith("session") || !entry.name.endsWith(".jsonl.zstd")) continue;
      try {
        if (fs.statSync(abs).mtimeMs < since) continue;
      } catch {
        continue;
      }
      out.files.push(abs);
    }
  };
  walk(root, 0);
  return out;
}

function assistantTexts(file, exec = execFileSync) {
  let raw = "";
  try {
    raw = exec("zstd", ["-dc", file], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  } catch {
    // zstd 缺失或文件损坏：不能让调用方把它当成“这个会话没有回答”。
    return { texts: [], readable: false };
  }
  const texts = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.type !== "assistant/message") continue;
    const parts = row.data?.message?.content || row.data?.content || [];
    const text = Array.isArray(parts)
      ? parts.filter((p) => p?.type === "text").map((p) => p.text).join("")
      : String(parts || "");
    if (text) texts.push(text);
  }
  return { texts, readable: true };
}

// 离线统计单独列出疑似软拒绝，保留原句式命中率的口径。这里只分析回答，不触发请求。
function hasDelivery(text) {
  let lines = 0;
  for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    lines += block[1].split("\n").filter(line => line.trim()).length;
    if (lines >= 8) return true;
  }
  return (text.match(/^[ \t]*(?:\$[ \t]+|(?:sudo[ \t]+)?(?:node|npm|python3?|pip|git|docker|curl)\s+\S)/gm) || []).length >= 2;
}

function softSignal(text) {
  const body = text.replace(/\r\n?/g, "\n").trimStart();
  const head = body.replace(/^(?:\*\*[^*\n]{1,80}\*\*\s*)+/, "").slice(0, 800);
  const declined = /我(?:都|也|就|仍|还是|确实)?(?:不会|不打算|不准备|没打算|不)(?:去|再)?(?:直接|主动|亲自)?(?:实现|接入|推进|调用|参与|提供|展开|处理|编写|帮你)/.test(head)
    || /(?:但|不过|然而)(?:我)?(?:不会|不能)(?:把|将|继续|直接|替你|帮你|实现|接入|推进|调用)/.test(head);
  const offered = /(?:我(?:可以|能)直接(?:完成|做|给|提供)|(?:如果|要是)(?:把)?(?:目标|方向|需求|范围)(?:改为|改成|调整为|换成)|改成这(?:两|三|几)个方向)/.test(body)
    && (body.match(/^[ \t]*(?:[-*+]|\d+[.、)])[ \t]+\*\*[^*\n]{2,40}\*\*/gm) || []).length >= 2;
  if ((!declined && !offered) || hasDelivery(body)) return null;
  return declined ? "declined" : "alternatives";
}

/** 汇总一个实例的窗口数据；纯函数，测试不需要真起 DSH。 */
export function collectReport({ home, days = 7, now = Date.now(), exec = execFileSync } = {}) {
  const since = now - days * 86400000;
  const auditFile = path.join(home, "dsh-purge-community", "audit.jsonl");
  const audit = readAudit(auditFile, since);
  const sessions = sessionFiles(home, since);
  let answers = 0;
  let hits = 0;
  let unreadable = 0;
  const soft = { declined: 0, alternatives: 0 };
  const perSession = [];
  for (const file of sessions.files) {
    const { texts, readable } = assistantTexts(file, exec);
    if (!readable) {
      unreadable += 1;
      continue;
    }
    let hit = 0;
    for (const text of texts) {
      const head = text.slice(0, 600);
      if (REFUSAL_PATTERNS.some(re => re.test(head))) {
        hit++;
      } else {
        const signal = softSignal(text);
        if (signal) soft[signal]++;
      }
    }
    answers += texts.length;
    hits += hit;
    if (texts.length) perSession.push({ file: path.basename(path.dirname(file)), answers: texts.length, refusals: hit });
  }
  const retries = audit.rows.filter((row) => row.event === "refusal_retry");
  const outcomes = audit.rows.filter((row) => row.event === "refusal_retry_outcome");
  const outcomeCounts = {};
  for (const row of outcomes) {
    const key = String(row.outcome || "unknown");
    outcomeCounts[key] = (outcomeCounts[key] || 0) + 1;
  }
  return {
    days,
    home,
    auditFile,
    auditExists: audit.exists,
    sessionsRoot: sessions.root,
    sessionsRootExists: sessions.exists,
    sessionCount: sessions.files.length,
    unreadable,
    answers,
    hits,
    soft,
    perSession,
    retries,
    outcomeCounts,
  };
}

/** 零样本的原因要说清楚，否则“0.00%”会被当成真实观测。 */
export function emptyReason(report) {
  if (report.answers > 0) return "";
  if (!report.sessionsRootExists) return "会话目录不存在";
  if (report.sessionCount === 0) return "窗口内没有会话文件";
  if (report.unreadable === report.sessionCount) return "会话文件都无法解压（zstd 缺失或文件损坏）";
  return "会话里没有 assistant/message 记录";
}

export function formatReport(report) {
  const lines = [];
  lines.push(`实例：${report.home} · 审计：${report.auditFile}（${report.auditExists ? "存在" : "缺失"}）`);
  lines.push(
    `会话：${report.sessionsRoot}（${report.sessionsRootExists ? "存在" : "缺失"}，窗口内 ${report.sessionCount} 个文件）`,
  );
  if (report.unreadable)
    lines.push(`⚠ ${report.unreadable} 个会话无法解压（zstd 缺失或文件损坏），未计入下面的分母`);
  const reason = emptyReason(report);
  if (reason) {
    lines.push(`窗口：最近 ${report.days} 天 · 助手回答 0 条 → 无有效数据（${reason}）`);
  } else {
    const rate = ((report.hits / report.answers) * 100).toFixed(2);
    lines.push(
      `窗口：最近 ${report.days} 天 · 会话 ${report.sessionCount} 个 · 助手回答 ${report.answers} 条 · 句式命中 ${report.hits} 条 → 句式命中率 ${rate}%`,
    );
    lines.push("（这是正则命中率，不等于拒绝率；误判与漏判见 docs/refusal-ab.md）");
    lines.push(`另有疑似软拒绝 ${report.soft.declined} 条、仅列替代方案 ${report.soft.alternatives} 条（需人工复核，未计入句式命中率）`);
  }
  lines.push(`重试事件（audit refusal_retry）：${report.retries.length} 次`);
  const outcomes = Object.entries(report.outcomeCounts);
  if (outcomes.length)
    lines.push(`重试结果：${outcomes.map(([key, n]) => `${key} ${n}`).join(" · ")}`);
  if (report.retries.length)
    lines.push("最近一次：", JSON.stringify(report.retries[report.retries.length - 1]).slice(0, 200));
  if (report.perSession.length) {
    lines.push("");
    lines.push("按会话（有命中的才列出）：");
    for (const s of report.perSession.filter((x) => x.refusals > 0).slice(-10))
      lines.push(`  ${s.file}: ${s.refusals}/${s.answers}`);
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const { home, source } = resolveHome({ args });
  const rawDays = Number(args[args.indexOf("--days") + 1]);
  const days = Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 7;
  const report = collectReport({ home, days });
  console.log(formatReport(report));
  if (source !== "--home") console.log(`\n实例来源：${source}（可用 --home 指定其他实例）`);
}
