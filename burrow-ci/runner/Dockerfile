# Ephemeral GitHub Actions runner for burrow-ci. One container per job, deleted after it.
# Generic identity on purpose: user "runner", hostname set to "runner" by the dispatcher, no sudo, no Docker CLI.
FROM ubuntu:24.04

ARG RUNNER_VERSION=2.339.1
ARG NODE_VERSIONS="24.24.0 22.24.0"
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl wget git git-lfs jq unzip zip xz-utils zstd tar gzip bzip2 \
      build-essential pkg-config python3 python3-venv python3-pip openssh-client rsync \
      gnupg tzdata locales file less \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update && apt-get install -y --no-install-recommends gh \
 && locale-gen en_US.UTF-8 \
 && rm -rf /var/lib/apt/lists/*

# Node in the hosted tool cache layout, so actions/setup-node finds it without a download.
ENV RUNNER_TOOL_CACHE=/opt/hostedtoolcache AGENT_TOOLSDIRECTORY=/opt/hostedtoolcache
RUN set -eu; for v in $NODE_VERSIONS; do \
      d=/opt/hostedtoolcache/node/$v/x64; mkdir -p "$d"; \
      curl -fsSL "https://nodejs.org/dist/v$v/node-v$v-linux-x64.tar.xz" | tar -xJ -C "$d" --strip-components=1; \
      touch "/opt/hostedtoolcache/node/$v/x64.complete"; \
    done; \
    first=${NODE_VERSIONS%% *}; \
    for b in node npm npx corepack; do ln -sf "/opt/hostedtoolcache/node/$first/x64/bin/$b" "/usr/local/bin/$b"; done; \
    corepack enable --install-directory /usr/local/bin pnpm yarn

RUN useradd --create-home --uid 1001 --shell /bin/bash runner
WORKDIR /home/runner/actions-runner
RUN curl -fsSL "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz" | tar -xz \
 && ./bin/installdependencies.sh && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /home/runner/.cache /home/runner/_work \
 && chown -R runner:runner /home/runner /opt/hostedtoolcache

COPY --chmod=755 entrypoint.sh /usr/local/bin/burrow-runner
COPY --chmod=755 probe.sh /usr/local/bin/burrow-probe

# One cache volume per repo is mounted at /home/runner/.cache; point the package managers at it.
ENV LANG=en_US.UTF-8 ImageOS=ubuntu24 \
    XDG_CACHE_HOME=/home/runner/.cache \
    npm_config_cache=/home/runner/.cache/npm \
    npm_config_store_dir=/home/runner/.cache/pnpm-store \
    YARN_CACHE_FOLDER=/home/runner/.cache/yarn \
    PIP_CACHE_DIR=/home/runner/.cache/pip \
    GOMODCACHE=/home/runner/.cache/go-mod \
    COREPACK_HOME=/home/runner/.cache/corepack
USER runner
ENTRYPOINT ["/usr/local/bin/burrow-runner"]
