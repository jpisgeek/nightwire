# Install nightwire

## You need

- Herdr 0.1.18 or later. Start it one time before you install.
- macOS or Linux with `sh`. Windows with Git for Windows has been tested but
  isn't supported yet: see [Windows](#windows).

## Steps

1. Clone this repo (or copy the folder) to the machine.
2. Run the install script:

   ```sh
   sh nightwire/install.sh
   ```

   The script copies these files into `~/.config/herdr-app` (or
   `$HERDR_APP_HOME`):
   - `layouts/nightwire.json` and `layouts/nightwire.svg`
   - `themes/nightwire.json`
   - ten mods: `nightwire-sidebar`, `-status`, `-pane`, `-home`,
     `-agent-list`, `-more`, `-agents`, `-machines`, `-fleet` and `-exchange`

   It then checks each mod and switches Herdr to the layout.

3. To go back to your previous layout, press Ctrl-Shift-L.

The script never overwrites. If one of these names already exists, it stops and
copies nothing. To replace an earlier install, see [Update](#update).

## Update

From the folder that holds your clone:

```sh
git -C nightwire pull
sh nightwire/install.sh --update
```

The script moves your current Nightwire layout, theme and mods to
`~/.config/herdr-app/nightwire-backups/<time>/`, copies in the new ones,
checks each mod and switches to the layout. Nothing is deleted. Your
`machine.js` in each mod is kept, so your machine names and colours carry
over. `nightwire-exchange.json` and `keys.json` are left alone. If you
edited the layout, the theme or a mod's code yourself, copy those changes
over from the backup folder.

If an agent added Nightwire from the herdr.dev gallery and kept the
`nightwire` names, clone the repo and run the same two commands. If it
renamed anything, the script won't find those files; ask the agent to update
them from the repo instead.

To go back, switch to another layout, then copy the files from the backup
folder back into `~/.config/herdr-app`.

## Name your machines

Machines show their `hc machine ls` name in a colour picked from that name. To
give them short names and fixed colours, edit the `MACHINES` map in
`machine.js`:

```js
export const MACHINES = {
  "": { label: "laptop", host: "my-laptop", color: "ansi2" },
  "build-box-01": { label: "build", color: "ansi4" },
};
```

Key `""` is this computer. `host` is the name the status bar and tooltips use.
Colours are theme names (`ansi0`–`ansi15`, `accent`, ...).

There are four identical copies of `machine.js`, in
`mods/nightwire-sidebar`, `mods/nightwire-status` and
`mods/nightwire-pane` and `mods/nightwire-fleet`, because Herdr mods cannot import from each other.
Change all four. Herdr loads the change immediately.

## Exchange panel (optional)

The Exchange panel is a read-only view of an agent-exchange Git repo: the
record agents hand work through (briefs, verdicts, approvals, receipts). It
lists open handoffs, the latest verdicts and recent commits, and shows a
file when you click its row. It reads the working tree, so files an agent
wrote but hasn't committed yet appear too, marked `uncommitted`, with their
count under the header. Next to that count it shows whether the branch has an
upstream and how far it is ahead or behind as of the last fetch (`local only`
when there is none). It runs `git` (ls-files, status, log, grep, show), plus
`stat` for the times of uncommitted files and `cat` to show one. It never
writes, fetches or pushes, except through the optional Tasks section below.

It stays out of sight until you point it at a repo. Create
`~/.config/herdr-app/nightwire-exchange.json`:

```json
{ "machine": "my-studio", "path": "git/agent-exchange" }
```

`machine` is a name from `hc machine ls`; leave it out for this computer.
`path` is absolute, or from that machine's home. Point it at the checkout
agents write into, even when the repo also has a remote: a remote only holds
what has been pushed. Within 30 seconds an
Exchange switch appears in the status bar and the More menu. The panel
reads this layout:

```text
workspaces/<to>/in/from-<from>/<handoff>/syn.md | syn-ack.md | ack.md
workspaces/<id>/out/<project>/...verdict... or ...review...
```

A handoff is open with only `syn.md` and claimed with `syn-ack.md`. It is
closed with `ack.md`, or with a `syn-ack.md` whose frontmatter has
`status: done`, as the exchange's AGENTS.md says. A `syn-ack.md` with
`status: declined` keeps the handoff in the open list, shown as declined,
until the sender writes `ack.md`. A claimed or declined row also shows its
lead, such as `t3z on my-studio`, from the `terminal` and `host` lines in the
frontmatter of `syn-ack.md`. The lead
templates write those lines, so `hc get` can tell whether that lead is still
live and `hc send` can reach it. A verdict's text comes from a `verdict:` frontmatter line or
its first line containing PASS or FAIL.

### Tasks (optional)

The Exchange panel can also list the exchange's `TASKS.md` and close tasks
in it. It stays off until you add `tasks` to the same file:

```json
{ "machine": "my-studio", "path": "git/agent-exchange", "tasks": { "lead": "t12" } }
```

`TASKS.md` holds Markdown tables with this header, one row per task:

```text
| status | id | owner | updated | title | links |
```

`status` is `open`, `doing`, `waiting-<name>`, `parked`, `done` or
`dropped`; `updated` is a UTC date (`YYYY-MM-DD`); `links` are
comma-separated, so write a comma inside a URL as `%2C`; `\|` is a pipe inside a cell. The section groups rows as
Waiting on you (any `waiting-*` status, with its count as a badge; set
`"waiting": "waiting-<name>"` to pick one), Doing, Open and Parked. Done and
dropped rows are hidden. Clicking a row opens its first link: a URL in your
browser, a path or commit under the row. A row with no link shows
`TASKS.md` from that row on.

**Done** and **Drop** each need a second click within four seconds. Closing
a task pushes one commit to the exchange's remote, and your checkout picks it
up on its next pull. The panel fetches the branch's upstream, takes
`TASKS.md` from the fetched tip (not from your working file), changes that
row's status and updated date and nothing else, and makes the commit
`tasks: <id> done` or `tasks: <id> dropped` on that tip with Git's plumbing,
using your Git identity. It pushes that commit with
`--force-with-lease`, so if anyone pushed in the meantime the remote refuses
and the panel says `TASKS.md changed on the remote; refresh and try again`.
Your checkout's HEAD, index, files, branch and any rebase in progress are
left as they are; until you pull, the row shows "done on remote; pull to
update" (or "dropped on remote"). If the push fails in a way that could
have come after it reached the remote, a timeout for example, the panel
asks the remote and reports the commit as pushed if it is there. The fetch
doesn't write `FETCH_HEAD`, so it can't disturb another agent's pull in the
same checkout. It refuses while HEAD is not on a branch (during a rebase, for
example), when the branch has no remote upstream, or when the row is not in
the remote's `TASKS.md`; in each case nothing changes. Apart from
temporary files in the Git folder, which it removes, the fetch and the push
are the only writes the panel makes.

**Scan** (macOS and Linux) runs the exchange's own `bin/tasks-scan --exchange <path>`, a read-only check that
prints JSON findings (`{"findings": [{"kind", "id", "owner", "reason",
"path"}], "skipped": [...]}`), and lists them, with any checks it skipped on
one line. **Go investigate** on a finding, after a second
click, sends one `hc send <lead> "<id>: <reason>"` to the `lead` address;
without `lead` the button isn't shown. It starts no agents.

Tasks is a section of the Exchange panel rather than a mod of its own, so it
shares the panel's settings file, machine and switch. The row logic is in
`mods/nightwire-exchange/tasks.js`; `node extras/test-tasks.mjs` tests it
against throwaway Git repos.

## Subscriptions (optional)

The status bar can show how much of your Claude and Codex subscription limits
is still free, for example `Claude 41% · Codex 89%`, and which tool to start
new work on. It reads the numbers from
[CodexBar](https://github.com/steipete/CodexBar). Nightwire does not sign in
anywhere itself.

1. Install CodexBar from its [official releases](https://github.com/steipete/CodexBar/releases)
   and sign in to the tools there. Check that `codexbar usage --provider both`
   works in a terminal.
2. Create `~/.config/herdr-app/nightwire-subscriptions.json`:

```json
{ "producer": "nightwire", "intervalSeconds": 300, "timeoutSeconds": 60, "codexbar": "codexbar" }
```

`producer` says who writes the data:

- `nightwire`: the status bar runs `codexbar usage --provider both --format json --no-color`
  (and `codexbar --version`) every `intervalSeconds`, and writes the result to
  `~/.local/state/nightwire/subscriptions.json` (mode 0600). It keeps only
  the usage windows, reset times and plan names; it drops the account email
  and other identity fields.
- `swamp`: another job writes that same file; Nightwire only reads it.
- `off`, or no settings file: nothing runs and the chip is hidden.

`codexbar` is a command name or an absolute path. An optional `rules` object
sets the thresholds (`nearPercent` 80, `atPercent` 95), how old data can be
(`staleAfterSeconds` 900), and the free share each role needs
(`roles.lead.needsHeadroom` 40, `worker` 25, `reviewer` 10).

The chip shows each tool's free share in green, yellow when near its limit,
and red at it. It shows a grey `?` when a tool's data is missing or old.
Click it for the windows, reset times, plan, and the suggested tool for lead,
worker and reviewer work. With `producer: "nightwire"` and no `codexbar` on
the PATH, the chip says "Install CodexBar" and links to it. If the data was
written by a different producer than the settings name, the chip says
"no data" until the named producer writes. So after you switch producers,
the chip can show "no data" for up to one interval.

## Role templates (optional)

`extras/templates` holds `lead`, `worker` and `reviewer` roles for Codex, Claude
Code, Copilot CLI and Antigravity CLI (`agy`), and `worker` and `reviewer` roles
for Pi. The roles follow the same exchange workflow. Install them on each
machine whose agents start helpers:

```sh
sh extras/deploy-templates.sh             # this computer
sh extras/deploy-templates.sh my-studio   # another machine (macOS or Linux)
```

The script writes to the folder herdr-core reads on that machine:
`$XDG_CONFIG_HOME/herdr-core/templates` when herdr-core runs with
`XDG_CONFIG_HOME` set, else `~/.config/herdr-core/templates`. It asks herdr-core
through `hc exec`, so your shell's own `XDG_CONFIG_HOME` does not matter. Then
it checks that `hc templates` there lists every template it installed. If one
is missing, it names it and the folder, and exits with an error.

Then `hc run --bg --name review --label role=reviewer reviewer "<task>"`
starts a reviewer with its instructions. The lead template opens with a
six-step routine that puts the record-keeping first and ends each helper
when its part is done (a worker stays until its worktree is merged). It also
says which exchange paths to write, so its records show in the Exchange panel.
A lead claims a brief with its Herdr terminal and host in `syn-ack.md`. Before
it takes a brief that another lead claimed, it checks that lead with `hc get`,
and takes the brief only if that lead is gone. When the task is done, the lead
sets `status: done` in `syn-ack.md` with the receipt or its path. It does not
write `ack.md`: the operator writes that.
Change it in
`extras/templates/lead.md` to fit your exchange. Running the script again
replaces the installed templates with the current ones. The fleet strip shows sub-agents
under the session that started them, with their `role` label. A blocked one comes first and shows how
long it has waited, such as a helper at a folder-trust prompt. The plain
templates run Codex by default.

`claude-lead`, `claude-worker` and `claude-reviewer` are the same three roles
run by Claude Code, `copilot-lead`, `copilot-worker` and `copilot-reviewer`
run them with GitHub Copilot CLI, and `agy-lead`, `agy-worker` and `agy-reviewer`
run them with Antigravity CLI (`agy`). `pi-worker` and `pi-reviewer` run two
of them with Pi; Pi has no lead template. The script installs a family only when its CLI
is on that machine's PATH (see below). A lead starts
helpers of its own agent, and can start a helper of another agent by its
template name. To make the plain names `lead`, `worker` and `reviewer` run
Claude Code, Copilot or Antigravity instead of Codex, add `--agent claude`,
`--agent copilot` or `--agent agy`; run it again with `--agent codex` (the default) to switch back.
`--agent pi` installs only `worker` and `reviewer`, and leaves an installed
`lead` as it is:

```sh
sh extras/deploy-templates.sh --agent claude             # this computer
sh extras/deploy-templates.sh --agent agy                # this computer (Antigravity CLI)
sh extras/deploy-templates.sh --agent copilot my-studio  # another machine
sh extras/deploy-templates.sh --agent pi                 # worker and reviewer only
```

When it installs the plain names, the script says which agent they run. When
it skips them, it says so, and any plain names already installed stay as they
are. Either way, the `claude-`, `copilot-`, `agy-` and `pi-` names still run their own
agent. With `--agent pi` it says:

```text
lead was not installed: pi has no lead template; an installed lead stays as it is
worker and reviewer run pi; lead is left as it is
```

**Which templates it installs.** There are five families: `codex`, `claude`,
`copilot`, `agy` and `pi`. The plain names `lead`, `worker` and `reviewer` belong to
the `--agent` family (default `codex`); `codex` has no other templates.
By default the script installs a family only when its CLI is on PATH,
and prints one line for each family it skips:

```text
skipped copilot-lead, copilot-reviewer, copilot-worker: copilot is not on PATH
skipped lead, reviewer, worker: codex is not on PATH
lead, worker and reviewer were not installed; installed ones are left as they are
```

So with the default `--agent codex`, a machine without Codex gets no plain
names. Give `--agent` the CLI it has, such as `--agent claude`. To choose the
families yourself, found or not, use `--agents`:

```sh
sh extras/deploy-templates.sh --agents claude,copilot              # only these two
sh extras/deploy-templates.sh --agent claude --agents claude       # claude-* and the plain names
```

The script checks PATH with `hc exec` on the machine it installs on, so it
sees the PATH that herdr-core starts templates with there, not your shell's.
These can differ: a core started without your login profile can have only
`/usr/bin:/bin`. If the script cannot check PATH with `hc exec` there, it
stops before it installs anything.

The script never deletes a template. At the end, it checks every template in
that machine's templates folder, yours too, and reports each CLI that is not on
PATH, with the templates that use it:

```text
not on PATH: agy, used by agy-lead, agy-reviewer, agy-worker; left in place
```

To remove one, delete its file from that templates folder (the script prints it).
Herdr Core 0.1.23 lists a template whose CLI is missing in `hc templates` with
no reason, so the `not on PATH` lines are the check for that.

The optional `--codex-commits` flag to `sh extras/deploy-templates.sh` is off
by default. It gives installed Codex leads and workers in a linked worktree
write access to the worktree's own Git directory and the shared `objects`,
`refs` and `logs/refs` directories, creating `logs/refs` if needed. The agent
can change shared object data and move other branches. It can also change
which hooks and settings Git uses in that worktree, so a Git command you run
there could run its code. Git prints a harmless `packed-refs.lock` error
after a successful commit; deleting a branch and `git gc` still fail.
Reviewers remain read-only; plain clones, folders outside Git and failed Git
lookups get no extra access. To take the access back, run the script again
without the flag, with the Codex templates included.

Codex's leads and workers ask you before they act. The Claude Code, Copilot and
Antigravity leads and workers don't: they run without prompts, so a lead can
direct its helpers, and are started without the commands that can lose work or
reach past the task:

| Role | Claude Code | Copilot CLI | Antigravity CLI (`agy`) |
|---|---|---|---|
| lead, worker | `--permission-mode bypassPermissions`; no `git push`, `git merge`, `git reset`, `rm`, `kill`, `pkill` or `killall` | `--allow-all-tools`; the same commands denied | `--settings` with `toolPermission: always-proceed`, `agentMode: accept-edits`, `allowNonWorkspaceAccess: true`, `enableTerminalSandbox: false`; the same commands denied |
| reviewer | only read-only `git` commands, `hc` and tools such as `od`, `shasum`, `wc` and `diff`; no Edit or Write | the same | `--settings` with `toolPermission: request-review`, `enableTerminalSandbox: false`, `read_file(*)`, the same read-only commands allowed, and `write_file(*)` plus `rm` and mutating `git` commands denied |

Each Claude Code rule has a second form, such as `git * push*`, because
`Bash(git push*)` alone does not match `git -C <path> push`. Copilot's deny
rules match that form already. Antigravity passes its rules inline via
`--settings` (session-only, never written to
`~/.gemini/antigravity-cli/settings.json`), with plain-space and
`[[:space:]]` regex forms so `git -C <path>` matches too. The `agy` templates leave
Antigravity's terminal sandbox off (`enableTerminalSandbox: false`) because
inside the sandbox a worker cannot write a worktree's Git data in the main
repo's `.git`, write exchange records outside its workspace, or reach
`herdr-core` with `hc`. (On Windows, `agy`'s `--sandbox` also requires
Windows 11 24H2 with the August 2026 update or later; on older builds it has no
effect.) These are tool rules, not a sandbox: a worker can still change files
outside its worktree. Use Codex where you need a sandbox.

Pi has no sandbox, no permission prompts and no deny rules. `pi-worker`
(`pi --no-approve`) can run any command your user can, so run it only in a
disposable VM or container. `--no-approve` skips Pi's project-trust question
and does not approve the project's `.pi` content. `pi-worker` still loads your
own Pi extensions and settings. `pi-reviewer` loads your Pi settings, which
give its provider and model. Both read the project's `AGENTS.md` and
`CLAUDE.md`. `pi-reviewer` starts Pi with
only its `read`, `grep`, `find` and `ls` tools, and with no extensions, skills,
prompt templates or MCP servers. Pi's tool list limits it, not a sandbox. It
cannot run `git` or `hc`, so the lead gives it the full commit ID, the diff as
a file and a folder that holds that commit. It prints its verdict on its
screen, and the lead reads it with `hc read`. Herdr reports no model for any
agent, so the panels show none; Pi uses the model in its own settings unless
you add `--model` to the template's `command:` line.

One Herdr space per project, with its lead in its own tab. Start the lead
from inside the project's space, in the project's repo or a worktree, never
in the exchange: agents reach exchange records by path. If you started it
outside Herdr, give it a tab and name the tab `lead · <task>`:

```sh
herdr-app do terminal.keep '{"terminal":"<t>","place":"tab"}'
```

The lead's helpers don't get tabs or panes of their own. They are listed
under the lead as "Helpers of …", which is also how the phone app shows them,
named `<role>-<what>` with `-r<n>` for review rounds, such as
`review-panel-r1`.

Known limits:
- Copilot can drop a helper's first message. The lead checks each new helper
  and sends its task again one time.
- Claude Code and Antigravity CLI (`agy`) ask you to trust each new folder, and
  a trusted folder does not cover the folders inside it. A Claude or `agy`
  helper in a new worktree waits at that prompt; the lead tells you and does
  not answer it. Copilot's trust covers the folders inside a trusted folder.
- Antigravity CLI (`agy`) needs its default Enter-to-submit keybinding
  (`cli.enter`) so `hc send` submits messages instead of inserting a newline.
- The `agy` rules were tested on Windows (agy 1.5.24); they have not been run
  on macOS or Linux, where agy matches commands differently.
- Copilot's shell check reads `hc kill <t>` as the system `kill` and blocks it.
  A Copilot lead lists the helpers it could not end; they end when the lead ends.
- Copilot commits only with its own `Co-authored-by: Copilot` line.
- Pi must report its status to Herdr. If you set `PI_PROGRAM_STATUS=0`, a Pi
  helper's first message is not sent.
- In interactive Pi, a message that starts with `!` runs as a shell command,
  also in `pi-reviewer`. A message that starts with a Pi command that takes
  an argument, such as `/name` or `/model`, runs it with the rest of the text
  as its argument. A message that is only a command word, such as `/quit` or
  `/new`, runs that command. `hc send` wraps
  the text in an `<hc ...>` tag only when an agent terminal sends to an agent,
  and never when `notes = false` is set in Herdr Core's `config.toml`. Text
  from a plain shell or a script, and every message when notes are off,
  reaches Pi as typed. So never start text sent to a Pi helper with `!` or `/`.
- Pi draws a tool call before it runs it. In `pi-reviewer`, a refused call
  still shows on the screen as a command line or an edit diff, followed by
  `Tool <name> not found`. The call did not run.
- If ripgrep and fd are not on PATH, Pi downloads them from GitHub on first
  use. Install them first, or set `PI_OFFLINE=1` in the environment that
  herdr-core starts templates with.
- End a Pi helper with `hc kill <t>` (or `hc keys <t> ctrl+d`). Do not rely
  on a sent `/quit`: it is wrapped, and then not a command, only when an agent
  terminal sends to an agent; otherwise Pi runs it.

`sh extras/test-deploy-templates.sh` checks the script against a stand-in
`hc`, without touching your templates.

## Windows

Tested with Herdr 0.1.20 and Git for Windows 2.56 on Windows Server 2025; not
supported yet.

- Herdr needs the Microsoft Visual C++ x64 runtime, which Server Core doesn't
  include.
- Run `sh nightwire/install.sh` from Git Bash in a terminal in your desktop
  session. Over SSH, `herdr-app check` can't open its window, so the script
  copies everything and then says the mods were not checked.
- The Exchange panel, Tasks included, runs its non-Git commands through Git
  for Windows' own shell, so Git's `usr\bin` doesn't need to be on `PATH`.
  That needs Git 2.47 or later, which can name its shell. A
  task's URL opens through `explorer.exe`, for http and https links only.
- If you cloned v1.4 or earlier on Windows with Git's default
  `core.autocrlf=true`, `git pull` leaves most files with CRLF line endings,
  and `install.sh --update` copies them that way. They work, but to get LF
  files as the repo has them, run this once after the pull and before
  `install.sh --update` (or run `--update` again afterwards). It discards
  any local changes in the clone:

  ```sh
  git -C nightwire rm -r --cached -q . && git -C nightwire reset -q --hard
  ```

- An exchange on another machine that runs Windows (`"machine"` in the
  config) can't close a task once `TASKS.md` is over about 30,000
  characters: Windows limits the length of a command line.
- Scan doesn't run on Windows, so the panel doesn't offer it there. There is no `hc` command either, only
  `herdr-core`, which the role templates and `deploy-templates.sh` assume.

## Neovim colors (optional)

`extras/nvim/colors/nightwire.lua` is a Neovim colorscheme with the same
colors as `themes/nightwire.json`: the Static Noir ANSI colors for code,
cyan for focus (current line number, titles, the statusline in normal mode),
hot pink for activity (search, matches, the statusline in insert mode), and
the theme's blocked and done colors for errors and OK diagnostics. It also
colors mini.statusline, Telescope, which-key, gitsigns, nvim-cmp, fidget,
harpoon, oil and render-markdown, and sets the 16 `:terminal` colors.
Tested with Neovim 0.11.

Copy it into your Neovim config:

```sh
mkdir -p ~/.config/nvim/colors
cp extras/nvim/colors/nightwire.lua ~/.config/nvim/colors/
```

Then load it at the end of your `init.lua`, after any plugin manager setup,
and remove any other `colorscheme` line:

```lua
vim.o.termguicolors = true
vim.cmd.colorscheme 'nightwire'
```

The background is transparent, so Herdr's smoky panes show through as they
do behind the shell. For a solid `#0a0a0a`, add
`vim.g.nightwire_transparent = false` above those lines. To update, copy the
file again. `nvim --headless -u NONE -l extras/test-nvim-colors.lua` checks
it against `themes/nightwire.json`.

## Optional shortcuts

`keys.nightwire.json` holds two shortcuts for this layout: Cmd-Shift-H
shows the home screen and Cmd-Shift-J shows the work area. To use them, add its
`"layout:nightwire"` section to your `~/.config/herdr-app/keys.json`.
The script does not edit `keys.json`, because any edit makes the whole file
yours and Herdr stops updating its default shortcuts.

## Remove

Switch to another layout, then delete the files that step 2 copied, and
`nightwire-backups` if you have updated before.

## Previous names

Nightwire is the permanent name of the former local Fleet Noir design. It installs under `nightwire` with its own mods and theme. Keep the previous layout outside the active layouts folder as a rollback copy.
