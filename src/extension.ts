import * as vscode from "vscode";
import { PlayerViewProvider } from "./playerView";

export function activate(context: vscode.ExtensionContext) {
    const provider = new PlayerViewProvider(context.extensionUri);

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            "sidetracked.player",
            provider,
        ),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration("sidetracked")) {
                provider.sendSettings();
            }
        }),
    );
}
