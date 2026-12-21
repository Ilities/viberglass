# Worker image for antigravity
# Generated: don't edit, run npm run generate:dockerfiles.

ARG BASE_IMAGE=base-worker
FROM ${BASE_IMAGE} AS antigravity-worker

ENV NPM_CONFIG_PREFIX=/home/viberator/.npm-global
ENV PATH="/home/viberator/.npm-global/bin:/home/viberator/.local/bin:/home/viberator/.cargo/bin:${PATH}"

# Fragment: Google Antigravity agent
USER root
COPY packages/agents/agent-antigravity/install-acp-server.sh /tmp/install-agy-acp.sh
RUN sh /tmp/install-agy-acp.sh /opt/agy-acp && rm /tmp/install-agy-acp.sh
USER viberator
ENV PATH="/opt/agy-acp:${PATH}"

RUN antigravity acp --help > /dev/null

ENV AGENT_TYPE=antigravity
LABEL agent.type="antigravity" viberator.worker-type="agent"

CMD ["node", "apps/viberator/dist/cli-worker.js", "--help"]
