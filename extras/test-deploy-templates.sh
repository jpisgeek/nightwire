#!/bin/sh
# Tests for deploy-templates.sh. Runs it against a stand-in `hc` that writes
# into a temporary folder instead of a real templates folder.
# Usage: sh extras/test-deploy-templates.sh
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
# The stand-in reads these; a value from your shell could point it at a real folder.
unset CORE_XDG REMOTE_XDG CALLER_XDG HC_EXEC_FAIL HC_TEMPLATES_EMPTY HC_TEMPLATES_HIDE
TMP=$(mktemp -d) || { echo "cannot make a temporary folder" >&2; exit 1; }
[ -n "$TMP" ] && [ -d "$TMP" ] || { echo "cannot make a temporary folder" >&2; exit 1; }
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/bin" || exit 1
cat > "$TMP/bin/hc" <<'EOF'
#!/bin/sh
# Stand-in hc. It plays herdr-core with its own environment: locally its
# XDG_CONFIG_HOME is $CORE_XDG (unset when empty), not the caller's; on machine
# M its home is $OUT/M and its XDG_CONFIG_HOME is $REMOTE_XDG.
#   file write [--on M] <path>: stores stdin at <path> when it is absolute;
#     a relative path starts at $OUT/M with --on M.
#   exec [--on M] [--] argv: runs argv in herdr-core's environment, with only
#     $CLI/<M or local> and the system folders on PATH, so the CLIs in that
#     folder are the ones "on PATH" there. With --on M it runs in $OUT/M.
#     HC_EXEC_FAIL=1 makes it fail.
#   templates [--json]: lists the *.md files in the folder herdr-core reads,
#     as JSON. HC_TEMPLATES_EMPTY=1 lists none; HC_TEMPLATES_HIDE="a b" leaves
#     out those names.
core_env() { # core_env <M or local>: set HOME and XDG_CONFIG_HOME as herdr-core has them
  if [ "$1" != local ]; then HOME="$OUT/$1"; x=${REMOTE_XDG:-}; else x=${CORE_XDG:-}; fi
  if [ -n "$x" ]; then XDG_CONFIG_HOME=$x; export XDG_CONFIG_HOME; else unset XDG_CONFIG_HOME; fi
  export HOME
}
list() { # list <M or local>
  core_env "$1"
  c=${XDG_CONFIG_HOME:-}
  case "$c" in /*) ;; *) c=$HOME/.config ;; esac
  printf '{"templates":['
  sep=
  if [ -z "${HC_TEMPLATES_EMPTY:-}" ]; then
    for f in "$c/herdr-core/templates"/*.md; do
      [ -f "$f" ] || continue
      n=$(basename "$f" .md)
      case " ${HC_TEMPLATES_HIDE:-} " in *" $n "*) continue ;; esac
      printf '%s{"command":"x","description":"d","name":"%s"}' "$sep" "$n"
      sep=,
    done
  fi
  printf ']}\n'
}
case "$1" in
  file)
    shift 2
    on=local
    if [ "$1" = "--on" ]; then on=$2; shift 2; fi
    case "$1" in /*) dest=$1 ;; *) if [ "$on" = local ]; then dest=$1; else dest="$OUT/$on/$1"; fi ;; esac
    mkdir -p "$(dirname "$dest")"
    cat > "$dest" ;;
  exec)
    shift
    [ -z "${HC_EXEC_FAIL:-}" ] || { echo "hc: exec failed" >&2; exit 1; }
    on=local
    if [ "$1" = "--on" ]; then on=$2; shift 2; fi
    [ "$1" != "--" ] || shift
    if [ "$1" = hc ] && [ "$2" = templates ]; then list "$on"; exit 0; fi
    if [ "$on" != local ]; then mkdir -p "$OUT/$on"; cd "$OUT/$on" || exit 1; fi
    core_env "$on"
    PATH="$CLI/$on:/usr/bin:/bin" exec "$@" ;;
  templates) list local ;;
  *) echo '{"templates":[]}' ;;
esac
EOF
chmod +x "$TMP/bin/hc" || exit 1
# Never reach the real hc.
[ "$(PATH="$TMP/bin:$PATH" command -v hc)" = "$TMP/bin/hc" ] || { echo "the stand-in hc is not first on PATH" >&2; exit 1; }

failures=0
fail() { echo "FAIL: $1"; failures=$((failures + 1)); }
pass() { echo "ok:   $1"; }

# clis <case> <machine or local> [<cli>...]: put stand-in CLIs on that machine's PATH.
clis() {
  d="$TMP/$1/cli/$2"; shift 2
  mkdir -p "$d"
  for c in "$@"; do printf '#!/bin/sh\n' > "$d/$c"; chmod +x "$d/$c"; done
}
ALL="codex claude copilot agy pi"

# seed <dir> <name> <command>: an already installed template.
seed() {
  mkdir -p "$1"
  printf -- '---\nname: %s\ndescription: old\ncommand: %s\n---\nold %s\n' "$2" "$3" "$2" > "$1/$2.md"
}

# deploy <case> [args...]: run the script with HOME, OUT and CLI in the case's folder.
deploy() {
  case_dir="$TMP/$1"; shift
  mkdir -p "$case_dir/home" "$case_dir/cli/local"
  # The caller's XDG_CONFIG_HOME is $CALLER_XDG (unset when empty): never the one this test runs with.
  (
    unset XDG_CONFIG_HOME
    if [ -n "${CALLER_XDG:-}" ]; then XDG_CONFIG_HOME=$CALLER_XDG; export XDG_CONFIG_HOME; fi
    HOME="$case_dir/home" OUT="$case_dir/out" CLI="$case_dir/cli" PATH="$TMP/bin:$PATH" \
      sh "$HERE/deploy-templates.sh" "$@" > "$case_dir/stdout" 2> "$case_dir/stderr"
  )
}
# home <case>: the case's local templates folder.
home() { echo "$TMP/$1/home/.config/herdr-core/templates"; }

# has <file> <text>: the file exists and holds a line with that exact text.
has() { [ -f "$1" ] && grep -qF -- "$2" "$1"; }
check() { if has "$2" "$3"; then pass "$1"; else fail "$1 ($2 should contain: $3)"; fi; }
check_not() { if [ -f "$2" ] && ! grep -qF -- "$3" "$2"; then pass "$1"; else fail "$1 ($2 should not contain: $3)"; fi; }
check_line() { if [ -f "$2" ] && grep -qxF -- "$3" "$2"; then pass "$1"; else fail "$1 ($2 should have the exact line: $3)"; fi; }
check_re() { if [ -f "$2" ] && grep -qE -- "$3" "$2"; then pass "$1"; else fail "$1 ($2 should match: $3)"; fi; }

# 1. No option, every CLI on PATH: the plain names run Codex, as before.
clis default local $ALL
deploy default
T=$(home default)
check "default lead runs Codex" "$T/lead.md" "command: codex"
check "default reviewer runs Codex" "$T/reviewer.md" "command: codex --no-daemon -s read-only"
check "claude-lead is installed too" "$T/claude-lead.md" "name: claude-lead"

# 2. --agent claude: the plain names run Claude Code and start plain-named helpers.
clis claude local $ALL
deploy claude --agent claude
T=$(home claude)
check "claude lead keeps the name lead" "$T/lead.md" "name: lead"
check "claude lead runs Claude Code" "$T/lead.md" "command: claude"
check "claude lead starts the worker template" "$T/lead.md" "--label role=worker worker \"<task>\""
check "claude lead starts the reviewer template" "$T/lead.md" "--label role=reviewer reviewer \"<task>\""
check_not "claude lead starts no claude- worker" "$T/lead.md" "role=worker claude-worker"
check_not "claude lead starts no claude- reviewer" "$T/lead.md" "role=reviewer claude-reviewer"
check "claude reviewer cannot edit" "$T/reviewer.md" "--disallowedTools Edit Write NotebookEdit"
check "claude worker cannot push" "$T/worker.md" "\"Bash(git * push*)\""
check "claude worker keeps the name worker" "$T/worker.md" "name: worker"
check "claude-lead is still installed" "$T/claude-lead.md" "name: claude-lead"
check "it says which agent the plain names run" "$TMP/claude/stdout" "lead, worker and reviewer run claude"

# 3. --agent copilot: the plain names run Copilot CLI and start plain-named helpers.
clis copilot local $ALL
deploy copilot --agent copilot
T=$(home copilot)
check "copilot lead keeps the name lead" "$T/lead.md" "name: lead"
check "copilot lead runs Copilot" "$T/lead.md" "command: copilot --allow-all-tools"
check "copilot lead starts the worker template" "$T/lead.md" "--label role=worker worker \"<task>\""
check "copilot lead starts the reviewer template" "$T/lead.md" "--label role=reviewer reviewer \"<task>\""
check "copilot reviewer cannot write" "$T/reviewer.md" "--deny-tool write"
check "copilot-lead is still installed" "$T/copilot-lead.md" "name: copilot-lead"
check "it says the plain names run copilot" "$TMP/copilot/stdout" "lead, worker and reviewer run copilot"

# 3b. --agent agy: the plain names run Antigravity CLI and start plain-named helpers.
clis agy local $ALL
deploy agy --agent agy
T=$(home agy)
check "agy lead keeps the name lead" "$T/lead.md" "name: lead"
check "agy lead runs Antigravity CLI" "$T/lead.md" "command: agy --settings "
check "agy lead runs unattended with always-proceed" "$T/lead.md" "\"toolPermission\":\"always-proceed\""
check "agy lead denies git push" "$T/lead.md" "command(regex:git (push|merge|reset))"
check "agy lead denies rm and kill" "$T/lead.md" "command(regex:(rm|.*/rm|kill|pkill|killall))"
check "agy lead starts the worker template" "$T/lead.md" "--label role=worker worker \"<task>\""
check "agy lead starts the reviewer template" "$T/lead.md" "--label role=reviewer reviewer \"<task>\""
check_not "agy lead starts no agy- worker" "$T/lead.md" "role=worker agy-worker"
check_not "agy lead starts no agy- reviewer" "$T/lead.md" "role=reviewer agy-reviewer"
check "agy worker denies git push" "$T/worker.md" "command(regex:git (push|merge|reset))"
check "agy worker keeps the name worker" "$T/worker.md" "name: worker"
check "agy reviewer runs with request-review" "$T/reviewer.md" "\"toolPermission\":\"request-review\""
check "agy reviewer denies file writes" "$T/reviewer.md" "\"write_file(*)\""
check_not "agy reviewer does not use plan mode" "$T/reviewer.md" "--mode plan"
check "agy-lead is still installed" "$T/agy-lead.md" "name: agy-lead"
check "it says the plain names run agy" "$TMP/agy/stdout" "lead, worker and reviewer run agy"
for role in lead worker reviewer; do
  json=$(sed -n "s/^command: agy --settings '\(.*\)'$/\1/p" "$HERE/templates/agy-$role.md")
  if [ -z "$json" ]; then
    fail "agy-$role has single-quoted --settings JSON"
  elif command -v node >/dev/null 2>&1; then
    if printf '%s' "$json" | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))' >/dev/null 2>&1; then pass "agy-$role --settings JSON is valid"; else fail "agy-$role --settings JSON is invalid"; fi
  elif command -v python3 >/dev/null 2>&1; then
    if printf '%s' "$json" | python3 -m json.tool >/dev/null 2>&1; then pass "agy-$role --settings JSON is valid"; else fail "agy-$role --settings JSON is invalid"; fi
  fi
