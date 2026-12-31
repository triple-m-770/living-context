const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'private notes '));
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
  const remote = path.join(root,'remote.json');
  fs.writeFileSync(remote,'{}');
  const get = () => JSON.parse(fs.readFileSync(remote));
  const set = x => fs.writeFileSync(remote,JSON.stringify({...get(),...x}));
  const device = name => {
    const cwd = path.join(root,name);
    fs.mkdirSync(cwd);
    const note = key => path.join(cwd,'.living-context',key);
    let input='';
    const guided = (code,answers) => {
      input=answers.join('\n')+'\n';
      return install(code,'--setup');
    };
    const run = (code,...args) => {
      const result = spawnSync(process.execPath,['--require',path.join(__dirname,'fake-gh.cjs'),...args],{
        encoding:'utf8',input,cwd,env:{...process.env,FAKE_REMOTE:remote}
      });
      const output = result.stdout+result.stderr;
      assert.equal(result.status,code,output);
      assert.doesNotMatch(output,/DO NOT LOG AUTH DATA/);
      return output;
    };
    const install = (code,...args) => run(code,path.join(__dirname,'../install.cjs'),...args);
    const sync = (code,...args) => run(code,note('sync.cjs'),...args);
    const review = () => sync(0,'check').match(/Review ID: ([0-9a-f]{64})/)[1];
    return {cwd,note,install,sync,review,guided,run,create:()=>install(0,'--create-private','workshop'),
      join:()=>install(0,'--join','demo/workshop'),read:()=>fs.readFileSync(note('STATE.md'),'utf8'),
      edit:text=>fs.appendFileSync(note('STATE.md'),text+'\n')};
  };
  return {a:device('first device'),b:device('other device'),get,set};
}

test('dry run, bad arguments and local installs do not create a remote',t=>{
  const {a,get} = setup(t);
  a.install(0,'--dry-run','--create-private','workshop');
  a.install(0,'--dry-run','--join','demo/workshop');
  a.install(1,'--create-private');
  a.install(1,'--join','../notes');
  a.install(1,'--join','demo/workshop','--create-private','workshop');
  assert.deepEqual(fs.readdirSync(a.cwd),[]);
  a.install(0);
  assert.deepEqual(get(),{});
  assert.equal(fs.existsSync(a.note('sync.json')),false);
});

test('existing setup to second device and back, selective commits and no-op reads',t=>{
  const {a,b,get} = setup(t);
  a.install(0);
  a.edit('Review June 16. Launch June 18. Montréal 🎨');
  fs.writeFileSync(a.note('extra.md'),'private');
  fs.writeFileSync(path.join(a.cwd,'.env'),'private');
  a.create();
  assert.deepEqual(Object.keys(get().files).sort(),['AGENT-DEVELOPMENT.md','ARCHITECTURE.md','BUSINESS.md','README.md','STATE.md','TECHNICAL.md']);
  assert.match(fs.readFileSync(path.join(a.cwd,'AGENTS.md'),'utf8'),/sync.cjs refresh/);
  b.join();
  assert.equal(a.read(),b.read());
  b.edit('Confirmed launch June 20');
  b.sync(0,'share',b.review(),'consistent');
  assert.deepEqual(get().sent,['STATE.md']);
  assert.match(a.sync(0,'check'),/Remote edits/);
  assert.doesNotMatch(a.read(),/June 20/);
  a.sync(0,'refresh');
  assert.equal(a.read(),b.read());
  a.edit('Next step');
  a.sync(0,'share',a.review(),'consistent');
  b.sync(0,'refresh');
  assert.equal(a.read(),b.read());
  assert.match(b.sync(0,'refresh'),/Up to date/);
  assert.equal(get().count,3);
  const backup = fs.readdirSync(a.note('.')).find(n=>n.startsWith('before-sync-'));
  assert.doesNotMatch(JSON.parse(fs.readFileSync(a.note(backup)))['STATE.md'],/June 20/);
});

test('a second checkout can restore ignored notes without duplicating tracked rules',t=>{
  const {a,b}=setup(t);
  a.install(0); a.edit('Reference'); a.create();
  const rules = fs.readFileSync(path.join(a.cwd,'AGENTS.md'));
  fs.writeFileSync(path.join(b.cwd,'AGENTS.md'),rules);
  b.join();
  assert.equal(a.read(),b.read());
  assert.deepEqual(fs.readFileSync(path.join(b.cwd,'AGENTS.md')),rules);
  b.install(1,'--join','demo/workshop');
});

