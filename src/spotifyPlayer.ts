import * as vscode from "vscode";
import { fetchWithTimeout } from "./http";
import { SpotifyAuth } from "./spotifyAuth";
import { Playback, PlayerState, RepeatMode } from "./types";

const API_URL = "https://api.spotify.com/v1";

const FOCUSED_MS = 3_000;
const UNFOCUSED_MS = 5_000;
const PAUSED_MS = 10_000;
const MIN_GAP_MS = 2_000;
const AFTER_COMMAND_MS = 400;
const SETTLE_MS = 3_000;
const MAX_RETRY_MS = 60_000;
const PLAYLIST_MS = 60 * 60_000; // cover links expire, so ask again each hour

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
    device: { volume_percent: number | null; supports_volume?: boolean };
    shuffle_state?: boolean;
    repeat_state?: RepeatMode;
    actions?: { disallows?: Record<string, boolean | undefined> };
}

interface Playlist {
    name: string;
    creator: string;
    coverUrl: string;
    url: string;
}

const NO_PLAYLIST: Playlist = { name: "", creator: "", coverUrl: "", url: "" };

function wantsPlaylist(): boolean {
    const config = vscode.workspace.getConfiguration("sidetracked");
    return (
        config.get("showPlaylist", true) ||
        config.get("showPlaylistCover", false)
    );
}

class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly retryAfterMs: number,
        readonly reason = "",
    ) {
        super(message);
    }
}

function getPosition(state: PlayerState): number {
    const passed = state.isPlaying ? Date.now() - state.updatedAt : 0;
    return Math.min(state.positionMs + passed, state.durationMs);
}

function isRestriction(error: ApiError): boolean {
    return error.status === 403 && error.reason !== "PREMIUM_REQUIRED";
}

export function explainError(error: unknown): string {
    if (!(error instanceof ApiError)) {
        return "Sidetracked can't reach Spotify right now.";
    }
    if (error.status === 404) {
        return "Spotify isn't active on any device. Start a song in Spotify first.";
    }
    if (error.status === 429) {
        return "Spotify is getting too many requests. Try again in a moment.";
    }
    if (error.reason === "PREMIUM_REQUIRED") {
        return "Spotify only allows this with a Premium account.";
    }
    return isRestriction(error)
        ? "Spotify doesn't allow that right now."
        : `Spotify couldn't do that: ${error.message}`;
}

type Check = (state: PlayerState) => boolean;

