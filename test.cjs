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
