#!/usr/bin/env node
'use strict';

// Local, opt-in journal. No project imports, sync calls, or network access.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { InputError, check, parse, registry } = require('./local.cjs');
const { view, commit } = require('./career.cjs');

const example = {
  project: 'studio', key: 'proof', date: '2025-04-10', kind: 'delivery',
  contribution: 'Checked the proof size', assistance: 'Designer prepared layouts',
  outcome: 'Corrected the trim before printing', skills: ['Proofreading'],
  basis: 'reported', source: 'My project review'
};
const help = `Living Context · optional private experience journal

Register the project on this computer first. Use the project ID, e.g. studio.
Run node personal/journal.cjs followed by one of these commands.

  career [PROJECT]      Read private examples
  skills [PROJECT]      Find skills with linked evidence
  history PROJECT/KEY   Inspect all versions for an example
  capture               Read one new example from standard input as JSON
  revise PROJECT/KEY VERSION    Correct it using a complete JSON example
  approve PROJECT/KEY VERSION   Replace approved draft wording using JSON
  revoke PROJECT/KEY VERSION    Remove approval
  withdraw PROJECT/KEY VERSION  Hide this example but retain its history
  cv [PROJECT]          Show only approved bullet text
  portfolio [PROJECT]   Show only approved portfolio text

Filter career or skills with --skill NAME, --since YYYY, --until YYYY or --page N.
Use your own dates, contribution, outcome and evidence. Choose delivery, practice
or learning for kind and reported or artifact for basis. Exclude confidential data.
Fictional input for capture, assuming a registered studio project
${JSON.stringify(example)}

Approve only after reviewing the exact wording for each audience. Example input
${JSON.stringify({bullet:'Checked print proofs and caught a trim issue.',portfolio:'Reviewed a print run before production.'})}

Approving replaces the entire set of approved text. Revising clears approval.
Nothing is published. Keep ~/.living-context/career private. Local files are
plain text and may be visible to backup software or an assistant you give access.`;

async function run([cmd, ...args]) {
  if (!cmd || cmd === '--help' || cmd === 'help') return help;
  const readOnly = ['career', 'skills', 'history', 'cv', 'portfolio'].includes(cmd);
  check(readOnly || ['capture', 'revise', 'approve', 'withdraw', 'revoke'].includes(cmd),
    'Unknown command. Run with --help.');
  const home = path.join(os.homedir(), '.living-context');
  check(fs.existsSync(path.join(home, 'directory.json')), 'Register a project before using the journal. Run with --help.');
  const {projects} = registry(home);
  if (readOnly) return view(home, projects, cmd, args);
  let body = null;
  if (['capture', 'revise', 'approve'].includes(cmd)) {
    check(!process.stdin.isTTY, 'Pipe a single JSON object on standard input.');
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      input += chunk;
      check(Buffer.byteLength(input) <= 16384, 'Use a short evidence record.');
    }
    body = parse(input);
  }
  return commit(home, projects, cmd, args, body);
}

run(process.argv.slice(2)).then(result => console.log(result)).catch(error => {
  console.error(error instanceof InputError ? error.message :
    'Cannot complete the journal operation. Check history, file permissions and hard-link support.');
  process.exitCode = 1;
});
