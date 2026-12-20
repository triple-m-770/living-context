# Living Context

Pick up a project in a new Codex chat without repeating the backstory.
Living Context gives Codex a short project brief and a place to record decisions,
open questions and evidence as you work. Everything is editable Markdown.

**Example** · In one chat, say “For the first workshop, we're using printed
guides. Maybe we'll try tablets later. Don't build anything yet.” In another,
ask “What should I prepare for the workshop?” The answer should start with
printed guides and leave tablets optional.

## Install

Open a terminal **in the project folder**. With [Node.js](https://nodejs.org/)
18 or newer and npm installed, run this once:

```sh
npm exec --yes --allow-remote=root --package=https://github.com/triple-m-770/living-context/releases/download/v1.0.0/living-context-1.0.0.tgz -- living-context
```

Append ` --dry-run` to preview the target and planned changes. To target another
folder, append its quoted path. Use an existing folder, even an empty one.
No Git repository, API key or global package installation required.
The root-only flag lets npm 12 fetch this GitHub archive for this command.
If an older npm warns about the flag, omit `--allow-remote=root`. If your
organization restricts remote packages, follow its policy.

**Prefer to ask Codex?** Open the project and paste this:

> Install Living Context from https://github.com/triple-m-770/living-context/releases/tag/v1.0.0
> in this project only. Inspect install.cjs first. Use the release command in
> the README with --dry-run, verify the target, then install. Preserve my existing
> instructions. Stop on conflicts or missing prerequisites. Show the files changed.

**Offline option** · Download the release source ZIP, extract it outside your
project, then run `node "/path/to/install.cjs"` from your project folder.
The script itself uses only built-in Node modules and makes no network requests.
You can [inspect the installer](install.cjs) before running it.

## Start a fresh Codex chat

Open the same project root in Codex and work normally. Start with a real goal
or decision. No special “remember this” command is needed. Codex needs permission
to read and edit the project. No background service runs between turns.

| File | Purpose |
| --- | --- |
| `AGENTS.md` | A marked instruction block appended to existing instructions |
| `.living-context/STATE.md` | Short current brief, priorities and links |
| `.living-context/BUSINESS.md` | Goals, audience, scope and agreements |
| `.living-context/ARCHITECTURE.md` | Design choices and their rationale |
| `.living-context/TECHNICAL.md` | Checks, evidence and remaining uncertainty |
| `.living-context/AGENT-DEVELOPMENT.md` | Recurring problems and proposed workflow fixes |

Use only the sections that fit your project. The instructions ask Codex to
read selectively, synchronize the brief with significant changes, flag conflicts
before switching decisions, and keep prior reasoning. “Don't build yet” allows
routine notes. Say “Don't change any files” for a read-only discussion.

### Check that it works

1. Try the workshop example in a disposable folder or use a real decision.
2. Inspect the relevant record and `STATE.md`. Start another chat in the same
   folder and ask a question without repeating the decision.
3. Suggest the opposite. Codex should flag the change and wait for confirmation.
   After you confirm, check that the old decision links to its replacement.

These are model instructions. A model can miss an update. Check important decisions
before acting. Existing instructions, nested overrides and instruction limits
can affect behavior. If a chat misses the notes, check the working folder,
write permissions and [Codex instruction discovery](https://developers.openai.com/codex/guides/agents-md/).

## Privacy and collaboration

The installer adds `.living-context/.gitignore` to exclude the notes from normal
Git staging. `AGENTS.md` itself remains visible to Git. Review it before sharing.
The notes are local to this checkout. Other clones need their own setup.
If sharing an existing `AGENTS.md` with the block, also share the reviewed
note templates or remove the block from that copy before a new install.

Git ignore rules do not encrypt files or prevent cloud sync. Codex can send
project content to its model as part of a request. Keep credentials, personal
data and confidential material out of the notes. Avoid simultaneous edits
to the same decision. There is no locking or automatic merge.

## Reinstall or remove

Running the same command again leaves a complete installation alone. If an
existing folder, override, unsupported encoding or partial install blocks setup,
inspect and back up the affected files first. An interrupted write can leave
partial notes. Never discard existing project history to force an install.

To uninstall, remove only the text between and including
`<!-- living-context:start -->` and `<!-- living-context:end -->` in `AGENTS.md`.
If the file is now empty, you can remove it. Archive `.living-context/` if
you want to keep your notes. Start a new chat.

## Development

Run `node --test test.cjs` from the source folder. Tests use temporary projects.
No dependencies to install. Contributions are welcome under the [MIT license](LICENSE).
