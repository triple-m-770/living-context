// Preload only in isolated test processes. No network, credentials or real gh.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const routeFile = process.env.FAKE_REMOTE;
const nativeSpawn = require('node:child_process').spawnSync;

require('node:child_process').spawnSync = (bin,args,options) => {
  if (bin === process.execPath) return nativeSpawn(bin,args,options);
  assert.equal(bin,'gh');
  if(args[0] === '--version') return {status:0,stdout:'gh version test'};
  assert.deepEqual(args.slice(0,3),['api','--hostname','github.com']);
  const route = args[3];
  const body = options.input && JSON.parse(options.input);
  if (body) assert.deepEqual(args.slice(4,8),['--method','POST','--input','-']);
  const r = JSON.parse(fs.readFileSync(routeFile));
  const save = () => fs.writeFileSync(routeFile,JSON.stringify(r));
  const ok = data => ({status:0,stdout:JSON.stringify(data)});
  const fail = {status:1,stderr:'DO NOT LOG AUTH DATA '+(r.hint || '')};
  if (r.offline) return fail;
  if (route === 'user') return args.includes('--jq')?{status:0,stdout:'demo'}:ok({login:'demo'});
  if (route === 'user/repos') {
    assert.deepEqual(body,{name:'workshop',private:true,auto_init:true});
    if (r.id) return fail;
    Object.assign(r,{id:'repo1',ref:'branch1',files:{'README.md':'# workshop\n'},head:'a'.repeat(40),count:0});
    save();
    return ok({private:true,node_id:r.id});
  }
  if (route.startsWith('repos/demo/workshop/compare/')) return ok({status:r.history || 'ahead'});
  assert.equal(route,'graphql');
  if (body.query.startsWith('query')) {
    if (!r.id) return fail;
    assert.deepEqual(body.variables,{owner:'demo',name:'workshop'});
    const entries = Object.entries(r.files).map(([name,text])=>({
      name,mode:r.mode || 33188,object:{text,byteSize:Buffer.byteLength(text),isBinary:false,isTruncated:false}
    }));
    return ok({data:{viewer:{login:r.user || 'demo'},repository:{
      id:r.id,nameWithOwner:'demo/workshop',visibility:r.visibility || 'PRIVATE',isPrivate:true,
      isFork:false,isArchived:false,defaultBranchRef:{id:r.ref,name:'main',target:{oid:r.head,tree:{entries}}}
    }}});
  }
  assert.match(body.query,/mutation.*createCommitOnBranch/);
  const {branch,expectedHeadOid,fileChanges} = body.variables.input;
  assert.deepEqual(branch,{id:r.ref});
  if (r.race) { r.head = 'e'.repeat(40); save(); }
  if (expectedHeadOid !== r.head) return fail;
  r.sent = fileChanges.additions.map(a=>a.path);
  for (const f of fileChanges.additions) r.files[f.path] = Buffer.from(f.contents,'base64').toString();
  r.head = String(++r.count).padStart(40,'0');
  save();
  return ok({data:{createCommitOnBranch:{commit:{oid:r.head}}}});
};
