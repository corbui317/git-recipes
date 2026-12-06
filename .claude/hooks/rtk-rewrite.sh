#!/bin/sh
# PreToolUse(Bash): let rtk rewrite commands so their output is compressed.
# No-op (command runs unchanged) when rtk is not installed.
PATH="$HOME/.local/bin:$PATH"
command -v rtk >/dev/null 2>&1 || exit 0
exec rtk hook claude 2>/dev/null