test('joining never overwrites different existing notes',t=>{
  const {a,b,get}=setup(t);
  a.create();
  b.install(0); b.edit('Unshared');
  const before=fs.readFileSync(path.join(b.cwd,'AGENTS.md'));
  assert.match(b.install(1,'--join','demo/workshop'),/differ/);
  assert.deepEqual(fs.readFileSync(path.join(b.cwd,'AGENTS.md')),before);
  assert.match(b.read(),/Unshared/);
  assert.doesNotMatch(get().files['STATE.md'],/Unshared/);
  assert.equal(fs.existsSync(b.note('sync.json')),false);
});

test('simultaneous edits stop both directions, identical resolution recovers',t=>{
  const {a,b,get}=setup(t);
  a.create(); b.join();
  a.edit('A'); b.edit('B');
  const stale=b.review();
  a.sync(0,'share',a.review(),'consistent');
  assert.match(b.sync(1,'refresh'),/Conflict/);
  assert.match(b.sync(1,'share',stale,'consistent'),/Conflict/);
  assert.match(b.read(),/B\n$/);
  assert.equal(get().files['STATE.md'],a.read());
  fs.writeFileSync(b.note('STATE.md'),a.read());
  b.sync(0,'refresh'); b.edit('B');
  b.sync(0,'share',b.review(),'consistent');
  assert.match(get().files['STATE.md'],/A\nB\n$/);
});

test('stale review and a race at commit cannot overwrite notes',t=>{
  const {a,get,set}=setup(t);
  a.create(); a.edit('A');
  const id=a.review(); a.edit('B');
  assert.match(a.sync(1,'share',id,'consistent'),/stale/);
  set({race:true});
  a.sync(1,'share',a.review(),'consistent');
  assert.equal(get().count,1);
  assert.match(a.read(),/A\nB\n$/);
});

test('disjoint edits receive only the remote files and require a fresh review',t=>{
  const {a,b,get}=setup(t);
  a.create(); b.join();
  const detail=b.note('BUSINESS.md');
  fs.appendFileSync(detail,'Offer good through June 12.\n');
  const draft=fs.readFileSync(detail,'utf8'), old=b.review();
  a.edit('Launch moved to June 18.');
  a.sync(0,'share',a.review(),'consistent');
  const check=b.sync(0,'check');
  assert.match(check,/Remote edits: STATE.md/);
  assert.match(check,/Local edits: BUSINESS.md/);
  assert.doesNotMatch(check,/Review ID/);
  assert.doesNotMatch(b.read(),/June 18/);
  assert.match(b.sync(1,'share',old,'consistent'),/Refresh first/);
  assert.match(b.sync(0,'refresh'),/Local edits retained/);
  assert.equal(a.read(),b.read());
  assert.equal(fs.readFileSync(detail,'utf8'),draft);
  assert.match(b.sync(1,'share',old,'consistent'),/stale/);
  assert.equal(get().count,2);
  fs.appendFileSync(detail,'Owner extended offer to June 20.\n');
  b.sync(0,'share',b.review(),'consistent');
  assert.deepEqual(get().sent,['BUSINESS.md']);
  a.sync(0,'refresh');
  assert.match(fs.readFileSync(a.note('BUSINESS.md'),'utf8'),/June 20/);
});

test('an interrupted multi-file receive resumes and preserves the local draft',t=>{
  const {a,b,get,set}=setup(t);
  a.create(); b.join();
  a.edit('Updated summary');
  fs.appendFileSync(a.note('BUSINESS.md'),'Updated records\n');
  a.sync(0,'share',a.review(),'consistent');
  fs.appendFileSync(b.note('TECHNICAL.md'),'Local draft\n');
  set({fault:'receive'});
  b.sync(83,'refresh');
  set({fault:null});
  assert.ok(fs.existsSync(b.note('receive.json')));
  const before=fs.readFileSync(b.note('sync.json'));
  assert.match(b.sync(1,'check'),/interrupted|Incomplete/);
  assert.deepEqual(fs.readFileSync(b.note('sync.json')),before);
  assert.match(b.sync(0,'refresh'),/Resuming interrupted refresh/);
  assert.ok(!fs.existsSync(b.note('receive.json')));
  assert.equal(a.read(),b.read());
  assert.equal(fs.readFileSync(b.note('BUSINESS.md'),'utf8'),get().files['BUSINESS.md']);
  assert.match(fs.readFileSync(b.note('TECHNICAL.md'),'utf8'),/Local draft/);
  b.sync(0,'share',b.review(),'consistent');
  assert.deepEqual(get().sent,['TECHNICAL.md']);
});

