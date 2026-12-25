#!/bin/sh
# Optional. Copies the role templates in extras/templates into a machine's
# herdr-core templates folder, so that `hc run reviewer "<task>"` works there.
# The folder is the one herdr-core reads on that machine:
# $XDG_CONFIG_HOME/herdr-core/templates as herdr-core's own environment has it,
# or ~/.config/herdr-core/templates without it. The script asks through
# `hc exec`, so your shell's XDG_CONFIG_HOME does not matter. After the copy it
# checks that `hc templates` there lists each template it installed.
# Same-named templates are replaced; others are left alone. Run it on every
# machine whose agents start helpers.
#
# Usage: sh extras/deploy-templates.sh [--agent codex|claude|copilot|agy|pi]
#                                      [--agents a,b] [--codex-commits] [<machine>]
#   --agent   which agent CLI the plain names lead, worker and reviewer run
#             (default codex). Run the script again with another value to switch.
#             Pi has no lead template: --agent pi installs only worker and
#             reviewer, and leaves an installed lead as it is.
#   --codex-commits
#             let the installed Codex lead and worker commit in a linked
#             worktree. Read the risk in INSTALL.md first. Run the script again
#             without it to take that back.
#   --agents  install exactly these families (codex, claude, copilot, agy, pi),
#             found on PATH or not. Without it, a family is installed only when
#             its CLI is on PATH, and each family skipped is printed.
#   <machine> a name from `hc machine ls` (macOS or Linux); default this computer
#
# Families: claude-*, copilot-*, agy-* and pi-* run Claude Code, Copilot CLI,
# Antigravity CLI and Pi. Pi has only pi-worker and pi-reviewer. The plain
# names lead, worker and reviewer belong to the --agent family: they are
# installed only when that family is, and only for the roles it has.
# The PATH check runs through `hc exec` on the target machine, so it sees the
# PATH herdr-core starts templates with, not your shell's.
# The script never deletes a template. At the end it reports each installed
# template whose CLI is not on PATH, and leaves it in place.
# The Codex templates' instructions do not depend on Codex: to use another
# agent CLI, change the `command:` line in each file first.
set -eu

DIR=$(cd "$(dirname "$0")/templates" && pwd)
FAMILIES="codex claude copilot agy pi"
AGENT=codex
AGENTS=
CODEX_COMMITS=
GRANTED=
AGENTS_SET=
MACHINE=

usage() {
  echo "usage: sh extras/deploy-templates.sh [--agent codex|claude|copilot|agy|pi] [--agents a,b] [--codex-commits] [<machine>]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --codex-commits) CODEX_COMMITS=1; shift ;;
    --agent)
      [ $# -ge 2 ] || usage
      AGENT=$2
      shift 2 ;;
    --agent=*)
      AGENT=${1#--agent=}
      shift ;;
    --agents)
      [ $# -ge 2 ] || usage
      AGENTS=$2; AGENTS_SET=1
      shift 2 ;;
    --agents=*)
      AGENTS=${1#--agents=}; AGENTS_SET=1
      shift ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *)
      [ -z "$MACHINE" ] || usage
      MACHINE=$1
      shift ;;
  esac
done

case "$AGENT" in
  codex|claude|copilot|agy|pi) ;;
  *) echo "--agent must be codex, claude, copilot, agy or pi, not '$AGENT'" >&2; exit 2 ;;
esac

if [ -n "$AGENTS_SET" ]; then
  # Names separated by single commas: no spaces and no empty entries.
  case "$AGENTS" in
    ""|,*|*,|*,,*|*[!a-z,]*)
      echo "--agents needs names separated by commas, such as --agents codex,claude, not '$AGENTS'" >&2
      exit 2 ;;
  esac
  for a in $(echo "$AGENTS" | tr ',' ' '); do
    case "$a" in
      codex|claude|copilot|agy|pi) ;;
      *) echo "--agents takes codex, claude, copilot, agy and pi, not '$a'" >&2; exit 2 ;;
    esac
  done
fi

# on_target <program> [args...]: run it on the target machine through herdr-core.
on_target() {
  if [ -n "$MACHINE" ]; then hc exec --on "$MACHINE" -- "$@"; else hc exec -- "$@"; fi
}

WHERE=${MACHINE:+ on $MACHINE}

