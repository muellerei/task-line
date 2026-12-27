#!/bin/sh
# Every check the CI runs, in the same order. Run it from the repository root: sh check.sh
set -eu

# A shell inside Claude Code may carry these, this mod included; without them a local run sees what the CI sees.
unset CLAUDE_CODE_PLUGIN_DIRS CLAUDE_CODE_ENABLE_TODO_TOOLS

claude plugin validate . --strict

# The test kit stops a test after 5 seconds, and the same test took 1.8 times as long on one CI machine as on another. A test over
# 2 seconds is reported here, before a slow machine turns the CI red. No duration at all means the output has changed.
results=$(claude plugin test . 2>&1) || { printf '%s\n' "$results"; exit 1; }
printf '%s\n' "$results"
printf '%s\n' "$results" | awk '
  match($0, /\[[0-9.]+ms\]$/) { seen = 1; if (substr($0, RSTART + 1, RLENGTH - 4) + 0 > 2000) { slow = 1; print "slower than 2 seconds: " $0 } }
  END { if (!seen) print "no test durations in the output"; exit (slow || !seen) }'

# Claude Code lays down .claude-plugin/types/ only while it watches plugin folders, so start it once.
# `/exit` is handled without a model call, so this needs no sign-in and costs nothing. A plain `claude -p ok` would be a full
# agent session with the user's hooks and open to-do lists; no tools and no user settings here in case `/exit` ever changes.
CLAUDE_CODE_PLUGIN_DIR_WATCH=1 claude --plugin-dir . --setting-sources "" --strict-mcp-config \
  --tools "" --no-session-persistence -p /exit < /dev/null > /dev/null
npx -p typescript@5 tsc -p .

# Not the README: Prettier pads its tables to the longest cell, so a change to one cell would rewrite the whole table.
npx prettier@3 --check . '!README.md'
# Exact version: Biome adds rules to its recommended set in minor releases, which would turn the CI red with no change here.
npx @biomejs/biome@2.6.5 lint --error-on-warnings
python3 check-versions.py
echo "all checks passed"
