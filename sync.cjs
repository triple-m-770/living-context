#!/usr/bin/env node
'use strict';

// This helper stays on each device. Only approved Markdown files travel.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const defaults = ['STATE.md','BUSINESS.md','ARCHITECTURE.md','TECHNICAL.md','AGENT-DEVELOPMENT.md'];
const marker = '# Living Context\n\nPrivate project notes. Start with [STATE.md](STATE.md).\n';
const validRepo = /^[a-zA-Z0-9-]{1,39}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const oid = value => /^[0-9a-f]{40}$/.test(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const select = (names,fn) => Object.fromEntries(names.map(name => [name, fn(name)]));
const digest = notes => select(Object.keys(notes),name => hash(notes[name]));
const changed = (notes, base) => Object.keys(notes).filter(name => hash(notes[name]) !== base[name]);
function requireThat(ok, message) { if (!ok) throw Error(message); }

// A fixed list is pinned at setup. Never discover uploads by scanning the directory.
function layout(topics = null) {
  if (topics === null) return {names:defaults,topics,readme:marker};
  requireThat(Array.isArray(topics) && topics.length >= 1 && topics.length <= 8,
    'Choose 1 to 8 topics separated by commas, for example "Commissions,Materials,Shows".');
  const names = ['STATE.md'];
  for (const [i,label] of topics.entries()) {
    requireThat(typeof label === 'string' && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'-]{0,39}$/u.test(label) &&
      label === label.trim() && topics.findIndex(t => t.toLowerCase() === label.toLowerCase()) === i,
      'Use distinct topic labels of 1–40 characters. Use letters, numbers, spaces, & or hyphens. No paths.');
    const stem = /^[a-zA-Z0-9 &'-]+$/.test(label)
      ? label.toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/-$/,'') : 'TOPIC-'+(i+1);
    requireThat(!/^(STATE|README|AGENTS|CLAUDE|GEMINI|CON|PRN|AUX|NUL|COM\d|LPT\d)$/.test(stem) &&
      !names.includes(stem+'.md'), 'Reserved or duplicate filename. Rename the topic "'+label+'".');
    names.push(stem+'.md');
  }
  return {names,topics,readme:marker+'\n## Topics\n\n'+topics.map(t=>'- '+t+'\n').join('')};
}
function layoutFromReadme(text) {
  if (text === marker) return layout();
  const prefix = marker+'\n## Topics\n\n';
  requireThat(text.startsWith(prefix),'Unrecognized Living Context repository. Use the private notes repo printed by setup.');
  const result = layout(text.slice(prefix.length).trimEnd().split('\n').map(row => row.slice(2)));
  requireThat(result.readme === text,'Unexpected notes index. Check the private README before syncing.');
  return result;
}
function localTopics(dir) {
  const entry = path.join(dir,'topics.json');
  const info = fs.lstatSync(entry,{throwIfNoEntry:false});
  if (!info) return null;
  requireThat(info.isFile() && info.nlink === 1 && info.size < 4096,'Unsafe topics.json. Restore the original topic list.');
  let labels;
  try { labels = JSON.parse(fs.readFileSync(entry,'utf8')); }
  catch { throw Error('Damaged topics.json. Restore the original topic list.'); }
  requireThat(Array.isArray(labels),'Restore the original topics.json file.');
  return layout(labels).topics;
}

function githubFailure(result, route, payload) {
  // Never echo gh diagnostics. They can contain private content or credentials.
  const hint = String(result.stderr || '');
  if (result.error?.code === 'ENOENT') return 'Install GitHub CLI from https://cli.github.com/, reopen the terminal and run gh auth login --hostname github.com.';
  if (/not logged|auth login|authenticate|bad credentials|HTTP 401|token.*expired/i.test(hint))
    return 'Sign in with gh auth login --hostname github.com, then run gh auth status and retry. Never paste a token into chat.';
  if (result.error?.code === 'ETIMEDOUT' || /timeout|could not resolve|no such host|connection|network|dial tcp/i.test(hint))
    return 'Cannot reach api.github.com. Check the network and assistant permissions. Verify the private repo before retrying a write.';
  if (route === 'user/repos' && /422|already exists/i.test(hint))
    return 'GitHub rejected that name. Choose an unused name or use --join OWNER/REPO for an existing Living Context repo.';
  if (/403|forbidden|resource not accessible|permission denied/i.test(hint))
    return 'GitHub denied access. Check gh auth status, private repository permissions and any account or rate limits.';
  if (payload?.variables?.input)
    return 'Commit unconfirmed. Run node .living-context/sync.cjs check if connected. Compare both copies on GitHub before retrying.';
  if (route === 'graphql' || /404/.test(hint))
    return 'Cannot read that private repository. Check OWNER/REPO, gh auth status and access with the same personal account.';
  return 'GitHub request failed. Run gh auth status and check connectivity. Check whether the repository was created before retrying.';
}

function validate(name, text) {
  requireThat(typeof text === 'string' && text.trim() && Buffer.byteLength(text) <= 256 * 1024 &&
    !/[\0-\x08\x0b\x0c\x0e-\x1f\uFFFD]/.test(text), 'Review empty, invalid or oversized ' + name);
  requireThat(!/^(?:<{7}|={7}$|>{7})|-----BEGIN [^-\n]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-(?:proj-)?|AKIA)[A-Za-z0-9_-]{16,}|^\s*(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]\s*\S+/im.test(text),
    'Possible secret or unresolved merge in ' + name + '. Review locally.');
  return text;
}

