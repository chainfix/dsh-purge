import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMarket } from "../scripts/build-market.mjs";
const release = (version, extra = {}) => ({ tag_name: `v${version}`, published_at: "2026-10-18T00:00:00Z", assets: [{ name: `dsh-purge-community-${version}.tgz` }], ...extra });
const git = (args) => args[0] === "show" ? JSON.stringify({ name: "dsh-purge-community", version: args[1].split(":")[0].slice(1), dsh: { bundle: { patch: "./cordis.patch.yml" } } }) : "a".repeat(40);
test("market includes only published stable qualified bundles, pinned to complete commits", () => {
  const index = buildMarket([release("1.6.5"), release("1.6.4"), release("1.6.6", { draft: true }), release("1.6.7", { prerelease: true }), release("1.6.8", { assets: [] })], git);
  assert.equal(index.format, 1); assert.equal(index.plugins[0].versions.length, 1);
  assert.equal(index.plugins[0].versions[0].version, "1.6.5");
  assert.equal(index.plugins[0].versions[0].source.commit, "a".repeat(40));
  assert.equal(index.plugins[0].versions[0].publishTimestamp, 1792281600);
});
test("market fails rather than publishing an empty index, mismatched package or invalid commit", () => {
  assert.throws(() => buildMarket([], git), /No published/);
  assert.throws(() => buildMarket([release("1.6.5")], () => "{}"), /Invalid bundle/);
  assert.throws(() => buildMarket([release("1.6.5")], (args) => args[0] === "show" ? git(args) : "master"), /identity/);
});
test('each release uses its own declared compatibility; historical absence keeps narrow fallback',()=>{
 const read=args=>args[0]==='show'?JSON.stringify({name:'dsh-purge-community',version:args[1].split(':')[0].slice(1),dsh:{bundle:{},...(args[1].startsWith('v1.6.74:')?{compatibility:{dsh:'>=0.2.1-rc.1 <0.3.0'}}:{})}}):'b'.repeat(40);
 const versions=buildMarket([release('1.6.74'),release('1.6.5')],read).plugins[0].versions;
 assert.equal(versions.find(v=>v.version==='1.6.74').engines.dsh,'>=0.2.1-rc.1 <0.3.0');
 assert.equal(versions.find(v=>v.version==='1.6.5').engines.dsh,'>=0.2.1-rc.1 <0.2.2-0');
});

test("the install manifest pins the package archive to its own release tag", async () => {
  const {readFile} = await import("node:fs/promises");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  // owner 从 repository.url 派生：要钉的是"tgz 指向本仓库自己的 release tag"，不是某个固定 owner。
  const owner = /github\.com\/([^/]+\/[^/.]+?)(?:\.git)?$/.exec(pkg.repository.url)[1];
  assert.equal(pkg.dsh.install.tarball,
    `https://github.com/${owner}/releases/download/v${pkg.version}/${pkg.name}-${pkg.version}.tgz`);
  assert.equal(pkg.dsh.install.git, `https://github.com/${owner}.git`);
  // 发布源常量必须与 manifest 一致：lib/community.js 的 REPOSITORY 参与 migrate 的包身份
  // 校验，lib/update-net.js 的 SOURCE_REPO 是自动更新通道。两者曾各自硬编码 owner 而分叉，
  // 导致真实安装报“安装包身份与发行版本不一致”（dry-run 却通过，因为校验在 migrate 里）。
  const { REPOSITORY } = await import("../lib/community.js");
  const { SOURCE_REPO } = await import("../lib/update-net.js");
  assert.equal(REPOSITORY, owner, "lib/community.js 的 REPOSITORY 须与 repository.url 一致");
  assert.equal(SOURCE_REPO, owner, "lib/update-net.js 的 SOURCE_REPO 须与 repository.url 一致");
});

test("every host the manifest calls compatible is in the verified-anchors list", async () => {
  const { readFile } = await import("node:fs/promises");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const { QUALIFIED_HOST_VERSIONS } = await import("../lib/community.js");
  // package.json 的 dshReleases 是对外声明的兼容性，QUALIFIED_HOST_VERSIONS 是
  // “锚点已逐条回归”的白名单。两者曾分叉：声明了 rc.5 兼容，自检却报 unverified。
  for (const [version, label] of Object.entries(pkg.dsh.compatibility.dshReleases)) {
    if (label === "compatible")
      assert.ok(QUALIFIED_HOST_VERSIONS.includes(version),
        `dshReleases 声明 ${version} compatible，但不在 QUALIFIED_HOST_VERSIONS 内`);
  }
});
