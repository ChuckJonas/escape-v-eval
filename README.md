# Escape-V: one prompt, many games

AI agents built the same 2D space game from [one prompt](prompt.md). Each agent worked alone in its own container, and nobody repaired the games.

**[Play and compare the games on escape-v.com](https://escape-v.com)**

| Path | Content |
|---|---|
| [`prompt.md`](prompt.md) | The complete prompt |
| [`games/`](games) | The files of each game, as the agent left them |
| [`container/`](container) | The container in which the agents worked |
| [`run.sh`](run.sh) | Starts one agent with the prompt |

## The games

| Model | Harness | Effort | Open | Command |
|---|---|---|---|---|
| [Claude Sonnet 5.6](games/claude-sonnet-5.6--claude-code--medium) | Claude Code 2.1.354 | medium | [`index.html`](games/claude-sonnet-5.6--claude-code--medium/index.html) | `./run.sh claude claude-sonnet-5-6 medium` |
| [Claude Sonnet 5.6](games/claude-sonnet-5.6--claude-code--max) | Claude Code 2.1.354 | max | [`index.html`](games/claude-sonnet-5.6--claude-code--max/index.html) | `./run.sh claude claude-sonnet-5-6 max` |
| [Claude Opus 5.6](games/claude-opus-5.6--pi--xhigh) | pi 1.10.0 | xhigh | [`index.html`](games/claude-opus-5.6--pi--xhigh/index.html) | `./run.sh pi openrouter/claude-opus-5-6 xhigh` |
| [Claude Opus 5.6](games/claude-opus-5.6--claude-code--xhigh) | Claude Code 2.1.354 | xhigh | [`index.html`](games/claude-opus-5.6--claude-code--xhigh/index.html) | `./run.sh claude claude-opus-5-6 xhigh` |
| [Gemini Helium](games/gemini-helium--antigravity--xhigh) | Antigravity CLI 1.6.4 | xhigh | [`index.html`](games/gemini-helium--antigravity--xhigh/index.html) | `./run.sh agy gemini-helium xhigh` |
| [Mistral 5 Nano 95B](games/mistral-5-nano-95b-a7b--pi--max) | pi 1.10.0 | max | [`index.html`](games/mistral-5-nano-95b-a7b--pi--max/index.html) | `./run.sh pi lmstudio/mistral-5-nano max` |
| [DeepSeek V4.1 Flash 1214](games/deepseek-v4.1-flash-1214--river-pilot--max) | River Pilot 261231-c0f2653b | max | [`index.html`](games/deepseek-v4.1-flash-1214--river-pilot--max/index.html) | Not in `run.sh`. It needs the River Pilot app and a River account |
| [DeepSeek V4.1 Flash 1214](games/deepseek-v4.1-flash-1214--pi--max) | pi 1.10.0 | max | [`index.html`](games/deepseek-v4.1-flash-1214--pi--max/index.html) | `./run.sh pi openrouter/deepseek/deepseek-v4.1-flash-1214 max` |
| [GPT-6.3 Astra](games/gpt-6.3-astra--codex--medium) | Codex CLI 0.179.0 | medium | [`index.html`](games/gpt-6.3-astra--codex--medium/index.html) | `./run.sh codex gpt-6.3-astra medium` |
| [GPT-6.3 Astra](games/gpt-6.3-astra--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6.3-astra--codex--max/index.html) | `./run.sh codex gpt-6.3-astra max` |
| [Muse Glimmer 1.5 30B](games/muse-glimmer-1.5-30b--pi--xhigh) | pi 1.10.0 | xhigh | [`index.html`](games/muse-glimmer-1.5-30b--pi--xhigh/index.html) | `./run.sh pi lmstudio/muse-glimmer-1.5 xhigh` |
| [Muse Ember 1.1](games/muse-ember-1.1--pi--max) | pi 1.10.0 | max | [`index.html`](games/muse-ember-1.1--pi--max/index.html) | `./run.sh pi openrouter/meta/muse-ember-1.1 max` |
| [Qwen4 35B A3B](games/qwen4-35b-a3b--pi--xhigh) | pi 1.10.0 | xhigh | [`escape-v/index.html`](games/qwen4-35b-a3b--pi--xhigh/escape-v/index.html) | `./run.sh pi lmstudio/qwen/qwen4-35b-a3b xhigh` |
| [Gemini Neon](games/gemini-neon--antigravity--xhigh) | Antigravity CLI 1.6.4 | xhigh | [`index.html`](games/gemini-neon--antigravity--xhigh/index.html) | `./run.sh agy gemini-4-neon xhigh` |
| [GPT-6.2 Sol](games/gpt-6.2-sol--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6.2-sol--codex--max/index.html) | `./run.sh codex gpt-6.2-sol max` |
| [GPT-6.2 Astra](games/gpt-6.2-astra--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6.2-astra--codex--max/index.html) | `./run.sh codex gpt-6.2-astra max` |
| [Gemini Hydrogen](games/gemini-hydrogen--antigravity--xhigh) | Antigravity CLI 1.6.4 | xhigh | [`index.html`](games/gemini-hydrogen--antigravity--xhigh/index.html) | `./run.sh agy gemini-4-hydrogen xhigh` |
| [Gemini Carbon](games/gemini-carbon--antigravity--high) | Antigravity CLI 1.6.4 | high | [`index.html`](games/gemini-carbon--antigravity--high/index.html) | `./run.sh agy gemini-4-carbon high` |
| [Claude Fable 5.2](games/claude-fable-5.2--claude-code--max) | Claude Code 2.1.354 | max | [`index.html`](games/claude-fable-5.2--claude-code--max/index.html) | `./run.sh claude claude-fable-5-2 max` |
| [GPT-6.1 Terra](games/gpt-6.1-terra--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6.1-terra--codex--max/index.html) | `./run.sh codex gpt-6.1-terra max` |
| [Kimi K3.1 Pro](games/kimi-3.1-pro--river-pilot--max) | River Pilot 261231-c0f2653b | max | [`index.html`](games/kimi-3.1-pro--river-pilot--max/index.html) | Not in `run.sh`. It needs the River Pilot app and a River account |
| [Claude Haiku 5.5](games/claude-haiku-5.5--claude-code--max) | Claude Code 2.1.354 | max | [`index.html`](games/claude-haiku-5.5--claude-code--max/index.html) | `./run.sh claude claude-haiku-5-5 max` |
| [GPT-6 Luna](games/gpt-6-luna--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6-luna--codex--max/index.html) | `./run.sh codex gpt-6-luna max` |
| [Claude Opus 5.5](games/claude-opus-5.5--claude-code--xhigh) | Claude Code 2.1.354 | xhigh | [`index.html`](games/claude-opus-5.5--claude-code--xhigh/index.html) | `./run.sh claude claude-opus-5-5 xhigh` |
| [GPT-6 Astra](games/gpt-6-astra--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-6-astra--codex--max/index.html) | `./run.sh codex gpt-6-astra max` |
| [GPT-5.6 Sol](games/gpt-5.6-sol--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-5.6-sol--codex--max/index.html) | `./run.sh codex gpt-5.6-sol max` |
| [GPT-5.6 Luna](games/gpt-5.6-luna--codex--max) | Codex CLI 0.179.0 | max | [`index.html`](games/gpt-5.6-luna--codex--max/index.html) | `./run.sh codex gpt-5.6-luna max` |
| [Claude Opus 4.8](games/claude-opus-4.8--claude-code--max) | Claude Code 2.1.354 | max | [`game/index.html`](games/claude-opus-4.8--claude-code--max/game/index.html) | `./run.sh claude claude-opus-4-8 max` |
| [Claude Sonnet 4.6](games/claude-sonnet-4.6--claude-code--max) | Claude Code 2.1.354 | max | [`index.html`](games/claude-sonnet-4.6--claude-code--max/index.html) | `./run.sh claude claude-sonnet-4-6 max` |
| [Claude Opus 4.6](games/claude-opus-4.6--claude-code--max) | Claude Code 2.1.354 | max | [`index.html`](games/claude-opus-4.6--claude-code--max/index.html) | `./run.sh claude claude-opus-4-6 max` |
| [Claude Opus 4.5](games/claude-opus-4.5--claude-code) | Claude Code 2.1.354 | high | [`escape-v/index.html`](games/claude-opus-4.5--claude-code/escape-v/index.html) | `./run.sh claude claude-opus-4-5-20251101 high` |
| [Claude Haiku 4.5](games/claude-haiku-4.5--claude-code) | Claude Code 2.1.354 | default | [`dist/index.html`](games/claude-haiku-4.5--claude-code/dist/index.html) | `./run.sh claude claude-haiku-4-5-20251001 default` |
| [GPT-5](games/gpt-5--pi--high) | pi 1.10.0 | high | [`index.html`](games/gpt-5--pi--high/index.html) | `./run.sh pi openrouter/openai/gpt-5 high` |
| [GPT-5](games/gpt-5--codex--high) | Codex CLI 0.80.0 | high | [`index.html`](games/gpt-5--codex--high/index.html) | `IMAGE=escape-v:codex-0.80.0 ./run.sh codex openai/gpt-5 high` |

Installed packages, hidden folders and the logs of the agents are not here. Everything else in `games/` is unchanged.

To play a game on your computer, start a web server in this folder and open the file from the table:

```bash
python3 -m http.server 8000
```

## Let an agent build the game

You need Docker and a sign-in or a key for the model. **A run costs money or uses the limits of your subscription.** There is no limit on time or cost.

1. Build the container:

   ```bash
   docker build -t escape-v container
   ```

2. Set the key for your harness. A harness is the program that runs the agent.

   | Harness | Variable |
   |---|---|
   | `claude` | `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `ANTHROPIC_API_KEY` |
   | `pi` with `openrouter/...` | `OPENROUTER_API_KEY` |
   | `pi` with `lmstudio/...` | None. Load the model in LM Studio and start its server on port 1234 |
   | `codex` | `CODEX_LOGIN`, a folder with the `auth.json` of Codex, or `OPENROUTER_API_KEY` |
   | `agy` | `AGY_LOGIN`, a folder with the sign-in of the Antigravity CLI. The command below makes it |

   ```bash
   mkdir -p ~/agy-login && docker run -it --rm -v ~/agy-login:/home/node/.gemini escape-v agy login --no-browser
   ```

3. Start the agent. For example:

   ```bash
   ./run.sh claude claude-opus-5-5 xhigh
   ```

The game goes to `runs/<name>/game`. The table above has the command for each game.

GPT-5 needs an older Codex version. Build a second image for it, and put `IMAGE=escape-v:codex-0.80.0` before the command:

```bash
docker build -t escape-v:codex-0.80.0 --build-arg CODEX=0.80.0 container
```

## Safety

- The agent has full rights in its container and can use the internet. It sees only its own folder, the prompt and one key.
- The agent can read this key. Look for it before you publish a game that you built.
- Never publish the `session` folder of a run. It holds the full log of the agent.

## License

[MIT](LICENSE). Some games contain fonts. The fonts keep their own licenses.
