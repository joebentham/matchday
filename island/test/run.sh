#!/bin/bash
# Compiles the island's pure logic with its checks and runs them. Needs only the Xcode command-line tools.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${TMPDIR:-/tmp}/matchday-island-tests"
swiftc -O -o "$OUT" Sources/MatchdayIsland/Model.swift test/main.swift
"$OUT"
