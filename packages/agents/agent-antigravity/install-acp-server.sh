#!/bin/sh
# Release list: https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json
set -eu

VERSION=1.5.32-6473668667244544
DEST="${1:-/opt/agy-acp}"

case "$(uname -m)" in
  x86_64 | amd64) archive=linux-x64/cli_linux_x64.tar.gz; sha=e27ebe5049e0dd31d5d7340ac02375e15cacc892e879050343ad2446ffb35a5b ;;
  aarch64 | arm64) archive=linux-arm/cli_linux_arm64.tar.gz; sha=81645d3773b58e47a172b714110cc86ac98ff3533d60bd6169b736234817fa32 ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

file="$(mktemp)"
trap 'rm -f "$file"' EXIT
curl -fsSL -o "$file" \
  "https://storage.googleapis.com/antigravity-public/antigravity-cli/${VERSION}/${archive}"
echo "${sha}  ${file}" | sha256sum -c -
mkdir -p "$DEST"
tar -xzf "$file" -C "$DEST" antigravity
