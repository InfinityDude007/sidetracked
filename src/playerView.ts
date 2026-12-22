import * as vscode from "vscode";
import { SpotifyAuth } from "./spotifyAuth";
import { PlayerSettings, PlayerState, WebviewMessage } from "./types";

const FAKE_SONGS: PlayerState[] = [
    {
        title: "Merge Conflict",
        artist: "The Rebasers",
        album: "Force Push",
        playlist: "Late Night Debugging",
        artUrl: "https://i.scdn.co/image/ab67616d00001e02255e131abc1410833be95673",
        isPlaying: true,
        positionMs: 42000,
        durationMs: 201000,
        volumePercent: 60,
    },
    {
        title: "Works On My Machine (Extended Production Mix)",
        artist: "Localhost",
        album: "Port 3000",
        playlist: "Late Night Debugging",
        artUrl: "https://i.scdn.co/image/ab67616d00001e028863bc11d2aa12b54f5aeb36",
        isPlaying: true,
        positionMs: 0,
        durationMs: 178000,
        volumePercent: 60,
    },
];

export class PlayerViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private index = 0;
    private state: PlayerState = { ...FAKE_SONGS[0] };

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly auth: SpotifyAuth,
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
        view.webview.html = await this.getHtml(view.webview, mediaRoot);
    }

    sendSettings() {
        const config = vscode.workspace.getConfiguration("sidetracked");
        const settings: PlayerSettings = {
            albumArtStyle: config.get("albumArtStyle", "square"),
            accentSource: config.get("accentSource", "theme"),
            accentColor: config.get("accentColor", "#1db954"),
        };
        this.view?.webview.postMessage({ type: "settings", settings });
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
    }

    private sendState() {
        this.view?.webview.postMessage({ type: "state", state: this.state });
    }

    private handle(msg: WebviewMessage) {
        switch (msg.type) {
            case "ready":
                this.sendSettings();
                this.sendAuth();
                break;
            case "connect":
                this.auth.connect();
                return;
            case "toggle":
                this.state.isPlaying = !this.state.isPlaying;
                break;
            case "next":
                this.skip(1);
                break;
            case "previous":
                this.skip(-1);
                break;
            case "seek":
                this.state.positionMs = msg.positionMs;
                break;
            case "volume":
                this.state.volumePercent = msg.volumePercent;
                break;
        }
        this.sendState();
    }

    private skip(step: number) {
        const count = FAKE_SONGS.length;
        this.index = (this.index + step + count) % count;
        this.state = {
            ...FAKE_SONGS[this.index],
            volumePercent: this.state.volumePercent,
        };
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
                "{{jsUri}}",
                `${webview.asWebviewUri(uri("player.js"))}`,
            );
    }
}
