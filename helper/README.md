# Audio sync (experiment)

Makes the glow and the small bars follow the music for real, instead of a made-up beat. Bass grows the whole glow, and voices, guitars and treble bend its shape.

This isn't part of the Marketplace version, so you have to build it yourself.

## What you need

- A Mac with macOS 14.2 or newer
- The Spotify desktop app, playing on that Mac
- [Node.js](https://nodejs.org)
- Apple's command line tools. To install them, run `xcode-select --install`

## Set it up

1. Get the code and build the package:

    ```bash
    git clone https://github.com/InfinityDude007/sidetracked.git
    cd sidetracked
    npm install
    npm run package:audio-sync
    ```

2. Install it. This replaces the Marketplace version if you have it, and keeps your settings:

    ```bash
    code --install-extension sidetracked-audio-sync.vsix --force
    ```

    If `code` isn't found, open the Extensions view in VS Code, choose **Install from VSIX...** in its `...` menu, and pick the file.

3. In VS Code, press Cmd+Shift+P, run **Preferences: Open User Settings (JSON)**, and add:

    ```json
    "sidetracked.audioSync": true
    ```

    VS Code marks it as an unknown setting, but it works.

4. Press Cmd+Shift+P and run **Developer: Reload Window**.
5. Play something in Spotify with the Sidetracked panel open. If macOS asks, allow VS Code to record audio.

New to Sidetracked? Connect it to Spotify first, as described in the [main README](../README.md).

## If it doesn't follow the music

Open the Output panel in VS Code and choose **Sidetracked** from its list. The helper's messages start with "Audio sync".

- **Only silence arrives:** open System Settings > Privacy & Security > Screen & System Audio Recording and allow VS Code. Then quit VS Code and open it again.
- **Audio sync needs the helper:** the Marketplace version is installed. Do step 2 again.
- **Waiting for Spotify:** Spotify isn't playing on this Mac. If it plays on another device, there's nothing to hear, so the panel uses its made-up beat.
- **The movement is a bit early:** this can happen with Bluetooth headphones, which play sound with a delay.

## Turn it off

Remove the setting. To go back to the Marketplace version, uninstall Sidetracked and install it from the Marketplace again.

## Updating

Run `git pull`, then repeat the last two commands of step 1, and step 2. If VS Code updates Sidetracked from the Marketplace, the helper is gone and you need step 2 again. To prevent that, turn off **Auto Update** for Sidetracked in the Extensions view.

## Privacy

The helper only listens to the Spotify app, and only while the panel is visible and something is playing. It turns the sound into five numbers for how loud it is, from bass to treble. No sound is saved or sent anywhere.

## Working on it

- `npm run build:helper` builds only the helper. Then press F5 to try it in a new window.
- `./helper/build/listen --show` draws the levels in the terminal.
- `./helper/build/listen --test` checks the maths without listening to anything.