done

# 3c. --agent codex is the same as no option.
clis codex local $ALL
deploy codex --agent codex
T=$(home codex)
check "--agent codex lead runs Codex" "$T/lead.md" "command: codex"

check_not "default has no grant" "$T/lead.md" "--add-dir"
clis commits local $ALL
deploy commits --codex-commits
T=$(home commits)

# 3d. Run the installed commands as sh -c does. Keep each argument on its
# own line so that a split path or an extra grant fails the comparison.
launch=$(cd "$TMP" && pwd -P)/launch
mkdir -p "$launch/bin" "$launch/outside" || exit 1
cat > "$launch/bin/codex" <<'EOF' || exit 1
#!/bin/sh
printf '%s\n' "$@"
EOF
chmod +x "$launch/bin/codex" || exit 1
shell=$(command -v sh) || exit 1

check_launch() {
  label="$role argv in $1"
  folder=$2
  search=$3
  shift 3
  printf '%s\n' "$@" --no-daemon -s workspace-write -a on-request > "$launch/expected" || exit 1
  if (cd "$folder" && GIT_CEILING_DIRECTORIES="$launch" PATH="$search" "$shell" -c "$cmd") > "$launch/actual" &&
     diff -u "$launch/expected" "$launch/actual"; then
    pass "$label"
  else
    fail "$label"
  fi
}

