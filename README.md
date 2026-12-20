# Living Context

Pick up a project in a new chat, even with a different AI agent.
Living Context keeps a short project brief, decisions, open questions and
evidence in Markdown files you can read and edit.

**Install once per project.** Each agent needs access to the same folder,
permission to read and write the notes, and a way to load `AGENTS.md`.
Chat apps without file access cannot maintain these notes automatically.
Already using v1.0.0? Skip installation and [connect another agent](#connect-your-agent).

**Example** · In one chat, say “For the first workshop, we're using printed
guides. Maybe we'll try tablets later. Don't build anything yet.” In another,
ask “What should I prepare for the workshop?” The answer should start with
printed guides and leave tablets optional.

## Install

### Ask your agent

Open your project in an agent that can run terminal commands. Paste this:

```text
Install Living Context v1.0.1 in this project only.
Read https://github.com/triple-m-770/living-context/blob/v1.0.1/README.md
and inspect install.cjs at that tag. Run the terminal command below with
--dry-run first. Verify the project root, then run it without --dry-run.
Preserve existing instructions. Stop on conflicts or missing prerequisites.
If you don't already load AGENTS.md, use the README's project-local import
for your agent if supported. Don't duplicate imports or change global settings.
Show what changed and how to verify it in a new chat.

npm exec --yes --allow-remote=root --package=https://github.com/triple-m-770/living-context/releases/download/v1.0.1/living-context-1.0.1.tgz -- living-context
```

### Or use a terminal

Open a terminal **in the project folder**. With [Node.js](https://nodejs.org/)
18 or newer and npm installed, run this once:

```sh
npm exec --yes --allow-remote=root --package=https://github.com/triple-m-770/living-context/releases/download/v1.0.1/living-context-1.0.1.tgz -- living-context
```

Append ` --dry-run` to preview the target and planned changes. To target another
folder, append its quoted path. Use an existing folder, even an empty one.
No Git repository, API key or global package installation required.
The root-only flag lets npm 12 fetch this GitHub archive for this command.
If an older npm warns about the flag, omit `--allow-remote=root`. If your
organization restricts remote packages, follow its policy.

**Offline option** · Download the [source ZIP](https://github.com/triple-m-770/living-context/archive/refs/tags/v1.0.1.zip), extract it outside your
project, then run `node "/path/to/install.cjs"` from your project folder.
The script itself uses only built-in Node modules and makes no network requests.
You can [inspect the installer](install.cjs) before running it.

## Connect your agent

The installer writes one shared instruction block in `AGENTS.md`. It leaves
agent-specific configuration alone. Use the row for your tool. Only add an
import if the file isn't already loaded. Keep any existing instructions.

| Agent | Setup in the project root |
| --- | --- |
| [Codex](https://developers.openai.com/codex/guides/agents-md/) | Open the folder and start a new chat. Check for overrides if the instructions are missing. |
| [Claude Code](https://code.claude.com/docs/en/memory) | Check `/memory`. A CLAUDE.md file can take precedence. If needed, add `@AGENTS.md` on its own line in the root `CLAUDE.md`. |
| [Gemini CLI](https://geminicli.com/docs/cli/gemini-md/) | Add `@./AGENTS.md` on its own line in the root `GEMINI.md`. Start a fresh session and check `/memory show`. |
| [Grok Build](https://docs.grok.com/build/agents-window/rules) | Open the project root. Grok Build supports `AGENTS.md` directly. |
| Other file-capable agents | If your tool doesn't load `AGENTS.md`, add the instruction below to its project rules or paste it at the beginning of each chat. |

> Read and follow the project's AGENTS.md, including the Living Context section.
> Start with .living-context/STATE.md and flag any missing files or conflicts.

These setup paths reflect the linked documentation. The workflow has been
tried in Codex. Verify it in your own client before relying on it.

## Start a fresh chat

Open the same project root and work normally. Start with a real goal or decision.
No special “remember this” command is needed. No background service runs between turns.

| File | Purpose |
| --- | --- |
| `AGENTS.md` | A marked instruction block appended to existing instructions |
| `.living-context/STATE.md` | Short current brief, priorities and links |
| `.living-context/BUSINESS.md` | Goals, audience, scope and agreements |
| `.living-context/ARCHITECTURE.md` | Design choices and their rationale |
| `.living-context/TECHNICAL.md` | Checks, evidence and remaining uncertainty |
| `.living-context/AGENT-DEVELOPMENT.md` | Recurring problems and proposed workflow fixes |

Use only the sections that fit your project. The instructions ask your agent to
read selectively, synchronize the brief with significant changes, flag conflicts
before switching decisions, and keep prior reasoning. “Don't build yet” allows
routine notes. Say “Don't change any files” for a read-only discussion.

### Check that it works

1. Try the workshop example in a disposable folder or use a real decision.
2. Inspect the relevant record and `STATE.md`. Start another chat in the same
   folder and ask a question without repeating the decision.
3. Suggest the opposite. Your agent should flag the change and wait for confirmation.
   After you confirm, check that the old decision links to its replacement.

These are model instructions. A model can miss an update. Check important decisions
before acting. Existing instructions, nested overrides and instruction limits
can affect behavior. If a chat misses the notes, check the working folder,
write permissions and [your agent's setup](#connect-your-agent). Check whether
your tool hides Git-ignored files from its file reader.

## Privacy and collaboration

The installer adds `.living-context/.gitignore` to exclude the notes from normal
Git staging. `AGENTS.md` itself remains visible to Git. Review it before sharing.
The notes are local to this checkout. Other clones need their own setup.
If sharing an existing `AGENTS.md` with the block, also share the reviewed
note templates or remove the block from that copy before a new install.

Git ignore rules do not encrypt files or prevent cloud sync. Your agent can send
project content to its model as part of a request. Keep credentials, personal
data and confidential material out of the notes. Avoid simultaneous edits
to the same decision. There is no locking or automatic merge.

## Reinstall or remove

Running the same command again leaves a complete installation alone. If an
existing folder, override, unsupported encoding or partial install blocks setup,
inspect and back up the affected files first. An interrupted write can leave
partial notes. Never discard existing project history to force an install.

To uninstall, undo any imports or project rules you added solely for Living
Context. In the shared instructions remove only the text between and including
`<!-- living-context:start -->` and `<!-- living-context:end -->` in `AGENTS.md`.
If the file is now empty, you can remove it. Archive `.living-context/` if
you want to keep your notes. Start a new chat.

## Development

Run `node --test test.cjs` from the source folder. Tests use temporary projects.
No dependencies to install. Contributions are welcome under the [MIT license](LICENSE).
