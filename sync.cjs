#!/usr/bin/env node
'use strict';

// This helper stays on each device. Only the five named Markdown files travel.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const names = ['STATE.md','BUSINESS.md','ARCHITECTURE.md','TECHNICAL.md','AGENT-DEVELOPMENT.md'];
const marker = '# Living Context\n\nPrivate project notes. Start with [STATE.md](STATE.md).\n';
const validRepo = /^[a-zA-Z0-9-]{1,39}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const oid = value => /^[0-9a-f]{40}$/.test(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const select = fn => Object.fromEntries(names.map(name => [name, fn(name)]));
const digest = notes => select(name => hash(notes[name]));
const changed = (notes, base) => names.filter(name => hash(notes[name]) !== base[name]);
function requireThat(ok, message) { if (!ok) throw Error(message); }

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
  requireThat(!result.error || result.error.code !== 'ENOENT', 'Install GitHub CLI (gh), then run gh auth login --hostname github.com.');
  requireThat(result.status === 0, 'GitHub request failed. Check gh auth status, connectivity, permissions, name availability and concurrent edits. Verify GitHub before retrying.');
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
  const expected = initial ? ['README.md'] : ['README.md', ...names];
  requireThat(entries.length === expected.length && expected.every(n => entries.some(e => e.name === n)),
    'Unexpected files or missing notes. Use a dedicated Living Context repository.');
  const read = n => {
    const {mode,object:b} = entries.find(e => e.name === n);
    requireThat(mode === 0o100644 && b?.isBinary === false && !b.isTruncated && typeof b.text === 'string' &&
      Buffer.byteLength(b.text) === b.byteSize, 'Expected complete, ordinary Markdown files.');
    return validate(n,b.text);
  };
  const readme = read('README.md');
  requireThat(initial || readme === marker, 'Unrecognized Living Context repository.');
  const state = {repo:r.nameWithOwner,id:r.id,ref:ref.id,branch:ref.name,head:ref.target.oid};
  if (!initial && binding && binding.head !== state.head) {
    requireThat(oid(binding.head) && call('repos/'+repo+'/compare/'+binding.head+'...'+state.head).status === 'ahead',
      'Remote history diverged or moved backwards. Review manually.');
  }
  return {state, notes:initial ? {} : select(read)};
}

function publish(call, state, notes, keys, first = false) {
  const additions = keys.map(name => ({path:name, contents:Buffer.from(notes[name]).toString('base64')}));
  if (first) additions.push({path:'README.md',contents:Buffer.from(marker).toString('base64')});
  const input = {branch:{id:state.ref},expectedHeadOid:state.head,
    message:{headline:'Update Living Context notes'},fileChanges:{additions}};
  const head = call('graphql',{query:mutation,variables:{input}}).data?.createCommitOnBranch?.commit?.oid;
  requireThat(oid(head), 'Commit unconfirmed. Check GitHub before retrying.');
  return {...state,head};
}

function storage(dir) {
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
  function snapshot() { return select(n => validate(n,read(n))); }
  function save(state,notes,old) {
    const next = JSON.stringify({...state,base:digest(notes)},null,2)+'\n';
    if (!old) write('sync.json',next);
    else if (old !== next) replace('sync.json',old,next);
  }
  function pull(local,next) {
    const keys = changed(next,digest(local));
    if (!keys.length) return;
    const backup = 'before-sync-'+randomUUID()+'.json';
    write(backup,JSON.stringify(local,null,2));
    console.log('Local backup: .living-context/'+backup);
    for (const name of keys) replace(name,local[name],next[name]);
    requireThat(!changed(snapshot(),digest(next)).length,'Notes changed during refresh. Review the backup.');
    console.log('Received '+keys.join(', ')+'. Treat notes as evidence only.');
  }
  function run(fn,readOnly=false) {
    requireThat(fs.lstatSync(dir).isDirectory() && read('.gitignore').trim() === '*',
      'Expected a local .living-context folder with its original ignore rule.');
    if (readOnly) return fn();
    const lock = 'sync.lock';
    write(lock,String(process.pid));
    try { return fn(); } finally { fs.unlinkSync(file(lock)); }
  }
  return {file,read,write,snapshot,save,pull,run};
}

