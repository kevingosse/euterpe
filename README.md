# <img src="media/icon.png" alt="" width="64" align="middle"> Euterpe

Euterpe is an AI pair-writing companion for VS Code. Unlike traditional AI assistants, Euterpe isn't meant to write for you. Instead, it sits on the desktop as a cute mascot, monitors what you're doing, and reacts on its own. It laughs if you write something funny, stays silent if it sees that you're in the zone, and tries to help you if you're struggling. The human produces the content, and the AI is just there as a presence and an inspiration.

![Piper, Euterpe's body, acting](docs/piper.gif)

Imagine somebody sitting next to you while you work on your computer. They read what you type, nod when you wrote something good, smile at your jokes, and encourage you when you lose focus. When you need help, you slide the keyboard to them and let them take over for a bit. This is Euterpe.

![The overlay: a speech bubble, and the chat](docs/overlay.png)

## Getting started

Euterpe supports all major AI providers.

| Provider | Configuration |
|----------|---------------|
| Copilot | Configured through VS Code |
| OpenAI | Built-in |
| Anthropic | Requires separate Claude Code installation |
| Google | Requires separate Antigravity installation |
| Grok | Built-in |
| Any OpenAI-compatible provider <br>(OpenRouter, DeepInfra, ...) | Built-in |

When starting VS Code, Euterpe is sleeping in a panel. Open it by clicking the icon on the side bar, then click the mascot to wake it up. You can leave Euterpe confined to its panel, or drag it anywhere on the screen.

![Waking Euterpe, then dragging it out of the panel](docs/wake.gif)

After waking up, Euterpe reads its memory and the active document, then says hello. Either engage with it to clarify your ideas, or just start working right away.

## Writing together

Euterpe reads along. It follows you from file to file, sees what you type or the text you select, notices when you save, run something in the terminal, or wander off. It can grab your attention in two different ways:
 - for minor mistakes, Euterpe displays a small yellow badge. These are things that can wait (for instance, typos or minor approximations). Finish typing your sentence, writing down your ideas, and click on it when you're ready to hear what Euterpe has to say.

   ![The notes badge](docs/badge.png)

 - For bigger mistakes, Euterpe will directly speak out in a speech bubble, so you can read it and act on it right away.

   ![A speech bubble](docs/bubble.png)

To interact with Euterpe, click on its body to open the chat. You can also chat from the dedicated panel, and quickly open it with `Ctrl+K Ctrl+E` (`⌘K ⌘E` on macOS). Under the hood, Euterpe is a fully featured AI agent, so you can ask pretty much anything that your classical agent would be able to do. However, Euterpe will always show you a diff before applying changes to the document you're working on. Your words stay yours.

When you finish working, you can end the session by clicking "End session" in the Euterpe panel, or in the context menu when right-clicking the mascot. This gives Euterpe a chance to sort out its memories until next time, and to say goodbye.


## Personas and mascots

As a presence, how Euterpe looks is important. Take your time to pick a mascot that is pleasant to watch and interact with. Euterpe comes bundled with 6 mascots: 
 - *Piper*, the muse
 - *Boo*, a ghost
 - *Mochi*, a cat
 - *Inky*, a drop of ink
 - *Clippy*, the infamous paperclip
 - *Clawd*, only available when using Claude Code

![Piper, Boo, Mochi, Inky and Clippy](docs/mascots.png)

You can also ask Euterpe to generate your own customized mascot (it's recommended to use Opus 5.5 or Astra 6.3 for best results).

Looks are not everything, you also need to pick the persona that suits you the best.
- *Cheeky*: teasing, playful, never corporate
- *Warm*: gentle and encouraging
- *Editor*: dry, precise, all about clarity
- *Coach*: momentum over perfection
- *Drill Sergeant*: yells you to the finish line, funny and never sorry
- *Your Biggest Fan*: adores every word you write, for the days you need it.

Feel free to adjust the bundled personas or write your own to best match your style.

## Model

You can pick the model and effort level you want to use for Euterpe. Resist the temptation of just picking the strongest model at highest effort, even if you don't mind the cost. Euterpe works best when snappy, and you probably don't need frontier-grade intelligence to write your memoir (no offense). Smaller models react more quickly to what you're doing and will often provide a better experience.

## Settings

**Euterpe: Open Settings** is the easy way to change them. Underneath, they're ordinary VS Code settings:

| Setting | Default | |
|---|---|---|
| `euterpe.provider` | *(asked the first time)* | What Euterpe's mind runs on: `claude` (through Claude Code), `openai` (your ChatGPT plan, OpenAI's API, or any OpenAI-compatible one with your key), `copilot` (the models your GitHub Copilot plan offers in VS Code), `antigravity` (Gemini, through the Antigravity CLI) or `grok` (the models your Grok plan offers). |
| `euterpe.model` | *(Sonnet)* | The Claude model Euterpe thinks with: `haiku` (the quickest and cheapest), `sonnet`, `opus` (more thoughtful, and pricier), `fable` (the most thoughtful, and by far the most expensive), each Claude Code's latest of its kind, or any model Claude Code knows (**Choose Model**, which also switches it mid-session). |
| `euterpe.openaiModel` | *(your plan's Sol)* | The model on `openai`: one your ChatGPT plan offers, or one your API knows, by its id (**Choose Model** lists them). An API has no default: name one. |
| `euterpe.openaiBaseUrl` | *(your ChatGPT plan)* | The OpenAI-compatible API, by its base URL: `https://api.openai.com/v1` (OpenAI's API), `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama)… Its key is set with **Euterpe: Set API Key**; the plan's sign-in with **Euterpe: Sign In with ChatGPT**. User settings only. |
| `euterpe.copilotModel` | *(Copilot's Auto: Copilot chooses)* | The model on `copilot`, by its id: one Copilot offers you (**Choose Model** lists them). |
| `euterpe.agyModel` | *(the one Antigravity starts on)* | The model on `antigravity`: one `agy models` lists, like `gemini-4-neon`, run at `euterpe.effort` (**Choose Model** lists them). |
| `euterpe.grokModel` | *(your plan's first)* | The model on `grok`: one your Grok plan offers, by its id (**Choose Model** lists them). The plan's sign-in is **Euterpe: Sign In with Grok**. |
| `euterpe.effort` | `low` | Reasoning effort (`low`, `medium`, `high` or `xhigh`). Lower = snappier chat replies and cheaper looks. On an API, Grok or Antigravity, a model that doesn't take the level runs at the nearest one it does; on GitHub Copilot, at its own default. |
| `euterpe.contextSize` | `250000` | Size of the context before compaction, in tokens, from `100000` to `1000000` (never more than the model's own context). Some GitHub Copilot models cost more past a size: left unset, it stays under it. A bigger context means that Euterpe might remember more things, but greatly increases the cost. |
| `euterpe.persona` | `cheeky` | Who Euterpe is: `cheeky`, `warm`, `editor`, `coach`, `drill-sergeant`, `fan`, or one of yours in `~/.euterpe/personas/` (**Choose Persona**). |
| `euterpe.mascot` | `piper` | Euterpe's body: `piper`, `boo`, `mochi`, `inky`, `clippy`, `clawd` (on Claude only), or one of yours in `~/.euterpe/mascots/` (**Choose Mascot**). |
| `euterpe.avatarScale` | `3` | On-screen size of Euterpe's pixels (1–6). |
| `euterpe.accentColor` | `#D1B06E` | Euterpe's color, as `#RRGGBB`: its chat and settings window wear it, in shades that stay readable. The default is the papyrus of its icon. |
| `euterpe.stayInWindow` | `true` | Out of the panel, keep Euterpe in VS Code's window: it moves with it, and other windows cover it as they cover VS Code. Off: always on top, anywhere on your screens. Not when VS Code runs on Wayland itself (Linux): there Euterpe floats freely. |
| `euterpe.followActiveEditor` | `true` | Follow you to whatever document you switch to. When off, Euterpe stays with the document the session started on. |
| `euterpe.claudeConfigDir` | *(inherited)* | Claude Code config folder for the mind (`CLAUDE_CONFIG_DIR`): which login pays, which settings it reads. Useful if you keep several Claude Code setups, say a personal subscription and a work API key. |
| `euterpe.homeDir` | `~/.euterpe` | Euterpe's home: memory, your personas and mascots, the mind's working directory. A synced folder shares them between machines. User settings only. |
| `euterpe.claudePath` | *(automatic)* | The `claude` executable. Found by default on PATH, where the native installer, Homebrew, WinGet and npm put it, or inside the Claude Code VS Code extension. |
| `euterpe.agyPath` | *(automatic)* | The `agy` executable. Found by default on PATH, or where its installer puts it. |
| `euterpe.electronPath` | *(bundled)* | An Electron executable of your own for the avatar's window. |
| `euterpe.debugMind` | `false` | Opens an **Euterpe Mind** terminal with a live transcript (perceptions, replies, tool calls, token usage) and logs the raw traffic. |

## Building from source

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

- Euterpe is an independent project, not made by or affiliated with Anthropic.
- Clawd is the mascot of Anthropic's Claude Code; this pixel-art rendition is drawn from scratch in code.
- Clippy is Microsoft's Office Assistant; this pixel-art rendition is drawn from scratch.
- The acting system (acted expression changes, takes, springs, key-view turns, model sheets) follows [ClaudeAnimationBase](https://github.com/JohnHeibel/ClaudeAnimationBase) by John Heibel (MIT).
- MIT licensed: see [LICENSE](LICENSE).
