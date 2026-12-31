#!/usr/bin/env node
'use strict';

// Local setup only. All note creation and sync operations belong to the released engine.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {randomBytes, createHash} = require('node:crypto');
const {spawn, spawnSync} = require('node:child_process');
const {layout, localTopics, prepare, validateTarget} = require('../sync.cjs');
const base = path.dirname(__dirname);
const windows = process.platform === 'win32', mac = process.platform === 'darwin';
const id = () => randomBytes(24).toString('hex');
const exists = p => fs.lstatSync(p,{throwIfNoEntry:false});
const need = (ok,msg) => { if (!ok) throw Error(msg); };
const imports = {claude:['CLAUDE.md','@AGENTS.md'],gemini:['GEMINI.md','@./AGENTS.md']};
const assistants = ['codex','claude','gemini','chatgpt','claudeChat','geminiChat','other'];
const ghEnv = {...process.env, GH_NO_UPDATE_NOTIFIER:'1', GH_DEBUG:'', GH_HOST:'github.com'};
const brew = ['/opt/homebrew/bin/brew','/usr/local/bin/brew'].find(f=>exists(f));
function run(bin,args,options={}) {
  return spawnSync(bin,args,{cwd:base,encoding:'utf8',windowsHide:true,timeout:45000,
    stdio:['ignore','pipe','pipe'],env:ghEnv,...options});
}
function addTools() {
  const key = Object.keys(process.env).find(k=>k.toLowerCase()==='path') || 'PATH';
  const dirs = windows ? [path.join(process.env.ProgramFiles || 'C:\\Program Files','GitHub CLI')] :
    ['/opt/homebrew/bin','/usr/local/bin'];
  for (const d of dirs) if (exists(d) && !process.env[key].split(path.delimiter).includes(d))
    process.env[key] += path.delimiter+d;
  ghEnv[key] = process.env[key];
}
function account() {
  addTools();
  if (run('gh',['--version']).status !== 0) return {missing:true,manager:windows &&
    run('winget',['--version']).status===0?'Windows Package Manager':brew?'Homebrew':null};
  const res=run('gh',['api','--hostname','github.com','user','--jq','.login'],{timeout:12000});
  if (res.status===0 && /^[\w-]+$/.test(res.stdout.trim())) return {name:res.stdout.trim()};
  if (/timeout|could not resolve|dial tcp|network|connection/i.test(res.stderr||'') || res.error?.code==='ETIMEDOUT')
    throw Error('GitHub is unreachable. Check your internet connection and try again.');
  return {signedOut:true};
}
function installGh() {
  const {manager} = account();
  need(manager,'Install GitHub CLI from cli.github.com and reopen setup.');
  const res=windows ? run('winget',['install','--exact','--id','GitHub.cli','--source','winget','--interactive'],{timeout:240000}) :
    run(brew,['install','gh'],{timeout:240000});
  need(res.status===0,'Automatic installation stopped. Try the official download, then reopen setup.');
  return account();
}
function open(target) {
  const child=spawn(windows?'explorer.exe':mac?'open':'xdg-open',[target],
    {stdio:'ignore',windowsHide:true,detached:true,cwd:base});
  child.on('error',()=>console.error('Open the address printed above in your browser.'));
  child.unref();
}
function choose() {
  const r = windows ? run('powershell.exe',['-NoProfile','-STA','-Command',
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $p=New-Object System.Windows.Forms.FolderBrowserDialog; $p.Description="Choose your project folder"; if($p.ShowDialog() -eq "OK") { [Console]::Write($p.SelectedPath) }'],{timeout:180000}) :
    mac ? run('osascript',['-e','POSIX path of (choose folder with prompt "Choose your project folder")'],{timeout:180000}) :
    run('zenity',['--file-selection','--directory','--title=Choose your project folder'],{timeout:180000});
  need(!r.error,'Folder picker unavailable. Enter the full folder path instead.');
  return r.status===0 ? r.stdout.trimEnd() : '';
}
function read(p,limit=65536) {
  const st=exists(p);
  need(st?.isFile() && !st.isSymbolicLink() && st.nlink===1 && st.size<=limit,
    'Expected a small, unlinked file for '+path.basename(p)+'. Check it before continuing.');
  const data=fs.readFileSync(p,'utf8');
  need(!data.includes('\uFFFD') && !data.includes('\0'),'Use UTF-8 for '+path.basename(p)+'.');
  return data;
}
function projectRoot(p) {
  need(typeof p==='string' && path.isAbsolute(p) && !/[\0\r\n]/.test(p) &&
    !(windows && /^[\\/]{2}/.test(p)),'Choose a local project folder or enter its full path.');
  p=path.resolve(p);
  need(exists(p)?.isDirectory() && !exists(p).isSymbolicLink(),'Choose an existing project folder, not a shortcut.');
  p=fs.realpathSync(p);
  need(![path.parse(p).root,os.homedir(),base,__dirname].includes(p) &&
    !p.split(path.sep).some(x=>['.ssh','.git','.living-context','.aws','.codex'].includes(x.toLowerCase())),
    'Choose a dedicated project folder, not a system, home or settings folder.');
  return p;
}
function describe(root) {
  const dir=path.join(root,'.living-context');
  if (!exists(dir)) return {root,kind:'empty',hasRules:!!exists(path.join(root,'AGENTS.md'))};
  need(exists(dir).isDirectory() && !exists(dir).isSymbolicLink(),'Cannot use a linked notes folder.');
  const topics=localTopics(dir);
  const {names}=layout(topics);
  const missing=names.filter(n=>!exists(path.join(dir,n))?.isFile());
  need(!missing.length,'Incomplete notes. Restore '+missing.join(', ')+' before continuing.');
  const paused=exists(path.join(dir,'sync.paused'));
  const config=path.join(dir,paused?'sync.paused':'sync.json');
  let repo=null;
  if (exists(config)) {
    try { repo=JSON.parse(read(config)).repo; validateTarget('--join',repo); }
    catch { throw Error('Cannot verify the private connection. Restore your original sync settings.'); }
  }
  return {root,kind:paused?'paused':repo?'connected':'local',topics,names,repo};
}
function engine(root,args,check=false) {
  const file=path.join(base,check?'sync.cjs':'install.cjs');
  if (check && windows) need(!['gh.exe','gh.com'].some(n=>exists(path.join(root,n))),
    'Use a project without a local GitHub CLI executable.');
  const result=run(process.execPath,[file,...args,...(check?[]:[root])],{cwd:check?root:base,timeout:125000});
  if(result.status!==0) {
    const msg=result.stderr?.trim().split('\n')[0]||'Setup could not finish. Check the folder and try again.';
    throw Error(result.stdout?.includes('Creating github.com/') ?
      msg+' Check GitHub for the new private repository before trying again.' : msg);
  }
  return result.stdout;
}
function importPlan(root,apps) {
  return Object.entries(imports).filter(([app])=>apps.includes(app)).map(([app,[name,line]])=>{
    const file=path.join(root,name);
    const old=exists(file)?read(file):null;
    const present=old?.split(/\r?\n/).some(s=>/^@(?:\.\/)?AGENTS\.md$/.test(s.trim()));
    const text=(old||'')+(old && !old.endsWith('\n')?'\n':'')+line+'\n';
    need(present || Buffer.byteLength(text)<=32768,'Review existing instructions in '+name+' before adding an import.');
    return {app,name,line,old,text,change:present?'keep':old===null?'create':'append'};
  });
}
function writeImports(root,plan) {
  for(const item of plan){
    if(item.change==='keep')continue;
    const file=path.join(root,item.name);
    need((exists(file)?read(file):null)===item.old,item.name+' changed. Reopen the folder to finish setup.');
    if(item.old===null) fs.writeFileSync(file,item.text,{flag:'wx',mode:0o600});
    else fs.appendFileSync(file,item.text.slice(item.old.length));
  }
}

function fingerprint(root,details) {
  const h=createHash('sha256');
  const files=['AGENTS.md','AGENTS.override.md','GEMINI.md','CLAUDE.md',...['.gitignore','topics.json','sync.json','sync.paused','sync.cjs',
    ...(details.names||[])].map(n=>path.join('.living-context',n))];
  for(const f of files) {
    const p=path.join(root,f);
    h.update(JSON.stringify([f,exists(p)?read(p,262144):null]));
  }
  return h.digest('hex');
}
function parseRepo(value){
  const repo=String(value||'').trim().replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/,'');
  validateTarget('--join',repo);
  return repo;
}
function login() {
  const child=spawn('gh',['auth','login','--hostname','github.com','--web'],{
    cwd:base,env:ghEnv,stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:300000});
  const state={active:true};
  let buffer='';
  const watch=chunk=>{
    buffer=(buffer+chunk.toString()).slice(-1024);
    const match=buffer.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
    if(match)state.code=match[0];
  };
  child.stdout.on('data',watch);
  child.stderr.on('data',watch);
  child.on('error',()=>{state.failed=true;});
  child.on('close',code=>{state.active=false;state.failed=code!==0;delete state.code;buffer='';});
  return {state,child};
}
function session({home=os.homedir(),pick=choose,openFolder=open}={}) {
  let chosen=null, pending=null, current=null, auth=null, initialNotes=null;
  let personal=null;
  function inspect(p) {
    const info=describe(projectRoot(p));
    chosen=info.root;
    pending=current=personal=null;
    return info;
  }
  function preview(input) {
    pending=personal=null;
    const folder=input.fresh;
    let root;
    if(folder) {
      need(typeof folder==='string' && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _&'()-]{0,59}$/u.test(folder) &&
        !/^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(folder) && folder===folder.trim(),
        'Give your project a short name. Use letters, numbers, spaces or hyphens.');
      const parent=path.join(home,'Living Context');
      need(!exists(parent)||exists(parent).isDirectory(),'Choose an existing folder instead. The Living Context location is unavailable.');
      root=path.join(parent,folder);
      need(!exists(root),'That folder already exists. Choose it as an existing project or pick a new name.');
    } else {
      need(chosen,'Choose your folder first.');
      root=projectRoot(chosen);
    }
    const info=describe(root);
    const apps=input.apps;
    need(Array.isArray(apps)&&apps.length>0&&apps.every(a=>assistants.includes(a)),'Select the assistants you use.');
    const mode=info.repo?'existing':input.mode;
    need(['local','create','join'].includes(mode)||info.repo,'Choose how to store your notes.');
    const args=[];
    const upgrade=input.upgrade===true;
    if(upgrade){
      need(['local','existing'].includes(mode) && ['local','connected'].includes(info.kind),'Choose an existing project and resume any paused sync before upgrading.');
      args.push('--upgrade');
    }
    let accountName,repo=info.repo,topics=info.kind==='empty'?input.topics:info.topics;
    if(mode==='create'||mode==='join'){
      accountName=account().name;
      need(accountName,'Sign in to GitHub first.');
      if(mode==='join'){
        repo=parseRepo(input.repo);
        need(accountName.toLowerCase()===repo.split('/')[0].toLowerCase(),'Sign in with the GitHub account that owns these notes.');
        const remote=prepare('--join',repo);
        topics=remote.state.topics;
        need(!info.names || JSON.stringify(info.topics)===JSON.stringify(topics),'Different topics. Join in an empty folder instead.');
        args.push('--join',repo);
      }else{
        validateTarget('--create-private',input.repo);
        repo=accountName+'/'+input.repo;
        args.push('--create-private',input.repo);
      }
    }
    need(topics===null||Array.isArray(topics),'Choose a set of topics.');
    const {names}=layout(topics);
    if(topics && mode!=='join' && info.kind==='empty') args.push('--topics',topics.join(','));
    const plan=importPlan(root,apps);
    if(!folder)engine(root,['--dry-run',...args]);
    const result={id:id(),root,mode,names,repo,topics,account:accountName,apps,upgrade,
      rules:plan.map(({name,change})=>({name,change})),existing:!!info.names,hasAgents:!!exists(path.join(root,'AGENTS.md'))};
    pending={...result,folder,args,plan,signature:fingerprint(root,info)};
    return result;
  }
  function apply(input){
    const p=pending;
    need(p && input.id===p.id,'Please review your choices again.');
    pending=null;
    const {root,folder,args,plan}=p;
    if(p.account)need(account().name===p.account,'The GitHub account changed. Review again before sharing.');
    if(folder){
      const parent=path.dirname(root);
      if(!exists(parent))fs.mkdirSync(parent,{mode:0o700});
      need(exists(parent).isDirectory()&&!exists(root),'That folder changed. Review it again.');
      fs.mkdirSync(root,{mode:0o700});
    }
    need(projectRoot(root)===root && fingerprint(root,describe(root))===p.signature,
      'The folder changed during review. Check your files and review again.');
    engine(root,args);
    const info=describe(root);
    need((info.repo||'').toLowerCase()===(p.repo||'').toLowerCase() && JSON.stringify(info.topics)===JSON.stringify(p.topics),
      'Settings have changed. Check the folder before continuing.');
    writeImports(root,plan);
    chosen=current=root;
    initialNotes=null;
    return status();
  }
  function status(){
    need(current && projectRoot(current)===current,'Open your project again.');
    const info=describe(current);
    const hashes=info.names.map(name=>createHash('sha256').update(read(path.join(current,'.living-context',name),262144)).digest('hex'));
    initialNotes ??= hashes;
    const changes=info.names.filter((_,i)=>hashes[i]!==initialNotes[i]);
    const rules=importPlan(current,['claude','gemini']).filter(x=>x.change==='keep').map(x=>x.app);
    if(read(path.join(current,'AGENTS.md')).includes('<!-- living-context:start -->'))rules.push('codex');
    let message='',verified=false,revision='';
    if(info.kind==='connected') {
      try {
        const out=engine(current,['check'],true);
        message=out.includes('Up to date.')?'All notes match GitHub.':out.includes('Remote edits:')?'Newer notes are available. Ask your assistant to refresh.':'You have local edits. Ask your assistant to review and share them.';
        verified=true;
        revision=out.match(/ @ ([0-9a-f]{10})/)?.[1]||'';
      }catch(e){message=e.message;}
    }
    if(info.kind==='paused')message='Sync is paused on this device.';
    return {...info,rules,message,verified,revision,changes};
  }
  return function dispatch(op,input={}) {
    switch(op) {
      case 'pick': {const p=pick();return p?inspect(p):{};}
      case 'folder': return inspect(input.path);
      case 'github': return account();
      case 'install-gh': return installGh();
      case 'sign-in':
        need(!auth?.state.active,'Finish the current GitHub sign-in first.');
        need(account().signedOut,'Check your GitHub connection again.');
        auth=login();return auth.state;
      case 'login-status':return auth?.state||{};
      case 'preview':return preview(input);
      case 'apply':return apply(input);
      case 'status':return status();
      case 'personal-preview': {
        personal=null;
        need(current && projectRoot(current)===current,'Open a project first.');
        personal=require('../personal/setup.cjs').preview(home,current,input);
        return personal.result;
      }
      case 'personal-apply': {
        const p=personal;
        personal=null;
        need(current && p && p.result.ticket===input.ticket,'Review the personal connection again.');
        return p.apply();
      }
      case 'notes': {
        need(current && projectRoot(current)===current,'Choose a project first.');
        const dir=path.join(current,'.living-context');
        need(exists(dir)?.isDirectory()&&!exists(dir).isSymbolicLink(),'Reopen the project to check the notes folder.');
        openFolder(dir);return {};
      }
      case 'open':need(current && projectRoot(current)===current,'Choose a project first.');openFolder(current);return {};
      case 'close':if(auth?.state.active)auth.child.kill();return {};
      default:throw Error('Unknown setup step.');
    }
  };
}

function serve(options={}) {
  const key=id(), dispatch=session(options);
  let origin, timer;
  const close=()=>{clearTimeout(timer);dispatch('close');server.close();server.closeIdleConnections?.();};
  const reset=()=>{clearTimeout(timer);timer=setTimeout(close,30*60*1000);};
  const server=http.createServer(async(req,res)=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"};
    function send(code,body,type='application/json') {
      res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});
      res.end(type==='application/json'?JSON.stringify(body):body);
    }
    if('http://'+req.headers.host!==origin) return send(403,{});
    const files={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/app.css':['app.css','text/css']};
    if(req.method==='GET' && Object.hasOwn(files,req.url)){
      const [name,type]=files[req.url];
      return send(200,fs.readFileSync(path.join(__dirname,name)),type);
    }
    if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!==origin ||
       req.headers['x-setup-key']!==key || req.headers['content-type']!=='application/json')return send(403,{});
    try{
      let body='';
      req.setEncoding('utf8');
      for await (const part of req){body+=part;need(body.length<=12000,'Request too large.');}
      const {op,input}=JSON.parse(body);
      reset();
      send(200,dispatch(op,input));
      if(op==='close')close();
    }catch(err){send(400,{error:err.message.slice(0,600)});}
  });
  return new Promise((resolve,reject)=>{
    server.on('error',reject);
    server.listen(0,'127.0.0.1',()=>{
      origin='http://127.0.0.1:'+server.address().port;
      reset();
      resolve({url:origin+'/#'+key,close});
    });
  });
}
module.exports={serve,session};
if(require.main===module)serve().then(({url})=>{
  console.log('Living Context is open. Keep this window open until you finish.\nIf the browser did not open, open this private address on this computer only:\n'+url);
  if(!process.argv.includes('--no-open') && !process.env.LIVING_CONTEXT_NO_OPEN)open(url);
}).catch(e=>{console.error(e.message);process.exitCode=1;});
