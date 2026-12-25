# Nightwire for Herdr

**See what your agents are doing across machines, and what's waiting on you.**

Nightwire is a dark desktop layout for [Herdr](https://herdr.dev). The Fleet strip puts your agents and helpers at the top of the window, grouped by machine, space, and session. Click one to go to its pane.

[See it in action](#see-it-in-action) · [Install the layout](#install-the-layout) · [Set up agent handoffs](#set-up-agent-handoffs)

![Nightwire preview with a Fleet strip above two terminal panes and a sidebar of workstreams](preview.png)

*Layout preview with fictional machines, projects, and terminals.*

## See it in action

![Illustrated Fleet strip: the reviewer needs attention and has waited four minutes; the worker is still working](assets/fleet-wait-example.svg)

| What I want to know | Where I look |
| --- | --- |
| **What needs me?** | Blocked helpers surface first within their session. “Needs you · 4 min” shows how long one has been waiting. The status bar and the Dock icon count every agent and helper waiting on you, and the Agents panel keeps the full list open beside your work. |
| **Where is that agent running?** | Fleet shows the machine, space, and session. Click its pill to jump to the pane, or switch to **This space** to narrow the view. |
| **Where did the handoff stop?** | The optional Exchange panel shows open handoffs, verdicts, uncommitted records, and open tasks from the Git checkout the agents use. |

<details>
<summary>Watch the short layout demo</summary>

![Short animated mockup of Nightwire with fictional agents and terminal output](assets/demo.gif)

[Open the MP4](assets/demo.mp4) · [How this mockup was made](DEMO.md). The typing, ASCII art, and test output are scripted demo content.

</details>

## Install the layout

Start **Herdr desktop 0.1.18 or later** once before installing. You don't need an Exchange repo or any agent templates to use the layout.

```sh
git clone https://github.com/jpisgeek/nightwire.git
cd nightwire
sh install.sh
```

The installer leaves your keybindings alone and refuses to overwrite an existing layout. Already using Nightwire? See [how to update](INSTALL.md#update). For machine names, shortcuts, and other details, see the [full installation guide](INSTALL.md).

## Set up agent handoffs

I wanted to be able to step away from an agent session and come back knowing what it did, what someone checked, and what still needed my approval. The optional roles and Exchange panel are how I keep that trail in Git.

1. **Claim the brief.** The lead records who's taking the task and scopes one output for the worker.
2. **Do the work.** The worker reports the exact commit to review.
3. **Ask for a fresh review.** A separate reviewer checks that commit and records a verdict.
4. **Wait for the operator.** A passing verdict isn't permission to merge, push, or deploy. Record the approval and close out the handoff.

Start with the [Exchange panel setup](INSTALL.md#exchange-panel-optional), then add [the role templates](INSTALL.md#role-templates-optional) on machines that start helpers. Codex is the default. Claude Code, GitHub Copilot CLI, and Antigravity CLI (`agy`) have named templates, and Pi has a worker and a reviewer. Each needs its own installed CLI and sign-in. The Exchange panel reads the checkout without writing or pushing. The one exception is closing a task in the exchange's `TASKS.md` when you click Done or Drop twice: that pushes one commit to the exchange's remote, and your checkout picks it up on its next pull. If you need an enforced read-only review, keep the Codex reviewer; the Claude Code, Copilot, and Antigravity templates use tool rules rather than an OS sandbox, and the Pi worker has neither.

## Feedback

Trying it out? [Open an issue](https://github.com/jpisgeek/nightwire/issues/new/choose) with what happened, your OS, and the output of `herdr-app --version`. Redact machine names, paths, and terminal contents before sharing screenshots.

[Layout recipe](RECIPE.md) · [Full install guide](INSTALL.md) · [Neon Custom](https://github.com/jpisgeek/neon-custom)

## Credits

The optional subscription chip reads [CodexBar](https://github.com/steipete/CodexBar)
by Peter Steinberger (MIT). Thanks to Paul (Swamp Club) for the idea of wrapping CodexBar.

## License

[MIT](LICENSE). The pane mod is derived from Herdr and stays under Apache 2.0. See [third-party notices](THIRD_PARTY_NOTICES.md) for details and icon credits.
