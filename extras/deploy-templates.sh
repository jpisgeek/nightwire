#!/bin/sh
# Optional. Copies the role templates in extras/templates (lead, worker,
# reviewer) into a machine's herdr-core templates folder, so that
# `hc run reviewer "<task>"` works there. Same-named templates are replaced;
# others are left alone. Run it on every machine whose agents start helpers.
# Usage: sh extras/deploy-templates.sh            (this computer)
#        sh extras/deploy-templates.sh <machine>  (a name from `hc machine ls`; macOS or Linux)
# The templates run Codex. To use another agent CLI, change the `command:`
# line in each file first; the instructions do not depend on it.
set -eu

DIR=$(cd "$(dirname "$0")/templates" && pwd)
MACHINE=${1:-}

for f in "$DIR"/*.md; do
  name=$(basename "$f")
  if [ -n "$MACHINE" ]; then
    # Remote paths start at that machine's home.
    hc file write --on "$MACHINE" ".config/herdr-core/templates/$name" < "$f" >/dev/null
  else
    hc file write "$HOME/.config/herdr-core/templates/$name" < "$f" >/dev/null
  fi
  echo "installed ${name%.md}${MACHINE:+ on $MACHINE}"
done

# A template herdr-core cannot use is listed with the reason.
if [ -n "$MACHINE" ]; then hc exec --on "$MACHINE" hc templates; else hc templates; fi
