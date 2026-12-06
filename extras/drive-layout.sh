#!/bin/sh
# Drives the nightwire layout in the running window: the side panel through
# every transition of Files, Changes, Exchange and Agents, the Exchange hidden
# and shown, then each overlay mod. Prints any errors from herdr-app status
# and saves a screenshot after each step. See TESTING.md.
# Usage: sh extras/drive-layout.sh [folder for screenshots]   (default /tmp/nw-shots)
# It leaves the panel showing; put it back as it was afterwards.
out=${1:-/tmp/nw-shots}; mkdir -p "$out"
errs() { herdr-app status | python3 -c "import json,sys;e=json.load(sys.stdin)['errors'];print(e) if e else None"; }
i=0
for p in files changes exchange agents files exchange changes agents exchange files agents changes files; do
  i=$((i+1))
  herdr-app do layout.select "{\"stack\":\"panel-body\",\"child\":\"$p\"}" >/dev/null
  herdr-app do layout.show '{"id":"panel"}' >/dev/null
  sleep 0.6; errs; herdr-app shot "$out/$(printf %02d $i)-$p.png" >/dev/null
done
# Exchange off and on
herdr-app do layout.select '{"stack":"panel-body","child":"exchange"}' >/dev/null
herdr-app do layout.hide '{"id":"panel"}' >/dev/null; sleep 0.6; errs; herdr-app shot "$out/20-exchange-off.png" >/dev/null
herdr-app do layout.show '{"id":"panel"}' >/dev/null; sleep 6; errs; herdr-app shot "$out/21-exchange-on.png" >/dev/null
for m in nightwire-more nightwire-machines nightwire-agents nightwire-agent-list; do
  herdr-app do mod.open --name $m >/dev/null; sleep 0.7; errs; herdr-app shot "$out/30-$m.png" >/dev/null; herdr-app do overlay.close >/dev/null
done
herdr-app status | grep -E '"layout"|"overlays"|"errors"'
