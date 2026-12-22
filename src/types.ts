export interface PlayerState {
    title: string;
    artist: string;
    album: string;
    artUrl: string;
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
}

export type WebviewMessage =
    | { type: "ready" }
    | { type: "toggle" }
    | { type: "next" }
    | { type: "previous" }
    | { type: "seek"; positionMs: number };
