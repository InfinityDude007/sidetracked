#!/bin/sh
# Packages the extension together with the helper. Not for the Marketplace.
set -e
cd "$(dirname "$0")/.."
sh helper/build.sh

# The usual ignore list, but without the line that leaves the helper out.
ignore=helper/build/vscodeignore
grep -v "^helper/" .vscodeignore > "$ignore"
printf 'helper/*.*\n%s\n' "$ignore" >> "$ignore"
npx @vscode/vsce package --ignoreFile "$ignore" --out sidetracked-audio-sync.vsix
