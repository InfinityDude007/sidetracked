# <img src="https://raw.githubusercontent.com/InfinityDude007/sidetracked/main/images/readme-logo.png" alt="" width="54" align="absmiddle" /> Sidetracked

See and control your Spotify music from the Explorer sidebar in VS Code.

![Sidetracked in three sizes: tall, medium and small](https://raw.githubusercontent.com/InfinityDude007/sidetracked/main/images/screenshot.png)

_The cover art and song in this picture are made up._

## Features

- Album art, song, artist, album and playlist name
- Optionally, the playlist's creator and cover
- Play, pause, skip, seek and volume
- Shuffle, and repeat for a whole playlist or one song
- Buttons to jump 15 seconds back or forward in podcasts
- Works with whichever device Spotify is playing on, including your phone
- Rearranges itself to fit the space you give it
- Colors from your theme, the album art, or your own choice

Sidetracked is a remote control. The music plays in Spotify, not in VS Code.

## Setup

You need **Spotify Premium** and your own free Spotify app, which takes about two minutes to make.

1. Open the **Sidetracked** section in the Explorer sidebar and click **Set Up Spotify**.
2. Click **Copy Address and Open Dashboard**, then log in and choose **Create app**.
3. Enter any name and description. Paste the copied address, `http://127.0.0.1:8000/callback`, as the **Redirect URI**, and select **Web API**.
4. Save, copy the app's **Client ID**, and paste it into VS Code. Sidetracked never needs the client secret.
5. Approve the connection in your browser.

## Move it

Sidetracked starts in the Explorer, but you can put it almost anywhere:

1. Press Ctrl+Shift+P (Cmd+Shift+P on a Mac) and run **View: Move View**.
2. Choose **Sidetracked**, then **New Secondary Side Bar Entry** for the other side, or **New Panel Entry** for the bottom.

You can also drag it there by its title. In the panel, make it short to get a mini player in one row. To have the panel at the top, run **View: Move Panel To Top**.

## Settings

| Setting                           | What it does                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `sidetracked.clientId`            | The Client ID of your Spotify app                                             |
| `sidetracked.coverGlow`           | Shows a moving glow behind the cover, or ripples for podcasts                 |
| `sidetracked.showPlaylist`        | Shows the playlist's name. On by default                                      |
| `sidetracked.showPlaylistCreator` | Adds who made the playlist to its name. Off by default                        |
| `sidetracked.showPlaylistCover`   | Shows the playlist's cover instead of the album art. Off by default           |
| `sidetracked.accentSource`        | Takes the accent color from your `theme`, the `albumArt`, or a `custom` color |
| `sidetracked.accentColor`         | The color to use when the source is `custom`                                  |

The glow, the ripples and the small bars move to a made-up beat. They don't listen to your music.

## Disconnecting

Run **Sidetracked: Disconnect from Spotify** from the Command Palette, or choose it from the panel's `...` menu. This deletes your saved login right away. You can also remove your app's access on [Spotify's website](https://www.spotify.com/account/apps/).

## Good to know

- If the panel says nothing is playing, start a song in Spotify first.
- Some devices, such as iPhones, don't let other apps change their volume.
- Spotify asks you to log in again about every six months.

## Privacy and terms

Sidetracked talks only to Spotify and has no server, analytics or ads. By using it you agree to the [terms](https://github.com/InfinityDude007/sidetracked/blob/main/TERMS.md) and [privacy policy](https://github.com/InfinityDude007/sidetracked/blob/main/PRIVACY.md).

Sidetracked is not made or endorsed by Spotify. Spotify is a trademark of Spotify AB.

## Credits

The bars and sliders are adapted from [a design by Angek-Dev](https://uiverse.io/Angek-Dev/hard-ladybug-72) on Uiverse.io (MIT License).
