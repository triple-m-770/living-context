const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'living context '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'install.cjs'), ...args],
    { cwd: root, encoding: 'utf8' });
  return { root, file, run };
}

test('preview leaves an empty folder unchanged', t => {
  const { root, run } = project(t);
  assert.equal(run('--dry-run').status, 0);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('upgrade requires an installation and skips current or custom instructions', t => {
  const { file, run, root } = project(t);
  assert.equal(run('--upgrade').status, 1);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(run().status, 0);
  const agents = file('AGENTS.md');
  const block = fs.readFileSync(agents, 'utf8');
  assert.equal(run('--upgrade').status, 0);
  assert.equal(fs.readFileSync(agents, 'utf8'), block);
  const edited = block.replace('## Living Context', '## My project notes');
  fs.writeFileSync(agents, edited);
  assert.equal(run('--upgrade').status, 1);
  assert.equal(fs.readFileSync(agents, 'utf8'), edited);
});

function fakeConnect(root, installer, ...args) {
  const remote = path.join(root,'fixture.json');
  fs.writeFileSync(remote,'{}');
  const result = spawnSync(process.execPath, ['--require',path.join(__dirname,'tests/fake-gh.cjs'),
    installer,...args,'--create-private','workshop'],{
    cwd:root, encoding:'utf8', env:{...process.env,FAKE_REMOTE:remote}
  });
  assert.equal(result.status,0,result.stdout+result.stderr);
}

// When tags are available, exercise real migrations using hash-checked public releases.
for (const [tag, installer, helper] of [
  ['v1.2.0','908224be2c38a93ce54719eb95b7dad2e5406068d7da5408665e7e79340896c1',
    'ac9adf33e2ce2f5ead853c3be081ae1709f219ffeb909ac3a713f2486596d004'],
  ['v1.4.0','68ccd5c3ba062acc1a7c60f12a9c92e86f2c6e0aa6604415906e42129dbe642f',
    'b86598660bc3a56a5eac15c244e35e5096138765d264e9a582804622bf0bd28b']
]) {
  test('upgrade original '+tag+' sync and rules in place without network', t => {
    const { root, file, run } = project(t);
    for (const [name, expected] of [['install.cjs',installer],['sync.cjs',helper]]) {
      const old = spawnSync('git',['show',tag+':'+name],{cwd:__dirname});
      if (old.status!==0) return t.skip('Release tag unavailable in this checkout');
      assert.equal(require('node:crypto').createHash('sha256').update(old.stdout).digest('hex'),expected);
      fs.writeFileSync(file(name),old.stdout);
    }
    const agents=file('AGENTS.md'), sync=file('.living-context/sync.cjs');
    fs.writeFileSync(agents,'# Keep these rules\r\n');
    fakeConnect(root,file('install.cjs'),...(tag==='v1.4.0'?['--topics','Bids,Drawings']:[]));
    fs.appendFileSync(agents,'Keep these too.\r\n');
    fs.appendFileSync(file('.living-context/STATE.md'),'An unsent local change.\n');
    const snapshot=()=>Object.fromEntries(fs.readdirSync(file('.living-context')).map(n=>
      [n,fs.readFileSync(file('.living-context/'+n))]));
    const before=snapshot(), rules=fs.readFileSync(agents,'utf8');
    const preview=run('--upgrade','--dry-run');
    assert.equal(preview.status,0,preview.stderr);
    assert.match(preview.stdout,/Upgrade the original sync/);
    assert.deepEqual(snapshot(),before);
    assert.equal(fs.readFileSync(agents,'utf8'),rules);
    fs.appendFileSync(sync,'\n// user edit\n');
    assert.equal(run('--upgrade').status,1);
    assert.equal(fs.readFileSync(agents,'utf8'),rules);
    assert.match(fs.readFileSync(sync,'utf8'),/user edit/);
    fs.writeFileSync(sync,before['sync.cjs']);
    fs.writeFileSync(agents,rules.replace('## Living Context','## Edited'));
    assert.equal(run('--upgrade').status,1);
    assert.deepEqual(snapshot(),before);
    fs.writeFileSync(agents,rules);
    const applied=run('--upgrade');
    assert.equal(applied.status,0,applied.stderr);
    const next=fs.readFileSync(agents,'utf8');
    assert.match(next,/^# Keep these rules\r\n/);
    assert.ok(next.endsWith('Keep these too.\r\n'));
    assert.match(next,/share REVIEW_ID consistent/);
    assert.match(next,/Open conflict/);
    assert.match(next,/holds-recorded/);
    const upgraded={...before,'sync.cjs':fs.readFileSync(path.join(__dirname,'sync.cjs'))};
    assert.deepEqual(snapshot(),upgraded);
    assert.equal(run('--upgrade').status,0);
    assert.deepEqual(snapshot(),upgraded);
  });
}

test('upgrading refuses paused, busy, incomplete and interrupted connections', t => {
  const { root,file,run }=project(t);
  fakeConnect(root,path.join(__dirname,'install.cjs'));
  const agents=fs.readFileSync(file('AGENTS.md'));
  const note=name=>file('.living-context/'+name);
  const helper=fs.readFileSync(note('sync.cjs'));
  for(const flag of ['sync.lock','publish.json','receive.json','sync.reclaim-demo']) {
    fs.writeFileSync(note(flag),'pending');
    assert.equal(run('--upgrade').status,1);
    assert.equal(fs.readFileSync(note(flag),'utf8'),'pending');
    fs.unlinkSync(note(flag));
  }
  fs.renameSync(note('sync.json'),note('sync.paused'));
  assert.match(run('--upgrade').stderr,/paused/);
  fs.renameSync(note('sync.paused'),note('missing.json'));
  assert.match(run('--upgrade').stderr,/Incomplete/);
  assert.deepEqual(fs.readFileSync(file('AGENTS.md')),agents);
  assert.deepEqual(fs.readFileSync(note('sync.cjs')),helper);
});

for (const eol of ['\n', '\r\n']) {
  test('upgrade v1.0 preserves surrounding rules and notes, EOL length ' + eol.length, t => {
    const { file, run } = project(t);
    assert.equal(run().status, 0);
    const agents = file('AGENTS.md');
    const old = fs.readFileSync(path.join(__dirname, 'tests/v1-block.md'), 'utf8')
      .trimEnd().replace(/\r?\n/g, eol);
    const before = '👋 Team rules' + eol + old + eol + 'Keep this too.';
    fs.writeFileSync(agents, before);
    const note = file('.living-context/STATE.md');
    fs.writeFileSync(note, 'A real project decision.');
    assert.equal(run('--upgrade', '--dry-run').status, 0);
    assert.equal(fs.readFileSync(agents, 'utf8'), before);
    const result = run('--upgrade');
    assert.equal(result.status, 0, result.stderr);
    const after = fs.readFileSync(agents, 'utf8');
    assert.ok(after.startsWith('👋 Team rules' + eol + '<!-- living-context:start -->' + eol));
    assert.ok(after.endsWith('<!-- living-context:end -->' + eol + 'Keep this too.'));
    assert.match(after, /prerequisites/);
    assert.equal(fs.readFileSync(note,'utf8'), 'A real project decision.');
  });
}

test('independent projects can reuse IDs without sharing records or personal settings', t => {
  const { file, run } = project(t);
  const examples = [
    ['Community workshop', 'Room booking', 'Confirm venue access'],
    ['Software release', 'Pilot deployment', 'Verify database migration']
  ];
  const snapshots = [];
  for (const [name, topic, evidence] of examples) {
    const root = file(name);
    fs.mkdirSync(root);
    assert.equal(run(root).status, 0);
    const note = n => path.join(root, '.living-context', n + '.md');
    const rules = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    assert.match(rules, /prerequisites/);
    const state = fs.readFileSync(note('STATE'), 'utf8');
    assert.match(state, /## Now[\s\S]+## Record guide/);
    assert.ok(state.split('## Record guide')[0].split('\n').length <= 15);
    fs.appendFileSync(note('STATE'), '- ' + topic + ' — A-002\n');
    fs.appendFileSync(note('ARCHITECTURE'), '## A-002 ' + topic + '\n' + evidence);
    snapshots.push({root, note, rules, topic, evidence});
  }
  for (const x of snapshots) {
    const other = snapshots.find(y => y !== x);
    assert.equal(run(x.root).status, 0);
    const state = fs.readFileSync(x.note('STATE'), 'utf8');
    const detail = fs.readFileSync(x.note('ARCHITECTURE'), 'utf8');
    assert.ok(state.includes(x.topic + ' — A-002'));
    assert.ok(detail.includes(x.evidence));
    assert.ok(!state.includes(x.evidence));
    assert.ok(!state.includes(other.topic) && !detail.includes(other.evidence));
    assert.equal(x.rules, other.rules);
  }
});

test('new folder with spaces, working state links and no Git requirement', t => {
  const { root, file, run } = project(t);
  const target = file('My Project');
  fs.mkdirSync(target);
  assert.equal(run(target).status, 0);
  assert.deepEqual(fs.readdirSync(root), ['My Project']);
  const state = fs.readFileSync(path.join(target, '.living-context/STATE.md'), 'utf8');
  const links = [...state.matchAll(/\]\(([^)]+)\)/g)];
  assert.equal(links.length, 4);
  for (const [, name] of links) assert.ok(fs.existsSync(path.join(target, '.living-context', name)));
});

test('preserve existing instructions, CRLF, unrelated files and later user edits', t => {
  const { file, run } = project(t);
  const original = '# Project 🦊\r\nAlways run tests.';
  fs.writeFileSync(file('AGENTS.md'), original);
  fs.writeFileSync(file('notes.md'), 'private');
  assert.equal(run().status, 0);
  const after = fs.readFileSync(file('AGENTS.md'), 'utf8');
  assert.ok(after.startsWith(original + '\r\n\r\n<!-- living-context:start -->'));
  const state = file('.living-context/STATE.md');
  fs.appendFileSync(state, 'Keep this');
  assert.equal(run().status, 0);
  assert.equal(fs.readFileSync(file('AGENTS.md'), 'utf8'), after);
  assert.ok(fs.readFileSync(state, 'utf8').endsWith('Keep this'));
  assert.equal(fs.readFileSync(file('notes.md'), 'utf8'), 'private');
});

for (const [name, value] of [['AGENTS.md', '<!-- living-context:start -->'],
  ['AGENTS.override.md', 'override'], ['AGENTS.md', 'x'.repeat(32768)],
  ['AGENTS.md', Buffer.from([255,254,65,0])], ['.living-context', 'occupied']]) {
  test('refuse collision or unsafe input: ' + name + ' (' + value.length + ' bytes)', t => {
    const { root, file, run } = project(t);
    fs.writeFileSync(file(name), value);
    assert.equal(run().status, 1);
    assert.deepEqual(fs.readdirSync(root), [name]);
    assert.deepEqual(fs.readFileSync(file(name)), Buffer.from(value));
  });
}

test('refuse a linked notes directory', t => {
  const { file, run } = project(t);
  fs.mkdirSync(file('other'));
  fs.symlinkSync(file('other'), file('.living-context'), 'junction');
  assert.equal(run().status, 1);
  assert.deepEqual(fs.readdirSync(file('other')), []);
});

test('keep notes out of normal Git staging', t => {
  const { root, run } = project(t);
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git('--version').error) return t.skip('Git unavailable');
  assert.equal(git('init', '-q').status, 0);
  assert.equal(run().status, 0);
  assert.equal(git('check-ignore', '.living-context/STATE.md').status, 0);
  assert.equal(git('status', '--porcelain').stdout.trim(), '?? AGENTS.md');
});
