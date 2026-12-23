export interface PlayerState {
    title: string;
    artist: string;
    album: string;
    playlist: string;
    artUrl: string;
    url: string;
    isPodcast: boolean;
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    volumePercent: number;
    canSetVolume: boolean;
    updatedAt: number;
}

export interface Playback {
    state?: PlayerState;
    notice?: string;
    canOpenSpotify?: boolean;
}

export interface PlayerSettings {
    coverGlow: boolean;
    accentSource: "theme" | "custom" | "albumArt";
    accentColor: string;
}

/** "setup" means there's no Client ID yet. */
export type AuthStatus = "setup" | "signedOut" | "connected";

export type WebviewMessage =
    | { type: "ready" }
    | { type: "connect" }
    | { type: "openSpotify" }
    | { type: "openSong" }
    | { type: "toggle" }
    | { type: "next" }
    | { type: "previous" }
    | { type: "seek"; positionMs: number }
    | { type: "volume"; volumePercent: number };
