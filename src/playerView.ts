import * as vscode from "vscode";
import { SoundListener } from "./soundListener";
import { SpotifyAuth } from "./spotifyAuth";
import { explainError, SpotifyPlayer } from "./spotifyPlayer";
import { PlayerSettings, WebviewMessage } from "./types";

export class PlayerViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly auth: SpotifyAuth,
        private readonly player: SpotifyPlayer,
        private readonly listener: SoundListener,
    ) {}

    async resolveWebviewView(view: vscode.WebviewView) {
        this.view = view;
        const mediaRoot = vscode.Uri.joinPath(this.extensionUri, "media");

        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [mediaRoot],
        };
        view.webview.onDidReceiveMessage((msg: WebviewMessage) =>
            this.handle(msg),
        );
        view.onDidChangeVisibility(() => this.sendAuth());
        view.onDidDispose(() => {
            this.view = undefined;
            this.player.stop();
            this.updateListener();
        });
        view.webview.html = await this.getHtml(view.webview, mediaRoot);
    }

    sendSettings() {
        const config = vscode.workspace.getConfiguration("sidetracked");
        const settings: PlayerSettings = {
            coverGlow: config.get("coverGlow", true),
            showPlaylist: config.get("showPlaylist", true),
            showPlaylistCreator: config.get("showPlaylistCreator", false),
            showPlaylistCover: config.get("showPlaylistCover", false),
            accentSource: config.get("accentSource", "theme"),
            accentColor: config.get("accentColor", "#1db954"),
        };
        this.view?.webview.postMessage({ type: "settings", settings });
        this.updateListener();
    }

    async sendAuth() {
        const status = await this.auth.getStatus();
        this.view?.webview.postMessage({ type: "auth", status });
        // Lets package.json show Connect or Disconnect in the panel's menu.
        vscode.commands.executeCommand(
            "setContext",
            "sidetracked.connected",
            status === "connected",
        );

        // Only ask Spotify for updates while someone can see them.
        if (status !== "connected") {
            this.player.reset();
        } else if (this.view?.visible) {
            this.player.start();
        } else {
            this.player.stop();
        }
        this.updateListener();
    }

    sendPlayback() {
        this.view?.webview.postMessage({
            type: "playback",
            playback: this.player.latest,
        });
        this.updateListener();
    }

    sendLevels(levels: number[]) {
        this.view?.webview.postMessage({ type: "levels", levels });
    }

    // Only listens while music is playing and someone can see it move. The
    // setting isn't in package.json, because it's an experiment.
    private updateListener() {
        const config = vscode.workspace.getConfiguration("sidetracked");
        this.listener.setListening(
            config.get("audioSync") === true &&
                this.view?.visible === true &&
                this.player.latest?.state?.isPlaying === true,
        );
    }

    private handle(msg: WebviewMessage) {
        switch (msg.type) {
            case "ready":
                this.sendSettings();
                this.sendPlayback();
                this.sendAuth();
                break;
            case "connect":
                this.auth.connect();
                break;
            case "openSpotify":
                this.openSpotify();
                break;
            case "openSong":
                this.openLink(this.player.latest?.state?.url);
                break;
            case "openPlaylist":
                this.openLink(this.player.latest?.state?.playlistUrl);
                break;
            case "toggle":
                this.control(this.player.toggle());
                break;
            case "next":
                this.control(this.player.next());
                break;
            case "previous":
                this.control(this.player.previous());
                break;
            case "shuffle":
                this.control(this.player.toggleShuffle());
                break;
            case "repeat":
                this.control(this.player.cycleRepeat());
                break;
            case "seek":
                this.control(this.player.seek(msg.positionMs));
                break;
            case "volume":
                this.control(this.player.setVolume(msg.volumePercent));
                break;
        }
    }

    private async control(command: Promise<void>) {
        try {
            await command;
        } catch (error) {
            vscode.window.showWarningMessage(explainError(error));
        }
    }

    private async openSpotify(url = "https://open.spotify.com") {
        const page = vscode.Uri.parse(url);
        const inApp = `spotify:${page.path.slice(1).replaceAll("/", ":")}`;
        const opened = await vscode.env.openExternal(vscode.Uri.parse(inApp));
        if (!opened) {
            vscode.env.openExternal(page);
        }
    }

    private openLink(url: string | undefined) {
        if (url) {
            this.openSpotify(url);
        }
    }

    private async getHtml(webview: vscode.Webview, mediaRoot: vscode.Uri) {
        const uri = (file: string) => vscode.Uri.joinPath(mediaRoot, file);
        const bytes = await vscode.workspace.fs.readFile(uri("player.html"));

        return new TextDecoder()
            .decode(bytes)
            .replaceAll("{{cspSource}}", webview.cspSource)
            .replaceAll(
                "{{cssUri}}",
                `${webview.asWebviewUri(uri("player.css"))}`,
            )
            .replaceAll(
                "{{visualizerUri}}",
                `${webview.asWebviewUri(uri("visualizer.js"))}`,
            )
            .replaceAll(
                "{{jsUri}}",
                `${webview.asWebviewUri(uri("player.js"))}`,
            );
    }
}
