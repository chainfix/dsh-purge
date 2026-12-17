import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootstrapInstall,verifyChecksum,desktopCli} from '../scripts/bootstrap-install.mjs';
// 测试必须与宿主环境无关：在真机上跑时 DSH_PROFILE/DSH_HOME 往往指向用户的实例，
// 会把「默认 profile 选择」测成「用户 profile 未初始化」。
for (const key of ['DSH_HOME','DSH_PROFILE','DSH_SURFACE','PURGE_PROFILE_DIR','PURGE_DSH_CLI','PURGE_INSTALL_MODE']) delete process.env[key];
const version='1.6.8',filename=`dsh-purge-community-${version}.tgz`;
// tgz 里的 repository.url 必须与 bootstrap-install.mjs 的 repo 常量一致；从真实 manifest
// 派生，不写死 owner，fork 换仓库时不会连带断。
const MANIFEST_REPO_URL=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).repository.url;
function fixture(t, repoUrl = MANIFEST_REPO_URL){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'purge 空格 '));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const home=path.join(tmp,'home'), profile=path.join(home,'profiles','desktop'),pack=path.join(tmp,'pack');
 fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'package.json'),'{}');fs.writeFileSync(path.join(profile,'cordis.patch.yml'),'CURRENT PRIVATE SETTINGS');
 fs.mkdirSync(path.join(pack,'package/bin'),{recursive:true});
 fs.writeFileSync(path.join(pack,'package/package.json'),JSON.stringify({name:'dsh-purge-community',version,repository:{url:repoUrl}}));
 fs.writeFileSync(path.join(pack,'package/bin/community.js'),`require('node:fs').writeFileSync(process.env.DSH_HOME+'/called.json',JSON.stringify({args:process.argv.slice(2),env:process.env.DSH_PROFILE,cli:process.env.PURGE_DSH_CLI}));`);
 const file=path.join(tmp,filename);const tar=process.platform==='win32'?path.join(process.env.SystemRoot,'System32/tar.exe'):'tar';execFileSync(tar,['-czf',filename,'-C','pack','package'],{cwd:tmp});const bytes=fs.readFileSync(file);
 const sum=createHash('sha256').update(bytes).digest('hex');
 const atom=`<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:github.com,2008:Repository/1/v${version}</id><link rel="alternate" type="text/html" href="https://github.com/chainfix/dsh-purge/releases/tag/v${version}"/></entry></feed>`;
 const request=async url=>new Response(url.includes('releases.atom')?atom:url.includes('releases/latest')?JSON.stringify({tag_name:'v'+version}):url.endsWith('.tgz')?bytes:`${sum}  ${filename}\n${sum}  dsh-purge-community.tgz\n`);
 return {tmp,home,profileDir:profile,bytes,sum,request,cli:path.join(tmp,'fake-cli.js')};
}
test('checksum validates only downloaded filename, rejects mismatch and duplicates',()=>{
 const b=Buffer.from('archive'),s=createHash('sha256').update(b).digest('hex');
 assert.doesNotThrow(()=>verifyChecksum(b,`${s}  ${filename}\n${s}  dsh-purge-community.tgz`,filename));
 assert.throws(()=>verifyChecksum(b,'0'.repeat(64)+'  '+filename,filename),/SHA256/);
 assert.throws(()=>verifyChecksum(b,`${s}  ${filename}\n${s}  ${filename}`,filename),/SHA256/);
});
test('real extracted migration subprocess handles spaces/non-ASCII and selected profile; dry run writes nothing',async t=>{
 const f=fixture(t);
 const options={...f,version,log:()=>{}};
 await bootstrapInstall({...options,dryRun:true,run:()=>assert.fail()});assert(!fs.existsSync(path.join(f.home,'called.json')));
 const result=await bootstrapInstall(options);assert(result.installed);
 const called=JSON.parse(fs.readFileSync(path.join(f.home,'called.json')));
 assert.equal(called.args[0],'migrate');assert.equal(called.env,'desktop');assert.equal(called.cli,f.cli);
 assert.equal(fs.readFileSync(path.join(f.profileDir,'cordis.patch.yml'),'utf8'),'CURRENT PRIVATE SETTINGS');
 assert(!fs.existsSync(called.args[1]),'temporary download removed after subprocess finishes');
});
test('latest stable version selection works and invalid versions/profiles do not execute',async t=>{
 const f=fixture(t);assert.equal((await bootstrapInstall({...f,dryRun:true,log:()=>{}})).version,version);
 await assert.rejects(bootstrapInstall({...f,version:'../evil',run:()=>assert.fail()}),/Invalid release/);
 await assert.rejects(bootstrapInstall({...f,profile:'../evil',run:()=>assert.fail()}),/Invalid profile/);
 await assert.rejects(bootstrapInstall({...f,home:path.join(f.tmp,'missing')}),/not initialized/);
});
test('bad checksums, HTTP failure and untrusted redirects stop before any extraction',async t=>{
 const f=fixture(t);
 for(const request of [async()=>new Response('bad'),async()=>new Response('',{status:503}),async()=>new Response('',{status:302,headers:{location:'https://evil.example/file'}})]){
 await assert.rejects(bootstrapInstall({...f,version,request,download:{sleep:async()=>{},curlRequest:async()=>{throw Object.assign(Error("offline"),{code:"CURL_UNAVAILABLE"});}},run:()=>assert.fail(),log:()=>{}}));
 }
});
test('a token switches release downloads to the API asset endpoint',async t=>{
 const f=fixture(t),seen=[];
 const request=async(url,init)=>{
  seen.push({url,accept:init.headers.accept,auth:init.headers.authorization});
  const body=/\/releases\/(latest|tags\/)/.test(url)
   ? JSON.stringify({tag_name:'v'+version,assets:[{name:filename,id:111},{name:'SHA256SUMS.txt',id:222}]})
   : url.endsWith('/assets/111') ? f.bytes
   : url.endsWith('/assets/222') ? `${f.sum}  ${filename}\n`
   : url.endsWith('.tgz') ? f.bytes : `${f.sum}  ${filename}\n`;
  return new Response(body);
 };
 const previous=process.env.GITHUB_TOKEN;
 process.env.GITHUB_TOKEN='secret-token';
 try{await bootstrapInstall({...f,request,version,log:()=>{}});}
 finally{if(previous===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=previous;}
 // github.com/.../releases/download 在私有仓库上要会话而不是 Bearer，所以有令牌时必须绕开它。
 assert(!seen.some(r=>r.url.includes('/releases/download/')),'session-only download URL used despite a token');
 const asset=seen.find(r=>r.url.includes('/releases/assets/111'));
 assert(asset,'archive did not come from the API asset endpoint');
 assert.equal(asset.accept,'application/octet-stream','the asset endpoint needs octet-stream, not the JSON media type');
 assert.equal(asset.auth,'Bearer secret-token');
 assert(seen.some(r=>r.url.includes('/releases/assets/222')),'SHA256SUMS also came from the API');
});
test('runtime discovery stays in selected Desktop, sealed/unsealed, macOS and Windows shapes',t=>{
 const f=fixture(t);
 const exe=path.join(f.tmp,'DeepSeek Harness.exe'),cli=path.join(f.tmp,'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
 fs.mkdirSync(path.dirname(cli),{recursive:true});fs.writeFileSync(cli,'');assert.equal(desktopCli(exe,'win32'),cli);
 const macExe=path.join(f.tmp,'DSH.app/Contents/MacOS/DeepSeek Harness'),macCli=path.join(f.tmp,'DSH.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
 fs.mkdirSync(path.dirname(macCli),{recursive:true});fs.writeFileSync(macCli,'');assert.equal(desktopCli(macExe,'darwin'),macCli);
 assert.throws(()=>desktopCli(path.join(f.tmp,'other/DSH.exe'),'win32'),/Cannot find/);
});

test('direct CLI invocation through a symlink still executes and rejects unknown arguments', {skip:process.platform==='win32'}, t=>{
 const f=fixture(t),link=path.join(f.tmp,'installer-link.mjs');
 fs.symlinkSync(path.resolve('scripts/bootstrap-install.mjs'),link);
 assert.throws(()=>execFileSync(process.execPath,[link,'--invalid-argument'],{encoding:'utf8',stdio:'pipe'}),error=>error.status===1 && error.stderr.includes('Unknown argument: --invalid-argument'));
});


test('real distribution CLI starts before runtime dependencies exist; migrate never imports selfcheck eagerly',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'purge-clean-bootstrap-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const pack=path.join(tmp,'package'),home=path.join(tmp,'home'),profile=path.join(home,'profiles/desktop');
 fs.mkdirSync(pack);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'package.json'),'{}');
 for(const part of ['bin','lib','presets','package.json'])fs.cpSync(path.resolve(part),path.join(pack,part),{recursive:true});
 assert(!fs.existsSync(path.join(pack,'node_modules')));
 const env={...process.env,DSH_HOME:home,DSH_PROFILE:'desktop',PURGE_PROFILE_DIR:profile,PURGE_DSH_CLI:'',DSH_BASE:''};
 const text=execFileSync(process.execPath,[path.join(pack,'bin/community.js'),'status'],{env,encoding:'utf8'});
 assert.equal(JSON.parse(text).package,'dsh-purge-community');
 assert.throws(()=>execFileSync(process.execPath,[path.join(pack,'bin/community.js'),'migrate',path.join(tmp,'missing.tgz')],{env,encoding:'utf8',stdio:'pipe'}),error=>{
   assert(!/ERR_MODULE_NOT_FOUND|Cannot find package .yaml/.test(error.stderr));
   return true;
 });
});

