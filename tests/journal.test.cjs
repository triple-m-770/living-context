'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const entry = {
  project: 'test', key: 'launch', date: '2025-02-02', kind: 'delivery',
  contribution: 'Reviewed prototype', assistance: 'AI wrote patch',
  outcome: 'Trial reached four users', skills: ['Testing'],
  source: 'Meeting note 4', basis: 'reported'
};
const wording = { bullet: 'Reviewed a prototype.', portfolio: 'Evaluated an early release.' };

function sandbox(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-career-'));
  t.after(() => {
    assert.equal(path.dirname(cwd),path.resolve(os.tmpdir()));
    assert.match(path.basename(cwd),/^lc-career-/);
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  const file = path.join(__dirname, '..', 'personal', 'journal.cjs');
  const env = {...process.env, USERPROFILE: cwd, HOME: cwd};
  const home = path.join(cwd, '.living-context');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'directory.json'),
    JSON.stringify({ projects: [{ id: 'test', name: 'Trial' }], people: [] }));
  const run = (args, body, ok = true) => {
    const r = spawnSync(process.execPath, [file, ...args.split(' ')], {
      cwd, env, input: body === undefined ? '' : JSON.stringify(body),
      encoding: 'utf8', windowsHide: true, timeout: 10000
    });
    assert.ifError(r.error);
    assert.equal(r.signal, null);
    assert.equal(r.status === 0, ok, args + ' — ' + r.stderr + r.stdout);
    return r.stdout;
  };
  run.home = home;
  return run;
}

function noPrivateText(text) {
  for (const value of [entry.contribution, entry.assistance, entry.outcome, entry.source]) {
    assert.ok(!text.includes(value), 'Leaked raw evidence: ' + value);
  }
}

test('separate personal and AI work, disclose only expressly approved wording', t => {
  const run = sandbox(t);
  run('capture', entry);
  const privateView = run('career');
  assert.ok(privateView.includes(entry.contribution));
  assert.ok(privateView.includes(entry.assistance));
  assert.match(run('skills'), /Testing/i);
  noPrivateText(run('cv') + run('portfolio'));
  run('approve test/launch 1', { bullet: wording.bullet });
  const cv = run('cv'), portfolio = run('portfolio');
  assert.ok(cv.includes(wording.bullet));
  assert.ok(!portfolio.includes(wording.bullet));
  noPrivateText(cv + portfolio);
});

test('replays do not duplicate, overwrite or silently reapprove a correction', t => {
  const run = sandbox(t);
  const corrected = { ...entry, outcome: 'Trial reached two users' };
  run('capture', entry);
  run('capture', entry);
  run('capture', corrected, false);
  run('approve test/launch 1', wording);
  run('capture', entry);
  run('revise test/launch 1', corrected, false);
  assert.ok(run('cv').includes(wording.bullet));
  assert.ok(run('portfolio').includes(wording.portfolio));
  run('revise test/launch 2', corrected);
  run('approve test/launch 2', wording, false);
  const latest = run('career'), history = run('history test/launch');
  assert.ok(latest.includes(corrected.outcome) && !latest.includes(entry.outcome));
  assert.ok(history.includes(entry.outcome) && history.includes(corrected.outcome));
  assert.ok(!run('cv').includes(wording.bullet));
  assert.ok(!run('portfolio').includes(wording.portfolio));
});

test('withdrawal hides a once approved example and keeps its history', t => {
  const run = sandbox(t);
  run('capture', entry);
  run('approve test/launch 1', wording);
  run('withdraw test/launch 1', undefined, false);
  run('withdraw test/launch 2');
  assert.ok(!run('cv').includes(wording.bullet));
  assert.ok(!run('portfolio').includes(wording.portfolio));
  assert.ok(run('history test/launch').includes(entry.contribution));
});

test('reject unknown projects, invalid facts, unsafe keys and injected approval', t => {
  const run = sandbox(t);
  for (const invalid of [
    { project: 'unknown' }, { date: '2025-02-30' }, { key: '../escape' },
    { contribution: '' }, { basis: 'guessed' }, { approved: true },
    { source: 'owner@example.test' }, { source: 'password=placeholder' },
    { contribution: 'A'.repeat(16400) }
  ]) run('capture', { ...entry, ...invalid }, false);
  run('approve test/missing 1', wording, false);
  assert.ok(!run('career').includes(entry.contribution));
});

test('skill filters only return the requested examples and labels', t => {
  const run = sandbox(t);
  run('capture', {...entry, skills:['Testing','Writing']});
  run('capture', {...entry, key:'sample', date:'2024-08-01', skills:['Planning']});
  const filtered = run('skills test --skill testing --since 2025 --until 2025');
  assert.match(filtered,/Testing/);
  assert.doesNotMatch(filtered,/Writing|Planning/);
  assert.match(run('career --until 2024'),/test\/sample/);
  assert.doesNotMatch(run('career --until 2024'),/test\/launch/);
  run('career --page 2',undefined,false);
});

test('revoke approval without losing evidence, refuse a broken history', t => {
  const run = sandbox(t);
  run('capture', entry);
  run('approve test/launch 1',wording);
  run('revoke test/launch 2');
  noPrivateText(run('cv') + run('portfolio'));
  assert.doesNotMatch(run('cv'),/Reviewed a prototype/);
  assert.match(run('career'),/Reviewed prototype/);
  const file=path.join(run.home,'career','test.launch.00000001.json');
  const first=JSON.parse(fs.readFileSync(file,'utf8'));
  first.data.contribution='Altered';
  fs.writeFileSync(file,JSON.stringify(first));
  run('cv',undefined,false);
  run('approve test/launch 3',wording,false);
});

test('help works without a directory and reads do not create the journal', t => {
  const run = sandbox(t);
  run('career');
  assert.deepEqual(fs.readdirSync(run.home),['directory.json']);
  fs.unlinkSync(path.join(run.home,'directory.json'));
  assert.match(run('--help'),/private experience journal/);
  run('capture',entry,false);
  assert.deepEqual(fs.readdirSync(run.home),[]);
});
