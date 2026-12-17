import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
const cli=pathToFileURL(path.resolve('bin/dsh-purge.js')).href;
const core=pathToFileURL(path.resolve('lib/core.js')).href;
// 真机跑测试时环境里可能带着宿主注入的 DSH_*/PURGE_* 变量（DSH_PROFILE、DSH_HOME…），
// bin 的 profileRuntimeOnly(state.dsh_home) 会按它们解析不存在的 profile 而提前报错。
// 子进程用干净的环境，测试只验证 CLI 自身逻辑。
function cleanEnv() {
 const env={...process.env};
 for(const k of Object.keys(env)) if(/^(DSH_|PURGE_)/.test(k)) delete env[k];
 env.ELECTRON_RUN_AS_NODE='1';
 return env;
}
function run(mode, report=[], shim='missing', errors=[], flash=true, seed='seed_default') {
 const code=`import {main} from ${JSON.stringify(cli)};import {summarizeApplyReport} from ${JSON.stringify(core)};
 const state={ai_base:'/fixture',dsh_home:'/fixture',files:{},patch_status:{},shim_dir:'/fixture/bin'};
 await main([${JSON.stringify(mode)}],{rules:{resolveInjectText:()=>({text:'ordinary test'})},core:{
 gatherState:async()=>state,applyPatchesAllHosts:async()=>({hosts:[{aiBase:'/fixture'}],report:${JSON.stringify(report)}}),summarizeApplyReport,
 // --apply 会把加密槽落盘成 prompt-inject.md（与面板的 commitOverrideOnApply 同语义），假 core 也要给这个方法。
 seedPromptInjectAtBoot:()=>({action:${JSON.stringify(seed)},path:'/fixture/prompt-inject.md',reason:${JSON.stringify(seed)}}),
 silenceCmdFlash:()=>({ok:${flash}}),patchShim:async()=>({dsh:${JSON.stringify(shim)}}),
 revertAllHosts:async()=>({reverted:[],errors:${JSON.stringify(errors)}}),revertShim:async()=>({dsh:${JSON.stringify(shim)}})}});`;
 return spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',env:cleanEnv()});
}
test('CLI process returns failure for actual write/anchor/partial errors, not optional disabled',()=>{
 for(const status of ['error:EACCES','hit_mismatch:1!=2','partial','unreadable','unknown']) {
  const r=run('--apply',[{patch_id:1,status}]);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/Apply incomplete/);assert.doesNotMatch(r.stdout,/All done/);
 }
 const r=run('--apply',[{patch_id:18,status:'disabled'},{patch_id:1,status:'already'}]);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/All done/);
});
test('提示词落盘失败不会被后续补丁成功覆盖成「全部完成」',()=>{
 // 自动化只看退出码和最后一行：seed 报 error 后若再走 failed=false，就是假成功。
 const r=run('--apply',[{patch_id:1,status:'already'},{patch_id:4,status:'applied'}],'missing',[],true,'error');
 assert.equal(r.status,1,r.stderr);
 assert.match(r.stderr,/Apply incomplete/);
 assert.doesNotMatch(r.stdout,/All done|全部完成/);
});
test('CLI process reports shim and restore failures without false completion',()=>{
 for(const r of [run('--apply',[],'error:EACCES'),run('--apply',[],'missing',[],false),run('--revert',[],'error:blocked'),run('--revert',[],'missing',[['/fixture','Invalid backup']])]) {
  assert.equal(r.status,1,r.stderr);assert.doesNotMatch(r.stdout,/All done|Revert done/);
 }
 assert.equal(run('--revert').status,0);
});

test('actual CLI help works through npm-style executable symlink', {skip:process.platform==='win32'},()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'purge-cli-alias-'));
 try {const bin=path.join(root,'purge');fs.symlinkSync(path.resolve('bin/dsh-purge.js'),bin);
 const r=spawnSync(process.execPath,[bin,'--help'],{encoding:'utf8',env:cleanEnv()});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/dsh-purge.*--apply/s);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
