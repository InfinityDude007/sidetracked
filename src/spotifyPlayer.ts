import * as vscode from "vscode";
import { fetchWithTimeout } from "./http";
import { SpotifyAuth } from "./spotifyAuth";
import { Playback, PlayerState } from "./types";

const API_URL = "https://api.spotify.com/v1";

const FOCUSED_MS = 5_000;
const UNFOCUSED_MS = 20_000;
const MIN_GAP_MS = 2_000;
const MAX_RETRY_MS = 60_000;

interface SpotifyItem {
    type: "track" | "episode";
    name: string;
    duration_ms: number;
    external_urls?: { spotify?: string };
    // songs
    artists?: { name: string }[];
    album?: { name: string; images: { url: string }[] };
    // podcast episodes
    show?: { name: string };
    images?: { url: string }[];
}

interface SpotifyPlayback {
    is_playing: boolean;
    progress_ms: number | null;
    item: SpotifyItem | null;
    context: { type: string; uri: string } | null;
    device: { volume_percent: number | null };
}

class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly retryAfterMs: number,
    ) {
        super(message);
    }
}

/** Keeps asking Spotify what's playing, for as long as it's started. */
export class SpotifyPlayer implements vscode.Disposable {
    private readonly updates = new vscode.EventEmitter<Playback>();
    readonly onDidUpdate = this.updates.event;
    latest?: Playback;

    private running = false;
    private round = 0;
    private timer?: NodeJS.Timeout;
    private lastCheck = 0;
    private blockedUntil = 0;
    private failures = 0;

    private readonly playlistNames = new Map<string, string>();
    private playlistsBlockedUntil = 0;

    constructor(
        private readonly auth: SpotifyAuth,
        private readonly log: vscode.LogOutputChannel,
    ) {}

    start() {
        if (!this.running) {
            this.running = true;
            this.schedule(0);
        }
    }

    stop() {
        this.running = false;
        this.round += 1;
        clearTimeout(this.timer);
    }

    /** Checks again now instead of waiting for the next turn. */
    refresh() {
        if (this.running) {
            this.schedule(0);
        }
    }

    /** Forgets everything about the account that was connected. */
    reset() {
        this.stop();
        this.latest = undefined;
        this.failures = 0;
        this.playlistNames.clear();
    }

    dispose() {
        this.stop();
        this.updates.dispose();
    }