test('a lost publication acknowledgement and a later remote change recover without a duplicate commit',t=>{
  const {a,b,get,set}=setup(t);
  a.create(); b.join(); a.edit('First change');
  set({fault:'publication'});
  a.sync(84,'share',a.review(),'consistent');
  set({fault:null});
  assert.equal(get().count,2);
  assert.ok(fs.existsSync(a.note('publish.json')));
  b.sync(0,'refresh');
  b.edit('Later change');
  b.sync(0,'share',b.review(),'consistent');
  a.sync(0,'refresh');
  assert.match(a.read(),/First change\nLater change/);
  assert.ok(!fs.existsSync(a.note('publish.json')));
  assert.match(a.sync(0,'check'),/Up to date/);
  assert.equal(get().count,3);
});

test('an undo after interrupted publication remains a pending local edit',t=>{
  const {a,get,set}=setup(t);
  a.create();
  const original=a.read();
  a.edit('Published but then undone');
  set({fault:'publication'});
  a.sync(84,'share',a.review(),'consistent');
  set({fault:null});
  fs.writeFileSync(a.note('STATE.md'),original);
  assert.match(a.sync(0,'refresh'),/Local edits retained/);
  assert.equal(a.read(),original);
  assert.match(a.sync(0,'check'),/Review ID/);
  assert.match(get().files['STATE.md'],/then undone/);
});

test('no hard-link support stops before displacing any note',t=>{
  const {a,b,set}=setup(t);
  a.create(); b.join();
  const before=b.read();
  a.edit('New version');
  a.sync(0,'share',a.review(),'consistent');
  set({fault:'no-hard-links'});
  assert.match(b.sync(1,'refresh'),/hard-link support/);
  assert.equal(b.read(),before);
  assert.ok(!fs.existsSync(b.note('receive.json')));
  set({fault:null});
  b.sync(0,'refresh');
  assert.equal(b.read(),a.read());
});

test('a late edit to a displaced original is detected and kept',t=>{
  const {a,b}=setup(t);
  a.create(); b.join();
  a.edit('Updated summary'); a.sync(0,'share',a.review(),'consistent');
  b.sync(0,'refresh');
  const old=fs.readdirSync(b.note('.')).find(n=>n.startsWith('.kept-')&&n.includes('STATE.md'));
  fs.appendFileSync(b.note(old),'Late edit\n');
  assert.match(b.sync(1,'check'),/displaced note changed/);
  assert.match(fs.readFileSync(b.note(old),'utf8'),/Late edit/);
  assert.equal(b.read(),a.read());
});

test('review callback can veto a share before any publication receipt',t=>{
  const {a,get}=setup(t);
  a.create(); a.edit('New draft');
  const result=a.run(1,'--eval',`
    const assert=require('node:assert/strict');
    require('./.living-context/sync.cjs').sync('.living-context',['share',process.argv[1]],undefined,snapshot=>{
      assert.deepEqual(snapshot.outgoing,['STATE.md']);
      assert.match(snapshot.local['STATE.md'],/New draft/);
      assert.doesNotMatch(snapshot.notes['STATE.md'],/New draft/);
      throw Error('Held for review');
    });
  `,a.review());
  assert.match(result,/Error: Held for review/);
  assert.ok(!fs.existsSync(a.note('publish.json')));
  assert.equal(get().count,1);
});

