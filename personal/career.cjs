'use strict';
// One event per file. The journal is private. Drafts are disposable projections.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {check,slug,line,object,texts,directory,read,normalize} = require('./local.cjs');

function fact(input) {
  const e = object(input,['project','key','date','kind','contribution','assistance','outcome','skills','source','basis']);
  check(typeof e.date==='string' && /^\d{4}-\d\d-\d\d$/.test(e.date) && Number.isFinite(Date.parse(e.date)) &&
    new Date(e.date).toISOString().startsWith(e.date+'T'), 'Use a valid event date (YYYY-MM-DD).');
  check(['delivery','practice','learning'].includes(e.kind),'Choose delivery, practice or learning.');
  check(['reported','artifact'].includes(e.basis),'Use reported or artifact for the evidence basis.');
  return {project:slug(e.project), key:slug(e.key), date:e.date, kind:e.kind,
    contribution:line(e.contribution), assistance:line(e.assistance), outcome:line(e.outcome),
    skills:texts(e.skills), source:line(e.source,480), basis:e.basis};
}
function wording(value){
  object(value,['bullet','portfolio']);
  check(value.bullet || value.portfolio,'Provide exact approved wording.');
  const safe={};
  for (const field of Object.keys(value)){
    const s=line(value[field],field==='bullet'?300:800);
    check(!/https?:|[<>\\]|!\[|\]\(|\b[A-Za-z]:\/|(?:^|\s)\/\S/.test(s),'Use plain text without links or paths.');
    safe[field]=s;
  }
  return safe;
}
const digest = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const keyOf = f => f.project+'/'+f.key;
function apply(row, event) {
  const {action,data}=object(event,['action','data','version','previous','at']);
  check(event.version===row.version+1 && event.previous===row.hash && typeof event.at==='string' &&
    Number.isFinite(Date.parse(event.at)),'Incomplete or changed history. Hold all drafts and inspect the journal.');
  if(action==='capture'||action==='revise'){
    check((action==='capture')===(row.version===0),'Unexpected revision. Check event order.');
    row.fact=fact(data);
    check(row.fact.date<=new Date(Date.parse(event.at)+86400000).toISOString().slice(0,10),
      'This event is in the future. Leave planned work out of career evidence.');
    check(keyOf(row.fact)===row.id,'Project or record ID changed. Refusing the update.');
    row.withdrawn=false;
    row.approved={};
  } else {
    check(row.fact&&!row.withdrawn,'This example is missing or withdrawn.');
    if(action==='approve')row.approved=wording(data);
    else {
      check(['withdraw','revoke'].includes(action) && data===null,'Invalid journal action.');
      row.withdrawn=action==='withdraw';
      row.approved={};
    }
  }
  row.version=event.version;
  row.hash=digest(event);
  row.events.push(event);
  return row;
}

function load(home,projects,only) {
  const dir=path.join(home,'career'),rows=new Map();
  if(!fs.lstatSync(dir,{throwIfNoEntry:false}))return rows;
  const names=fs.readdirSync(directory(dir)).sort();
  for(const name of names){
    if(/^\.pending-[a-f0-9-]+$/.test(name))continue;
    const m=/^([a-z0-9-]+)\.([a-z0-9-]+)\.(\d{8})\.json$/.exec(name);
    check(m,'Unrecognized journal file. Inspect possible sync conflicts.');
    const id=slug(m[1])+'/'+slug(m[2]);
    if(only && only!==m[1])continue;
    check(projects.some(p=>p.id===m[1]),'Unknown project. Preserve its archived directory entry.');
    const e=read(path.join(dir,name),32768);
    check(e.version===Number(m[3]),'Wrong file version. Stop for review.');
    const row=rows.get(id) ?? {id,version:0,hash:null,events:[]};
    rows.set(id,apply(row,e));
  }
  return rows;
}

function commit(home,projects,action,args,body){
  const candidate=action==='capture'||action==='revise'?fact(body):null;
  const id=action==='capture'?keyOf(candidate):args[0];
  const parts=id?.split('/');
  check(parts?.length===2,'Provide project/key.');
  const project=slug(parts[0]),key=slug(parts[1]);
  check(projects.some(p=>p.id===project),'Unknown project. Check the personal directory.');
  const rows=load(home,projects,project);
  const row=rows.get(id)??{id,version:0,hash:null,events:[]};
  if(action==='capture'){
    check(args.length===0,'Use capture with a single JSON object on stdin.');
    if(row.fact&&!row.withdrawn && digest(row.fact)===digest(candidate))return 'Already captured '+id+' v'+row.version;
    check(!row.fact,'Existing key. Inspect history and use revise for a correction.');
    for(const other of rows.values())check(digest({...candidate,key:other.fact.key})!==digest(other.fact),
      'Identical evidence is already recorded under a different key.');
  } else {
    check(args.length===2 && row.version && String(row.version)===args[1],
      'Missing example or stale version. Read history before retrying.');
  }
  const event={action,version:row.version+1,previous:row.hash,at:new Date().toISOString(),
    data:candidate??(action==='approve'?wording(body):null)};
  apply(row,event);
  const dir=directory(path.join(home,'career'),true);
  const target=path.join(dir,project+'.'+key+'.'+String(row.version).padStart(8,'0')+'.json');
  const tmp=path.join(dir,'.pending-'+randomUUID());
  // Atomically claim a version without overwriting a simultaneous writer.
  const fd=fs.openSync(tmp,'wx',0o600);
  try {
    try {
      fs.writeFileSync(fd,JSON.stringify(event,null,2)+'\n');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.linkSync(tmp,target);
  }
  catch(e){ check(e.code!=='EEXIST','Concurrent edit. Reread history.');throw e; }
  finally {fs.unlinkSync(tmp);}
  check(digest(read(target))===row.hash,'Read-back failed. Verify history before retrying.');
  return 'Recorded locally · '+id+' v'+row.version+' · '+action;
}

// Filter and paginate the private evidence before it enters a model's context.
function selection(args){
  const result={page:1};
  if(args.length&&!args[0].startsWith('--'))result.project=slug(args.shift());
  while(args.length){
    const flag=args.shift(),value=args.shift();
    check(value && ['--page','--skill','--since','--until'].includes(flag),'Use a project ID, --skill NAME, --since YYYY, --until YYYY or --page N.');
    if(flag==='--skill')result.skill=normalize(line(value,80));
    else if(flag==='--page'){
      check(/^[1-9]\d{0,5}$/.test(value),'Use a positive page number.');
      result.page=Number(value);
    }else{
      check(/^\d{4}$/.test(value),'Use four-digit years.');
      result[flag.slice(2)]=value;
    }
  }
  check(!result.since||!result.until||result.since<=result.until,'Check the order of years.');
  return result;
}
function view(home,projects,cmd,args) {
  const history=cmd==='history';
  const filter=['career','skills'].includes(cmd)?selection([...args]):null;
  check(filter||args.length<=1 && (!history||args[0]?.split('/').length===2),'Choose a single project ID, or project/key for history.');
  const only=history?args[0].split('/')[0]:filter?filter.project:args[0];
  if(only!==undefined)check(projects.some(p=>p.id===only),'Unknown project ID.');
  const rows=load(home,projects,only);
  if(history) {
    const row=rows.get(args[0]);
    check(row,'No such example.');
    return JSON.stringify(row.events,null,2);
  }
  const current=[...rows.values()].filter(r=>!r.withdrawn)
    .sort((a,b)=>b.fact.date.localeCompare(a.fact.date)||a.id.localeCompare(b.id));
  if(cmd==='cv'||cmd==='portfolio'){
    const field=cmd==='cv'?'bullet':'portfolio';
    const lines=current.map(r=>r.approved[field]).filter(Boolean);
    return lines.length?lines.map(s=>'• '+s).join('\n'):'No approved wording yet.';
  }
  const matches=current.filter(({fact:f})=>
    (!filter.since||f.date.slice(0,4)>=filter.since)&&(!filter.until||f.date.slice(0,4)<=filter.until)&&
    (!filter.skill||f.skills.some(s=>normalize(s)===filter.skill)));
  function page(items,n){
    const start=n*(filter.page-1);
    check(start===0||start<items.length,'No such page.');
    return ['Page '+filter.page+' of '+Math.max(1,Math.ceil(items.length/n))+' · '+items.length+' matches',
      ...items.slice(start,start+n)];
  }
  if(cmd==='skills'){
    const groups=new Map();
    for(const {fact:f,id} of matches)for(const skill of f.skills){
      const k=normalize(skill);
      if(filter.skill && k!==filter.skill)continue;
      const g=groups.get(k)??{skill,examples:[]};
      g.examples.push(f.date+' · '+id+' ('+f.kind+', '+f.basis+')');
      groups.set(k,g);
    }
    const skills=[...groups.values()].map(g=>g.skill+' — '+g.examples.slice(0,3).join(' / ')+
      (g.examples.length>3?' · '+(g.examples.length-3)+' more, use career --skill':''));
    return ['Private skill evidence · no proficiency rating',...page(skills,12)].join('\n');
  }
  const entries=matches.map(({fact:f,id,version,approved})=>[
    '## '+f.date+' · '+id+' v'+version+' · '+f.kind+' · '+f.basis,
    'My part — '+f.contribution,'Other contributions — '+f.assistance,'Result — '+f.outcome,
    'Skills — '+(f.skills.join(', ')||'unspecified'),'Evidence — '+f.source,
    'Approved draft fields — '+(Object.keys(approved).join(', ')||'none')
  ].join('\n'));
  return ['# Private experience · check evidence before use',...page(entries,5)].join('\n\n');
}
module.exports={view,commit};
