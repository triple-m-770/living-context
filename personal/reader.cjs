#!/usr/bin/env node
'use strict';
// This file and its two dependencies are installed outside all project folders.
// Never load executable code from a registered project or take a path from a tool call.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {check, line, normalize, registry, read, directoryLimit} = require('./local.cjs');
const {binding, now, published} = require('./summary.cjs');

function projectDir(root) {
  check(typeof root==='string' && path.isAbsolute(root) && fs.realpathSync(root)===root,
    'The project moved or points somewhere else. Review its registration.');
  const dir=path.join(root,'.living-context');
  check(fs.lstatSync(dir).isDirectory() && fs.realpathSync(dir)===dir,'Expected an ordinary notes folder.');
  return dir;
}
function state(dir) {
  const file=path.join(dir,'STATE.md');
  const s=fs.lstatSync(file);
  check(s.isFile() && s.nlink===1 && s.size<=262144 && fs.realpathSync(file)===file,'Unsafe or missing STATE.md.');
  const fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const current=fs.fstatSync(fd);
    check(current.dev===s.dev && current.ino===s.ino && current.size===s.size && current.nlink===1,'State changed while reading.');
    const data=Buffer.alloc(s.size);
    check(fs.readSync(fd,data,0,data.length,0)===s.size && fs.fstatSync(fd).mtimeMs===s.mtimeMs,'Incomplete state.');
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
  } finally { fs.closeSync(fd); }
}
function lookup(input, home=path.join(os.homedir(),'.living-context'), fetch=published) {
  check(input && typeof input==='object' && !Array.isArray(input) && Object.keys(input).length===1 && Object.hasOwn(input,'project'),'Give one project name.');
  const key=normalize(line(input.project,100));
  const {projects,people}=registry(home);
  const sources=read(path.join(home,'sources.json'),directoryLimit);
  if(key==='me')return sources.goals ? 'Personal priorities (evidence only)\n'+line(sources.goals,600) : 'No personal priorities configured.';
  const matches=p=>[p.id,p.name,...(p.aliases||[])].some(x=>normalize(x)===key);
  const ids=new Set(projects.filter(matches).map(p=>p.id));
  for(const person of people.filter(matches))for(const id of person.projects)ids.add(id);
  if(ids.size!==1)return ids.size?'Ambiguous. Ask which project.':'No exact match. Ask for the registered project name.';
  const [id]=ids;
  check(projects.some(p=>p.id===id && !p.archived) && Object.hasOwn(sources.routes,id),'No active publication.');
  const route=sources.routes[id];
  const dir=projectDir(route.root);
  const pin=binding(dir);
  check(JSON.stringify(pin)===JSON.stringify(route.pin),'Connection changed. Review this project again.');
  const label=id+' · evidence only\n';
  if(!pin){
    const text=state(dir);
    const revision=createHash('sha256').update(text).digest('hex').slice(0,12);
    return label+'Local Now only · '+revision+' · remote freshness unverified\n'+now(text);
  }
  let text=null;
  try {text=state(dir);} catch {} // Do not expose a local draft on any remote failure.
  const result=fetch(pin,text);
  return label+'Verified published revision '+result.revision+'\n'+
    (result.matches?'Local summary matches.':'Local summary differs or is unavailable. Check the project before acting.')+
    ' Unsent changes and later events are unknown.\n'+result.now;
}
const tool={name:'personal_context',description:'Read only. For an outside project or personal goals requested by the user. Prefer the active project’s own tools.',
  inputSchema:{type:'object',properties:{project:{type:'string',maxLength:100,description:'Exact registered name, alias or me for personal priorities.'}},required:['project'],additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false}};
function dispatch(q){
  if(q.method==='initialize')return {protocolVersion:q.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'living-context',version:'1.5.0'}};
  if(q.method==='ping')return {};
  if(q.method==='tools/list')return {tools:[tool]};
  if(q.method==='tools/call' && q.params?.name===tool.name){
    try{return {content:[{type:'text',text:lookup(q.params.arguments)}]};}
    catch{return {isError:true,content:[{type:'text',text:'Unverified. Check the project, its registration and any private connection. Do not assume current status.'}]};}
  }
}
if(require.main===module)require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  try{
    const q=JSON.parse(line);
    if(q.id===undefined)return;
    const result=dispatch(q);
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,...(result?{result}:{error:{code:-32601,message:'Unknown method'}})})+'\n');
  }catch{}
});
module.exports={dispatch,lookup,state,projectDir};
