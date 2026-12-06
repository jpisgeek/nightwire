# Nightwire

A near-black Herdr window with a top fleet placement strip, a compact workstream sidebar and smoky terminal panes. Static Noir provides the terminal palette; cyan marks focus and hot pink marks working agents.

![Nightwire fictional demo still](preview.png)

## What you see

The root is a row. The 268 px sidebar can shrink to a rail (44 px minimum, 460 px maximum). It holds a 46 px draggable header, 156 px navigation area, scrolling workstreams and sessions, and a 60 px footer. Workstreams nest their sessions. Sessions also appear by recency with machine chips and space marks.

The right column begins with a 174 px fleet block (36–300 px), then the work area, then a 30 px status bar. The fleet has a 30 px header and horizontally scrolling, 240 px cards. Each card names its machine, space and session, then wraps rounded pane pills with P numbers, agent names and status. A last row lists the session's sub-agents (live terminals started from its panes with `hc run`, by recorded parent): up to two chips with a status dot, `role: name` when a role label is set, and +N for the rest.

The work area has a stack with the current tab and a Home composer. Panes have 30 px headers, 10 px corners, 8 px gaps, 1 px neutral borders and a 2 px cyan focused border. Terminal opacity is 0.62, window blur is enabled, inactive panes use a 0.09 veil, and the focused header is smoky grey. The hidden 368 px Files/Changes/Exchange/Agents panel opens through More or the status bar. Exchange appears there only once ~/.config/herdr-app/nightwire-exchange.json names a repo.

Background is #0a0a0a, foreground #ededed, selection #333333 and cursor #ff3b30. The 16 terminal ANSI values match Rex Static Noir. UI surfaces range from #101012 to #26262b. Focus is #74f5e1; working is #ff49c6; blocked is #ff6e64; done is #b7e2a3. Use the exact values in themes/nightwire.json. Home has a subtle black-to-plum gradient.

## How it behaves

- A fleet pane pill selects its space and session, reveals Work, then focuses that pane. P numbers follow pane order within each tab and match the headers.
- All spaces / This space filters the fleet. Collapse resizes it to 40 px; Expand restores 174 px. The controls retain shared state under the nightwire namespace.
- Background arrows cycle only Glass blocks and Pink aurora; layout.set saves the chosen image. These SVG backgrounds do not animate.
- Sidebar chevrons fold workstreams. Sessions have their own all-space/current-space filter. Tabs with live agents belong in Today even if their last status timestamp is old; settled inactive sessions remain in Settled.
- Working spinners rotate; working sidebar indicators pulse. Blocked and done states pulse on their workstream, session and pane header. Idle is quiet grey. The fleet pills show status text. Unknown and plain shell panes remain visible.
- Selecting an agent from the picker closes it and reveals its terminal. Pane hover controls split right/down, zoom and close. The Home composer starts an agent or shell on the selected machine; a different machine gets a new workstream.
- Workstreams + chooses the destination machine. More opens the panels (Files, Changes, Exchange, Agents), settings and other app actions. Optional Cmd-Shift-H and Cmd-Shift-J reveal Home and Work.

## Built from

layouts/nightwire.json defines root → sidebar + work-column. work-column holds fleet, work-body and status. work-body holds main-stack (work/home) and hidden panel (files/changes/exchange/agents).

Ten namespaced mods: sidebar (props.part head/nav/list/foot/machines), status, pane (app props pane/terminal), home, agents, machines, agent-list, more, fleet, exchange. Machine helpers are duplicated across sidebar/status/pane/fleet. All namespaces and asset paths begin nightwire.

The native gpui-kit and gpui-base APIs build flex views and native .loop/.spin animations. Herdr supplies spaces, tabs through spaces(), panes, terminals, agents, machines, theme, layout, props, shared/setShared, nextCommand, overlays and run. Fleet uses space.select, tab.select, layout.select, pane.focus, layout.resize and layout.set. Standard app mods supply files, changes, new-menu, picker, menu and machine-add; standard icon folders include workspace-chrome, tabs, pane and files. Fleet sub-agent chips use terminal.peek. Only nightwire-exchange runs executables, against the configured repo, on that machine. While its panel is shown it polls every 30 seconds with read-only commands: git ls-files, status, log, grep and show, stat for the times of uncommitted files, and cat for one file's text. It shows uncommitted files, marked, and the branch's upstream state as of the last fetch; polling never fetches or pushes. The one write is the Tasks section's Done or Drop, confirmed by a second click: it fetches the branch's upstream, builds one commit changing only that row of TASKS.md (`tasks: <id> <status>`) with git plumbing in a temporary index, so HEAD, the shared index and the working files are untouched, and pushes it with `--force-with-lease`, so it refuses if anyone pushed in between. The checkout picks the commit up on its next pull. Status checks for its config file every 30 seconds and shares the result as nightwire.exchange.configured. Apart from that push to the exchange's own git remote, no other external service or executable is invoked by these mods.

## Watch out

- Never replace the person's keys or machine connections when installing a layout. Machine maps ship with only a generic local label.
- Remote pane ids carry a machine prefix; panes() does not have a direct machine field. Keep all four machine helpers identical.
- Fleet cards scroll horizontally rather than squeezing labels indefinitely. This is a desktop layout, not a mobile app implementation.
- .check validates eager mod renders, not layout JSON or subsequent interactions. Also switch the layout in the app, inspect it and check status errors.
- Herdr gradient backgrounds accept two colors in this version. An array of three is rejected.
- Animated demos are illustrative mockups, not application recordings. Terminal ASCII and typing are scripted; no real user data is shipped.
