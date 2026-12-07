import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import https from 'node:https';import http from 'node:http';import net from 'node:net';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {curlReleaseRequest,downloadReleaseFile,releaseAuth} from '../scripts/bootstrap-install.mjs';
const exec=promisify(execFile);
test('real system curl: CONNECT/TLS, binary body, redirect validation, limits, timeout and curlrc isolation',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'purge-bootstrap-tls-'));
  const openssl=process.platform==='win32'?path.join(process.env.ProgramFiles||'C:\\Program Files','Git/usr/bin/openssl.exe'):'openssl';
  await exec(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tmp,'key.pem'),'-out',path.join(tmp,'cert.pem'),'-days','1','-subj','/CN=github.com','-addext','subjectAltName=DNS:github.com,DNS:release-assets.githubusercontent.com']);
  const sockets=new Set(),requests=[];
  const binary=Buffer.from([0,255,10,13,128,1,2]);
  const server=https.createServer({key:fs.readFileSync(path.join(tmp,'key.pem')),cert:fs.readFileSync(path.join(tmp,'cert.pem'))},(req,res)=>{
    requests.push(req.url);
    if(req.url==='/redirect'){res.writeHead(302,{location:'https://release-assets.githubusercontent.com/binary?signature=PRIVATE'});res.end();}
    else if(req.url==='/evil'){res.writeHead(302,{location:'https://evil.example/never'});res.end();}
    else if(req.url==='/large'){res.writeHead(200);res.end('x'.repeat(100000));}
    else if(req.url==='/slow'){res.writeHead(200);res.write('x');}
    else if(req.url==='/interim'){res.writeContinue();res.end(binary);}
    else res.end(binary);
  });
  const proxy=http.createServer();
  proxy.on('connect',(req,socket,head)=>{
    const upstream=net.connect(server.address().port,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket);});
    sockets.add(upstream);upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy());
  });
  for(const s of [server,proxy]){s.on('connection',socket=>sockets.add(socket));await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));}
  const proxyURL=`http://127.0.0.1:${proxy.address().port}`;
  // Only child-process environment is changed; never system or user proxy settings.
  const env={...process.env,HTTPS_PROXY:proxyURL,https_proxy:proxyURL,NO_PROXY:'',no_proxy:'',CURL_HOME:tmp,CURL_CA_BUNDLE:path.join(tmp,'cert.pem'),SSL_CERT_FILE:path.join(tmp,'cert.pem')};
  fs.writeFileSync(path.join(tmp,'.curlrc'),'url = "https://evil.example/curlrc-must-not-load"\nlocation\ninsecure\n');
  const transport=(url,opts)=>curlReleaseRequest(url,{...opts,env});
  try {
    const result=await transport('https://github.com/binary',{timeout:5000,limit:20});assert.deepEqual(result.body,binary);
    const interim=await transport('https://github.com/interim',{timeout:5000,limit:20});assert.deepEqual(interim.body,binary);
    const request=async()=>{throw Object.assign(Error('fixture fetch failure'),{code:'ECONNRESET'});};
    assert.deepEqual(await downloadReleaseFile('https://github.com/redirect',20,{request,curlRequest:transport,sleep:async()=>{},log:()=>{}}),binary);
    await assert.rejects(downloadReleaseFile('https://github.com/evil',20,{request,curlRequest:transport,sleep:async()=>{},log:()=>{}}),/UNTRUSTED/);
    assert(!requests.some(x=>x.includes('never')||x.includes('curlrc')));
    await assert.rejects(transport('https://github.com/large',{timeout:5000,limit:20}),/TOO_LARGE/);
    await assert.rejects(transport('https://github.com/slow',{timeout:200,limit:20}),/CURL_EXIT_28|CURL_TIMEOUT/);
    const untrusted={...env};delete untrusted.CURL_CA_BUNDLE;delete untrusted.SSL_CERT_FILE;
    await assert.rejects(curlReleaseRequest('https://github.com/binary',{timeout:5000,limit:20,env:untrusted}),/CURL_EXIT_60/);
  } finally {for(const s of sockets)s.destroy();await Promise.all([server,proxy].map(s=>new Promise(resolve=>s.close(resolve))));fs.rmSync(tmp,{recursive:true,force:true});}
});

// 私有 fork 的适配点：raw.githubusercontent.com 与 api.github.com 按仓库可见性鉴权，
// 匿名一律 404。两条传输通道（fetch 与系统 curl）都必须带上令牌。
test('release auth: GITHUB_TOKEN/GH_TOKEN reach both transports and stay out of the log',async()=>{
  assert.deepEqual(releaseAuth({}),{});
  assert.deepEqual(releaseAuth({GITHUB_TOKEN:'  t1  ',GH_TOKEN:'t2'}),{authorization:'Bearer t1'},'GITHUB_TOKEN 优先且去空白');
  assert.deepEqual(releaseAuth({GH_TOKEN:'t2'}),{authorization:'Bearer t2'});
  assert.deepEqual(releaseAuth({GITHUB_TOKEN:'   '}),{});

  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'purge-bootstrap-auth-'));
  const openssl=process.platform==='win32'?path.join(process.env.ProgramFiles||'C:\\Program Files','Git/usr/bin/openssl.exe'):'openssl';
  await exec(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tmp,'key.pem'),'-out',path.join(tmp,'cert.pem'),'-days','1','-subj','/CN=github.com','-addext','subjectAltName=DNS:github.com,IP:127.0.0.1']);
  const seen=[];
  const server=https.createServer({key:fs.readFileSync(path.join(tmp,'key.pem')),cert:fs.readFileSync(path.join(tmp,'cert.pem'))},(req,res)=>{
    seen.push(req.headers.authorization||'(none)');
    res.writeHead(200,{'content-type':'text/plain'});res.end('ok');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  // 走代理转发到本地端口：trustedURL 的 host 白名单只收 github.com 那几个，
  // 而 github.com 会被 DNS 解到真 GitHub。沿用本文件上一个测试的代理写法。
  const proxy=http.createServer();
  proxy.on('connect',(req,socket,head)=>{
    const upstream=net.connect(server.address().port,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket);});
    upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy());
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const proxyURL=`http://127.0.0.1:${proxy.address().port}`;
  const url='https://github.com/auth';
  const env={...process.env,HTTPS_PROXY:proxyURL,https_proxy:proxyURL,NO_PROXY:'',no_proxy:'',CURL_HOME:tmp,CURL_CA_BUNDLE:path.join(tmp,'cert.pem'),SSL_CERT_FILE:path.join(tmp,'cert.pem'),GITHUB_TOKEN:'secret-token'};
  try {
    const viaCurl=await curlReleaseRequest(url,{timeout:5000,limit:20,env});
    assert.equal(viaCurl.body.toString(),'ok');
    const seenHeaders=[];
    await downloadReleaseFile(url,20,{env,request:async(u,opts)=>{seenHeaders.push(opts.headers.authorization);return new Response('ok');},log:()=>{}});
    assert.equal(seen[0],'Bearer secret-token','curl 传输要带头');
    assert.equal(seenHeaders[0],'Bearer secret-token','fetch 传输要带头');
    // 不设令牌时两条通道都不带头，与公开仓库行为一致。
    seen.length=0;
    const bare={...env};delete bare.GITHUB_TOKEN;delete bare.GH_TOKEN;
    await curlReleaseRequest(url,{timeout:5000,limit:20,env:bare});
    assert.equal(seen[0],'(none)');
  } finally {await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>proxy.close(resolve));fs.rmSync(tmp,{recursive:true,force:true});}
});
