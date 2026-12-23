import { ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import * as vscode from "vscode";

/**
 * Runs the Mac helper that hears how loud Spotify is, from bass to treble.
 * The Marketplace version doesn't come with the helper, so this does nothing there.
 */
export class SoundListener implements vscode.Disposable {
    private readonly levels = new vscode.EventEmitter<number[]>();
    readonly onDidHear = this.levels.event;

    private helper?: ChildProcess;
    private isListening = false;

    constructor(
        private readonly path: string,
        private readonly log: vscode.LogOutputChannel,
    ) {}

    // If the helper crashes, it's only started again the next time this turns on.
    setListening(value: boolean) {
        if (value === this.isListening) {
            return;
        }
        this.isListening = value;
        if (value) {
            this.start();
        } else {
            this.stop();
        }
    }

    private start() {
        if (!existsSync(this.path)) {
            this.log.warn("Audio sync needs the helper: npm run build:helper");
            return;
        }
        // The helper stops when its input closes, even if VS Code crashes.
        const helper = spawn(this.path, ["--until-closed"]);
        this.helper = helper;

        createInterface(helper.stdout).on("line", (line) => {
            const levels = line.split(" ").map(Number);
            if (helper === this.helper && levels.every(Number.isFinite)) {
                this.levels.fire(levels);
            }
        });
        createInterface(helper.stderr).on("line", (line) =>
            this.log.info(`Audio sync: ${line}`),
        );
        helper.on("error", (error) =>
            this.log.error(`Audio sync couldn't start: ${error.message}`),
        );
        helper.on("exit", (code) => {
            if (helper === this.helper) {
                this.helper = undefined;
                this.log.warn(`Audio sync stopped by itself (${code})`);
            }
        });
    }

    private stop() {
        const helper = this.helper;
        this.helper = undefined;
        helper?.kill();
    }

    dispose() {
        this.setListening(false);
        this.levels.dispose();
    }
}
