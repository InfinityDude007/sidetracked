import * as vscode from "vscode";
import { PlayerViewProvider } from "./playerView";
import { SpotifyAuth } from "./spotifyAuth";
import { SpotifyPlayer } from "./spotifyPlayer";

export function activate(context: vscode.ExtensionContext) {
    const log = vscode.window.createOutputChannel("Sidetracked", { log: true });
    const auth = new SpotifyAuth(context.secrets, log);
    const player = new SpotifyPlayer(auth, log);
    const provider = new PlayerViewProvider(context.extensionUri, auth, player);

    context.subscriptions.push(
        log,
        player,
        vscode.window.registerWebviewViewProvider(
            "sidetracked.player",
            provider,
        ),
        vscode.commands.registerCommand("sidetracked.openSettings", () =>
            vscode.commands.executeCommand(
                "workbench.action.openSettings",
                `@ext:${context.extension.id}`,
            ),
        ),
        vscode.commands.registerCommand("sidetracked.connect", () =>
            auth.connect(),
        ),
        vscode.commands.registerCommand("sidetracked.disconnect", () =>
            auth.disconnect(),
        ),
        auth.onDidChange(() => provider.sendAuth()),
        player.onDidUpdate(() => provider.sendPlayback()),
        vscode.window.onDidChangeWindowState((window) => {
            if (window.focused) {
                player.refresh();
            }
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration("sidetracked")) {
                provider.sendSettings();
                provider.sendAuth();
                player.refresh();
            }
        }),
    );
    provider.sendAuth();
}