for name in sample "sample with spaces" bare; do
  repo="$launch/$name"
  tree="$repo-linked"
  (export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
   git init -q "$repo" &&
    git -C "$repo" -c user.name=Test -c user.email=test@example.org -c commit.gpgSign=false commit -qm initial --allow-empty &&
    git -C "$repo" worktree add -q --detach "$tree") || exit 1
  if [ "$name" = bare ]; then
    git clone -q --bare "$repo" "$repo-bare" || exit 1
    repo="$repo-bare"
    tree="$repo-linked"
    git -C "$repo" worktree add -q --detach "$tree" || exit 1
  fi
  common=$(git -C "$tree" rev-parse --path-format=absolute --git-common-dir)
  admin=$(git -C "$tree" rev-parse --absolute-git-dir) || exit 1
  for role in lead worker; do
    cmd=$(sed -n 's/^command: //p' "$T/$role.md") || exit 1
    check_launch "$name linked" "$tree" "$launch/bin:$PATH" \
      --add-dir "$admin" --add-dir "$common/objects" \
      --add-dir "$common/refs" --add-dir "$common/logs/refs"
    mkdir -p "$tree/sub"
    check_launch "$name subfolder" "$tree/sub" "$launch/bin:$PATH" \
      --add-dir "$admin" --add-dir "$common/objects" --add-dir "$common/refs" --add-dir "$common/logs/refs"
    GIT_DIR="$admin"; export GIT_DIR
    check_launch "$name environment outside" "$launch/outside" "$launch/bin:$PATH"
    unset GIT_DIR
    check_launch "$name plain" "$repo" "$launch/bin:$PATH"
    check_launch "$name outside Git" "$launch/outside" "$launch/bin:$PATH"
    check_launch "$name without Git" "$tree" "$launch/bin"
  done
done

