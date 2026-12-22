export interface PlayerState {
    title: string;
    artist: string;
    album: string;
    playlist: string;
    artUrl: string;
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    volumePercent: number;
}

export interface PlayerSettings {
    albumArtStyle: "square" | "vinyl";
    accentSource: "theme" | "custom" | "albumArt";
    accentColor: string;
}

/** "setup" means there's no Client ID yet. */
export type AuthStatus = "setup" | "signedOut" | "connected";

export type WebviewMessage =
    | { type: "ready" }
    | { type: "connect" }
    | { type: "toggle" }
    | { type: "next" }
    | { type: "previous" }
    | { type: "seek"; positionMs: number }
    | { type: "volume"; volumePercent: number };
