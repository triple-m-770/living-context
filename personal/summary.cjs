'use strict';

// The shared reader never runs project code or passes project text to a command.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const child = require('node:child_process');
const {check, read} = require('./local.cjs');
const limit = 256 * 1024;
const oid = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const unverifiable = 'Cannot verify the published summary. Check access and the connection in its project.';

function now(text) {
  const invalid = 'Review STATE.md. Use one ## Now heading and a summary of up to 2,200 bytes.';
  check(typeof text === 'string' && Buffer.byteLength(text) <= limit, invalid);
  text = text.replaceAll('\r\n','\n');
  const sensitive = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]|^[ \t]*(?:<<<<<<<|=======|>>>>>>>|\|{7})|-----BEGIN .*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{12,}|\bbearer\s+\S+|\b(?:password|secret|token|api[_ -]?key|authorization|cookie)["']?\s*[:=]\s*\S+|https?:\/\/[^/\s]+:[^/\s]+@|\[local[- ]only\]|<!--\s*(?:private|local[- ]only)|[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/im;
  check(!sensitive.test(text), 'Possible sensitive or unresolved content in STATE.md. Review it locally.');
  const lines = text.split('\n');
  const headings = lines.filter(s => /^[ \t]*##[ \t]+Now(?:[ \t]+#+)?[ \t]*$/i.test(s));
  check(headings.length === 1 && /^## Now[ \t]*$/.test(headings[0]), invalid);
  const start = lines.indexOf(headings[0]) + 1;
  let end = start;
  while (end < lines.length && !/^[ \t]*#{1,2}(?:[ \t]|$)/.test(lines[end])) end++;
  const result = lines.slice(start,end).join('\n').trim();
  check(result && Buffer.byteLength(result) <= 2200, invalid);
  return result;
}

function validate(pin) {
  check(typeof pin?.repo === 'string' && /^[a-z0-9-]{1,39}\/[a-z0-9][\w.-]{0,99}$/i.test(pin.repo)
    && [pin.id,pin.ref,pin.branch].every(v => typeof v === 'string' && v.length <= 255 && v && !/[\s\x00-\x1f]/.test(v)),
    'Invalid connection. Verify sync in the owning folder.');
}

function binding(dir) {
  check(path.isAbsolute(dir) && fs.lstatSync(dir).isDirectory() && fs.realpathSync(dir) === dir,
    'Choose an existing unlinked project notes folder.');
  const entry = name => fs.lstatSync(path.join(dir,name),{throwIfNoEntry:false});
  check(!entry('sync.paused'), 'Sync is paused. Review the project before sharing its summary.');
  check(!['sync.lock','receive.json','publish.json'].some(entry), 'Sync in progress or interrupted. Finish sync in the project first.');
  if (!entry('sync.json')) {
    check(!entry('sync.cjs'), 'Incomplete connection. Check sync in the project.');
    return null;
  }
  const settings = read(path.join(dir,'sync.json'));
  const {repo,id,ref,branch} = settings;
  const pin = {repo,id,ref,branch};
  validate(pin);
  const helper = entry('sync.cjs');
  check(helper?.isFile() && helper.nlink === 1 && oid(settings.head) && /^[a-f0-9]{64}$/.test(settings.base?.['STATE.md']),
    'Incomplete connection. Check sync in the project.');
  return pin;
}

const query = 'query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){' +
  'id nameWithOwner isPrivate visibility isFork isArchived defaultBranchRef{id name target{... on Commit{' +
  'oid file(path:"STATE.md"){mode object{... on Blob{oid byteSize isBinary isTruncated text}}}}}}}}';

function published(pin,localText) {
  validate(pin);
  const [owner,name] = pin.repo.split('/');
  // Use the signed-in CLI's own credential store. Never inherit a project's
  // PATH, GH_TOKEN, debug flags, Git configuration or environment overrides.
  const env = {GH_HOST:'github.com',GH_NO_UPDATE_NOTIFIER:'1',GH_PROMPT_DISABLED:'1',GIT_TERMINAL_PROMPT:'0'};
  for (const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramData','SystemRoot','TEMP',
    'TMP','LANG','XDG_CONFIG_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const win = process.platform === 'win32';
  env.PATH = win ? 'C:\\Windows\\System32;C:\\Windows' : '/usr/bin:/bin';
  const gh = win ? path.join(process.env.ProgramFiles || 'C:\\Program Files','GitHub CLI','gh.exe') :
    ['/opt/homebrew/bin/gh','/usr/local/bin/gh'].find(p => fs.existsSync(p)) || '/usr/bin/gh';
  const res = child.spawnSync(gh,['api','--hostname','github.com','graphql','--method','POST','--input','-',
    '-H','Content-Type: application/json','-H','X-Github-Next-Global-ID: 1'],{
    cwd:__dirname,env,windowsHide:true,timeout:20000,maxBuffer:2*1024*1024,encoding:'utf8',
    input:JSON.stringify({query,variables:{owner,name}})
  });
  check(res.status === 0, 'Check GitHub CLI installation and github.com sign-in on this device.');
  let response;
  try { response = JSON.parse(res.stdout); } catch { throw Error(unverifiable); }
  const r = response?.data?.repository, ref = r?.defaultBranchRef, c = ref?.target;
  const f = c?.file, b = f?.object;
  check(!response?.errors && response?.data?.viewer?.login === owner &&
    r?.id === pin.id && r.nameWithOwner === pin.repo && r.isPrivate === true &&
    r.visibility === 'PRIVATE' && r.isFork === false && r.isArchived === false &&
    ref?.id === pin.ref && ref.name === pin.branch && oid(c?.oid) &&
    f?.mode === 0o100644 && typeof b?.text === 'string' && b.isBinary === false && b.isTruncated === false,
    unverifiable);
  const raw = Buffer.from(b.text);
  check(raw.length <= limit && raw.length === b.byteSize &&
    createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex') === b.oid, unverifiable);
  return {now:now(b.text),revision:c.oid,matches:localText === b.text};
}

module.exports = {now,published,binding};