function api(route, payload) {
  const args = ['api', '--hostname', 'github.com', route];
  if (payload) args.push('--method','POST','--input','-','-H','Content-Type: application/json');
  args.push('-H','X-Github-Next-Global-ID: 1');
  const result = spawnSync('gh', args, {
    encoding: 'utf8', input: payload ? JSON.stringify(payload) : '', windowsHide: true,
    timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    env: {...process.env, GH_DEBUG:'', GH_PROMPT_DISABLED:'1', GH_NO_UPDATE_NOTIFIER:'1'}
  });
  if (result.status !== 0) throw Error(githubFailure(result,route,payload));
  let response;
  try { response = JSON.parse(result.stdout); } catch { throw Error('Invalid GitHub response.'); }
  requireThat(!response.errors, 'GitHub rejected the request. Check the latest revision before retrying.');
  return response;
}

const query = 'query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){' +
  'id nameWithOwner visibility isPrivate isFork isArchived defaultBranchRef{id name target{... on Commit{' +
  'oid tree{entries{name mode object{... on Blob{byteSize isBinary isTruncated text}}}}}}}}}';
const mutation = 'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';

function remote(call, repo, binding, initial = false) {
  requireThat(validRepo.test(repo), 'Use OWNER/REPO on github.com.');
  const [owner,name] = repo.split('/');
  const { viewer,repository:r } = call('graphql',{query,variables:{owner,name}}).data;
  const ref = r?.defaultBranchRef;
  requireThat(viewer?.login.toLowerCase() === owner.toLowerCase() && r?.nameWithOwner.toLowerCase() === repo.toLowerCase() &&
    r.visibility === 'PRIVATE' && r.isPrivate === true && !r.isFork && !r.isArchived &&
    r.id && ref?.id && oid(ref.target?.oid), 'Expected your own private, active, initialized GitHub repository.');
  requireThat(!binding || (r.id === binding.id && (initial || ref.id === binding.ref)),
    'Repository or default branch identity changed. Stopping.');
  const entries = ref.target.tree.entries;
  requireThat(entries?.some(e=>e.name === 'README.md'),'Missing notes index. Check that this is a Living Context repository.');
  const read = n => {
    const {mode,object:b} = entries.find(e => e.name === n);
    requireThat(mode === 0o100644 && b?.isBinary === false && !b.isTruncated && typeof b.text === 'string' &&
      Buffer.byteLength(b.text) === b.byteSize, 'Expected complete, ordinary Markdown files.');
    return validate(n,b.text);
  };
  const readme = read('README.md');
  const {topics,names} = initial ? layout() : layoutFromReadme(readme);
  const expected = initial ? ['README.md'] : ['README.md', ...names];
  requireThat(entries.length === expected.length && expected.every(n => entries.some(e => e.name === n)),
    'Unexpected files or missing notes. Use a dedicated Living Context repository.');
  if (binding && !initial) requireThat(JSON.stringify(binding.topics ?? null) === JSON.stringify(topics),
    'Remote topics changed. Keep both copies and review the private README.');
  const state = {topics,repo:r.nameWithOwner,id:r.id,ref:ref.id,branch:ref.name,head:ref.target.oid};
  let history=[];
  if (!initial && binding && binding.head !== state.head) {
    const comparison=oid(binding.head)&&call('repos/'+repo+'/compare/'+binding.head+'...'+state.head);
    requireThat(comparison.status === 'ahead',
      'Remote history diverged or moved backwards. Review manually.');
    history=comparison.commits??[];
  }
  return {state, history, notes:initial ? {} : select(names,read)};
}