# The launch must become codex, not its parent: a kill has to reach it.
cat > "$launch/bin/codex" <<'EOF' || exit 1
#!/bin/sh
echo $$
EOF
for sh_name in sh dash bash zsh; do
  other=$(command -v "$sh_name") || continue
  (cd "$launch/sample-linked" && PATH="$launch/bin:$PATH" exec "$other" -c "$cmd") > "$launch/pid" &
  started=$!
  wait "$started"
  if [ "$(cat "$launch/pid")" = "$started" ]; then pass "$sh_name: codex replaces the shell"
  else fail "$sh_name: codex runs as pid $(cat "$launch/pid"), started as $started"; fi
done

# 3e. The option says so when it has nothing to change, and a run without it takes it back.
clis commits-claude local $ALL
deploy commits-claude --codex-commits --agent claude
check "option without a Codex lead says so" "$TMP/commits-claude/stdout" "--codex-commits changed nothing"
check_not "option with a Codex lead does not" "$TMP/commits/stdout" "changed nothing"
check_not "Claude lead gets no Codex folders" "$(home commits-claude)/lead.md" "--add-dir"
check "the grant is installed" "$T/worker.md" "--add-dir"
check_not "reviewer gets no grant" "$T/reviewer.md" "--add-dir"
deploy commits
check_not "a run without the option takes the grant back" "$T/worker.md" "--add-dir"

# 4. Another machine, with the option first. The PATH check runs there:
#    my-studio has only claude, and this computer has only copilot.
clis remote my-studio claude
clis remote local copilot
T="$TMP/remote/out/my-studio/.config/herdr-core/templates"
seed "$T" agy-lead "agy --settings '{}'"
deploy remote --agent claude my-studio
check "remote lead runs Claude Code" "$T/lead.md" "command: claude"
check "remote claude-lead is installed" "$T/claude-lead.md" "name: claude-lead"
if [ -f "$T/copilot-lead.md" ]; then fail "remote copilot-lead should be skipped (copilot is only on this computer)"; else pass "remote PATH check does not use this computer's PATH"; fi
check "remote skip line names the machine" "$TMP/remote/stdout" "skipped copilot-lead, copilot-reviewer, copilot-worker: copilot is not on PATH on my-studio"
check "remote agy-lead is left in place" "$T/agy-lead.md" "old agy-lead"
check "remote report names the machine" "$TMP/remote/stdout" "not on PATH on my-studio: agy, used by agy-lead; left in place"
if [ -d "$TMP/remote/home/.config" ]; then fail "remote run should write nothing on this computer"; else pass "remote run writes nothing on this computer"; fi

# 4b. Found and skipped: only codex and claude are on PATH.
clis found local codex claude
deploy found
T=$(home found)
check "found: lead runs Codex" "$T/lead.md" "command: codex"
check "found: claude-lead is installed" "$T/claude-lead.md" "name: claude-lead"
for n in copilot-lead copilot-worker copilot-reviewer agy-lead agy-worker agy-reviewer; do
  if [ -f "$T/$n.md" ]; then fail "found: $n should be skipped"; else pass "found: $n is skipped"; fi
done
check "found: one line for copilot" "$TMP/found/stdout" "skipped copilot-lead, copilot-reviewer, copilot-worker: copilot is not on PATH"
check "found: one line for agy" "$TMP/found/stdout" "skipped agy-lead, agy-reviewer, agy-worker: agy is not on PATH"
check_not "found: no skip line for claude" "$TMP/found/stdout" "claude is not"
check_not "found: no report when every installed CLI is found" "$TMP/found/stdout" "not on PATH:"

# 4c. --agents installs exactly the named families, found or not.
clis pick local codex
deploy pick --agents claude,agy
T=$(home pick)
check "--agents: claude-lead is installed without claude" "$T/claude-lead.md" "name: claude-lead"
check "--agents: agy-lead is installed without agy" "$T/agy-lead.md" "name: agy-lead"
for n in copilot-lead lead worker reviewer; do
  if [ -f "$T/$n.md" ]; then fail "--agents: $n should be skipped"; else pass "--agents: $n is skipped"; fi
done
check "--agents: copilot skip says why" "$TMP/pick/stdout" "skipped copilot-lead, copilot-reviewer, copilot-worker: copilot is not in --agents"
check "--agents: plain names skip says why" "$TMP/pick/stdout" "skipped lead, reviewer, worker: codex is not in --agents"
check "--agents: reports claude missing" "$TMP/pick/stdout" "not on PATH: claude, used by claude-lead, claude-reviewer, claude-worker; left in place"
check "--agents: reports agy missing" "$TMP/pick/stdout" "not on PATH: agy, used by agy-lead, agy-reviewer, agy-worker; left in place"

clis pick2 local
deploy pick2 --agent=claude --agents=claude
T=$(home pick2)
check "--agents=claude with --agent=claude: lead runs Claude Code" "$T/lead.md" "command: claude"
check "--agents=claude with --agent=claude: says so" "$TMP/pick2/stdout" "lead, worker and reviewer run claude"