    private schedule(delay: number) {
        const earliest = Math.max(
            this.blockedUntil,
            this.lastCheck + MIN_GAP_MS,
        );
        const wait = Math.max(delay, earliest - Date.now());
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.check(), wait);
    }

    private async check() {
        this.round += 1;
        const round = this.round;
        this.lastCheck = Date.now();

        let playback: Playback | undefined;
        try {
            playback = await this.getPlayback();
            this.failures = 0;
        } catch (error) {
            if (round === this.round) {
                playback = this.handleError(error as Error);
            }
        }
        if (round !== this.round) {
            return; // stopped, or a newer check has started
        }

        if (playback) {
            this.latest = playback;
            this.updates.fire(playback);
        }
        this.schedule(this.getDelay());
    }

    private getDelay(): number {
        if (this.failures > 0) {
            return Math.min(FOCUSED_MS * 2 ** this.failures, MAX_RETRY_MS);
        }
        const delay = vscode.window.state.focused ? FOCUSED_MS : UNFOCUSED_MS;
        const state = this.latest?.state;
        if (!state?.isPlaying) {
            return delay;
        }
        // Check right after the song ends, so the next one shows up quickly.
        const position = state.positionMs + Date.now() - state.updatedAt;
        const untilNextSong = state.durationMs - position + 700;
        return Math.min(delay, Math.max(untilNextSong, MIN_GAP_MS));
    }

    /** Returns what to show, or undefined to keep showing the last answer. */
    private handleError(error: Error): Playback | undefined {
        this.failures += 1;
        this.log.warn(`Playback: ${error.message}`);

        if (error instanceof ApiError && error.status === 429) {
            this.blockedUntil = Date.now() + error.retryAfterMs;
            if (error.retryAfterMs <= MAX_RETRY_MS) {
                return undefined; // a short wait isn't worth mentioning
            }
            const time = new Date(this.blockedUntil).toLocaleTimeString([], {
                timeStyle: "short",
            });
            return {
                notice: `Spotify's request limit was reached. Trying again at ${time}.`,
            };
        }
        if (error instanceof ApiError && error.status < 500) {
            return { notice: `Spotify refused the request: ${error.message}` };
        }
        // One failure is probably a hiccup. Two in a row is a real problem.
        return this.failures > 1 || !this.latest
            ? { notice: "Can't reach Spotify. Trying again soon." }
            : undefined;
    }

    private async getPlayback(): Promise<Playback> {
        const playback = await this.get<SpotifyPlayback>(
            "/me/player?additional_types=track,episode",
        );
        const updatedAt = Date.now();
        if (!playback?.item) {
            return {
                notice: "Nothing is playing. Start a song in Spotify.",
                canOpenSpotify: true,
            };
        }

        const { item, context, device } = playback;
        const images = item.album?.images ?? item.images ?? [];
        const artists = item.artists?.map((artist) => artist.name).join(", ");
        const state: PlayerState = {
            title: item.name,
            artist: artists ?? item.show?.name ?? "",
            album: item.album?.name ?? "",
            playlist: await this.getPlaylistName(context),
            artUrl: images[0]?.url ?? "", // the biggest one comes first
            url: item.external_urls?.spotify ?? "", // empty for local files
            isPlaying: playback.is_playing,
            positionMs: playback.progress_ms ?? 0,
            durationMs: item.duration_ms,
            volumePercent: device.volume_percent ?? 0,
            updatedAt,
        };
        return { state };
    }

    /** Spotify only says which playlist it is, so the name is a second request. */
    private async getPlaylistName(
        context: SpotifyPlayback["context"],
    ): Promise<string> {
        if (context?.type === "collection") {
            return "Liked Songs";
        }
        if (context?.type !== "playlist") {
            return "";
        }

        const id = context.uri.split(":").pop() ?? "";
        const known = this.playlistNames.get(id);
        if (known !== undefined || Date.now() < this.playlistsBlockedUntil) {
            return known ?? "";
        }
        try {
            const playlist = await this.get<{ name: string }>(
                `/playlists/${encodeURIComponent(id)}?fields=name`,
            );
            const name = playlist?.name ?? "";
            this.playlistNames.set(id, name);
            return name;
        } catch (error) {
            // The song matters more than the playlist, so carry on without it.
            this.log.warn(`Playlist name: ${(error as Error).message}`);
            if (
                error instanceof ApiError &&
                [403, 404].includes(error.status)
            ) {
                this.playlistNames.set(id, ""); // not shared with us, don't retry
            } else {
                const wait = error instanceof ApiError ? error.retryAfterMs : 0;
                this.playlistsBlockedUntil =
                    Date.now() + Math.max(wait, MAX_RETRY_MS);
            }
            return "";
        }
    }

    /** Returns undefined when Spotify has nothing to say (204). */
    private async get<T>(path: string): Promise<T | undefined> {
        let token = await this.auth.getAccessToken();
        let response = await this.request(path, token);
        if (response.status === 401) {
            // The token stopped working early. Get a new one and try once more.
            token = await this.auth.getAccessToken(token);
            response = await this.request(path, token);
        }
        if (response.status === 204) {
            return undefined;
        }
        if (response.ok) {
            return (await response.json()) as T;
        }

        const body = (await response.json().catch(() => ({}))) as {
            error?: { message?: string };
        };
        const retryAfter = Number(response.headers.get("Retry-After")) || 5;
        throw new ApiError(
            response.status,
            body.error?.message ?? `error ${response.status}`,
            response.status === 429 ? retryAfter * 1000 : 0,
        );
    }

    private request(path: string, token: string | undefined) {
        if (!token) {
            throw new Error("Not connected to Spotify.");
        }
        return fetchWithTimeout(API_URL + path, {
            headers: { Authorization: `Bearer ${token}` },
        });
    }
}
