# Testing notes

A notebook of test flows that have worked on Nightwire, written down so the
next person can copy them. It isn't a gate or a checklist you must finish.
When a flow helps you, add it here with the commands and what a good result
looks like. When one stops working, fix it or delete it.

Each entry says where it came from, so you can tell how fresh it is.

## 1. Check every mod

`herdr-app check` loads a mod once and reports load and render errors. Run it
on the repo copy before you install, and on the installed copy after.

```sh
for m in mods/nightwire-*; do
  herdr-app check "$m" >/dev/null 2>&1 && echo "pass $m" || echo "FAIL $m"
done
```

A good run prints 10 `pass` lines. A `WARN ... stranded script tasks` line
under some mods is check unloading their timers, not a fault. For the detail
on a failure, run `herdr-app check mods/<name>` on its own. It needs a
desktop session: over plain SSH it reports `headless`.

The Exchange Tasks logic has its own tests: `node extras/test-tasks.mjs` should
end with `all passed`.

The claim reading behind the lead shown on a claimed row, and behind the
handoff state that `status: done` (closed) or `status: declined` (declined)
gives, has its own tests:
`node extras/test-claims.mjs` should end with `all passed`. It runs the panel's
`git grep` on sample `syn-ack.md` files in a temporary repo.

*Added with the lead terminal in syn-ack.md. The status checks came with the change that has the lead close with `status: done`.*

*Used for v1.4.3 on the Studio and the Air.*

The subscription chip's logic has its own tests too:
`node extras/test-subscriptions.mjs` should end with `all passed`. It turns
`extras/fixtures/subscriptions/codexbar-0.85.0-both.json` into a cache and
compares it with `expected-both.json` (now 2026-12-08T17:12:00Z, default
rules, run in UTC). After a deliberate change to the rules, rewrite that file
with `--write-expected` and read the diff before you keep it. New CodexBar
samples go in the same folder with the email replaced by `user@example.com`.

*Added with the subscription chip.*

The agent panels show a Pi agent as they show a Claude Code agent:
`node extras/test-agent-status-pi.mjs` should end with `all passed`. It loads
the agent list, fleet, pane header and sidebar mods unchanged, with stand-ins
for their `herdr` and `gpui` imports, and draws the same idle, working, done,
blocked, error and finished records with app `pi` and app `claude-code`. The
two must draw the same, apart from the program's name and icon.
`sh extras/test-deploy-templates.sh` covers the `pi` family too: found and
missing, `--agents pi`, `--agent pi` without a lead, and the never-delete
report.

*Added with the Pi worker and reviewer templates.*

`sh extras/test-deploy-templates.sh` also plays herdr-core with its own
`XDG_CONFIG_HOME`: none, a custom folder, a relative one (ignored), your shell's
own (not used) and one on another machine. Each install must land in the folder
herdr-core reads. A case where `hc templates` lists nothing must exit with an
error that names the templates and the folder. It never touches your templates.

*Added with the templates-folder fix.*

## 2. Drive the layout headlessly

`herdr-app do` runs the same commands the buttons run, so you can walk the
layout without clicking. Leave the person's layout as you found it.

The side panel, through every ordered pair of Files, Changes, Exchange and
Agents (12 transitions), checking for errors after each:

```sh
mkdir -p shots
errs() { herdr-app status | python3 -c "import json,sys;e=json.load(sys.stdin)['errors'];print(e) if e else None"; }
for p in files changes exchange agents files exchange changes agents exchange files agents changes files; do
  herdr-app do layout.select "{\"stack\":\"panel-body\",\"child\":\"$p\"}" >/dev/null
  herdr-app do layout.show '{"id":"panel"}' >/dev/null
  sleep 0.6; errs; herdr-app shot "shots/$p-$(date +%s).png" >/dev/null
done
```

Hide and show (the Exchange off and on):

```sh
herdr-app do layout.select '{"stack":"panel-body","child":"exchange"}'
herdr-app do layout.hide '{"id":"panel"}'
herdr-app do layout.show '{"id":"panel"}'   # Exchange reloads within ~5 s
```

Overlays. `mod.open` opens a mod as its `mod.json` overlay, and calling it again
closes it:

```sh
for m in nightwire-more nightwire-machines nightwire-agents nightwire-agent-list; do
  herdr-app do mod.open --name $m >/dev/null; sleep 0.7; errs
  herdr-app shot "shots/$m.png" >/dev/null; herdr-app do overlay.close >/dev/null
done
```

Good means no output from `errs`, and `herdr-app status` ends with
`"layout": "nightwire"`, `"overlays": []`, `"errors": []`.

`mod.open` uses the size in `mod.json`. A mod that opens a popup itself
(`openOverlay({... height})`) can pass a different size, which this doesn't
test: compare the two by reading the code.

To find the commands and their arguments, run `herdr-app commands`.

