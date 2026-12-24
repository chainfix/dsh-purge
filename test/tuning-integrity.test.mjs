import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readTuning, writeTuning } from "../lib/tuning.js";
import { acquireMaintenanceLock } from "../lib/maintenance-lock.js";

const cli = fileURLToPath(new URL("../bin/community.js", import.meta.url));

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "purge-tuning-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "dsh-purge");
  fs.mkdirSync(dir);
  return { home, dir, file: path.join(dir, "tuning.json") };
}

test("invalid or unreadable tuning is reported and never replaced", t => {
  const { home, dir, file } = fixture(t);
  for (const raw of ['{"private_custom_key":', "null", "42", '"value"', "[]", "false", ""]) {
    fs.writeFileSync(file, raw);
    for (const action of [() => readTuning(home), () => writeTuning({ rewind: true }, home)]) {
      assert.throws(action, e => e.code === "TUNING_UNREADABLE" &&
        e.message.includes("tuning.json") && !e.message.includes("private_custom_key"));
    }
    assert.equal(fs.readFileSync(file, "utf8"), raw);
    assert.deepEqual(fs.readdirSync(dir), ["tuning.json"]);
  }
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.throws(() => writeTuning({ rewind: true }, home), { code: "TUNING_UNREADABLE" });
  assert.ok(fs.statSync(file).isDirectory());
});

test("rewind CLI protects corrupt settings and accepts a repaired file including unknown fields", t => {
  const { home, file } = fixture(t);
  const run = sub => spawnSync(process.execPath, [cli, "rewind", sub], {
    env: { ...process.env, DSH_HOME: home }, encoding: "utf8",
  });
  assert.equal(readTuning(home).rewind, false);
  assert.equal(run("on").status, 0);
  assert.equal(readTuning(home).rewind, true);
  const raw = '{"rewind":true,"custom":"secret text"';
  fs.writeFileSync(file, raw);
  for (const sub of ["status", "off"]) {
    const r = run(sub);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /tuning\.json/);
    assert.doesNotMatch(r.stderr, /secret text/);
    assert.equal(fs.readFileSync(file, "utf8"), raw);
  }
  fs.writeFileSync(file, raw + "}");
  assert.equal(run("off").status, 0);
  assert.equal(readTuning(home).rewind, false);
  assert.equal(readTuning(home).custom, "secret text");
});

test("refusal retry ships on by default, and an explicit false still wins", t => {
  const { home, file } = fixture(t);
  // 1.7.27：refusalDecompose / refusalSeed 两个**子臂**一直默认开，而挂载它们的重试
  // **本体**一直默认关，新装用户拿到的是两条永远走不到的臂。两台宿主都是手动把
  // 这个值改上来才看到 refusal_retry 事件，基线审计里它是 0 条。
  assert.equal(readTuning(home).refusalRetry, true);
  assert.equal(readTuning(home).refusalDecompose, true);
  assert.equal(readTuning(home).refusalSeed, true);

  // 1.6.34–1.7.26 装出来的 tuning.json 带着显式 false，不能被新默认值盖掉。
  fs.writeFileSync(file, '{"refusalRetry":false}');
  assert.equal(readTuning(home).refusalRetry, false);

  const run = sub => spawnSync(process.execPath, [cli, "retry", sub], {
    env: { ...process.env, DSH_HOME: home }, encoding: "utf8",
  });
  const status = () => JSON.parse(run("status").stdout);
  assert.equal(status().refusalRetry, false);
  assert.equal(run("on").status, 0);
  assert.equal(status().refusalRetry, true);
  assert.equal(run("off").status, 0);
  assert.equal(status().refusalRetry, false);
  // 子臂开关不受本体影响，仍可由 retry decompose 单独控制。
  assert.equal(status().refusalDecompose, true);
});

test("overlapping writers report busy without losing unrelated settings", t => {
  const { home, dir, file } = fixture(t);
  fs.writeFileSync(file, '{"custom":1}');
  const guard = acquireMaintenanceLock(dir);
  try {
    assert.throws(() => writeTuning({ rewind: true }, home), { code: "MAINTENANCE_BUSY" });
    assert.equal(fs.readFileSync(file, "utf8"), '{"custom":1}');
  } finally { guard.release(); }
  assert.equal(writeTuning({ rewind: true }, home).custom, 1);
});

test("linked tuning keeps the link, including when the target is missing", { skip: process.platform === "win32" }, t => {
  const { home, file } = fixture(t);
  const target = path.join(home, "shared-settings");
  fs.symlinkSync(target, file);
  assert.throws(() => writeTuning({ rewind: true }, home), { code: "TUNING_UNREADABLE" });
  fs.writeFileSync(target, '{"custom":"keep"}', { mode: 0o640 });
  assert.equal(writeTuning({ rewind: true }, home).custom, "keep");
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.equal(JSON.parse(fs.readFileSync(target)).rewind, true);
  assert.equal(fs.statSync(target).mode & 0o777, 0o640);
});

test("refusal retry rescue is opt-in and invalid values fall back", t => {
  const { home, file } = fixture(t);
  assert.equal(readTuning(home).refusalRetryEffort, "");
  for (const [saved, expected] of [["off", "off"], ["low", "low"], ["HIGH", "high"], ["", ""], ["invalid", ""], [42, ""]]) {
    fs.writeFileSync(file, JSON.stringify({ refusalRetryEffort: saved }));
    assert.equal(readTuning(home).refusalRetryEffort, expected, String(saved));
  }
});