# The templates folder herdr-core reads on the target, from herdr-core's own
# environment (hc exec runs there). A relative XDG_CONFIG_HOME is ignored, as
# the XDG Base Directory rules say.
# shellcheck disable=SC2016 # expanded on the target
FOLDER='c=${XDG_CONFIG_HOME:-}
case "$c" in /*) ;; *) c=$HOME/.config ;; esac
printf "%s\n" "$c/herdr-core/templates"'

# Which family CLIs are on the target's PATH. Prints "found <cli>" or "missing <cli>".
# shellcheck disable=SC2016 # expanded on the target
PROBE='for c in "$@"; do
  if command -v "$c" >/dev/null 2>&1; then echo "found $c"; else echo "missing $c"; fi
done'
# Each installed template whose CLI (first word of its command: line) is not on PATH.
# shellcheck disable=SC2016 # expanded on the target
REPORT='[ -d "$1" ] || exit 0
for f in "$1"/*.md; do
  [ -f "$f" ] || continue
  cli=$(sed -n "s/^command:[[:space:]]*\([^[:space:]]*\).*/\1/p" "$f" | head -n 1)
  [ -n "$cli" ] || continue
  command -v "$cli" >/dev/null 2>&1 || echo "$cli $(basename "$f" .md)"
done'

# shellcheck disable=SC2086 # split on purpose
if ! probe=$(on_target sh -c "$PROBE" sh $FAMILIES); then
  echo "could not check PATH$WHERE with hc exec; nothing installed" >&2
  exit 1
fi
FOUND=
for c in $FAMILIES; do
  if echo "$probe" | grep -qx "found $c"; then FOUND="$FOUND,$c"
  elif ! echo "$probe" | grep -qx "missing $c"; then
    echo "could not check PATH$WHERE with hc exec (no answer for $c); nothing installed" >&2
    exit 1
  fi
done

if ! TDIR=$(on_target sh -c "$FOLDER"); then
  echo "could not find the templates folder$WHERE with hc exec; nothing installed" >&2
  exit 1
