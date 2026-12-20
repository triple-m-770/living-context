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