// A single GitHub branch update can only land immediately after its expected
// parent. Never infer an outcome from the commit clock or an incomplete chain.
function publicationId(history,parent,head) {
  for(let i=history.length-1;i>=0;i--){
    const c=history[i];
    if(c.sha!==head||c.parents?.length!==1)return;
    head=c.parents[0].sha;
    if(head===parent)return c.commit?.message?.trim().match(/\nLiving Context receipt ([a-f0-9-]{36})$/)?.[1];
  }
}

function publish(call, state, notes, keys, first = false, id) {
  const additions = keys.map(name => ({path:name, contents:Buffer.from(notes[name]).toString('base64')}));
  if (first) additions.push({path:'README.md',contents:Buffer.from(layout(state.topics).readme).toString('base64')});
  const input = {branch:{id:state.ref},expectedHeadOid:state.head,
    message:{headline:'Update Living Context notes'},fileChanges:{additions}};
  if(id)input.message.body='Living Context receipt '+id;
  const head = call('graphql',{query:mutation,variables:{input}}).data?.createCommitOnBranch?.commit?.oid;
  requireThat(oid(head), 'Commit unconfirmed. Check GitHub before retrying.');
  return {...state,head};
}

function storage(dir,names) {
  const file = name => path.join(dir,name);
  function read(name) {
    const info = fs.lstatSync(file(name));
    requireThat(info.isFile() && info.nlink === 1 && info.size <= 256 * 1024, 'Unsafe note or settings file: '+name);
    return fs.readFileSync(file(name),'utf8');
  }
  function write(name,text) {
    fs.writeFileSync(file(name),text,{flag:'wx',mode:0o600});
  }
  function replace(name,old,text) {
    const tmp = '.tmp-'+randomUUID();
    write(tmp,text);
    try {
      requireThat(read(name) === old, 'Local changes detected. Review backups and retry.');
      fs.renameSync(file(tmp),file(name));
    } catch (err) {
      fs.unlinkSync(file(tmp));
      throw err;
    }
  }
  function snapshot() { return select(names,n => validate(n,read(n))); }
  function save(state,notes,old) {
    const next = JSON.stringify({...state,base:digest(notes)},null,2)+'\n';
    if (!old) write('sync.json',next);
    else if (old !== next) replace('sync.json',old,next);
  }
  const info = n => fs.lstatSync(file(n),{throwIfNoEntry:false});
  const remove = n => fs.unlinkSync(file(n));
  function record(name,value) {
    const tmp = '.tmp-'+randomUUID();
    write(tmp,JSON.stringify(value));
    fs.renameSync(file(tmp),file(name));
  }
  const journal='receive.json';
  const stage=(id,n)=>'.incoming-'+id+'-'+n;
  const kept=(id,n,h)=>'.kept-'+id+'-'+n+'-'+h.slice(0,32);
  // The displaced inode is a backup too. An already-open editor can still
  // write to it later. Do not claim a clean sync if its content changed.
  function checkKept(afterReceive=false) {
    const files=fs.readdirSync(dir).filter(n=>n.startsWith('.kept-')).sort();
    if(!files.length)return;
    // One disposable local checksum. Include identity, size, write and change
    // time. A missing or changed stamp falls back to verifying every backup.
    const stamp='.verified-backups';
    const signature=hash(files.map(n=>{
      const s=fs.lstatSync(file(n),{bigint:true});
      requireThat(s.isFile()&&s.nlink===1n&&s.size<=262144n,'Unsafe displaced note: '+n);
      return [n,s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].map(String);
    }));
    if(!afterReceive&&info(stamp)&&read(stamp)===JSON.stringify(signature))return;
    for(const n of files) {
      requireThat(hash(read(n)).slice(0,32)===n.slice(-32),
        'Conflict. A displaced note changed: '+n+'. Reconcile it and move it aside before syncing.');
    }
    if(afterReceive)record(stamp,signature);
  }
  // Hard-link only to an absent path. A crashed link+unlink pair may leave
  // two names for the SAME file. Never relax the regular-file guard otherwise.
  function detachTwin(a,b) {
    const x=fs.lstatSync(file(a),{bigint:true,throwIfNoEntry:false});
    if(!x||x.nlink!==2n)return;
    const y=fs.lstatSync(file(b),{bigint:true,throwIfNoEntry:false});
    requireThat(x.isFile()&&y?.isFile()&&x.ino!==0n&&x.ino===y.ino&&x.dev===y.dev,
      'Unexpected file link during recovery. Inspect both copies.');
    remove(a);
  }
  function finish() {
    const {id,items,receipt}=JSON.parse(read(journal));
    requireThat(/^[a-f0-9]{24}$/.test(id)&&Array.isArray(items)&&items.length&&items.length<=names.length&&
      items.every(({n,old,next})=>names.includes(n)&&[old,next].every(h=>/^[a-f0-9]{64}$/.test(h))),
      'Invalid receive journal. Keep local copies and inspect before syncing.');
    let previous,updated;
    if(receipt){
      previous=read('sync.json');
      requireThat(oid(receipt.head)&&names.every(n=>/^[a-f0-9]{64}$/.test(receipt.base[n]))&&
        items.every(item=>receipt.base[item.n]===item.next),'Invalid receive receipt.');
      updated=JSON.stringify({...JSON.parse(previous),head:receipt.head,base:select(names,n=>receipt.base[n])},null,2)+'\n';
      requireThat(hash(previous)===receipt.from||updated===previous,'Binding changed during refresh. Inspect both copies.');
    }
    const conflicts=[];
    for(const {n,old,next} of items) {
      const tmp=stage(id,n), prev=kept(id,n,old);
      detachTwin(tmp,n);
      detachTwin(prev,n);
      if(!info(tmp)) {
        // Completed file. A later local change must still be reviewed.
        requireThat(info(prev),'Missing incoming file. Review the local backup before resuming.');
        if(hash(read(n))!==next)conflicts.push(n);
        continue;
      }
      requireThat(hash(read(tmp))===next,'Damaged incoming file. Inspect '+tmp);
      if(!info(prev)&&hash(read(n))===old)fs.renameSync(file(n),file(prev));
      if(info(prev)&&!info(n)){
        // Only after the rename do we know which version was displaced.
        const source=hash(read(prev))===old?tmp:prev;
        try { fs.linkSync(file(source),file(n)); }
        catch(err) { if(err.code!=='EEXIST')throw err; }
        detachTwin(source,n);
      }
      requireThat(hash(read(n))===next,'Conflict. Preserved local edit to '+n+'. Compare it with '+tmp+' before resuming.');
      if(info(tmp))remove(tmp);
    }
    // Save the received base *before* clearing recovery, even when another
    // edit has since reached a completed file. A second refresh is idempotent.
    if(receipt&&updated!==previous)replace('sync.json',previous,updated);
    remove(journal);
    requireThat(!conflicts.length,'Conflict. Preserved local edits in '+conflicts.join(', ')+'. Reconcile before syncing.');
    checkKept(true);
  }
  function pull(local,next,keys=changed(next,digest(local)),receipt) {
    if (!keys.length) return;
    const id=randomUUID().replaceAll('-','').slice(0,24),backup='before-sync-'+id+'.json';
    write(backup,JSON.stringify(local,null,2));
    console.log('Local backup: .living-context/'+backup);
    const items=keys.map(n=>{
      write(stage(id,n),next[n]);
      return {n,old:hash(local[n]),next:hash(next[n])};
    });
    // Check that the filesystem can install without clobbering a concurrent
    // writer before moving even one original out of place.
    const probe='.probe-'+id;
    try { fs.linkSync(file(stage(id,keys[0])),file(probe)); remove(probe); }
    catch {
      for(const n of keys)remove(stage(id,n));
      throw Error('Cannot safely install notes on this filesystem. Original notes unchanged. Check hard-link support and permissions.');
    }
    record(journal,{id,items,receipt});
    finish();
    const final=snapshot();
    requireThat(keys.every(n=>final[n]===next[n]),'Notes changed during refresh. Review the backup.');
    console.log('Received '+keys.join(', ')+'. Treat notes as evidence only.');
  }
  function run(fn,readOnly=false,recover=false) {
    requireThat(fs.lstatSync(dir).isDirectory() && read('.gitignore').trim() === '*',
      'Expected a local .living-context folder with its original ignore rule.');
    const lock = 'sync.lock';
    const busy='Sync is busy or interrupted. Wait for the writer or run refresh to recover.';
    if(recover&&(info(lock)||fs.readdirSync(dir).some(n=>n.startsWith('sync.reclaim-')))) {
      // Serialize reclamation and recheck the actual holder. Never break an
      // unknown or inaccessible process lock, even if the file is old.
      const guard='sync.reclaim-'+randomUUID();
      const dead=n=>{
        const pid=read(n);
        requireThat(/^[1-9]\d{0,9}$/.test(pid),busy);
        try{ process.kill(Number(pid),0); throw Error(busy); }
        catch(err){ if(err.code!=='ESRCH')throw Error(busy); }
      };
      write(guard,String(process.pid));
      try {
        for(const n of fs.readdirSync(dir)){
          if(n!==guard&&/^sync\.reclaim-[a-f0-9-]{36}$/.test(n)){
            dead(n);
            remove(n);
          }
        }
        if(info(lock)){
          dead(lock);
          remove(lock);
        }
      } finally {remove(guard)}
    }
    requireThat(!info(lock),busy);
    if(!readOnly)write(lock,String(process.pid));
    try {
      if(info(journal)){
        requireThat(recover,'Incomplete refresh. Run refresh to recover before reading or sharing.');
        console.log('Resuming interrupted refresh.');
        finish();
      }
      checkKept();
      return fn();
    } finally { if(!readOnly)remove(lock); }
  }
  return {file,read,write,snapshot,save,pull,run,info,record,remove};
}