clis pick3 local claude
deploy pick3 --agents codex,claude --agent claude
check "--agents codex with --agent claude: says how to get the codex plain names" "$TMP/pick3/stdout" "codex has templates only as the plain names; add --agent codex to install them"
check "--agents codex with --agent claude: lead runs Claude Code" "$(home pick3)/lead.md" "command: claude"

# --agent claude without claude in --agents: an old Codex lead stays, and the
# script does not say the plain names run claude.
clis pick4 local codex claude
seed "$(home pick4)" lead "codex --old"
deploy pick4 --agent claude --agents codex
check "--agent claude --agents codex: the old lead is left as it was" "$(home pick4)/lead.md" "old lead"
check "--agent claude --agents codex: says the plain names were not installed" "$TMP/pick4/stdout" "lead, worker and reviewer were not installed; installed ones are left as they are"
check "--agent claude --agents codex: skip line names claude" "$TMP/pick4/stdout" "skipped claude-lead, claude-reviewer, claude-worker, lead, reviewer, worker: claude is not in --agents"
check_not "--agent claude --agents codex: does not say they run claude" "$TMP/pick4/stdout" "run claude"
check_not "--agent claude --agents codex: claude-lead is skipped" "$TMP/pick4/stdout" "installed claude-lead"

# 4d. Never delete: installed templates whose CLI is missing are reported and kept.
clis keep local codex
T=$(home keep)
seed "$T" copilot-lead "copilot --allow-all-tools"
seed "$T" my-own "gemini --yolo"
seed "$T" by-path "/no/such/bin/tool -x"
seed "$T" "my helper" "gemini --yolo"
deploy keep
check "keep: copilot-lead is left as it was" "$T/copilot-lead.md" "old copilot-lead"
check "keep: my own template is left as it was" "$T/my-own.md" "old my-own"
check "keep: reports copilot" "$TMP/keep/stdout" "not on PATH: copilot, used by copilot-lead; left in place"
if grep -qxE "not on PATH: gemini, used by (my helper, my-own|my-own, my helper); left in place" "$TMP/keep/stdout"; then
  pass "keep: reports any template's CLI, and a name with a space"
else fail "keep: the gemini line should name my-own and my helper"; fi
check "keep: reports a CLI given by path" "$TMP/keep/stdout" "not on PATH: /no/such/bin/tool, used by by-path; left in place"
check_not "keep: codex is found" "$TMP/keep/stdout" "not on PATH: codex"

# 4e. The plain names follow --agent, and are skipped like its family.
clis plain local claude
T=$(home plain)
seed "$T" lead "codex --old"
deploy plain
check "plain: codex missing, lead is left as it was" "$T/lead.md" "old lead"
if [ -f "$T/worker.md" ]; then fail "plain: worker should be skipped"; else pass "plain: worker is skipped"; fi
check "plain: skip line for the plain names" "$TMP/plain/stdout" "skipped lead, reviewer, worker: codex is not on PATH"
check "plain: says they were not installed" "$TMP/plain/stdout" "lead, worker and reviewer were not installed; installed ones are left as they are"
check "plain: reports the old lead" "$TMP/plain/stdout" "not on PATH: codex, used by lead; left in place"
check "plain: claude-lead is installed" "$T/claude-lead.md" "name: claude-lead"
deploy plain --agent claude
check "plain --agent claude: lead now runs Claude Code" "$T/lead.md" "command: claude"
check "plain --agent claude: worker runs Claude Code" "$T/worker.md" "command: claude"

# 4g. Pi: two templates (worker and reviewer), no lead.
clis pifound local codex pi
deploy pifound
T=$(home pifound)
check "pi found: pi-worker is installed" "$T/pi-worker.md" "name: pi-worker"
check "pi found: pi-reviewer is installed" "$T/pi-reviewer.md" "name: pi-reviewer"
check_line "pi found: pi-reviewer command line" "$T/pi-reviewer.md" "command: pi --no-approve --no-extensions --no-skills --no-prompt-templates --no-mcp --tools read,grep,find,ls"
check_line "pi found: pi-worker command line" "$T/pi-worker.md" "command: pi --no-approve"
check_not "pi found: no skip line for pi" "$TMP/pifound/stdout" "pi is not"
if [ -f "$T/pi-lead.md" ]; then fail "pi found: there is no pi-lead"; else pass "pi found: no pi-lead is written"; fi

clis pimissing local codex
deploy pimissing
T=$(home pimissing)
if [ -f "$T/pi-worker.md" ]; then fail "pi missing: pi-worker should be skipped"; else pass "pi missing: pi-worker is skipped"; fi
check "pi missing: one line for pi" "$TMP/pimissing/stdout" "skipped pi-reviewer, pi-worker: pi is not on PATH"

