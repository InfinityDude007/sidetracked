import { createHash, randomBytes } from "crypto";
import { createServer } from "http";
import { AddressInfo } from "net";
import * as vscode from "vscode";
import { AuthStatus } from "./types";

const AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const DASHBOARD_URL = "https://developer.spotify.com/dashboard";
const SCOPES = [
    "user-read-playback-state", // see what's playing
    "user-modify-playback-state", // play, pause, skip, seek, volume
    "playlist-read-private", // names of your private playlists
];

// When logging in, Spotify accepts any port on 127.0.0.1 as long as the path matches, so we can use a free one.
const REGISTERED_REDIRECT = "http://127.0.0.1:8000/callback";
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;
const SECRET_KEY = "sidetracked.tokens";

interface Tokens {
    clientId: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
}

interface TokenResponse {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
}

class TokenError extends Error {
    constructor(readonly code: string) {
        super(`Spotify refused the login (${code}).`);
    }
}

export class SpotifyAuth {
    private refreshing?: Promise<string | undefined>;

    constructor(
        private readonly secrets: vscode.SecretStorage,
        private readonly log: vscode.LogOutputChannel,
    ) {}

    /** Runs when the user connects or disconnects, in any VS Code window. */
    onDidChange(listener: () => void): vscode.Disposable {
        return this.secrets.onDidChange((event) => {
            if (event.key === SECRET_KEY) {
                listener();
            }
        });
    }

    async getStatus(): Promise<AuthStatus> {
        if (await this.load()) {
            return "connected";
        }
        return getClientId() ? "signedOut" : "setup";
    }

    async connect() {
        const clientId = getClientId() || (await askForClientId());
        if (!clientId) {
            return;
        }
        try {
            await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: "Sidetracked",
                    cancellable: true,
                },
                (progress, cancel) => this.logIn(clientId, progress, cancel),
            );
            this.log.info("Login: connected");
            vscode.window.showInformationMessage(
                "Sidetracked is connected to Spotify.",
            );
        } catch (error) {
            if (error instanceof vscode.CancellationError) {
                this.log.info("Login: canceled");
                return;
            }
            this.log.error("Login failed", error as Error);
            const showLog = "Show Log";
            const choice = await vscode.window.showErrorMessage(
                `Sidetracked couldn't connect. ${(error as Error).message}`,
                showLog,
            );
            if (choice === showLog) {
                this.log.show();
            }
        }
    }

    async disconnect() {
        await this.secrets.delete(SECRET_KEY);
    }

    /** A token that works right now, or undefined if the user must log in. */
    async getAccessToken(): Promise<string | undefined> {
        const tokens = await this.load();
        if (!tokens) {
            return undefined;
        }
        if (Date.now() < tokens.expiresAt - 60_000) {
            return tokens.accessToken;
        }
        // Several requests may need a new token at once. Only ask for one.
        this.refreshing ??= this.refresh(tokens).finally(() => {
            this.refreshing = undefined;
        });
        return this.refreshing;
    }

    // The log only says which step we reached. Never log codes or tokens.
    private async logIn(
        clientId: string,
        progress: vscode.Progress<{ message: string }>,
        cancel: vscode.CancellationToken,
    ) {
        progress.report({ message: "Finish connecting in your browser..." });
        const verifier = randomBytes(48).toString("base64url");
        const challenge = createHash("sha256")
            .update(verifier)
            .digest("base64url");

        const { code, redirectUri } = await waitForCode(
            (redirectUri, state) =>
                `${AUTHORIZE_URL}?${new URLSearchParams({
                    client_id: clientId,
                    response_type: "code",
                    redirect_uri: redirectUri,
                    state,
                    scope: SCOPES.join(" "),
                    code_challenge_method: "S256",
                    code_challenge: challenge,
                })}`,
            cancel,
            this.log,
        );

        progress.report({ message: "Approved. Getting access..." });
        const response = await requestTokens({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: verifier,
        });
        this.log.info("Login: got tokens, saving them");
        await this.save(clientId, response, response.refresh_token ?? "");
    }

    private async refresh(old: Tokens): Promise<string | undefined> {
        try {
            const response = await requestTokens({
                grant_type: "refresh_token",
                refresh_token: old.refreshToken,
                client_id: old.clientId,
            });
            // Spotify only sometimes sends a new refresh token.
            await this.save(
                old.clientId,
                response,
                response.refresh_token ?? old.refreshToken,
            );
            return response.access_token;
        } catch (error) {
            if (!(error instanceof TokenError)) {
                throw error; // offline or similar, so stay logged in
            }
            // Another VS Code window may have just swapped the token.
            const latest = await this.load();
            if (latest && latest.refreshToken !== old.refreshToken) {
                return latest.accessToken;
            }
            if (error.code === "invalid_grant") {
                await this.disconnect(); // expired or revoked
                return undefined;
            }
            throw error;
        }
    }

    private async load(): Promise<Tokens | undefined> {
        const saved = await this.secrets.get(SECRET_KEY);
        return saved ? JSON.parse(saved) : undefined;
    }

    private async save(
        clientId: string,
        response: TokenResponse,
        refreshToken: string,
    ) {
        const tokens: Tokens = {
            clientId,
            accessToken: response.access_token,
            refreshToken,
            expiresAt: Date.now() + response.expires_in * 1000,
        };
        await this.secrets.store(SECRET_KEY, JSON.stringify(tokens));
    }
}