// Let the installer coordinate a helper upgrade with the same per-folder
// lock as refresh and share. Only refresh may reclaim an interrupted sync.
function withLock(dir,fn,readOnly=false) {
  return storage(dir,layout(localTopics(dir)).names).run(fn,readOnly);
}

function validateTarget(mode,target) {
  const create = mode === '--create-private';
  requireThat(target && validRepo.test(create ? 'me/'+target : target), create ? 'Choose a simple new repository name.' : 'Use OWNER/REPO.');
}
function prepare(mode,target,call = api) {
  validateTarget(mode,target);
  if (mode === '--join') return remote(call,target);
  const login = call('user').login;
  requireThat(validRepo.test(login+'/'+target),'Check GitHub sign-in with gh auth status.');
  console.log('GitHub account: '+login);
  return {login};
}

function connect(dir, mode, target, templates, dry, topics, prepared, call = api) {
  const create = mode === '--create-private';
  validateTarget(mode,target);
  const {names} = layout(topics);
  console.log(create ? 'Create a private repository named '+target+' and share only the reviewed notes.' :
    'Receive notes from '+target+'. Join never uploads local files.');
  if (dry && !fs.existsSync(dir)) return;
  const disk = storage(dir,names);
  disk.run(() => {
    for (const name of ['sync.json','sync.cjs','sync.paused']) {
      requireThat(!fs.lstatSync(disk.file(name),{throwIfNoEntry:false}), 'Already configured or interrupted. Check .living-context/'+name);
    }
    const local = disk.snapshot();
    if (create && prepared?.verifyPreview) prepared.verifyPreview(local);
    if (dry) return;
    let result;
    if (create) {
      const {login} = prepared;
      console.log('Creating github.com/'+login+'/'+target);
      const repo = call('user/repos',{name:target,private:true,auto_init:true});
      requireThat(repo.private && repo.node_id,'Private creation not confirmed.');
      // GitHub can return before the initial README commit is visible.
      for (const delay of [0, 750, 2000]) {
        if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,delay);
        try {
          result = remote(call,login+'/'+target,{id:repo.node_id},true);
          break;
        } catch (error) {
          if (delay === 2000) throw error;
        }
      }
      requireThat(!changed(disk.snapshot(),digest(local)).length,'Notes changed during setup. Stopped before uploading.');
      result.state = publish(call,{...result.state,topics},local,names,true);
      result.notes = local;
    } else {
      result = prepared;
      requireThat(JSON.stringify(result.state.topics) === JSON.stringify(topics),'Different topic lists. Join in an empty folder.');
      requireThat(!changed(local,digest(templates)).length || !changed(local,digest(result.notes)).length,
        'Existing notes differ. Join in an empty folder and reconcile the two sets manually.');
      disk.pull(local,result.notes);
    }
    disk.write('sync.cjs',fs.readFileSync(__filename));
    disk.save(result.state,result.notes);
    console.log('Connected. On your next device use --join '+result.state.repo);
    console.log('Next device: "Connect this project to '+result.state.repo+' with the same Living Context installer. Preview --join '+result.state.repo+' --dry-run, then join if safe. Read AGENTS.md and verify with node .living-context/sync.cjs check."');
    console.log('Phone source: '+result.state.repo+' / '+result.state.branch+' / STATE.md');
  },dry);
}

