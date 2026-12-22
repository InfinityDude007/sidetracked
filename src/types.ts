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

export type WebviewMessage =
    | { type: "ready" }
    | { type: "toggle" }
    | { type: "next" }
    | { type: "previous" }
    | { type: "seek"; positionMs: number }
    | { type: "volume"; volumePercent: number };
