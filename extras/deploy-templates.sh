#!/bin/sh
# Optional. Copies the role templates in extras/templates into a machine's
# herdr-core templates folder, so that `hc run reviewer "<task>"` works there.
# Same-named templates are replaced; others are left alone. Run it on every
# machine whose agents start helpers.
#
# Usage: sh extras/deploy-templates.sh [--agent codex|claude|copilot|agy] [<machine>]
#   --agent   which agent CLI the plain names lead, worker and reviewer run
#             (default codex). The claude-*, copilot-* and agy-* templates are
#             installed either way and always run Claude Code, Copilot CLI and
#             Antigravity CLI. Run the script again with another value to switch.
#   <machine> a name from `hc machine ls` (macOS or Linux); default this computer
# The Codex templates' instructions do not depend on Codex: to use another
# agent CLI, change the `command:` line in each file first.
set -eu

DIR=$(cd "$(dirname "$0")/templates" && pwd)
AGENT=codex
MACHINE=

usage() {
  echo "usage: sh extras/deploy-templates.sh [--agent codex|claude|copilot|agy] [<machine>]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --agent)
      [ $# -ge 2 ] || usage
      AGENT=$2
      shift 2 ;;
    --agent=*)
      AGENT=${1#--agent=}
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
  codex|claude|copilot|agy) ;;
  *) echo "--agent must be codex, claude, copilot or agy, not '$AGENT'" >&2; exit 2 ;;
esac

put_template() { # put_template <name> < content
  if [ -n "$MACHINE" ]; then
    # Remote paths start at that machine's home.
    hc file write --on "$MACHINE" ".config/herdr-core/templates/$1.md" >/dev/null
  else
    hc file write "$HOME/.config/herdr-core/templates/$1.md" >/dev/null
  fi
  echo "installed $1${MACHINE:+ on $MACHINE}"
}

for f in "$DIR"/*.md; do
  name=$(basename "$f" .md)
  case "$name" in
    lead|worker|reviewer)
      if [ "$AGENT" != codex ]; then
        # That agent's version under the plain name; its lead starts plain-named helpers.
        sed -E -e "s/^name: $AGENT-/name: /" -e "s/ $AGENT-(worker|reviewer) \"/ \\1 \"/" \
          "$DIR/$AGENT-$name.md" | put_template "$name"
        continue
      fi ;;
  esac
  put_template "$name" < "$f"
done
echo "lead, worker and reviewer run $AGENT${MACHINE:+ on $MACHINE}"

# A template herdr-core cannot use is listed with the reason.
if [ -n "$MACHINE" ]; then hc exec --on "$MACHINE" hc templates; else hc templates; fi