/** Keeps asking Spotify what's playing while it's started, and controls it. */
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

    private commands: Promise<unknown> = Promise.resolve();
    private pendingCommands = 0;
    private readonly expected = new Map<string, Check>(); // what our commands should lead to
    private settledAt = 0; // when to stop waiting for that

    private readonly playlists = new Map<
        string,
        { playlist: Playlist; until: number }
    >();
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

    async toggle() {
        const state = this.latest?.state;
        if (!state) {
            return;
        }
        const isPlaying = !state.isPlaying;
        await this.command(
            "PUT",
            isPlaying ? "play" : "pause",
            (now) => now.isPlaying === isPlaying,
            { isPlaying },
        );
    }

    async next() {
        await this.skip("next");
    }

    async previous() {
        try {
            await this.skip("previous");
        } catch (error) {
            // There's no previous song, so start this one again.
            if (error instanceof ApiError && isRestriction(error)) {
                await this.seek(0);
            } else {
                throw error;
            }
        }
    }

    async seek(positionMs: number) {
        const position = Math.max(0, Math.round(positionMs));
        await this.command(
            "PUT",
            `seek?position_ms=${position}`,
            (now) => Math.abs(getPosition(now) - position) < SETTLE_MS * 2,
            { positionMs: position },
        );
    }

    async setVolume(percent: number) {
        const volumePercent = Math.min(100, Math.max(0, Math.round(percent)));
        await this.command(
            "PUT",
            `volume?volume_percent=${volumePercent}`,
            (now) => Math.abs(now.volumePercent - volumePercent) <= 2,
            { volumePercent },
        );
    }

    async toggleShuffle() {
        const state = this.latest?.state;
        if (!state?.canShuffle) {
            return;
        }
        const isShuffled = !state.isShuffled;
        await this.command(
            "PUT",
            `shuffle?state=${isShuffled}`,
            (now) => now.isShuffled === isShuffled,
            { isShuffled },
        );
    }

    /** Goes from off, to the whole playlist, to one song, and back to off. */
    async cycleRepeat() {
        const state = this.latest?.state;
        if (!state || state.repeatModes.length < 2) {
            return;
        }
        const { repeat: old, repeatModes: modes } = state;
        const repeat = modes[(modes.indexOf(old) + 1) % modes.length];
        await this.command(
            "PUT",
            `repeat?state=${repeat}`,
            (now) => now.repeat === repeat,
            { repeat },
        );
    }

    private async skip(direction: "next" | "previous") {
        const old = this.latest?.state;
        if (!old) {
            return;
        }
        const oldPosition = getPosition(old);
        await this.command(
            "POST",
            direction,
            (now) =>
                now.title !== old.title ||
                now.url !== old.url ||
                getPosition(now) < oldPosition - 1500, // the same song, started again
        );
    }

    private async command(
        method: "PUT" | "POST",
        path: string,
        isDone: Check,
        change?: Partial<PlayerState>,
    ) {
        const before = this.latest;
        if (!before?.state) {
            return;
        }
        this.pendingCommands += 1;
        this.round += 1; // an answer from before the command is out of date
        clearTimeout(this.timer);
        if (change) {
            this.show({
                state: {
                    ...before.state,
                    positionMs: getPosition(before.state),
                    updatedAt: Date.now(),
                    ...change,
                },
            });
        }

        const turn = this.commands.then(() => {
            if (Date.now() < this.blockedUntil) {
                throw new ApiError(429, "Too many requests", 0);
            }
            return this.send(method, `/me/player/${path}`);
        });
        this.commands = turn.catch(() => {}); // the next command still gets a turn
        try {
            await turn;
            const [name] = path.split("?");
            if (name === "next" || name === "previous") {
                this.expected.clear(); // a new song changes the rest too
            }
            this.expected.set(name === "pause" ? "play" : name, isDone);
            this.settledAt = Date.now() + SETTLE_MS;
        } catch (error) {
            this.log.warn(`Command: ${(error as Error).message}`);
            if (error instanceof ApiError && error.status === 429) {
                this.blockedUntil = Math.max(
                    this.blockedUntil,
                    Date.now() + error.retryAfterMs,
                );
            }
            if (change && this.latest?.state && this.pendingCommands === 1) {
                this.show(before);
            }
            throw error;
        } finally {
            this.pendingCommands -= 1;
            if (this.running && this.pendingCommands === 0) {
                this.schedule(AFTER_COMMAND_MS, AFTER_COMMAND_MS);
            }
        }
    }

    /** Spotify can take a moment to report the change we just made. */
    private isOutOfDate(playback: Playback | undefined): boolean {
        const state = playback?.state;
        if (
            Date.now() < this.settledAt &&
            state &&
            ![...this.expected.values()].every((isDone) => isDone(state))
        ) {
            return true;
        }
        this.expected.clear();
        return false;
    }

    private show(playback: Playback) {
        this.latest = playback;
        this.updates.fire(playback);
    }

    /** Forgets everything about the account that was connected. */
    reset() {
        this.stop();
        this.latest = undefined;
        this.failures = 0;
        this.expected.clear();
        this.playlists.clear();
    }

    dispose() {
        this.stop();
        this.updates.dispose();
    }

    private schedule(delay: number, minGap = MIN_GAP_MS) {
        const earliest = Math.max(this.blockedUntil, this.lastCheck + minGap);
        const wait = Math.max(delay, earliest - Date.now());
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.check(), wait);
    }

    private async check() {
        if (this.pendingCommands > 0) {
            return; // the command checks again when it's done
        }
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

        if (this.isOutOfDate(playback)) {
            this.schedule(AFTER_COMMAND_MS, AFTER_COMMAND_MS);
            return;
        }
        if (playback) {
            this.show(playback);
        }
        this.schedule(this.getDelay());
    }

    private getDelay(): number {
        if (this.failures > 0) {
            return Math.min(FOCUSED_MS * 2 ** this.failures, MAX_RETRY_MS);
        }
        const state = this.latest?.state;
        if (!state?.isPlaying) {
            return PAUSED_MS;
        }
        const delay = vscode.window.state.focused ? FOCUSED_MS : UNFOCUSED_MS;
        // Check right after the song ends, so the next one shows up quickly.
        const untilNextSong = state.durationMs - getPosition(state) + 700;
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
        const playlist = await this.getPlaylist(context);
        const disallows = playback.actions?.disallows ?? {};
        const repeatModes: RepeatMode[] = ["off"];
        if (!disallows.toggling_repeat_context) {
            repeatModes.push("context");
        }
        if (!disallows.toggling_repeat_track) {
            repeatModes.push("track");
        }
        const state: PlayerState = {
            title: item.name,
            artist: artists ?? item.show?.name ?? "",
            album: item.album?.name ?? "",
            playlist: playlist.name,
            playlistCreator: playlist.creator,
            playlistCoverUrl: playlist.coverUrl,
            playlistUrl: playlist.url,
            artUrl: images[0]?.url ?? "", // the biggest one comes first
            url: item.external_urls?.spotify ?? "", // empty for local files
            isPodcast: item.type === "episode",
            isPlaying: playback.is_playing,
            positionMs: playback.progress_ms ?? 0,
            durationMs: item.duration_ms,
            volumePercent: device.volume_percent ?? 0,
            canSetVolume:
                device.supports_volume !== false &&
                device.volume_percent !== null,
            isShuffled: playback.shuffle_state ?? false,
            canShuffle: !disallows.toggling_shuffle,
            repeat: playback.repeat_state ?? "off",
            repeatModes,
            updatedAt,
        };
        return { state };
    }

    /** Spotify only says which playlist it is, so the rest is a second request. */
    private async getPlaylist(
        context: SpotifyPlayback["context"],
    ): Promise<Playlist> {
        if (context?.type === "collection") {
            return { ...NO_PLAYLIST, name: "Liked Songs" };
        }
        if (context?.type !== "playlist" || !wantsPlaylist()) {
            return NO_PLAYLIST;
        }

        const id = context.uri.split(":").pop() ?? "";
        const known = this.playlists.get(id);
        const isFresh = known && Date.now() < known.until;
        if (isFresh || Date.now() < this.playlistsBlockedUntil) {
            return known?.playlist ?? NO_PLAYLIST;
        }
        const save = (playlist: Playlist) => {
            const until = Date.now() + PLAYLIST_MS;
            this.playlists.set(id, { playlist, until });
            return playlist;
        };
        try {
            const answer = await this.get<{
                name: string;
                owner?: { display_name?: string | null };
                images?: { url: string }[] | null;
            }>(
                `/playlists/${encodeURIComponent(id)}?fields=name,owner(display_name),images`,
            );
            return save({
                name: answer?.name ?? "",
                creator: answer?.owner?.display_name ?? "",
                coverUrl: answer?.images?.[0]?.url ?? "",
                url: `https://open.spotify.com/playlist/${id}`,
            });
        } catch (error) {
            // The song matters more than the playlist, so carry on without it.
            this.log.warn(`Playlist: ${(error as Error).message}`);
            if (
                error instanceof ApiError &&
                [403, 404].includes(error.status)
            ) {
                return save(NO_PLAYLIST); // not shared with us
            } else {
                const wait = error instanceof ApiError ? error.retryAfterMs : 0;
                this.playlistsBlockedUntil =
                    Date.now() + Math.max(wait, MAX_RETRY_MS);
            }
            return known?.playlist ?? NO_PLAYLIST;
        }
    }

    /** Returns undefined when Spotify has nothing to say (204). */
    private async get<T>(path: string): Promise<T | undefined> {
        const response = await this.send("GET", path);
        return response.status === 204
            ? undefined
            : ((await response.json()) as T);
    }

    private async send(method: string, path: string): Promise<Response> {
        let token = await this.auth.getAccessToken();
        let response = await this.request(method, path, token);
        if (response.status === 401) {
            // The token stopped working early. Get a new one and try once more.
            token = await this.auth.getAccessToken(token);
            response = await this.request(method, path, token);
        }
        if (response.ok) {
            return response;
        }

        const body = (await response.json().catch(() => ({}))) as {
            error?: { message?: string; reason?: string };
        };
        const retryAfter = Number(response.headers.get("Retry-After")) || 5;
        throw new ApiError(
            response.status,
            body.error?.message ?? `error ${response.status}`,
            response.status === 429 ? retryAfter * 1000 : 0,
            body.error?.reason,
        );
    }

    private request(method: string, path: string, token: string | undefined) {
        if (!token) {
            throw new Error("Not connected to Spotify.");
        }
        return fetchWithTimeout(API_URL + path, {
            method,
            headers: { Authorization: `Bearer ${token}` },
        });
    }
}