function getClientId(): string {
    return vscode.workspace
        .getConfiguration("sidetracked")
        .get("clientId", "")
        .trim();
}

async function askForClientId(): Promise<string | undefined> {
    const openDashboard = "Copy Address and Open Dashboard";
    const haveId = "I Have a Client ID";
    const choice = await vscode.window.showInformationMessage(
        "Connect Sidetracked to Spotify",
        {
            modal: true,
            detail: [
                "You need Spotify Premium and your own free Spotify app:",
                "1. In Spotify's dashboard, choose Create app.",
                `2. Add this Redirect URI: ${REGISTERED_REDIRECT}`,
                "3. Save, then copy the app's Client ID.",
            ].join("\n"),
        },
        openDashboard,
        haveId,
    );
    if (!choice) {
        return undefined;
    }
    if (choice === openDashboard) {
        await vscode.env.clipboard.writeText(REGISTERED_REDIRECT);
        await vscode.env.openExternal(vscode.Uri.parse(DASHBOARD_URL));
    }

    const input = await vscode.window.showInputBox({
        title: "Spotify Client ID",
        prompt: "Paste the Client ID from your Spotify app. Never paste the client secret.",
        ignoreFocusOut: true, // stay open while the user is in the browser
        validateInput: (value) =>
            /^[0-9a-f]{32}$/i.test(value.trim())
                ? undefined
                : "A Client ID is 32 letters and numbers.",
    });
    const clientId = input?.trim();
    if (clientId) {
        await vscode.workspace
            .getConfiguration("sidetracked")
            .update("clientId", clientId, vscode.ConfigurationTarget.Global);
    }
    return clientId;
}

// Opens Spotify's login page, and runs a tiny web server on this computer just long enough to catch the browser coming back with a login code.
async function waitForCode(
    getLoginUrl: (redirectUri: string, state: string) => string,
    cancel: vscode.CancellationToken,
    log: vscode.LogOutputChannel,
): Promise<{ code: string; redirectUri: string }> {
    const state = randomBytes(16).toString("hex");
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve); // 0 means any free port
    });
    const { port } = server.address() as AddressInfo;
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    log.info(`Login: waiting for the browser on port ${port}`);

    let timer: NodeJS.Timeout | undefined;
    try {
        const code = await new Promise<string>((resolve, reject) => {
            server.on("request", (request, response) => {
                const url = new URL(request.url ?? "/", redirectUri);
                const params = url.searchParams;
                log.info(
                    `Login: browser asked for ${url.pathname} ` +
                        `(right login: ${params.get("state") === state}, ` +
                        `approved: ${params.has("code")})`,
                );
                // Ignore anything that isn't the reply to this exact login.
                if (
                    url.pathname !== "/callback" ||
                    params.get("state") !== state
                ) {
                    response.writeHead(404).end();
                    return;
                }

                const code = params.get("code");
                response.writeHead(200, {
                    "Content-Type": "text/plain; charset=utf-8",
                    Connection: "close",
                });
                response.end(
                    code
                        ? "Almost done! You can close this tab and go back to VS Code."
                        : "Spotify wasn't connected. You can close this tab.",
                );
                if (code) {
                    resolve(code);
                } else {
                    reject(new Error("Access was declined."));
                }
            });

            cancel.onCancellationRequested(() =>
                reject(new vscode.CancellationError()),
            );
            timer = setTimeout(
                () => reject(new Error("The login timed out.")),
                LOGIN_TIMEOUT_MS,
            );
            vscode.env
                .openExternal(vscode.Uri.parse(getLoginUrl(redirectUri, state)))
                .then((opened) => {
                    // Keep waiting either way. The browser may still be open.
                    log.info(`Login: opened the browser: ${opened}`);
                }, reject);
        });
        return { code, redirectUri };
    } finally {
        clearTimeout(timer);
        server.close();
    }
}

async function requestTokens(
    body: Record<string, string>,
): Promise<TokenResponse> {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const timeout = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () =>
            reject(new Error("Spotify took too long to answer. Try again.")),
        );
    });
    const request = fetch(TOKEN_URL, {
        method: "POST",
        body: new URLSearchParams(body), // sets the right Content-Type
        signal,
    });
    const response = await Promise.race([request, timeout]);
    if (response.ok) {
        return (await response.json()) as TokenResponse;
    }
    if (response.status >= 500 || response.status === 429) {
        throw new Error("Spotify is having problems. Try again in a minute.");
    }
    const details = (await response.json().catch(() => ({}))) as {
        error?: string;
    };
    throw new TokenError(details.error ?? `error ${response.status}`);
}
