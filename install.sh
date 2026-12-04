#!/bin/sh
# Installs the nightwire layout, its theme and its mods into Herdr.
# It never overwrites or deletes. If a name is already taken, it stops and
# changes nothing, unless you pass --update: then it first moves the old files
# to nightwire-backups/<time>/ in the Herdr home and keeps your machine.js.
# It leaves keys.json alone; see INSTALL.md for the two optional shortcuts.
# Usage: sh install.sh            (Herdr home ~/.config/herdr-app)
#        sh install.sh --update   (replace an earlier install)
#        HERDR_APP_HOME=/path sh install.sh
set -eu

UPDATE=0
case "${1:-}" in
  "") ;;
  --update) UPDATE=1 ;;
  *) echo "Usage: sh install.sh [--update]" >&2; exit 2 ;;
esac

SRC=$(cd "$(dirname "$0")" && pwd)
HOME_DIR=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
NAME=nightwire
MODS="sidebar status pane home agent-list more agents machines fleet exchange"

if [ ! -d "$HOME_DIR" ]; then
  echo "Herdr home not found: $HOME_DIR. Start Herdr once, then run this again." >&2
  exit 1
fi
command -v herdr-app >/dev/null 2>&1 || { echo "herdr-app is not on PATH. Start Herdr once, then run this again." >&2; exit 1; }

# 1. Stop if any name is taken, unless this is an update.
taken=""
for f in layouts/$NAME.json layouts/$NAME.svg themes/$NAME.json; do
  [ -e "$HOME_DIR/$f" ] && taken="$taken $f"
done
for m in $MODS; do [ -e "$HOME_DIR/mods/$NAME-$m" ] && taken="$taken mods/$NAME-$m"; done
if [ -n "$taken" ] && [ "$UPDATE" -eq 0 ]; then
  echo "These already exist in $HOME_DIR:$taken" >&2
  echo "Nothing was copied. To replace an earlier install, run: sh install.sh --update" >&2
  exit 1
fi

# 2. On an update, move the old files aside. Nothing is deleted.
BACKUP=""
if [ -n "$taken" ]; then
  BACKUP="$HOME_DIR/$NAME-backups/$(date +%Y%m%d-%H%M%S)-$$"
  for f in $taken; do
    mkdir -p "$BACKUP/$(dirname "$f")"
    mv "$HOME_DIR/$f" "$BACKUP/$f"
  done
  echo "Moved the old files to $BACKUP"
fi

# 3. Copy. Mods first, so the layout finds them when it loads.
mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts" "$HOME_DIR/themes"
for m in $MODS; do cp -R "$SRC/mods/$NAME-$m" "$HOME_DIR/mods/$NAME-$m"; done
# On an update, put your machine.js (machine names and colours) back in each mod.
if [ -n "$BACKUP" ]; then
  for m in $MODS; do
    old="$BACKUP/mods/$NAME-$m/machine.js" new="$HOME_DIR/mods/$NAME-$m/machine.js"
    if [ -f "$old" ] && [ -f "$new" ] && ! cmp -s "$old" "$new"; then
      cp "$old" "$new"
      echo "kept your machine.js: $NAME-$m"
    fi
  done
fi
cp "$SRC/themes/$NAME.json" "$HOME_DIR/themes/"
cp "$SRC/layouts/$NAME.svg" "$HOME_DIR/layouts/"
cp "$SRC/layouts/$NAME.json" "$HOME_DIR/layouts/"

# 4. Check each mod. With no desktop session (over SSH, for example) Herdr
# can't open the window that check needs, which is not a fault in the mod.
fail=0 headless=0
for m in $MODS; do
  if out=$(herdr-app check "$HOME_DIR/mods/$NAME-$m" 2>&1); then echo "check passed: $NAME-$m"
  else
    case $out in
      *headless*) echo "not checked: $NAME-$m (no desktop session)" >&2; headless=1 ;;
      *) echo "check FAILED: $NAME-$m" >&2; fail=1 ;;
    esac
  fi
done
if [ "$headless" -ne 0 ]; then
  echo "Everything was copied, but herdr-app check can't run without a desktop session." >&2
  echo "From a terminal in your desktop session, run: herdr-app check $HOME_DIR/mods/<name>" >&2
fi
if [ "$fail" -ne 0 ]; then
  echo "Run: herdr-app check $HOME_DIR/mods/<name> to see the error." >&2
fi
if [ "$fail" -ne 0 ] || [ "$headless" -ne 0 ]; then
  [ -z "$BACKUP" ] || echo "Your previous files are in $BACKUP" >&2
  exit 1
fi

# 5. Show the layout. Ctrl-Shift-L switches back.
herdr-app do layout.switch "{\"name\":\"$NAME\"}" >/dev/null 2>&1 && echo "Switched to the $NAME layout." \
  || echo "Installed. Herdr is not running: switch with Ctrl-Shift-L after it starts."
echo "To give your machines short names and colours, edit MACHINES in machine.js (see INSTALL.md)."
echo "Optional: the Exchange panel and the role templates are described in INSTALL.md."
