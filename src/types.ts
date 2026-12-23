/** "context" repeats the whole playlist or album. */
export type RepeatMode = "off" | "context" | "track";

export interface PlayerState {
    title: string;
    artist: string;
    album: string;
    playlist: string;
    playlistCreator: string;
    playlistCoverUrl: string;
    playlistUrl: string;
    artUrl: string;
    url: string;
    isPodcast: boolean;
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    volumePercent: number;
    canSetVolume: boolean;
    isShuffled: boolean;
    canShuffle: boolean;
    repeat: RepeatMode;
    repeatModes: RepeatMode[]; // the ones Spotify allows right now
    updatedAt: number;
}

export interface Playback {
    state?: PlayerState;
    notice?: string;
    canOpenSpotify?: boolean;
}

export interface PlayerSettings {
    coverGlow: boolean;
    showPlaylist: boolean;
    showPlaylistCreator: boolean;
    showPlaylistCover: boolean;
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
    | { type: "openPlaylist" }
    | { type: "toggle" }
    | { type: "next" }
    | { type: "previous" }
    | { type: "shuffle" }
    | { type: "repeat" }
    | { type: "seek"; positionMs: number }
    | { type: "volume"; volumePercent: number };