test('CLI requires a declaration and keeps conflicts visible until a sourced resolution',t=>{
  const {a,b,get}=setup(t);
  a.install(0,'--topics','Orders,Materials','--create-private','workshop');
  b.join();
  const state=a.read(),hold='- Hold T1-003 — Which date applies?';
  const record='\n## T1-003 · 2026-05-14 · Open conflict\nEvidence: Order sheet says June 12. Venue says June 18.\n';
  fs.appendFileSync(a.note('ORDERS.md'),record);
  assert.match(a.sync(1,'check'),/Each Open conflict/);
  fs.writeFileSync(a.note('STATE.md'),state.replace('## Now\n','## Now\n'+hold+'\n'));
  const check=a.sync(0,'check');
  assert.match(check,/Hold T1-003/);
  assert.match(check,/share REVIEW_ID holds-recorded/);
  const id=a.review();
  assert.match(a.sync(1,'share',id),/Review Now/);
  assert.match(a.sync(1,'share',id,'consistent'),/Expected holds-recorded/);
  assert.equal(get().count,1);
  a.sync(0,'share',id,'holds-recorded');
  assert.match(b.sync(0,'refresh'),/Hold T1-003/);
  assert.match(b.sync(0,'check'),/Hold T1-003/);
  fs.appendFileSync(b.note('MATERIALS.md'),'Use blue ink.\n');
  b.sync(0,'share',b.review(),'holds-recorded');
  assert.deepEqual(get().sent,['MATERIALS.md']);
  const detail=b.note('ORDERS.md'), original=fs.readFileSync(detail,'utf8');
  fs.writeFileSync(b.note('STATE.md'),state);
  fs.writeFileSync(detail,original.replace(record,''));
  assert.match(b.sync(1,'check'),/Keep T1-003/);
  const resolved=original.replace('Open conflict','Resolved conflict');
  fs.writeFileSync(detail,resolved);
  assert.match(b.sync(1,'check'),/Resolution:/);
  const final=resolved+'Resolution: On May 15 the owner chose June 18 to match the booking.\n';
  fs.writeFileSync(detail,final.replace('Order sheet','Draft'));
  assert.match(b.sync(1,'check'),/Keep T1-003/);
  fs.writeFileSync(detail,final);
  assert.match(b.sync(0,'check'),/share REVIEW_ID consistent/);
  b.sync(0,'share',b.review(),'consistent');
  assert.doesNotMatch(a.sync(0,'refresh'),/Hold T1-003/);
  assert.equal(fs.readFileSync(a.note('ORDERS.md'),'utf8'),final);
});

