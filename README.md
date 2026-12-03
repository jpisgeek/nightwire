# Nightwire

```console
$ herdr-app do layout.switch '{"name":"nightwire"}'
```

Static Noir terminal colors. Cyan focus. Hot-pink activity. A fleet strip across the top shows which machine, space, session and pane each agent belongs to.

![Nightwire: animated mockup with fictional agents and projects](assets/demo.gif)

[Watch the MP4](assets/demo.mp4) · [Still preview](preview.png)

The demo uses fictional machines, agents and projects. Typing, ASCII art and signal bars are scripted terminal content inspired by [my profile](https://github.com/jpisgeek/jpisgeek); they are not built-in agent output. The layout animates status indicators and attention pulses. Background artwork is static.

## What you get

- A top fleet strip groups panes by machine → space → session. Click a pane pill to jump straight to it.
- An agent or helper that needs you shows how long it has waited ("Needs you · 4 min"), and blocked helpers come first under their session.
- All spaces / This space filters, a collapse control, and matching P1/P2 terminal headers.
- Smoky translucent panels, restrained borders, and two backgrounds: Glass blocks and Pink aurora.
- Rex Static Noir terminal ANSI colors, with cyan focus and hot-pink working indicators in the UI.
- Live agent sessions stay under Today across workstreams. The session filter says whether you are seeing all spaces or just one.
- Working indicators spin or pulse; blocked and done states draw attention until you inspect them.
- Home composer, agent picker, remote machine selection, and optional Home/Work shortcuts.
- Sub-agents started with `hc run` appear under the session that started them, with their role.
- Optional: an Exchange panel that reads an agent-exchange Git repo (open handoffs, verdicts, recent commits), and lead/worker/reviewer templates for herdr-core. Both are off until you set them up; see [INSTALL.md](INSTALL.md).

## Install

```sh
git clone https://github.com/jpisgeek/nightwire.git
cd nightwire
sh install.sh
```

The installer refuses to overwrite an existing layout and leaves your keybindings alone. To update an earlier install, `git pull` and run `sh install.sh --update`: it moves the old files to a backup folder and keeps your machine names. See [INSTALL.md](INSTALL.md) for setup, updates and customization.

[RECIPE.md](RECIPE.md) describes the layout and how to rebuild it. [DEMO.md](DEMO.md) describes the mock animation and how it was generated.

## Keeping agents on the rails

This is how I'm trying to keep several agents on the rails without rewiring anyone's setup. The lead template opens with a six-step routine: check the exchange and claim the brief, scope each helper, commit each record when it's written, wait for approval before anything ships, end each helper when its part is done, and confirm nothing is left uncommitted. The Exchange panel shows where a step was skipped: uncommitted handoffs and verdicts are marked, and their count sits under the header.

Nightwire doesn't edit your agents' own instruction files (`CLAUDE.md`, `AGENTS.md` and the like), keep a second log or sync copies between agents. The templates apply only to helpers you start with them, and the panel only reads. If you're solving the same problem another way, I'd like to hear about it.

## Feedback

Trying it out? Tell me what works, what breaks and what you'd change. [Open an issue](https://github.com/jpisgeek/nightwire/issues/new/choose) with what you did, what happened, your Herdr version (`herdr-app --version`) and your OS. If you attach a screenshot, blur machine names and paths first: the fleet strip, status bar and Exchange panel show them.

Also available: [Neon Custom](https://github.com/jpisgeek/neon-custom).

## License

MIT, see [LICENSE](LICENSE). The pane mod is derived from Herdr and stays under the Apache License 2.0, and a few icons come from Lucide and Feather. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