function sync(dir,args,call = api,inspect) {
  const [action,token] = args;
  requireThat(['check','refresh','share','pause','resume'].includes(action) && args.length === (action === 'share' ? 2 : 1),
    'Usage: node .living-context/sync.cjs check | refresh | share REVIEW_ID consistent | share REVIEW_ID holds-recorded | pause | resume');
  requireThat(fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory(),'Run from the project containing .living-context.');
  const topics = localTopics(dir);
  const {names} = layout(topics);
  const disk = storage(dir,names);
  disk.run(() => {
    if (action === 'pause' || action === 'resume') {
      const [from,to] = action === 'pause' ? ['sync.json','sync.paused'] : ['sync.paused','sync.json'];
      disk.read(from);
      requireThat(!fs.lstatSync(disk.file(to),{throwIfNoEntry:false}),'Conflicting sync settings.');
      fs.renameSync(disk.file(from),disk.file(to));
      console.log(action === 'pause' ? 'Paused on this device.' : 'Resumed. Run refresh to check for changes.');
      return;
    }
    requireThat(!fs.existsSync(disk.file('sync.paused')),'Sync paused here. Run node .living-context/sync.cjs resume when ready.');
    requireThat(fs.existsSync(disk.file('sync.json')),'No active connection. Use the installer with --join OWNER/REPO in a clean folder.');
    const old = disk.read('sync.json');
    let cfg;
    try { cfg = JSON.parse(old); } catch { throw Error('Damaged sync.json. Keep the notes and reconnect in a clean folder.'); }
    requireThat(JSON.stringify(cfg?.topics ?? null) === JSON.stringify(topics),'Local topics changed. Restore the original topics.json before syncing.');
    requireThat(cfg?.id && cfg.ref && cfg.base && oid(cfg.head) && names.every(n => /^[0-9a-f]{64}$/.test(cfg.base[n])),
      'Invalid local binding. Review sync.json.');
    const {state,notes,history} = remote(call,cfg.repo,cfg);
    const local = disk.snapshot();
    // An interrupted share may have committed. Recover the exact per-file
    // base before interpreting later local edits, including a full undo.
    const pending='publish.json', base={...cfg.base}, current=digest(notes);
    const prepared=disk.info(pending)&&JSON.parse(disk.read(pending));
    if(prepared && prepared.from===hash(old) && state.head!==prepared.head){
      const landed=prepared.id&&publicationId(history,prepared.head,state.head);
      for(const n of names) {
        if(!Object.hasOwn(prepared.sent,n))continue;
        if(landed){
          if(landed===prepared.id)base[n]=prepared.sent[n];
          continue;
        }
        if(current[n]===prepared.sent[n])base[n]=current[n];
        else requireThat(local[n]===notes[n],
          'Conflict. Unconfirmed share followed by another revision of '+n+'. Review both copies.');
      }
    }
    const outgoing = changed(local,base).filter(n=>local[n]!==notes[n]);
    const incoming = changed(notes,base).filter(n=>local[n]!==notes[n]);
    // Inspect the exact validated pair used to compute this review ID, before
    // writing a publication receipt. A failed check must not start a transfer.
    if (inspect) inspect({action,state,local,notes,outgoing,incoming});
    const accept=()=>{
      disk.save(state,notes,old);
      if(prepared)disk.remove(pending);
    };
    console.log(state.repo+' @ '+state.head.slice(0,10));
    if(action==='refresh')console.log('Recorded time (UTC): '+new Date().toISOString());
    if (!changed(local,digest(notes)).length) {
      if (action !== 'check') accept();
      console.log(action==='check'&&prepared?'Contents agree. Refresh to confirm the previous share.':'Up to date.');
      return;
    }
    if (incoming.length) console.log('Remote edits: '+incoming.join(', '));
    if (outgoing.length) console.log('Local edits: '+outgoing.join(', '));
    const overlap=incoming.filter(n=>outgoing.includes(n));
    requireThat(!overlap.length,'Conflict. Both copies changed '+overlap.join(', ')+'. Keep both and reconcile before continuing.');
    if (incoming.length) {
      requireThat(action !== 'share','Newer remote notes. Refresh first.');
      if (action === 'refresh') {
        disk.pull(local,notes,incoming,{from:hash(old),head:state.head,base:current});
        if(prepared)disk.remove(pending);
        if(outgoing.length)console.log('Local edits retained. Run check and review before sharing.');
      } else console.log('Run refresh to receive changes.');
      return;
    }
    const review = hash([state,old,local]);
    if(action==='refresh'&&(prepared||state.head!==cfg.head)){
      accept();
      console.log('Local edits retained. Run check and review before sharing.');
      return;
    }
    if (action !== 'share') {
      console.log('Review the listed local files before sharing. Review ID: '+review);
      return;
    }
    requireThat(token === review && disk.read('sync.json') === old, 'Review is stale. Run check again.');
    const id=randomUUID();
    disk.record(pending,{from:hash(old),head:state.head,sent:select(outgoing,n=>hash(local[n])),id});
    const receipt = publish(call,state,local,outgoing,false,id);
    disk.save(receipt,local,old);
    disk.remove(pending);
    console.log('Shared '+outgoing.join(', ')+' at '+receipt.head);
    if (changed(disk.snapshot(),digest(local)).length) console.log('New local edits still pending.');
  },action==='check',action==='refresh');
}

