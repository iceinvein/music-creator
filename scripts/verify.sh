#!/usr/bin/env bash
set -euo pipefail

bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
bunx playwright test
git diff --check
