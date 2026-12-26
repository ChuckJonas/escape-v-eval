# Work machine for one run. The model has sudo and can install anything it needs.
FROM node:24-trixie@sha256:d1ad65ef0c4244223de9fb5fb5752cf756231585484fd1de67e1d66e156ca4c5
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium fonts-liberation fonts-noto-core sudo ripgrep fd-find jq imagemagick python3-pip python3-venv vim-tiny \
  && rm -rf /var/lib/apt/lists/* \
  && ln -s /usr/bin/chromium /usr/local/bin/google-chrome \
  && mkdir -p /opt/google/chrome && ln -s /usr/bin/chromium /opt/google/chrome/chrome \
  && echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox"' > /etc/chromium.d/container \
  && echo 'node ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/node \
  && mkdir -p /work /session && chown node:node /work /session

# Basic development tools. npm and npx come with Node.
RUN npm install -g typescript@7.1.2 tsx@4.23.16 vite@8.4.4 esbuild@0.28.2 pnpm@12.30.1 eslint@10.17.0 prettier@3.10.3 playwright@1.66.1

# Harness: pi
RUN npm install -g @earendil-works/pi-coding-agent@1.10.0
USER node
ENV NPM_CONFIG_PREFIX=/home/node/.npm-global PATH=/home/node/.npm-global/bin:$PATH
COPY --chown=node:node pi-models.json /home/node/.pi/agent/models.json
RUN pi install npm:pi-loop-police@1.14.1
# No idle limit for a connection. Without this, pi ends an answer when a local server is silent for five minutes, for example while it writes a big file.
RUN node -e "const f='/home/node/.pi/agent/settings.json',fs=require('fs'),d=JSON.parse(fs.readFileSync(f));d.httpIdleTimeoutMs=0;fs.writeFileSync(f,JSON.stringify(d,null,2))"
# Subagents: the official example extension of pi. Without a fixed model, the subagents use the model and the effort of the main agent.
RUN cd /home/node/.pi/agent && S=/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent \
  && mkdir -p extensions/subagent agents prompts && cp $S/index.ts $S/agents.ts extensions/subagent/ && cp $S/agents/*.md agents/ && cp $S/prompts/*.md prompts/ \
  && sed -i '/^model: /d' agents/*.md
WORKDIR /work

# Harness: Claude Code
RUN npm install -g @anthropic-ai/claude-code@2.1.354
ENV DISABLE_AUTOUPDATER=1

# Harness: Codex CLI. GPT-5 needs a version of its time: --build-arg CODEX=0.80.0
ARG CODEX=0.179.0
RUN npm install -g @openai/codex@$CODEX