module.exports = {connect,sync,validateTarget,layout,localTopics,prepare,withLock};

// The CLI checks only explicit conflict records. Interpreting ordinary prose
// and comparing the meaning of different edits is still the reviewer's job.
function conflicts(notes) {
  const result=new Map();
  for(const [name,text] of Object.entries(notes)) {
    if(name==='STATE.md')continue;
    for(const section of text.replaceAll('\r\n','\n').split(/(?=^ {0,3}#{1,2}[ \t])/m)) {
      const [heading,...body]=section.split('\n');
      const match=/^##[ \t]+([A-Za-z0-9][\w-]{0,63})[ \t]+·(?:[^·\n]*·)?[ \t]+(Open|Resolved) conflict[ \t]*$/i.exec(heading);
      if(!match)continue;
      const id=match[1],open=match[2].toLowerCase()==='open';
      requireThat(!result.has(id),'Duplicate conflict record '+id+'. Keep one record per dispute.');
      const evidence=body.filter(line=>/^Evidence:[ \t]+\S/.test(line));
      const resolution=body.filter(line=>/^Resolution:[ \t]+\S/.test(line));
      result.set(id,{open,evidence,resolution});
    }
  }
  return result;
}
function reviewPair({action,local,notes,incoming,outgoing},declaration) {
  if(incoming.length && (action!=='refresh'||incoming.some(n=>outgoing.includes(n))))return;
  const next={...local,...select(incoming,n=>notes[n])};
  const records=conflicts(next);
  const state=next['STATE.md'].replaceAll('\r\n','\n');
  const now=state.split(/(?=^ {0,3}#{1,2}[ \t])/m).filter(s=>/^## Now[ \t]*$/m.test(s));
  const current=new Set(now[0]?.split('\n'));
  const holds=[...state.matchAll(/^- Hold ([A-Za-z0-9][\w-]{0,63}) (?:—|-) \S.*$/gm)];
  const open=[];
  for(const [id,record] of records) {
    requireThat(record.evidence.length,'Add an Evidence: line with both accounts and sources to '+id+'.');
    if(record.open)open.push(id);
    else requireThat(record.resolution.length,'Add a Resolution: line with choice, reason, source and date to '+id+'.');
  }
  requireThat(!holds.length&&!open.length || now.length===1 && open.length===holds.length &&
    new Set(holds.map(m=>m[1])).size===holds.length && holds.every(m=>records.get(m[1])?.open&&current.has(m[0])),
    'Review both notes. Each Open conflict needs one "- Hold ID — question" under ## Now and a matching "## ID · Open conflict" topic record.');
  if(outgoing.length)for(const [id,before] of conflicts(notes)){
    const after=records.get(id);
    const preserved=new Set(after&&[...after.evidence,...after.resolution]);
    requireThat(after&&(before.open||!after.open)&&before.evidence.every(line=>preserved.has(line))&&
      before.resolution.every(line=>preserved.has(line)),
      'Keep '+id+' and its evidence. Close with Resolved conflict and a Resolution: line.');
  }
  const expected=open.length?'holds-recorded':'consistent';
  if(action==='share'){
    requireThat(declaration===expected,'Review the records. Expected '+expected+' for this set of notes.');
    return;
  }
  if(open.length)console.log('Hold '+open.slice(0,3).join(', ')+(open.length>3?' and '+(open.length-3)+' more':'')+'. Ask before acting.');
  if(outgoing.length)console.log('Compare Now with the affected records, including unchanged files. Only after review, use share REVIEW_ID '+expected+'.');
}
if (require.main === module) {
  try {
    const args=process.argv.slice(2);
    let declaration;
    if(args[0]==='share'){
      requireThat(args.length===3&&['consistent','holds-recorded'].includes(args[2]),
        'Review Now and the affected records. Use share REVIEW_ID consistent or share REVIEW_ID holds-recorded for open conflicts.');
      declaration=args.pop();
    }
    sync(path.resolve('.living-context'),args,api,snapshot=>reviewPair(snapshot,declaration));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
