#!/bin/sh
# SessionStart: make sure rtk (token-saving command output filter) is on PATH.
# Installs a pinned, checksum-verified release into ~/.local/bin when missing.
RTK_VERSION=v0.49.0
# rtk's own install.sh at a reviewed commit; it verifies the release SHA-256.
INSTALLER=https://raw.githubusercontent.com/rtk-ai/rtk/96c09ae6a5a7aa634de1b239321b738d58c45112/install.sh
BIN="$HOME/.local/bin"

[ -n "$CLAUDE_ENV_FILE" ] && echo "export PATH=\"$BIN:\$PATH\"" >> "$CLAUDE_ENV_FILE"
PATH="$BIN:$PATH"

if rtk gain >/dev/null 2>&1; then exit 0; fi
tmp=$(mktemp) || exit 0
if curl -fsSL "$INSTALLER" -o "$tmp" &&
   RTK_VERSION=$RTK_VERSION RTK_INSTALL_DIR="$BIN" sh "$tmp" >/dev/null 2>&1; then
  echo "rtk $RTK_VERSION installed to $BIN"
else
  echo "rtk not installed; run: brew install rtk (or see https://github.com/rtk-ai/rtk)" >&2
fi
rm -f "$tmp"
exit 0
