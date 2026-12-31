'use strict';
const fs = require('node:fs');
const path = require('node:path');
class InputError extends Error {}
function check(ok, message) { if (!ok) throw new InputError(message); }

function object(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => allowed.includes(k)), 'Unexpected fields or invalid record. Check the input format.');
  return value;
}
function slug(value) {
  check(typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value) &&
    !/^(con|aux|prn|nul|com\d|lpt\d)$/.test(value), 'Use a short lowercase ID with letters, digits and hyphens.');
  return value;
}
function line(value, max = 360) {
  check(typeof value === 'string' && value.trim() && value.length <= max &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(value),
    'Expected short, single-line text. Check required fields and length.');
  check(!/-----BEGIN .{0,30}PRIVATE KEY-----|\bbearer\s+\S{10,}|\b(?:password|secret|api[_ -]?key|token)\s*[:=]\s*\S+|(?:github_pat_|gh[pousr]_|sk-(?:proj-)?|AKIA)[\w-]{16,}|https?:\/\/[^\s/]*@|[\w.+-]+@[\w.-]+\.\w+/i.test(value),
    'Possible credential or email. Remove it before storing.');
  return value.normalize('NFC').trim();
}
const normalize = value => value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
function texts(values, max = 12) {
  check(Array.isArray(values) && values.length <= max,'Use a short list.');
  const out = values.map(x => line(x,80));
  check(new Set(out.map(normalize)).size === out.length,'Remove duplicate labels.');
  return out;
}
function directory(folder, create = false) {
  if (create && !fs.existsSync(folder)) {
    try { fs.mkdirSync(folder, {mode:0o700}); } catch (e) { if(e.code !== 'EEXIST') throw e; }
  }
  check(fs.lstatSync(folder,{throwIfNoEntry:false})?.isDirectory(), 'Missing or linked local folder.');
  return folder;
}
function parse(s) {
  try { return JSON.parse(s.replace(/^\uFEFF/, '')); }
  catch { throw new InputError('Invalid JSON. Check the local record or input.'); }
}
function read(file, max = 65536) {
  const info = fs.lstatSync(file, {throwIfNoEntry:false});
  check(info?.isFile() && info.nlink===1 && info.size<=max, 'Missing, linked or oversized local data file.');
  return parse(fs.readFileSync(file,'utf8'));
}

const directoryLimit=4*1024*1024;
function registry(home) {
  const data = object(read(path.join(directory(home),'directory.json'), directoryLimit), ['projects','people']);
  check(Array.isArray(data.projects) && Array.isArray(data.people), 'Invalid project directory.');
  const ids = new Set();
  for (const p of data.projects) {
    object(p,['id','name','aliases','archived','people','topics']);
    check(!ids.has(slug(p.id)) && [true,false,undefined].includes(p.archived),'Duplicate project or invalid archive flag.');
    ids.add(p.id);
    line(p.name,100); texts(p.aliases ?? []);
    if(p.topics!==undefined)line(p.topics);
    if(p.people!==undefined)line(p.people);
  }
  const people = new Set();
  for (const p of data.people) {
    object(p,['id','name','aliases','projects']);
    check(!people.has(slug(p.id)), 'Duplicate person ID.'); people.add(p.id);
    line(p.name,100); texts(p.aliases ?? []);
    check(texts(p.projects,50).length && p.projects.every(id=>ids.has(id)), 'Unresolved person-to-project link.');
  }
  return data;
}
function resolve(rows, input) {
  const key = normalize(line(input,100));
  const matches = rows.filter(p=>[p.id,p.name,...(p.aliases??[])].some(x=>normalize(x)===key));
  check(matches.length,'No match. Ask for the full name or project.');
  check(matches.length===1,'Ambiguous. Ask for the full name or project before reading notes.');
  return matches[0];
}

module.exports={InputError,check,object,slug,line,normalize,texts,directory,parse,read,registry,resolve,directoryLimit};
