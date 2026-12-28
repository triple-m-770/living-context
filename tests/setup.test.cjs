'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {session,serve}=require('../setup/server.cjs');

test('create a private project, reopen it and join with its guide link using fake GitHub',t=>{
  const {home}=trial(t);
  const fake=path.join(home,'fixture.json');
  fs.writeFileSync(fake,'{}');
  const result=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'setup-connection.cjs')],{
    cwd:home,encoding:'utf8',env:{...process.env,FAKE_REMOTE:fake,
      NODE_OPTIONS:'--require "'+path.join(__dirname,'fake-gh.cjs').replaceAll('\\','/')+'"'}
  });
  assert.equal(result.status,0,result.stderr);
});

function trial(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'wizard '));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const opened=[];
  const send=session({home,pick:()=>home,openFolder:f=>opened.push(f)});
  const options={apps:['claude','gemini','codex','chatgpt'],mode:'local',topics:['Orders','Site visits']};
  return {home,send,options,opened};
}

test('local preview is non-writing, single-use and creates only chosen topics and imports',t=>{
  const {home,send,options,opened}=trial(t);
  const plan=send('preview',{...options,fresh:'My project'});
  assert.deepEqual(fs.readdirSync(home),[]);
  assert.throws(()=>send('apply',{id:'stale'}),/review/);
  const status=send('apply',{id:plan.id});
  assert.deepEqual(fs.readdirSync(status.root).sort(),['.living-context','AGENTS.md','CLAUDE.md','GEMINI.md']);
  assert.equal(fs.readFileSync(path.join(status.root,'CLAUDE.md'),'utf8'),'@AGENTS.md\n');
  assert.ok(status.rules.includes('gemini'));
  assert.ok(!status.verified);
  assert.deepEqual(status.names,['STATE.md','ORDERS.md','SITE-VISITS.md']);
  assert.deepEqual(status.changes,[]);
  fs.appendFileSync(path.join(status.root,'.living-context','ORDERS.md'),'New decision');
  assert.deepEqual(send('status').changes,['ORDERS.md']);
  send('notes');send('open');
  assert.deepEqual(opened,[path.join(status.root,'.living-context'),status.root]);
  assert.throws(()=>send('apply',{id:plan.id}),/review/);
});

test('existing instructions stay intact, repeated installs do not duplicate imports',t=>{
  const {home,send,options}=trial(t);
  const original=path.join(home,'CLAUDE.md');
  fs.writeFileSync(original,'Existing rules.');
  send('pick');
  for(let i=0;i<2;i++){
    const plan=send('preview',options);
    assert.equal(plan.rules[0].change,i?'keep':'append');
    send('apply',plan);
    assert.equal(fs.readFileSync(original,'utf8'),'Existing rules.\n@AGENTS.md\n');
  }
});

test('refuses a changed project after preview and respects conflicting rules',t=>{
  const {home,send,options}=trial(t);
  send('folder',{path:home});
  const plan=send('preview',options);
  fs.writeFileSync(path.join(home,'AGENTS.md'),'New instructions.');
  assert.throws(()=>send('apply',plan),/changed/);
  assert.deepEqual(fs.readdirSync(home),['AGENTS.md']);
  fs.writeFileSync(path.join(home,'AGENTS.override.md'),'Override');
  assert.throws(()=>send('preview',options),/override/);
});

test('blocks invalid directories and linked imports',t=>{
  const {home,send,options}=trial(t);
  for(const fresh of ['../out','CON','NUL','a/b','a\\b']){
    assert.throws(()=>send('preview',{...options,fresh}));
  }
  const f=path.join(home,'test');
  fs.writeFileSync(f,'Local');
  fs.linkSync(f,path.join(home,'GEMINI.md'));
  send('pick');
  assert.throws(()=>send('preview',options),/unlinked/);
  assert.equal(fs.readFileSync(f,'utf8'),'Local');
});

test('setup page rejects cross-origin requests, missing session keys and arbitrary file requests',async t=>{
  const {home,options}=trial(t);
  const srv=await serve({home});
  t.after(()=>srv.close());
  const {origin,hash}=new URL(srv.url);
  const page=await fetch(origin);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.ok(!(await page.text()).includes(hash.slice(1)));
  const request=(from,key)=>fetch(origin+'/api',{method:'POST',
    headers:{Origin:from,'X-Setup-Key':key,'Content-Type':'application/json'},
    body:JSON.stringify({op:'preview',input:{...options,fresh:'Workshop'}})});
  assert.equal((await request('https://example.com',hash.slice(1))).status,403);
  assert.equal((await request(origin,'')).status,403);
  assert.equal((await request(origin,hash.slice(1))).status,200);
  assert.equal((await fetch(origin+'/install.cjs')).status,403);
  assert.deepEqual(fs.readdirSync(home),[]);
});
