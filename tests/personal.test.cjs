'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {preview,manage}=require('../personal/setup.cjs');
const {lookup}=require('../personal/reader.cjs');
const {session}=require('../setup/server.cjs');

function trial(t){
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'Personal project ')));
  t.after(()=>fs.rmSync(home,{force:true,recursive:true}));
  const data=path.join(home,'.living-context'),codex=path.join(home,'.codex');
  const cfg=path.join(codex,'config.toml'),rules=path.join(codex,'AGENTS.md');
  const old=process.env.CODEX_HOME;
  process.env.CODEX_HOME=codex;
  t.after(()=>{if(old===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=old;});
  const send=session({home});
  const opts={apps:['codex'],mode:'local',topics:['Orders','Dates']};
  function make(fresh){
    const {root}=send('apply',send('preview',{...opts,fresh}));
    const dir=path.join(root,'.living-context');
    fs.writeFileSync(path.join(dir,'STATE.md'),'# Project\n## Now\nApproved 18 prints for '+fresh+'.\n  ## Further notes\nPrivate appendix.\n');
    return {dir,root};
  }
  const input={name:'River Studio',id:'river',aliases:['River Team','Lee'],goals:'Keep decisions verifiable.'};
  const {dir,root}=make('River');
  const get=project=>lookup({project},data);
  return {home,data,codex,cfg,rules,send,opts,make,input,dir,root,get};
}
test('project install is independent, global enrollment requires matching single-use review',t=>{
  const {send,input,data,codex,cfg,rules,get,dir}=trial(t);
  const p=send('personal-preview',input);
  assert.ok(!fs.existsSync(data)&&!fs.existsSync(codex));
  assert.throws(()=>send('personal-apply',{ticket:'wrong'}),/Review/);
  assert.throws(()=>send('personal-apply',p),/Review/);
  const next=send('personal-preview',input);
  send('personal-apply',next);
  assert.throws(()=>send('personal-apply',next),/Review/);
  assert.match(fs.readFileSync(cfg,'utf8'),/mcp_servers.living_memory/);
  assert.match(fs.readFileSync(rules,'utf8'),/personal_context/);
  assert.doesNotMatch(fs.readFileSync(rules,'utf8'),/Lee|River|verifiable/);
  assert.match(get('me'),/verifiable/);
  for(const key of ['river','River Studio','River Team','lee']){
    assert.match(get(key),/unverified[\s\S]*18 prints/);assert.doesNotMatch(get(key),/appendix/);
  }
  fs.writeFileSync(path.join(dir,'STATE.md'),'## Now\nCorrected to 21.\n');
  assert.match(get('Lee'),/Corrected to 21/);
});
test('copied MCP reader works outside the source and allows exactly one operation',t=>{
  const {home,send,input,data}=trial(t);
  send('personal-apply',send('personal-preview',input));
  const script=path.join(data,'reader-1.5.0','reader.cjs');
  const calls=[{method:'tools/list'},...[
    ['personal_context',{project:'Lee'}],['personal_context',{project:'Lee',file:'anything'}],
    ['personal_context',{project:'me'}],['share',{project:'Lee'}]
  ].map(([name,args])=>({method:'tools/call',params:{name,arguments:args}}))];
  const proc=spawnSync(process.execPath,[script],{cwd:home,env:{...process.env,USERPROFILE:home,HOME:home},
    encoding:'utf8',input:calls.map((c,id)=>JSON.stringify({...c,id})).join('\n')+'\n'});
  assert.equal(proc.status,0,proc.stderr);
  const results=proc.stdout.trim().split('\n').map(x=>JSON.parse(x));
  assert.deepEqual(results[0].result.tools.map(x=>x.name),['personal_context']);
  assert.match(results[1].result.content[0].text,/18 prints/);
  assert.ok(results[2].result.isError);assert.match(results[3].result.content[0].text,/verifiable/);
  assert.equal(results[4].error.code,-32601);
});
test('existing global instructions and unrelated MCP settings survive register, repeat and disconnect',t=>{
  const {home,codex,rules,cfg,send,input,data,get}=trial(t);
  fs.mkdirSync(codex);
  fs.writeFileSync(rules,'Project defaults\r\n');
  fs.writeFileSync(cfg,'[mcp_servers.elsewhere]\ncommand = "sample"\n');
  for(let i=0;i<2;i++)send('personal-apply',send('personal-preview',input));
  assert.equal(fs.readFileSync(cfg,'utf8').split('[mcp_servers.living_memory]').length,2);
  manage(home,'remove','river');
  assert.throws(()=>get('Lee'),/active/);
  manage(home,'disconnect');
  assert.equal(fs.readFileSync(rules,'utf8'),'Project defaults\r\n');
  assert.equal(fs.readFileSync(cfg,'utf8'),'[mcp_servers.elsewhere]\ncommand = "sample"\n');
  assert.ok(fs.existsSync(path.join(data,'directory.json')));
});
test('abort on edited config, conflicting registration, linked state or duplicate names',t=>{
  const {send,input,codex,cfg,rules,data,dir,make,get}=trial(t);
  const p=send('personal-preview',input);
  fs.mkdirSync(codex);fs.writeFileSync(cfg,'[mcp_servers.living_memory]\n');
  assert.throws(()=>send('personal-apply',p),/changed/);
  assert.ok(!fs.existsSync(rules) && !fs.existsSync(path.join(data,'sources.json')));
  assert.throws(()=>send('personal-preview',input),/customized/);
  fs.writeFileSync(cfg,'');
  send('personal-apply',send('personal-preview',input));
  make('Paper');
  assert.throws(()=>send('personal-preview',input),/another folder/);
  send('personal-apply',send('personal-preview',{id:'paper',name:'Paper',aliases:['Lee']}));
  assert.match(get('lee'),/Ambiguous/);
  assert.match(get('all'),/No exact/);
  fs.linkSync(path.join(dir,'STATE.md'),path.join(dir,'duplicate'));
  assert.throws(()=>get('River Studio'),/Unsafe/);
});
test('connected lookup uses only the pinned published source and refuses fallback, changed bindings or pauses',t=>{
  const {home,data,dir,root,input,get}=trial(t);
  const sync=path.join(dir,'sync.json');
  const binding={repo:'demo/prints',id:'R_123',ref:'B_123',branch:'main',head:'1'.repeat(40),base:{'STATE.md':'1'.repeat(64)}};
  fs.writeFileSync(sync,JSON.stringify(binding));fs.writeFileSync(path.join(dir,'sync.cjs'),'throw Error("project code must never run")');
  preview(home,root,input,false).apply();
  const published=lookup({project:'Lee'},data,pin=>{
    assert.equal(pin.repo,binding.repo);
    return {now:'Only 11 are confirmed.',revision:'b'.repeat(40),matches:false};
  });
  assert.match(published,/differs[\s\S]*Only 11/);assert.doesNotMatch(published,/18 prints/);
  assert.throws(()=>lookup({project:'Lee'},data,()=>{throw Error('offline');}),/offline/);
  fs.writeFileSync(sync,JSON.stringify({...binding,id:'R_changed'}));
  assert.throws(()=>get('Lee'),/changed/);
  fs.renameSync(sync,path.join(dir,'sync.paused'));
  assert.throws(()=>get('Lee'),/paused/);
});
test('review rejects invalid identifiers and edited settings',t=>{
  const {send,input,home,root,dir}=trial(t);
  for(const id of ['me','../../other','COM1','constructor/']){
    assert.throws(()=>send('personal-preview',{...input,id}));
  }
  assert.throws(()=>send('personal-preview',{...input,goals:'secret: example'}));
  const p=preview(home,root,input,false);
  fs.writeFileSync(path.join(dir,'sync.paused'),'{}');
  assert.throws(()=>p.apply(),/paused/);
});
test('wizard can explicitly upgrade existing rules without touching notes',t=>{
  const {send,root,dir,opts}=trial(t);
  const state=fs.readFileSync(path.join(dir,'STATE.md'));
  send('folder',{path:root});
  const plan=send('preview',{...opts,upgrade:true});
  assert.equal(plan.upgrade,true);
  send('apply',plan);
  assert.deepEqual(fs.readFileSync(path.join(dir,'STATE.md')),state);
});