clis pipick local codex
deploy pipick --agents pi
T=$(home pipick)
check "--agents pi: pi-worker is installed without pi" "$T/pi-worker.md" "name: pi-worker"
check "--agents pi: pi-reviewer is installed without pi" "$T/pi-reviewer.md" "name: pi-reviewer"
if [ -f "$T/claude-lead.md" ]; then fail "--agents pi: claude-lead should be skipped"; else pass "--agents pi: claude-lead is skipped"; fi
check "--agents pi: never-delete report names pi" "$TMP/pipick/stdout" "not on PATH: pi, used by pi-reviewer, pi-worker; left in place"

clis piagent local codex pi
T=$(home piagent)
seed "$T" lead "codex --old"
deploy piagent --agent pi
check "--agent pi: worker keeps the name worker" "$T/worker.md" "name: worker"
check_line "--agent pi: worker runs Pi" "$T/worker.md" "command: pi --no-approve"
check "--agent pi: worker says it has no sandbox" "$T/worker.md" "has no sandbox"
check "--agent pi: reviewer keeps the name reviewer" "$T/reviewer.md" "name: reviewer"
check_line "--agent pi: reviewer has only read tools" "$T/reviewer.md" "command: pi --no-approve --no-extensions --no-skills --no-prompt-templates --no-mcp --tools read,grep,find,ls"
check "--agent pi: the installed lead is left as it was" "$T/lead.md" "old lead"
check "--agent pi: says the lead was not installed" "$TMP/piagent/stdout" "lead was not installed: pi has no lead template; an installed lead stays as it is"
check "--agent pi: says worker and reviewer run pi" "$TMP/piagent/stdout" "worker and reviewer run pi; lead is left as it is"
check_not "--agent pi: does not say the lead runs pi" "$TMP/piagent/stdout" "lead, worker and reviewer run pi"
check_not "--agent pi: lead is not in a skip line" "$TMP/piagent/stdout" "skipped lead"
check "--agent pi: pi-worker is installed too" "$T/pi-worker.md" "name: pi-worker"
check "--agent pi: claude is skipped when not on PATH" "$TMP/piagent/stdout" "skipped claude-lead"

clis pinolead local codex pi
deploy pinolead --agent pi
if [ -f "$(home pinolead)/lead.md" ]; then fail "--agent pi: no plain lead should be written"; else pass "--agent pi: no plain lead is written"; fi

clis pinot local codex pi
T=$(home pinot)
seed "$T" worker "codex --old"
deploy pinot --agent pi --agents codex
check "--agent pi --agents codex: old worker is left as it was" "$T/worker.md" "old worker"
check "--agent pi --agents codex: skip line names pi" "$TMP/pinot/stdout" "skipped pi-reviewer, pi-worker, reviewer, worker: pi is not in --agents"
check "--agent pi --agents codex: says the plain names were not installed" "$TMP/pinot/stdout" "lead, worker and reviewer were not installed; installed ones are left as they are"
check_not "--agent pi --agents codex: does not say they run pi" "$TMP/pinot/stdout" "run pi"

# 4f. If the PATH check fails, nothing is installed.
clis nocheck local $ALL
if (HC_EXEC_FAIL=1; export HC_EXEC_FAIL; deploy nocheck); then fail "a failed PATH check should exit non-zero"; else pass "a failed PATH check exits non-zero"; fi
if [ -d "$(home nocheck)" ]; then fail "a failed PATH check should write nothing"; else pass "a failed PATH check writes nothing"; fi
check "a failed PATH check says so" "$TMP/nocheck/stderr" "could not check PATH with hc exec; nothing installed"

# 4h. The templates folder is the one herdr-core reads (its XDG_CONFIG_HOME),
# and hc templates must list what was installed.
clis xdgnone local $ALL
if deploy xdgnone; then pass "no XDG_CONFIG_HOME: exits 0"; else fail "no XDG_CONFIG_HOME: exits 0 ($(cat "$TMP/xdgnone/stderr"))"; fi
check "no XDG_CONFIG_HOME: installed under ~/.config" "$(home xdgnone)/lead.md" "name: lead"
check "no XDG_CONFIG_HOME: hc templates lists them" "$TMP/xdgnone/stdout" "hc templates lists every template installed (folder $(home xdgnone))"

clis xdgcore local $ALL
(CORE_XDG="$TMP/xdgcore/xdg"; export CORE_XDG; deploy xdgcore)
check "herdr-core with XDG_CONFIG_HOME: installed in that folder" "$TMP/xdgcore/xdg/herdr-core/templates/lead.md" "name: lead"
if [ -e "$(home xdgcore)" ]; then fail "herdr-core with XDG_CONFIG_HOME: nothing under ~/.config"; else pass "herdr-core with XDG_CONFIG_HOME: nothing under ~/.config"; fi
check "herdr-core with XDG_CONFIG_HOME: hc templates lists them" "$TMP/xdgcore/stdout" "hc templates lists every template installed (folder $TMP/xdgcore/xdg/herdr-core/templates)"

