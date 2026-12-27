#!/bin/bash
# run.sh <claude|pi|codex|agy> <model> <effort> [name]
# Lets one agent build the game from prompt.md in its own container. The game goes to runs/<name>/game.
# The effort "default" leaves the effort to the harness. The variables IMAGE and PROMPT pick another image and another prompt.
set -euo pipefail; cd "$(dirname "$0")"
[ $# -ge 3 ] || { sed -n '2,4p' "$0"; exit 1; }
export AGENT="$1" MODEL="$2" EFFORT="$3"; NAME="${4:-$(basename "$MODEL")--$AGENT--$EFFORT}"; OUT="$PWD/runs/$NAME"
PROMPT="${PROMPT:-$PWD/prompt.md}"; IMAGE="${IMAGE:-escape-v}"; ARGS=()
[ -e "$OUT" ] && { echo "$OUT exists"; exit 1; }
need() { [ -n "${!1:-}" ] || { echo "Set $1 first. The README says how."; exit 1; }; ARGS+=(-e "$1"); }

case "$AGENT" in
claude) # The sign-in of a subscription, or an API key
  if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then need CLAUDE_CODE_OAUTH_TOKEN; else need ANTHROPIC_API_KEY; fi
  # Without the last variable, Claude Code stops subagents after it waited ten minutes for them.
  ARGS+=(-e CLAUDE_CONFIG_DIR=/session -e CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0)
  RUN='E=(); [ "$EFFORT" = default ] || E=(--effort "$EFFORT")
    exec claude -p "$(cat /prompt.md)" --model "$MODEL" "${E[@]}" --settings "{\"showThinkingSummaries\":true}" --output-format stream-json --verbose --dangerously-skip-permissions' ;;
pi) # openrouter/<model>, or lmstudio/<model> for a model in LM Studio on this computer
  case "$MODEL" in openrouter/*) need OPENROUTER_API_KEY ;; lmstudio/*) ;; *) echo "The model starts with openrouter/ or lmstudio/"; exit 1 ;; esac
  RUN='E=(); [ "$EFFORT" = default ] || E=(--thinking "$EFFORT")
    exec pi --session-dir /session --model "$MODEL" "${E[@]}" --no-context-files --no-skills --no-mcp --offline -p "$(cat /prompt.md)"' ;;
codex) # With CODEX_LOGIN, a folder with the auth.json of a ChatGPT subscription. Without it, through OpenRouter.
  if [ -n "${CODEX_LOGIN:-}" ]; then ARGS+=(-v "$CODEX_LOGIN:/login"); else need OPENROUTER_API_KEY; fi
  RUN='mkdir -p ~/.codex /session/sessions; ln -sfn /session/sessions ~/.codex/sessions; C=~/.codex/config.toml
    echo "model = \"$MODEL\"" > $C; [ "$EFFORT" = default ] || echo "model_reasoning_effort = \"$EFFORT\"" >> $C
    echo "check_for_update_on_startup = false" >> $C
    if [ -e /login/auth.json ]; then cp /login/auth.json ~/.codex/auth.json; else
      printf "%s\n" "model_provider = \"openrouter\"" "model_context_window = 272000" "[model_providers.openrouter]" "name = \"OpenRouter\"" "base_url = \"https://openrouter.ai/api/v1\"" "wire_api = \"responses\"" "env_key = \"OPENROUTER_API_KEY\"" "stream_idle_timeout_ms = 3600000" >> $C; fi
    printf "%s\n" "[analytics]" "enabled = false" >> $C
    R=0; codex exec --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check --json - < /prompt.md || R=$?
    # Codex can renew the sign-in during a run.
    if [ -e /login/auth.json ]; then cp ~/.codex/auth.json /login/auth.json; fi; exit $R' ;;
agy) # AGY_LOGIN is a folder with the sign-in of the Antigravity CLI. The name of the model includes the effort.
  [ -n "${AGY_LOGIN:-}" ] || { echo "Set AGY_LOGIN first. The README says how."; exit 1; }; ARGS+=(-v "$AGY_LOGIN:/login")
  RUN='mkdir -p ~/.gemini; cp -R /login/. ~/.gemini/; R=0
    agy -p "$(cat /prompt.md)" --model "$MODEL-$EFFORT" --dangerously-skip-permissions --output-format stream-json || R=$?
    # The CLI can renew the sign-in during a run.
    for f in ~/.gemini/antigravity-cli/*oauth*; do cp "$f" "/login/antigravity-cli/"; done; exit $R' ;;
*) echo "Unknown harness: $AGENT"; exit 1 ;;
esac

mkdir -p "$OUT/game" "$OUT/session"; echo "The agent works in $OUT/game. This can take from five minutes to several hours."
R=0; docker run --rm --init --shm-size 2g --add-host host.docker.internal:host-gateway -e AGENT -e MODEL -e EFFORT ${ARGS[@]+"${ARGS[@]}"} \
  -v "$OUT/game:/work" -v "$OUT/session:/session" -v "$PROMPT:/prompt.md:ro" "$IMAGE" bash -c "$RUN" > "$OUT/log.txt" 2> "$OUT/errors.txt" < /dev/null || R=$?
echo "The agent ended with exit code $R. Its messages are in $OUT/log.txt and $OUT/errors.txt."; exit $R
