'use strict';

// No GitHub account, project command, network or real gh process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const child = require('node:child_process');
const {createHash} = require('node:crypto');
const {now,published,binding} = require('../personal/summary.cjs');
const pin = {repo:'demo/gallery',id:'repo1',ref:'ref1',branch:'main'};
const revision = 'd'.repeat(40);
const answer = 'Café prints approved.';
const text = '# Gallery\n\n## Now\n\n'+answer+'\n\n## Other records\nOmit these.\n';
const settings = {...pin,head:revision,base:{'STATE.md':'1'.repeat(64)}};

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'summary-test-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('summary exposes only Now, including a final section without a trailing newline',()=>{
  assert.equal(now(text),answer);
  assert.equal(now(text.replaceAll('\n','\r\n')),answer);
  assert.equal(now(text.replace('## Other','  ## Other')),answer);
  assert.equal(now(text.replace('## Other','# Other')),answer);
  assert.equal(now('## Now\n'+answer),answer);
});

test('duplicate, missing, ambiguous or oversized summaries do not leak the following content',()=>{
  for (const s of ['', '## Now\n\n## Other\nHidden', '## Now\n'+'€'.repeat(734),
    text+'## Now\nA',text+'   ## nOw ##\nB',text+'##\tNow  \nC',text.replace('## Now',' ### Now')]) {
    assert.throws(()=>now(s),/Now/);
  }
});

test('reject sensitive data and unresolved text even outside the excerpt',()=>{
  for (const s of ['api_key = FAKE','contact@example.invalid','[local-only]','<!-- private -->',
    '<<<<<<< Incoming','\u202e','Bearer fictional','-----BEGIN EXAMPLE PRIVATE KEY-----']) {
    assert.throws(()=>now(text+s),/sensitive/);
  }
});

test('local and synced settings are distinct, and paused or interrupted setups stop',t=>{
  const dir=fixture(t);
  const put=(name,value='')=>fs.writeFileSync(path.join(dir,name),value);
  assert.equal(binding(dir),null);
  put('sync.cjs','throw Error("never run")');
  assert.throws(()=>binding(dir),/Incomplete/);
  put('sync.json',JSON.stringify({...settings,head:'truncated'}));
  assert.throws(()=>binding(dir),/Incomplete/);
  put('sync.json',JSON.stringify(settings));
  assert.deepEqual(binding(dir),pin);
  for(const name of ['publish.json','sync.lock','receive.json','sync.paused']) {
    put(name);
    assert.throws(()=>binding(dir));
    fs.unlinkSync(path.join(dir,name));
  }
  fs.linkSync(path.join(dir,'sync.json'),path.join(dir,'duplicate'));
  assert.throws(()=>binding(dir),/linked/);
});

function response(body=text) {
  const size=Buffer.byteLength(body);
  const oid=createHash('sha1').update('blob '+size+'\0'+body).digest('hex');
  const object={oid,text:body,byteSize:size,isBinary:false,isTruncated:false};
  const file={mode:0o100644,object};
  const ref={id:pin.ref,name:pin.branch,target:{oid:revision,file}};
  const repo={id:pin.id,nameWithOwner:pin.repo,isPrivate:true,visibility:'PRIVATE',isFork:false,isArchived:false,defaultBranchRef:ref};
  return {data:{viewer:{login:'demo'},repository:repo}};
}
function stub(t,fn) {
  const original=child.spawnSync;
  child.spawnSync=fn;
  t.after(()=>{child.spawnSync=original;});
}

test('one pinned read for STATE.md only, no draft body or inherited credentials',t=>{
  let calls=0;
  stub(t,(command,args,options)=>{
    calls++;
    assert.ok(path.isAbsolute(command));
    assert.match(command,/[/\\]gh(?:\.exe)?$/);
    assert.deepEqual(args.slice(0,4),['api','--hostname','github.com','graphql']);
    assert.ok(args.includes('X-Github-Next-Global-ID: 1'));
    assert.equal(options.cwd,path.resolve(__dirname,'../personal'));
    assert.equal(options.env.GH_TOKEN,undefined);
    assert.equal(options.env.GITHUB_TOKEN,undefined);
    const {query,variables}=JSON.parse(options.input);
    assert.deepEqual(variables,{owner:'demo',name:'gallery'});
    assert.match(query,/^query.*file\(path:"STATE\.md"\)/);
    assert.doesNotMatch(query,/mutation|tree|draft/);
    return {status:0,stdout:JSON.stringify(response())};
  });
  for(const local of [text,null,'private draft',text.replaceAll('\n','\r\n')]) {
    assert.deepEqual(published(pin,local),{now:answer,revision,matches:local===text});
  }
  assert.throws(()=>published({...pin,repo:'invalid/path/extra'},text));
  assert.equal(calls,4);
});

test('wrong account, visibility, identity, branch or blob fails closed',t=>{
  let data;
  stub(t,()=>({status:0,stdout:JSON.stringify(data)}));
  for (const change of [
    d=>{d.errors=[{}];}, d=>{d.data.viewer.login='other';},
    ...[{id:'replacement'},{nameWithOwner:'demo/renamed'},{isPrivate:false},{visibility:'PUBLIC'},
      {isFork:true},{isArchived:true},{defaultBranchRef:null}].map(x=>(d,r)=>Object.assign(r,x)),
    ...[{id:'other'},{name:'other'},{target:null}].map(x=>(d,r,ref)=>Object.assign(ref,x)),
    (d,r,ref)=>{ref.target.oid='broken';},(d,r,ref)=>{ref.target.file.mode=0o120000;},
    ...[{isBinary:true},{isTruncated:true},{byteSize:text.length},{oid:'0'.repeat(40)},
      {text:null}].map(x=>(d,r,ref)=>Object.assign(ref.target.file.object,x))
  ]) {
    data=response();
    const repo=data.data.repository;
    change(data,repo,repo.defaultBranchRef);
    assert.throws(()=>published(pin,text),/Cannot verify/);
  }
  data=response(text+'[local-only]');
  assert.throws(()=>published(pin,text),/sensitive/);
});

test('gh errors and malformed responses never expose diagnostics',t=>{
  let status=1;
  stub(t,()=>({status,stdout:'private output',stderr:'private error'}));
  for(status of [1,0,null]) {
    assert.throws(()=>published(pin,text),err=>!err.message.includes('private'));
  }
});
