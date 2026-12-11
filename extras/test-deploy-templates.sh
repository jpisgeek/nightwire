#!/bin/sh
# Tests for deploy-templates.sh. Runs it against a stand-in `hc` that writes
# into a temporary folder instead of a real templates folder.
# Usage: sh extras/test-deploy-templates.sh
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/bin"
cat > "$TMP/bin/hc" <<'EOF'
#!/bin/sh
# Stand-in hc: `file write [--on M] <path>` stores stdin under $OUT/<M or local>/<path>.
case "$1" in
  file)
    shift 2
    on=local
    if [ "$1" = "--on" ]; then on=$2; shift 2; fi
    mkdir -p "$OUT/$on/$(dirname "$1")"
    cat > "$OUT/$on/$1" ;;
  *) echo '{"templates":[]}' ;;
esac
EOF
chmod +x "$TMP/bin/hc"

failures=0
fail() { echo "FAIL: $1"; failures=$((failures + 1)); }
pass() { echo "ok:   $1"; }

# deploy <case> [args...]: run the script with HOME and OUT in the case's folder.
deploy() {
  case_dir="$TMP/$1"; shift
  mkdir -p "$case_dir/home"
  HOME="$case_dir/home" OUT="$case_dir/out" PATH="$TMP/bin:$PATH" \
    sh "$HERE/deploy-templates.sh" "$@" > "$case_dir/stdout" 2> "$case_dir/stderr"
}

# has <file> <text>: the file exists and holds a line with that exact text.
has() { [ -f "$1" ] && grep -qF -- "$2" "$1"; }
check() { if has "$2" "$3"; then pass "$1"; else fail "$1 ($2 should contain: $3)"; fi; }
check_not() { if [ -f "$2" ] && ! grep -qF -- "$3" "$2"; then pass "$1"; else fail "$1 ($2 should not contain: $3)"; fi; }

# 1. No option: the plain names run Codex, as before.
deploy default
T="$TMP/default/out/local/$TMP/default/home/.config/herdr-core/templates"
check "default lead runs Codex" "$T/lead.md" "command: codex"
check "default reviewer runs Codex" "$T/reviewer.md" "command: codex --no-daemon -s read-only"
check "claude-lead is installed too" "$T/claude-lead.md" "name: claude-lead"

# 2. --agent claude: the plain names run Claude Code and start plain-named helpers.
deploy claude --agent claude
T="$TMP/claude/out/local/$TMP/claude/home/.config/herdr-core/templates"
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
deploy copilot --agent copilot
T="$TMP/copilot/out/local/$TMP/copilot/home/.config/herdr-core/templates"
check "copilot lead keeps the name lead" "$T/lead.md" "name: lead"
check "copilot lead runs Copilot" "$T/lead.md" "command: copilot --allow-all-tools"
check "copilot lead starts the worker template" "$T/lead.md" "--label role=worker worker \"<task>\""
check "copilot lead starts the reviewer template" "$T/lead.md" "--label role=reviewer reviewer \"<task>\""
check "copilot reviewer cannot write" "$T/reviewer.md" "--deny-tool write"
check "copilot-lead is still installed" "$T/copilot-lead.md" "name: copilot-lead"
check "it says the plain names run copilot" "$TMP/copilot/stdout" "lead, worker and reviewer run copilot"

# 3b. --agent agy: the plain names run Antigravity CLI and start plain-named helpers.
deploy agy --agent agy
T="$TMP/agy/out/local/$TMP/agy/home/.config/herdr-core/templates"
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
deploy codex --agent codex
T="$TMP/codex/out/local/$TMP/codex/home/.config/herdr-core/templates"
check "--agent codex lead runs Codex" "$T/lead.md" "command: codex"

# 4. Another machine, with the option first.
deploy remote --agent claude my-studio
T="$TMP/remote/out/my-studio/.config/herdr-core/templates"
check "remote lead runs Claude Code" "$T/lead.md" "command: claude"

# 5. Bad values stop before anything is written.
for bad in "--agent gemini" "--agent" "--bogus"; do
  name=$(echo "$bad" | tr -c 'a-z' '_')
  # shellcheck disable=SC2086 # split on purpose
  if deploy "bad$name" $bad; then fail "'$bad' should exit non-zero"; else pass "'$bad' exits non-zero"; fi
  if [ -d "$TMP/bad$name/out" ]; then fail "'$bad' should write nothing"; else pass "'$bad' writes nothing"; fi
done

# 6. The claude-*, copilot-* and agy-* files hold the same instructions as the plain ones,
#    apart from the helper template names in the lead.
for agent in claude copilot agy; do
  for role in lead worker reviewer; do
    b=$(sed '1,5d' "$HERE/templates/$agent-$role.md" | sed -E "s/ $agent-(worker|reviewer) \"/ \\1 \"/")
    if [ "$(sed 1,5d "$HERE/templates/$role.md")" = "$b" ]; then pass "$agent-$role matches $role"; else fail "$agent-$role instructions differ from $role"; fi
  done
done

# 7. The claim text in each lead. These checks find the words, not their
#    meaning, so each name says only what it finds.
check_re() { if [ -f "$2" ] && grep -qE -- "$3" "$2"; then pass "$1"; else fail "$1 ($2 should match: $3)"; fi; }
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