*Used for v1.4.3. The whole flow is in `extras/drive-layout.sh`: run
`sh extras/drive-layout.sh /tmp/nw-shots`.*

## 3. Read screenshots

`herdr-app shot file.png` saves the window as it is. Read it to check what the
commands did. Is the right panel body showing? Is the matching status-bar
switch highlighted? Does a popup show its last row?

To compare many shots, crop them to the part that changes (the panel and the
status bar) and tile them on one sheet. macOS has no ImageMagick by default.
A 30-line Swift script using `CGImage.cropping` and `CGContext` does the job:
build it with `swiftc`. The status bar sits in the window's bottom 30 px, and
the panel is the right-hand 368 px.

Shots taken on a Retina screen come out at twice the window size. Shrink them
before you copy them between machines: `sips -Z 1280 *.png`.

*Used for v1.4.3.*

## 4. Install on another machine

`hc` reaches the other machines (`hc machine ls`). Build a tarball of the
commit you're testing, write it across as text, unpack it and run the
installer there. `install.sh --update` moves the old copy to
`nightwire-backups/` and keeps that machine's `machine.js`.

```sh
M=my-other-mac; H=$(git rev-parse --short HEAD)   # M: a name from `hc machine ls`
git archive --format=tar.gz -o /tmp/nw.tgz HEAD install.sh mods layouts themes
base64 -i /tmp/nw.tgz | hc file write --on $M /tmp/nightwire-$H.tgz.b64
hc exec --on $M -- sh -c "mkdir -p /tmp/nightwire-$H && cd /tmp/nightwire-$H \
  && base64 -d -i ../nightwire-$H.tgz.b64 | tar xzf - && sh install.sh --update"
```

Good means 10 `check passed` lines and `Switched to the nightwire layout.`
On this computer it's just `sh install.sh --update` from the checkout.

To run the drive script from section 2 there, write it with
`hc file write --on $M /tmp/nw-drive.sh < extras/drive-layout.sh`, then run it with
`hc exec --on $M -- sh /tmp/nw-drive.sh /tmp/nw-shots`. `hc file` handles text only, and
`hc exec` keeps only the first 8 MB of output, so bring screenshots back in
batches:

```sh
hc exec --on $M -- sh -c 'cd /tmp/nw-shots && sips -Z 1280 *.png >/dev/null; tar czf - 0*.png | base64' \
  | base64 -d | tar xzf -
```

*Used for v1.4.3: the Studio installed locally, the Air through hc.*

## 5. Clicks only a person can check

Scripts can't click, so these need a person, once per release, on one machine:

- [ ] Status bar: click Files, Changes, Exchange and Agents in turn. Each opens
      its panel. Clicking the lit one closes the panel.
- [ ] Status bar: click "N agents". The Agents dialog opens. Clicking a row opens
      that session and closes the dialog.
- [ ] Sidebar: click Home, New session, Agents, Search and More. Each does
      what it says.
- [ ] More: Agents opens the Agents panel.
- [ ] Home: click the machine chip. "Add machine…" is fully visible at the
      bottom. Pick a machine, and the chip changes.
- [ ] Home: click the agent pill, pick Shell, and the pill says Shell.
- [ ] Workstreams +: the machine list opens. A machine that isn't answering
      can't be picked.
- [ ] Exchange Tasks (if configured): one click on Done shows "Confirm done".
      Wait 5 s and it goes back to Done. Don't do the second click unless you
      mean it, because it pushes.

## 6. Bugs found, and how to look for them

**Two elements in one mod with the same id** (v1.4.3). GPUI routes clicks and
hover state by element id. When two elements share one, clicks go to the wrong
one. The status bar's agent count and its Agents panel switch were both
`status-agents`, so the switch did nothing.

The same thing can happen more quietly when ids come from data. A list row
built as `machines-${name}` collides with a fixed row `machines-local` if a
machine is named `local`. Rows keyed by a task id collide when TASKS.md has
the same id twice.

Look for repeated literal ids in each file:

```sh
for f in mods/*/*.js; do
  grep -o '\.id("[^"]*")' "$f" | sort | uniq -d | sed "s|^|$f: |"
  grep -o '\.id(`[^`]*`)' "$f" | sort | uniq -d | sed "s|^|$f (template): |"
done
```

A template id listed twice is fine when the two sit in branches that never
render together (for example, `ag-${a.address}` in the rail and full rows of
the agent list). Check that by reading the code. Then read each id built from
data and ask two questions. Could a value make it equal to a fixed id or a
sibling's id? Could two items share the value? Give list rows a prefix that no
fixed id uses.

**Popup too short for its content** (v1.4.3). Home opened the machine popup at
220 px. Its `mod.json` says 260 px, and with three machines the list needs
about 228 px, so "Add machine…" was cut off. When a mod calls
`openOverlay({ height })`, compare that height with the mod's `mod.json` and
with the longest content it can show.
