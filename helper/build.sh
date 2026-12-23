#!/bin/sh
# Builds the helper for both Apple and Intel chips.
set -e
cd "$(dirname "$0")"
mkdir -p build
for chip in arm64 x86_64; do
    swiftc -O -target "$chip-apple-macos14.0" main.swift -o "build/listen-$chip"
done
lipo -create build/listen-arm64 build/listen-x86_64 -output build/listen
rm build/listen-arm64 build/listen-x86_64