test('malformed hold pairs stop locally before commit',t=>{
  const {a,get}=setup(t);
  a.create();
  const state=a.read(),hold='- Hold B-003 — Check the date.\n';
  const heading='\n## B-003 · Open conflict\n';
  const record=heading+'Evidence: Different dates on two invoices.\n';
  fs.writeFileSync(a.note('STATE.md'),state+hold);
  fs.appendFileSync(a.note('BUSINESS.md'),record);
  assert.match(a.sync(1,'check'),/under ## Now/);
  fs.writeFileSync(a.note('STATE.md'),state.replace('## Now\n','## Now\n'+hold));
  fs.appendFileSync(a.note('TECHNICAL.md'),record);
  assert.match(a.sync(1,'check'),/Duplicate conflict/);
  fs.writeFileSync(a.note('TECHNICAL.md'),'No duplicates.');
  fs.writeFileSync(a.note('BUSINESS.md'),heading);
  assert.match(a.sync(1,'check'),/Evidence:/);
  assert.equal(get().count,1);
});

test('unsafe repository changes, offline state and rewrites stop before sharing',t=>{
  const {a,get,set}=setup(t);
  a.create(); a.edit('private draft');
  const id=a.review();
  const base=get();
  for(const invalid of [{offline:true},{visibility:'PUBLIC'},{user:'different'},{id:'replacement'},
    {ref:'other'},{mode:40960},{files:{...base.files,'extra.txt':'unexpected'}},
    {head:'f'.repeat(40),history:'behind'}]){
    set({...invalid});
    a.sync(1,'share',id,'consistent');
    assert.equal(get().count,1);
    set({...base,visibility:null,user:null,mode:null,history:null,offline:false});
  }
  assert.match(a.read(),/private draft/);
});

test('obvious secrets, hard links and changed ignore policy block upload',t=>{
  const {a,get}=setup(t);
  a.install(0); a.edit('api_key = example');
  assert.match(a.install(1,'--create-private','workshop'),/secret/);
  fs.writeFileSync(a.note('STATE.md'),'Safe');
  fs.linkSync(a.note('STATE.md'),path.join(a.cwd,'other'));
  a.install(1,'--create-private','workshop');
  fs.unlinkSync(path.join(a.cwd,'other'));
  fs.writeFileSync(a.note('.gitignore'),'');
  a.install(1,'--create-private','workshop');
  assert.deepEqual(get(),{});
});

test('pause, resume and overlapping processes',t=>{
  const {a,get}=setup(t);
  a.create();
  a.sync(0,'pause'); a.edit('local only');
  a.sync(1,'refresh'); a.sync(1,'check');
  a.sync(0,'resume');
  const token = a.review();
  fs.writeFileSync(a.note('sync.lock'),'other process');
  a.sync(1,'share',token,'consistent');
  assert.equal(get().count,1);
});

test('guided artist setup, automatic topic discovery and two-way updates',t=>{
  const {a,b,get}=setup(t);
  assert.match(a.guided(0,['2','Commissions, Art supplies, Exhibitions','workshop','yes']),/COMMISSIONS.md/);
  const list=['ART-SUPPLIES.md','COMMISSIONS.md','EXHIBITIONS.md','README.md','STATE.md'];
  assert.deepEqual(Object.keys(get().files).sort(),list);
  assert.match(a.read(),/\[Art supplies\]\(ART-SUPPLIES.md\)/);
  assert.doesNotMatch(a.read(),/BUSINESS.md/);
  b.guided(0,['3','demo/workshop','yes']);
  assert.equal(a.read(),b.read());
  fs.appendFileSync(b.note('COMMISSIONS.md'),'T1-001 Confirmed on linen.\n');
  b.sync(0,'share',b.review(),'consistent');
  a.sync(0,'refresh');
  assert.match(fs.readFileSync(a.note('COMMISSIONS.md'),'utf8'),/linen/);
  assert.deepEqual(get().sent,['COMMISSIONS.md']);
  a.edit('See T1-001');
  a.sync(0,'share',a.review(),'consistent');
  b.sync(0,'refresh');
  assert.equal(a.read(),b.read());
});

test('cancel setup or decline sharing without leaving any changes',t=>{
  const {a,get}=setup(t);
  a.guided(0,['2','Rooms,Approvals','workshop','no']);
  assert.deepEqual(fs.readdirSync(a.cwd),[]);
  assert.deepEqual(get(),{});
});

test('local custom notes can connect later without uploading unrelated files',t=>{
  const {a,b,get}=setup(t);
  a.install(0,'--topics','Drawings,Approvals,施工');
  fs.writeFileSync(a.note('private.md'),'local');
  a.edit('Awaiting stamp');
  a.install(0);
  a.install(1,'--topics','Drawings,Materials');
  a.create();
  assert.deepEqual(Object.keys(get().files).sort(),['APPROVALS.md','DRAWINGS.md','README.md','STATE.md','TOPIC-3.md']);
  b.join();
  assert.equal(a.read(),b.read());
  assert.match(b.read(),/施工/);
  assert.equal(fs.existsSync(b.note('private.md')),false);
});

test('unsafe or duplicate topic names fail before install',t=>{
  const {a}=setup(t);
  for(const arg of ['../out','State','A,A','A, a','a b,a-b','CON','a,,b','AGENTS','README','a,b,c,d,e,f,g,h,i'])
    a.install(1,'--topics',arg);
  assert.deepEqual(fs.readdirSync(a.cwd),[]);
});

test('untrusted topic changes cannot expand an approved share',t=>{
  const {a,get,set}=setup(t);
  a.install(0,'--topics','Drawings,Paint','--create-private','workshop');
  const files=get().files;
  fs.writeFileSync(a.note('PRIVATE.md'),'private');
  set({files:{...files,'README.md':files['README.md']+'- Private\n','PRIVATE.md':'unexpected'}});
  assert.match(a.sync(1,'refresh'),/topics changed/);
  assert.equal(fs.readFileSync(a.note('PRIVATE.md'),'utf8'),'private');
  fs.writeFileSync(a.note('topics.json'),'["Drawings","Paint","Private"]');
  assert.match(a.sync(1,'check'),/topics changed/);
  assert.equal(get().count,1);
});

test('sign-in and permissions errors leave a clean folder and never print gh errors',t=>{
  const {a,get,set}=setup(t);
  for(const [hint,expected] of [['gh auth login',/Sign in with gh auth login/],['HTTP 403',/denied access/],
    ['no such host',/Cannot reach/],['HTTP 401',/Sign in with gh auth login/]]){
    set({offline:true,hint});
    assert.match(a.install(1,'--create-private','workshop'),expected);
    assert.match(a.install(1,'--join','demo/workshop'),expected);
    assert.deepEqual(fs.readdirSync(a.cwd),[]);
    assert.equal(get().id,undefined);
  }
});

test('joining a missing repository leaves no partial setup',t=>{
  const {a}=setup(t);
  a.install(1,'--join','demo/workshop');
  assert.deepEqual(fs.readdirSync(a.cwd),[]);
});