fi
case "$TDIR" in
  /*/herdr-core/templates) ;;
  *) echo "could not find the templates folder$WHERE with hc exec (got '$TDIR'); nothing installed" >&2; exit 1 ;;
esac

if [ -n "$AGENTS_SET" ]; then SELECTED=",$AGENTS,"; else SELECTED="$FOUND,"; fi
selected() { case "$SELECTED" in *",$1,"*) return 0 ;; esac; return 1; }
reason() { # reason <family>: why it is skipped
  if [ -n "$AGENTS_SET" ]; then echo "$1 is not in --agents"; else echo "$1 is not on PATH$WHERE"; fi
}

# Names written, for the hc templates check. Kept by the caller after each
# put_template: a function at the end of a pipeline runs in a subshell in sh,
# so a variable it sets is lost.
INSTALLED=
put_template() { # put_template <name> < content
  if [ -n "$MACHINE" ]; then
    hc file write --on "$MACHINE" "$TDIR/$1.md" >/dev/null
  else
    hc file write "$TDIR/$1.md" >/dev/null
  fi
  echo "installed $1$WHERE"
}

# Kept once here; only opted-in Codex lead and worker installs use it.
# "exec /usr/bin/env" makes Codex replace the shell, so a kill reaches it, and does not
# run the function again (a plain "exec codex" does in zsh).
CODEX_COMMAND='codex () { if d=$( (unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE; git rev-parse --absolute-git-dir) 2>/dev/null) && [ -f "$d/commondir" ] && c=$( (unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE; git rev-parse --path-format=absolute --git-common-dir) 2>/dev/null) && inside=$( (unset GIT_DIR GIT_COMMON_DIR GIT_WORK_TREE; git rev-parse --is-inside-work-tree) 2>/dev/null) && [ "$inside" = true ] && [ "${d%/*}" = "$c/worktrees" ] && mkdir -p "$c/logs/refs" 2>/dev/null && [ -d "$c/objects" ] && [ -d "$c/refs" ]; then set -- --add-dir "$d" --add-dir "$c/objects" --add-dir "$c/refs" --add-dir "$c/logs/refs" "$@"; fi; exec /usr/bin/env codex "$@"; }; codex --no-daemon -s workspace-write -a on-request'

SKIPS=
PLAIN=
NOLEAD=
for f in "$DIR"/*.md; do
  name=$(basename "$f" .md)
  case "$name" in
    lead|worker|reviewer)
      fam=$AGENT
      if [ "$AGENT" != codex ] && [ ! -f "$DIR/$AGENT-$name.md" ]; then
        NOLEAD=1 # that family has no template for this role: leave the installed one
        continue
      fi ;;
    *) fam=${name%%-*} ;;
  esac
  case "$fam" in
    codex|claude|copilot|agy|pi)
      if ! selected "$fam"; then SKIPS="$SKIPS$fam $name
"; continue; fi ;;
    *) ;; # not a family template: always installed
  esac
  case "$name" in
    lead|worker|reviewer)
      PLAIN=1
      if [ "$AGENT" != codex ]; then
        # That agent's version under the plain name; its lead starts plain-named helpers.
        sed -E -e "s/^name: $AGENT-/name: /" -e "s/ $AGENT-(worker|reviewer) \"/ \\1 \"/" \
          "$DIR/$AGENT-$name.md" | put_template "$name"
        INSTALLED="$INSTALLED $name"
        continue
      fi ;;
  esac
  if [ -n "$CODEX_COMMITS" ] && [ "$fam" = codex ] && { [ "$name" = lead ] || [ "$name" = worker ]; }; then
    GRANTED=1
    awk -v cmd="$CODEX_COMMAND" '/^command:/ { print "command: " cmd; next } { print }' "$f" | put_template "$name"
  else
    put_template "$name" < "$f"
  fi
  INSTALLED="$INSTALLED $name"
done

if [ -n "$CODEX_COMMITS" ] && [ -z "$GRANTED" ]; then
  echo "--codex-commits changed nothing: no Codex lead or worker was installed$WHERE"
fi

# One line for each family skipped, with the reason.
for fam in $FAMILIES; do
  names=$(printf '%s' "$SKIPS" | sed -n "s/^$fam //p" | tr '\n' ' ' | sed -e 's/ $//' -e 's/ /, /g')
  [ -z "$names" ] || echo "skipped $names: $(reason "$fam")"
done
if [ -n "$PLAIN" ] && [ -n "$NOLEAD" ]; then
  echo "lead was not installed: $AGENT has no lead template; an installed lead stays as it is"
  echo "worker and reviewer run $AGENT$WHERE; lead is left as it is"
elif [ -n "$PLAIN" ]; then
  echo "lead, worker and reviewer run $AGENT$WHERE"
else
  echo "lead, worker and reviewer were not installed; installed ones are left as they are"
fi
if [ -n "$AGENTS_SET" ] && selected codex && [ "$AGENT" != codex ]; then
  echo "codex has templates only as the plain names; add --agent codex to install them"
fi

# Never delete: report installed templates whose CLI is missing, and leave them.
if ! missing=$(on_target sh -c "$REPORT" sh "$TDIR"); then
  echo "installed, but could not check the installed templates$WHERE with hc exec" >&2
  exit 1
fi
printf '%s\n' "$missing" | awk -v where="$WHERE" '
  NF >= 2 {
    t = substr($0, length($1) + 2)
    if (!($1 in n)) { o[++k] = $1; n[$1] = t } else n[$1] = n[$1] ", " t
  }
  END { for (i = 1; i <= k; i++) print "not on PATH" where ": " o[i] ", used by " n[o[i]] "; left in place" }'

# Herdr must see what was installed: each name must be in `hc templates` there.
if ! listed=$(on_target hc templates --json); then
  echo "installed in $TDIR$WHERE, but could not run hc templates there" >&2
  exit 1
fi
names=$(printf '%s\n' "$listed" | grep -o '"name": *"[^"\\]*"' | sed 's/.*"\([^"]*\)"$/\1/')
unlisted=
for t in $INSTALLED; do
  printf '%s\n' "$names" | grep -qxF -- "$t" || unlisted="$unlisted $t"
done
if [ -n "$unlisted" ]; then
  echo "installed in $TDIR$WHERE, but hc templates there does not list:$unlisted" >&2
  echo "herdr-core may read another folder: check XDG_CONFIG_HOME where herdr-core runs, then run this again" >&2
  exit 1
fi
echo "hc templates$WHERE lists every template installed (folder $TDIR)"

# Herdr Core 0.1.23 lists a template whose CLI is missing with no reason: the
# "not on PATH" lines above are the check for that.
on_target hc templates
