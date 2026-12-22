import * as vscode from "vscode";
import { PlayerState, WebviewMessage } from "./types";

const FAKE_SONGS: PlayerState[] = [
    {
        title: "Merge Conflict",
        artist: "The Rebasers",
        album: "Force Push",
        artUrl: "",
        isPlaying: true,
        positionMs: 42000,
        durationMs: 201000,
    },
    {
        title: "Works On My Machine",
        artist: "Localhost",
        album: "Port 3000",
        artUrl: "",
        isPlaying: true,
        positionMs: 0,
        durationMs: 178000,
    },
];

export class PlayerViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private index = 0;
    private state: PlayerState = { ...FAKE_SONGS[0] };

    constructor(private readonly extensionUri: vscode.Uri) {}

    resolveWebviewView(view: vscode.WebviewView) {
        this.view = view;
        const mediaRoot = vscode.Uri.joinPath(this.extensionUri, "media");

        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [mediaRoot],
        };
        view.webview.onDidReceiveMessage((msg: WebviewMessage) =>
            this.handle(msg),
        );
        view.webview.html = this.getHtml(view.webview, mediaRoot);
    }

    private handle(msg: WebviewMessage) {
        switch (msg.type) {
            case "ready":
                break; // nothing to change, just send the state below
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
        }
        this.view?.webview.postMessage({ type: "state", state: this.state });
    }

    private skip(step: number) {
        const count = FAKE_SONGS.length;
        this.index = (this.index + step + count) % count;
        this.state = { ...FAKE_SONGS[this.index] };
    }

    private getHtml(webview: vscode.Webview, mediaRoot: vscode.Uri): string {
        const css = webview.asWebviewUri(
            vscode.Uri.joinPath(mediaRoot, "player.css"),
        );
        const js = webview.asWebviewUri(
            vscode.Uri.joinPath(mediaRoot, "player.js"),
        );

        return `<!DOCTYPE html>
            <html lang="en">
                <head>
                    <meta charset="UTF-8">
                    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https://i.scdn.co; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
                    <link rel="stylesheet" href="${css}">
                </head>
                <body>
                    <div class="track">
                        <div class="art"><span>♪</span><img id="art" alt="" hidden></div>
                        <div class="info">
                            <div id="title" class="title">Nothing playing</div>
                            <div id="artist" class="muted"></div>
                            <div id="album" class="muted"></div>
                        </div>
                    </div>

                    <input id="seek" type="range" min="0" max="1" value="0" aria-label="Song position">
                    <div class="times muted"><span id="position">0:00</span><span id="duration">0:00</span></div>

                    <div class="controls">
                        <button id="previous" aria-label="Previous">
                            <svg viewBox="0 0 16 16"><path d="M3 3h2v10H3zM13 3v10L6 8z"/></svg>
                        </button>
                        <button id="toggle" class="main" aria-label="Play">
                            <svg class="play" viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>
                            <svg class="pause" viewBox="0 0 16 16"><path d="M4 2h3v12H4zM9 2h3v12H9z"/></svg>
                        </button>
                        <button id="next" aria-label="Next">
                            <svg viewBox="0 0 16 16"><path d="M11 3h2v10h-2zM3 3v10l7-5z"/></svg>
                        </button>
                    </div>

                    <script src="${js}"></script>
                </body>
            </html>`;
    }
}