clis xdgcaller local $ALL
(CALLER_XDG="$TMP/xdgcaller/mine"; export CALLER_XDG; deploy xdgcaller)
check "your shell's XDG_CONFIG_HOME is not used: installed where herdr-core reads" "$(home xdgcaller)/lead.md" "name: lead"
if [ -e "$TMP/xdgcaller/mine" ]; then fail "your shell's XDG_CONFIG_HOME gets nothing"; else pass "your shell's XDG_CONFIG_HOME gets nothing"; fi

clis xdgrel local $ALL
(CORE_XDG="relative/cfg"; export CORE_XDG; deploy xdgrel)
check "a relative XDG_CONFIG_HOME is ignored" "$(home xdgrel)/lead.md" "name: lead"

clis xdgremote my-mini $ALL
(REMOTE_XDG="$TMP/xdgremote/out/my-mini/cfg"; export REMOTE_XDG; deploy xdgremote my-mini)
check "another machine with XDG_CONFIG_HOME: installed in that folder" "$TMP/xdgremote/out/my-mini/cfg/herdr-core/templates/lead.md" "name: lead"
if [ -e "$TMP/xdgremote/out/my-mini/.config" ]; then fail "another machine with XDG_CONFIG_HOME: nothing under its ~/.config"; else pass "another machine with XDG_CONFIG_HOME: nothing under its ~/.config"; fi
check "another machine: hc templates there lists them" "$TMP/xdgremote/stdout" "hc templates on my-mini lists every template installed"

clis unlisted local $ALL
if (HC_TEMPLATES_EMPTY=1; export HC_TEMPLATES_EMPTY; deploy unlisted); then fail "templates that hc templates does not list: exits non-zero"; else pass "templates that hc templates does not list: exits non-zero"; fi
check "it names what hc templates does not list" "$TMP/unlisted/stderr" "but hc templates there does not list: "
check "it names the folder it wrote" "$TMP/unlisted/stderr" "installed in $(home unlisted)"
check_not "it does not claim that Herdr lists them" "$TMP/unlisted/stdout" "lists every template installed"

# 4i. A partial listing fails too, also for templates written through a pipe
# (the plain names under --agent, the Codex lead and worker under --codex-commits).
clis hidepi local $ALL
if (HC_TEMPLATES_HIDE=worker; export HC_TEMPLATES_HIDE; deploy hidepi --agent pi); then fail "--agent pi, plain worker not listed: exits non-zero"; else pass "--agent pi, plain worker not listed: exits non-zero"; fi
check_line "--agent pi, plain worker not listed: it is named" "$TMP/hidepi/stderr" "installed in $(home hidepi), but hc templates there does not list: worker"
clis hidecc local $ALL
if (HC_TEMPLATES_HIDE=lead; export HC_TEMPLATES_HIDE; deploy hidecc --codex-commits); then fail "--codex-commits, lead not listed: exits non-zero"; else pass "--codex-commits, lead not listed: exits non-zero"; fi
check_line "--codex-commits, lead not listed: it is named" "$TMP/hidecc/stderr" "installed in $(home hidecc), but hc templates there does not list: lead"
clis hideprefix local $ALL
if (HC_TEMPLATES_HIDE=claude-lead; export HC_TEMPLATES_HIDE; deploy hideprefix --agent claude); then fail "a prefixed template not listed: exits non-zero"; else pass "a prefixed template not listed: exits non-zero"; fi
check_line "a prefixed template not listed: it is named" "$TMP/hideprefix/stderr" "installed in $(home hideprefix), but hc templates there does not list: claude-lead"

# 5. Bad values stop before anything is written.
for bad in "--agent gemini" "--agent pi-worker" "--agents codex,pie" "--agent" "--bogus" "--agents gemini" "--agents codex,gemini" "--agents" "--agents=" \
    "--agents codex,,claude" "--agents ,codex" "--agents codex," "--agents=codex,_claude"; do
  name=$(echo "$bad" | tr -c 'a-z' '_')
  # shellcheck disable=SC2086 # split on purpose
  deploy "bad$name" $bad; rc=$?
  if [ "$rc" -eq 2 ]; then pass "'$bad' exits 2"; else fail "'$bad' should exit 2, not $rc"; fi
  if [ -d "$TMP/bad$name/out" ] || [ -d "$TMP/bad$name/home/.config" ]; then fail "'$bad' should write nothing"; else pass "'$bad' writes nothing"; fi
done

# 5b. A list with a space is refused: the shell would split it into two words.
deploy space "--agents" "codex, claude"; rc=$?
if [ "$rc" -eq 2 ]; then pass "'--agents \"codex, claude\"' exits 2"; else fail "'--agents \"codex, claude\"' should exit 2, not $rc"; fi
check "a list with a space says why" "$TMP/space/stderr" "--agents needs names separated by commas"
check "a bad --agent lists pi" "$TMP/bad__agent_gemini_/stderr" "--agent must be codex, claude, copilot, agy or pi, not 'gemini'"
check "a bad --agents name lists pi" "$TMP/bad__agents_gemini_/stderr" "--agents takes codex, claude, copilot, agy and pi, not 'gemini'"
check "usage lists pi" "$TMP/bad__bogus_/stderr" "[--agent codex|claude|copilot|agy|pi]"
if [ -d "$TMP/space/home/.config" ]; then fail "a list with a space should write nothing"; else pass "a list with a space writes nothing"; fi