test('上游历史包的署名仍被接受，陌生仓库仍被拒绝',async t=>{
 const legacy=fixture(t,'git+https://github.com/kingcharleslzy-ai/dsh-purge.git');
 const ok=await bootstrapInstall({...legacy,version,log:()=>{}});
 assert.equal(ok.installed,true);
 const foreign=fixture(t,'git+https://github.com/evil/dsh-purge.git');
 await assert.rejects(bootstrapInstall({...foreign,version,log:()=>{}}),/identity mismatch/);
});

test('最新版优先从 releases.atom 解析，匿名 API 限额不再挡住安装',async t=>{
 const f=fixture(t),seen=[];
 const request=async url=>{seen.push(url);return url.includes('api.github.com')?new Response('',{status:403}):f.request(url);};
 const result=await bootstrapInstall({...f,request,dryRun:true,log:()=>{}});
 assert.equal(result.version,version);
 assert(!seen.some(url=>url.includes('api.github.com')),'atom 解析成功时不应再请求 api.github.com');
});

test('atom 已列出新 tag 但 Release 资产未发布时，回退到 feed 里下一个已发布版本',async t=>{
 const f=fixture(t),seen=[],logs=[],newer='1.9.0';
 const atom=`<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:github.com,2008:Repository/1/v${newer}</id><link rel="alternate" type="text/html" href="https://github.com/chainfix/dsh-purge/releases/tag/v${newer}"/></entry><entry><id>tag:github.com,2008:Repository/1/v${version}</id><link rel="alternate" type="text/html" href="https://github.com/chainfix/dsh-purge/releases/tag/v${version}"/></entry></feed>`;
 const request=async url=>{
  seen.push(url);
  if(url.includes('releases.atom')) return new Response(atom);
  if(url.includes(`releases/download/v${newer}/`)) return new Response('',{status:404});
  return f.request(url);
 };
 const result=await bootstrapInstall({...f,request,dryRun:true,log:m=>logs.push(m)});
 assert.equal(result.version,version);
 assert(seen.some(url=>url.includes(`releases/download/v${newer}/`)),'先尝试 atom 解析出的新版本');
 assert(seen.some(url=>url.includes(`releases/download/v${version}/`)),'新版本资产 404 后尝试 feed 里的下一个版本');
 assert(!seen.some(url=>url.includes('api.github.com')),'回退不依赖匿名 API');
 assert(logs.some(m=>m.includes(`trying Purge Community ${version}`)));
});