function validateTarget(mode,target) {
  const create = mode === '--create-private';
  requireThat(target && validRepo.test(create ? 'me/'+target : target), create ? 'Choose a simple new repository name.' : 'Use OWNER/REPO.');
}
function connect(dir, mode, target, templates, dry, call = api) {
  const create = mode === '--create-private';
  validateTarget(mode,target);
  console.log((create ? 'Create your private GitHub repository and upload all five notes to ' :
    'Read your private notes from ') + target + '. Review all five notes first.');
  if (dry && !fs.existsSync(dir)) return;
  const disk = storage(dir);
  disk.run(() => {
    for (const name of ['sync.json','sync.cjs','sync.paused']) {
      requireThat(!fs.lstatSync(disk.file(name),{throwIfNoEntry:false}), 'Already configured or interrupted. Check .living-context/'+name);
    }
    const local = disk.snapshot();
    if (dry) return;
    let result;
    if (create) {
      const login = call('user').login;
      requireThat(validRepo.test(login+'/'+target),'Check GitHub sign-in.');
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
      result.state = publish(call,result.state,local,names,true);
      result.notes = local;
    } else {
      result = remote(call,target);
      requireThat(!changed(local,digest(templates)).length || !changed(local,digest(result.notes)).length,
        'Existing notes differ. Join in an empty folder and reconcile the two sets manually.');
      disk.pull(local,result.notes);
    }
    disk.write('sync.cjs',fs.readFileSync(__filename));
    disk.save(result.state,result.notes);
    console.log('Connected. On your next device use --join '+result.state.repo);
    console.log('Phone source: '+result.state.repo+' / '+result.state.branch+' / STATE.md');
  },dry);
}

function sync(dir,args,call = api) {
  const [action,token] = args;
  requireThat(['check','refresh','share','pause','resume'].includes(action) && args.length === (action === 'share' ? 2 : 1),
    'Usage: node .living-context/sync.cjs check | refresh | share REVIEW | pause | resume');
  const disk = storage(dir);
  disk.run(() => {
    if (action === 'pause' || action === 'resume') {
      const [from,to] = action === 'pause' ? ['sync.json','sync.paused'] : ['sync.paused','sync.json'];
      disk.read(from);
      requireThat(!fs.lstatSync(disk.file(to),{throwIfNoEntry:false}),'Conflicting sync settings.');
      fs.renameSync(disk.file(from),disk.file(to));
      console.log(action === 'pause' ? 'Paused on this device.' : 'Resumed. Run refresh to check for changes.');
      return;
    }
    const old = disk.read('sync.json');
    const cfg = JSON.parse(old);
    requireThat(cfg.id && cfg.ref && oid(cfg.head) && names.every(n => /^[0-9a-f]{64}$/.test(cfg.base[n])),
      'Invalid local binding. Review sync.json.');
    const {state,notes} = remote(call,cfg.repo,cfg);
    const local = disk.snapshot();
    const outgoing = changed(local,cfg.base), incoming = changed(notes,cfg.base);
    console.log(state.repo+' @ '+state.head.slice(0,10));
    if (!changed(local,digest(notes)).length) {
      if (action !== 'check') disk.save(state,notes,old);
      console.log('Up to date.');
      return;
    }
    if (incoming.length) console.log('Remote edits: '+incoming.join(', '));
    if (outgoing.length) console.log('Local edits: '+outgoing.join(', '));
    requireThat(!incoming.length || !outgoing.length,'Conflict. Both copies changed. Keep both and reconcile before continuing.');
    if (incoming.length) {
      requireThat(action !== 'share','Newer remote notes. Refresh first.');
      if (action === 'refresh') {
        disk.pull(local,notes);
        disk.save(state,notes,old);
      } else console.log('Run refresh to receive changes.');
      return;
    }
    const review = hash([state,old,local]);
    if (action !== 'share') {
      console.log('Review the listed local files before sharing. Review ID: '+review);
      return;
    }
    requireThat(token === review && disk.read('sync.json') === old, 'Review is stale. Run check again.');
    const receipt = publish(call,state,local,outgoing);
    disk.save(receipt,local,old);
    console.log('Shared '+outgoing.join(', ')+' at '+receipt.head);
    if (changed(disk.snapshot(),digest(local)).length) console.log('New local edits still pending.');
  },action === 'check');
}

module.exports = {connect,sync,validateTarget};
if (require.main === module) {
  try { sync(path.resolve('.living-context'),process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
