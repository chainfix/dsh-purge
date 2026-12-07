// 发布源必须指向本仓库：上游仓库曾被删除并换成无关项目，beta/zip 通道因此 404。
// owner 从 package.json 的 repository 派生——「本仓库」是相对概念，写死 owner 会在换 fork 时
// 假失败。真正要钉的不变量是「发布源 == manifest 声明的仓库」，而不是某个具体 owner。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SOURCE_REPO, UPSTREAM_REPO, archiveZipUrl, archiveTarballUrl } from "../lib/update-net.js";
import { REPOSITORY } from "../lib/community.js";

const OWNER = /github\.com\/([^/]+\/[^/.]+?)(?:\.git)?$/.exec(
  JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).repository.url,
)[1];

test("update sources point at this repository", () => {
  assert.equal(SOURCE_REPO, OWNER);
  assert.equal(UPSTREAM_REPO, SOURCE_REPO);
  assert.equal(REPOSITORY, SOURCE_REPO);
});

test("archive URLs never reference the removed upstream", () => {
  for (const url of [archiveZipUrl("v1.6.36"), archiveTarballUrl("v1.6.36")]) {
    // zip/tarball 通道走 codeload.github.com，不是 github.com；只钉路径里的 owner。
    assert.ok(url.includes(`/${OWNER}/`), `发布源应是本仓库：${url}`);
    assert.doesNotMatch(url, /YuJunZhiXue/);
  }
});