# 6. The claude-*, copilot-* and agy-* files hold the same instructions as the plain ones,
#    apart from the helper template names in the lead.
for agent in claude copilot agy; do
  for role in lead worker reviewer; do
    b=$(sed '1,5d' "$HERE/templates/$agent-$role.md" | sed -E "s/ $agent-(worker|reviewer) \"/ \\1 \"/")
    if [ "$(sed 1,5d "$HERE/templates/$role.md")" = "$b" ]; then pass "$agent-$role matches $role"; else fail "$agent-$role instructions differ from $role"; fi
  done
done
# pi-worker holds the worker rules and then the no-sandbox paragraph.
n=$(sed 1,5d "$HERE/templates/worker.md" | wc -l)
if [ "$(sed 1,5d "$HERE/templates/pi-worker.md" | head -n "$n")" = "$(sed 1,5d "$HERE/templates/worker.md")" ]; then pass "pi-worker starts with the worker rules"; else fail "pi-worker rules differ from worker"; fi
check "pi-worker says it can run any command" "$HERE/templates/pi-worker.md" "it can run any command the user can"
for role in worker reviewer; do check_re "pi-$role description ends with Runs Pi." "$HERE/templates/pi-$role.md" '^description: .*Runs Pi\.$'; done
check "pi-reviewer prints its verdict" "$HERE/templates/pi-reviewer.md" "verdict: PASS <commit ID>"
if grep -qi "hc send" "$HERE/templates/pi-reviewer.md"; then fail "pi-reviewer has no hc send instruction"; else pass "pi-reviewer has no hc send instruction"; fi
check_line "pi-reviewer says it has only the read tools" "$HERE/templates/pi-reviewer.md" "- You have only read, grep, find and ls. You cannot run git, hc or any other command."

# 7. The claim text in each lead. These checks find the words, not their
#    meaning, so each name says only what it finds.
for lead in lead claude-lead copilot-lead agy-lead; do
  L="$HERE/templates/$lead.md"
  check_re "$lead step 1 mentions one commit for the claim" "$L" '^1\. .*claim the brief in one commit'
  check_re "$lead brief line mentions the contract frontmatter" "$L" '^- Your brief: .*`from`, `to`, `id`, `status` and `ts` lines'
  check_re "$lead brief line mentions terminal and host in the frontmatter" "$L" '^- Your brief: .*`terminal: <address>` and `host: <name>`'
  check_re "$lead brief line names both terminal spellings" "$L" '^- Your brief: .*\$HC_TERMINAL_ID \(`\$env:HC_TERMINAL_ID` in PowerShell\)'
  check_re "$lead brief line mentions stop on an empty terminal" "$L" '^- Your brief: .*is empty, stop and tell the operator'
  check_re "$lead brief line mentions status done and a new ts to close" "$L" '^- Your brief: .*When the task is done, close your side in one commit: in `syn-ack\.md`, set `status: done` and a new `ts`'
  check_re "$lead brief line mentions the receipt in syn-ack.md" "$L" '^- Your brief: .*set `status: done`.*add the receipt or its path'
  check_re "$lead brief line mentions status declined with a reason" "$L" '^- Your brief: .*set `status: declined` and give the reason'
  check_re "$lead brief line mentions that the operator writes ack.md" "$L" '^- Your brief: .*Do not write `ack\.md`: the operator writes it\.'
  check_not "$lead names no ack.md close by the lead" "$L" 'Close it with `ack.md`'
  check_re "$lead takeover line mentions ack.md and a status that is not claimed" "$L" '^- A brief that already has a `syn-ack\.md`: if `ack\.md` is beside it, or its `status` is not `claimed`.*do not take it'
  check_re "$lead takeover line mentions hc get on the recorded host" "$L" '^- A brief that already has a `syn-ack\.md`: .*hc get <terminal> --json.*hc machine ls.*hc get <machine>/<terminal> --json'
  check_re "$lead takeover line mentions stop on a missing host or an hc get error" "$L" '^- A brief that already has a `syn-ack\.md`: .*Stop and tell the operator if `terminal` or `host` is missing.*other than `not_found`'
  check_re "$lead takeover line mentions hc send" "$L" '^- A brief that already has a `syn-ack\.md`: .*`hc send`'
  check_re "$lead takeover line mentions one commit that rewrites syn-ack.md" "$L" '^- A brief that already has a `syn-ack\.md`: .*rewrite `syn-ack\.md` in one commit: keep `from`, `to` and `id`'
  check_not "$lead names no separate lead record" "$L" "lead record"
done

[ "$failures" -eq 0 ] && echo "all passed" || { echo "$failures failed"; exit 1; }
