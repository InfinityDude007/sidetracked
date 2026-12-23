const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);

let lastVolume = 50; // what unmuting goes back to
let settings = {};
let artColors = {};
let currentSong = "";
let auth = "";
let playback; // undefined until Spotify answers for the first time
let clock = { positionMs: 0, updatedAt: 0 }; // where the song was, and when
let direction = "forward"; // which way the next song slides
let skippedAt = 0;
const brokenCovers = new Set(); // playlist covers that wouldn't load

const JUMP_MS = 15_000; // what the skip buttons do in podcasts

const songLinks = document.querySelectorAll("#art-frame, #title, .logo");

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const seconds = String(total % 60).padStart(2, "0");
    return `${Math.floor(total / 60)}:${seconds}`;
}

// Tells the CSS how much of a slider to color in.
function paintSlider(slider) {
    const percent = (slider.value / slider.max) * 100;
    slider.style.setProperty("--fill", `${percent}%`);
}

function setSlider(slider, value, max) {
    slider.max = max;
    slider.value = value;
    paintSlider(slider);
}

// 0 is muted, 1 to 3 is how many lines to show next to the speaker.
function showVolumeLevel() {
    $("mute").dataset.volume = Math.ceil($("volume").value / 34);
}

function setVolume(volumePercent) {
    vscode.postMessage({ type: "volume", volumePercent });
}

// Shows either the player or a message with a button.
function render() {
    const isConnected = auth === "connected";
    const state = isConnected ? playback?.state : undefined;
    document.body.dataset.screen = state ? "player" : "notice";
    if (state) {
        renderState(state);
        return;
    }

    currentSong = ""; // so the next song appears without sliding
    document.body.classList.remove("playing");
    visualizer.setPlaying(false);
    const connect =
        auth === "setup"
            ? "Set Up Spotify"
            : auth === "signedOut"
              ? "Connect Spotify"
              : "";
    $("notice").textContent = connect
        ? "Connect Spotify to see and control your music."
        : (playback?.notice ?? "");
    $("action").textContent = connect || "Open Spotify";
    $("action").hidden = !connect && !playback?.canOpenSpotify;
    $("legal").hidden = !connect;
}

function showsPlaylistCover(state) {
    const url = state.playlistCoverUrl;
    return Boolean(settings.showPlaylistCover && url && !brokenCovers.has(url));
}

function getCover(state) {
    return showsPlaylistCover(state) ? state.playlistCoverUrl : state.artUrl;
}

function getPosition(state) {
    const passed = state.isPlaying ? Date.now() - clock.updatedAt : 0;
    return Math.min(clock.positionMs + passed, state.durationMs);
}

function syncClock(state, isSameSong) {
    const { positionMs, updatedAt } = state;
    const latest = positionMs + (state.isPlaying ? Date.now() - updatedAt : 0);
    const isClose = Math.abs(latest - getPosition(state)) < 1500;
    const wasPlaying = document.body.classList.contains("playing");
    if (!(isSameSong && wasPlaying && state.isPlaying && isClose)) {
        clock = { positionMs, updatedAt };
    }
}

function renderPosition() {
    const state = playback?.state;
    if (!state || $("seek").matches(":active")) {
        return; // don't pull the slider away while it's being dragged
    }
    const position = getPosition(state);
    setSlider($("seek"), position, state.durationMs);
    $("position").textContent = formatTime(position);
}

function renderState(state) {
    $("playlist").hidden = !(settings.showPlaylist && state.playlist);
    const creator =
        settings.showPlaylistCreator && state.playlistCreator
            ? ` by ${state.playlistCreator}`
            : "";
    setLine($("playlist"), `Playing from: ${state.playlist}${creator}`);

    for (const link of songLinks) {
        setLink(link, state.url, "Open in Spotify");
    }
    const openPlaylist = "Open playlist in Spotify";
    setLink($("playlist"), state.playlistUrl, openPlaylist);
    if (showsPlaylistCover(state)) {
        setLink($("art-frame"), state.playlistUrl, openPlaylist);
    }

    const cover = getCover(state);
    const song = [state.title, state.artist, state.album, cover].join("\n");
    syncClock(state, song === currentSong);
    if (song !== currentSong) {
        changeSong(song, state);
    }

    renderModes(state);
    document.body.classList.toggle("podcast", state.isPodcast);
    $("previous").ariaLabel = state.isPodcast ? "Back 15 seconds" : "Previous";
    $("next").ariaLabel = state.isPodcast ? "Forward 15 seconds" : "Next";

    renderPosition();
    $("duration").textContent = formatTime(state.durationMs);

    $("volume").disabled = $("mute").disabled = !state.canSetVolume;
    $("mute").title = state.canSetVolume
        ? ""
        : "This device's volume can't be changed from here";
    if (state.volumePercent > 0) {
        lastVolume = state.volumePercent;
    }
    if (!$("volume").matches(":active")) {
        setSlider($("volume"), state.volumePercent, 100);
        showVolumeLevel();
    }
    $("mute").setAttribute(
        "aria-label",
        state.volumePercent ? "Mute" : "Unmute",
    );

    document.body.classList.toggle("playing", state.isPlaying);
    visualizer.setPlaying(state.isPlaying);
    $("toggle").setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
}

function setLink(link, url, title) {
    link.tabIndex = url ? 0 : -1;
    link.ariaDisabled = String(!url);
    link.title = url ? title : "";
}

const repeatLabels = {
    off: "Repeat: off",
    context: "Repeat: all",
    track: "Repeat: this song",
};

function renderModes(state) {
    const { isShuffled, repeat } = state;
    $("shuffle").disabled = !state.canShuffle;
    $("shuffle").classList.toggle("on", isShuffled);
    $("shuffle").ariaPressed = String(isShuffled);
    $("shuffle").title = `Shuffle: ${isShuffled ? "on" : "off"}`;

    $("repeat").disabled = state.repeatModes.length < 2;
    $("repeat").classList.toggle("on", repeat !== "off");
    $("repeat").dataset.mode = repeat;
    $("repeat").title = $("repeat").ariaLabel = repeatLabels[repeat];
}

async function changeSong(song, state) {
    const isFirst = currentSong === "";
    const cover = getCover(state);
    const keepsCover = showsPlaylistCover(state) && $("art").src === cover;
    currentSong = song;
    visualizer.setSong(`${state.title} ${state.artist}`, state.isPodcast);

    const update = () => {
        setLine($("title"), state.title);
        setLine($("artist"), state.artist);
        setLine($("album"), state.album);
        renderArt(cover);
        places = [...parts].map(getPlace);
    };
    if (isFirst || reducedMotion.matches) {
        update();
        return;
    }

    await preload(cover);
    if (song !== currentSong) {
        return; // skipped again while the cover was loading
    }
    // Songs that end on their own go forward.
    const wasSkipped = Date.now() - skippedAt < 5000;
    document.documentElement.dataset.direction = wasSkipped
        ? direction
        : "forward";
    document.documentElement.classList.toggle("same-cover", keepsCover);
    document.startViewTransition(update);
}

// Waits for the cover so an empty square doesn't slide in
function preload(url) {
    if (!url) {
        return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    const loaded = image.decode().catch(() => {});
    const timeout = new Promise((resolve) => setTimeout(resolve, 500));
    return Promise.race([loaded, timeout]);
}

function setLine(line, value) {
    const text = line.firstElementChild;
    if (text.textContent !== value) {
        text.textContent = value;
        updateScroll(line);
    }
}

// Scrolls a line of text only if it doesn't fit.
function updateScroll(line) {
    const text = line.firstElementChild;
    text.getAnimations().forEach((animation) => animation.cancel());
    line.classList.remove("scrolling");

    const distance = text.getBoundingClientRect().width - line.clientWidth;
    if (distance <= 1 || reducedMotion.matches) {
        return;
    }

    line.classList.add("scrolling");
    const start = "translateX(0)";
    const end = `translateX(-${distance}px)`;

    const pause = 2000;
    const scroll = 500 + distance * 40;
    const rewind = 1000 + distance * 4;
    const duration = pause + scroll + pause + rewind;
    text.animate(
        [
            { transform: start },
            {
                transform: start,
                offset: pause / duration,
                easing: "cubic-bezier(0.3, 0.1, 0.7, 0.9)",
            },
            { transform: end, offset: (pause + scroll) / duration },
            {
                transform: end,
                offset: (pause + scroll + pause) / duration,
                easing: "cubic-bezier(0.65, 0, 0.35, 1)",
            },
            { transform: start },
        ],
        { duration, iterations: Infinity },
    );
}

function renderArt(url) {
    const art = $("art");
    art.hidden = !url;
    if (!url) {
        art.removeAttribute("src");
        artColors = {};
        applyAccent();
    } else if (art.src !== url) {
        art.src = url; // the "load" listener below picks the color
    }
}

function renderSettings(newSettings) {
    settings = newSettings;
    document.body.classList.toggle("no-glow", !settings.coverGlow);
    visualizer.draw();
    applyAccent();
    render();
}

function applyAccent() {
    const usesArt = settings.accentSource === "albumArt";
    const color =
        settings.accentSource === "custom"
            ? settings.accentColor
            : usesArt && artColors.main;
    setColor("--accent", color);
    setColor("--second", usesArt && artColors.second);
    document.body.classList.toggle("art-colors", usesArt);
}

// Without a color, it goes back to the one in the CSS.
function setColor(name, color) {
    if (color && CSS.supports("color", color)) {
        document.body.style.setProperty(name, color);
    } else {
        document.body.style.removeProperty(name);
    }
}

// Finds the main color in an image, and a second one if there is one. Mostly
// black and white images give white, plus the color that stands out.
function pickColors(image) {
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    // Sort pixels into 12 hue groups. Vivid pixels count for more.
    const groups = Array.from({ length: 12 }, () => ({
        weight: 0,
        hue: 0,
        sat: 0,
    }));
    let colorful = 0; // how many pixels have a real color
    let light = 0; // how many are white or light gray
    for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const max = Math.max(r, g, b);
        const chroma = max - Math.min(r, g, b);
        if (chroma < 40) {
            light += max > 130 ? 1 : 0;
            continue; // black, white or gray
        }
        colorful += 1;

        let hue;
        if (max === r) {
            hue = ((g - b) / chroma + 6) % 6;
        } else if (max === g) {
            hue = (b - r) / chroma + 2;
        } else {
            hue = (r - g) / chroma + 4;
        }

        const group = groups[Math.floor(hue * 2) % 12];
        group.weight += chroma;
        group.hue += hue * 60 * chroma;
        group.sat += (chroma / max) * chroma;
    }

    const pixels = size * size;
    const best = groups.reduce((a, b) => (b.weight > a.weight ? b : a));
    const isLight = document.body.matches(
        ".vscode-light, .vscode-high-contrast-light",
    );
    const isMostlyGray =
        colorful < pixels * 0.12 &&
        light > Math.max(pixels * 0.06, colorful * 1.5);
    if (isMostlyGray || best.weight < pixels * 2) {
        return {
            main: `hsl(0 0% ${isLight ? 35 : 88}%)`,
            second: best.weight > pixels * 0.4 ? toColor(best, isLight) : "",
        };
    }

    // The strongest color that's clearly different from the main one.
    const second = groups
        .filter((group) => group.weight > best.weight * 0.2)
        .filter((group) => getHueGap(group, best) > 50)
        .reduce((a, b) => (b.weight > a.weight ? b : a), { weight: 0 });
    return {
        main: toColor(best, isLight),
        second: second.weight ? toColor(second, isLight) : "",
    };
}

function getHueGap(a, b) {
    const gap = Math.abs(a.hue / a.weight - b.hue / b.weight);
    return Math.min(gap, 360 - gap);
}

// Keeps the hue, but uses a lightness that shows up on the current theme.
function toColor(group, isLight) {
    const hue = Math.round(group.hue / group.weight);
    const sat = Math.round(Math.min(group.sat / group.weight, 0.8) * 100);
    return `hsl(${hue} ${sat}% ${isLight ? 40 : 60}%)`;
}

// Flicks a button's icon in the direction it skips.
function nudge(button, distance) {
    if (reducedMotion.matches) {
        return;
    }
    button.firstElementChild.animate(
        [
            { translate: "0px", easing: "ease-out" },
            { translate: `${distance}px`, offset: 0.35, easing: "ease-in-out" },
            { translate: "0px" },
        ],
        { duration: 350 },
    );
}

function seekTo(positionMs) {
    clock = { positionMs, updatedAt: Date.now() };
    renderPosition();
    vscode.postMessage({ type: "seek", positionMs });
}

function jump(button, distance) {
    const state = playback.state;
    const target = getPosition(state) + distance;
    seekTo(Math.min(Math.max(target, 0), state.durationMs));
    if (!reducedMotion.matches) {
        button
            .querySelector(".arrow")
            .animate(
                [
                    { rotate: "0deg", easing: "ease-out" },
                    { rotate: `${Math.sign(distance) * 50}deg`, offset: 0.35 },
                    { rotate: "0deg" },
                ],
                { duration: 400, easing: "ease-in-out" },
            );
    }
}

for (const id of ["previous", "toggle", "next"]) {
    $(id).addEventListener("click", () => {
        if (id !== "toggle" && playback?.state?.isPodcast) {
            jump($(id), id === "previous" ? -JUMP_MS : JUMP_MS);
            return;
        }
        if (id !== "toggle") {
            direction = id === "previous" ? "backward" : "forward";
            skippedAt = Date.now();
            nudge($(id), id === "previous" ? -4 : 4);
        }
        vscode.postMessage({ type: id });
    });
}

for (const id of ["shuffle", "repeat"]) {
    $(id).addEventListener("click", () => vscode.postMessage({ type: id }));
}

for (const slider of [$("seek"), $("volume")]) {
    let inputs = 0;
    slider.addEventListener("pointerdown", () => (inputs = 0));
    slider.addEventListener("input", () => {
        inputs += 1;
        slider.classList.toggle("dragging", inputs > 1);
    });
    slider.addEventListener("change", () => {
        inputs = 0;
        slider.classList.remove("dragging");
    });
}

// "input" fires while dragging, "change" fires once on release.
$("seek").addEventListener("input", () => {
    paintSlider($("seek"));
    $("position").textContent = formatTime(Number($("seek").value));
});
$("seek").addEventListener("change", () => {
    seekTo(Number($("seek").value));
});

$("volume").addEventListener("input", () => {
    paintSlider($("volume"));
    showVolumeLevel();
});
$("volume").addEventListener("change", () =>
    setVolume(Number($("volume").value)),
);
$("mute").addEventListener("click", () => {
    setVolume(Number($("volume").value) > 0 ? 0 : lastVolume);
});

$("art").addEventListener("error", () => {
    if (playback?.state && showsPlaylistCover(playback.state)) {
        brokenCovers.add($("art").src);
        render(); // goes back to the album art
    }
});
$("art").addEventListener("load", () => {
    artColors = pickColors($("art"));
    applyAccent();
});

const lineObserver = new ResizeObserver((entries) => {
    entries.forEach((entry) => updateScroll(entry.target));
});
for (const id of ["playlist", "title", "artist", "album"]) {
    lineObserver.observe($(id));
}

const stacked = matchMedia("(min-height: 300px)");
const parts = document.querySelectorAll(
    ".source, .cover, .info > div, .timeline, .controls",
);
let wasStacked = stacked.matches;
let places = [...parts].map(getPlace);

function getPlace(part) {
    if (!part.offsetParent) {
        return undefined; // hidden
    }
    const place = { x: part.offsetLeft, y: part.offsetTop, size: 0 };
    if (part.matches(".cover")) {
        place.size = part.offsetWidth;
        place.x += place.size / 2;
        place.y += place.size / 2;
    } else if (part.matches(".source, .info > div")) {
        const text = document.createRange();
        text.selectNodeContents(part);
        const box = part.getBoundingClientRect();
        place.x += Math.max(0, text.getBoundingClientRect().left - box.left);
    }
    return place;
}

function glide(part, from, to) {
    const [x = 0, y = 0] = getComputedStyle(part)
        .translate.split(" ")
        .map((value) => parseFloat(value) || 0);
    const scale = parseFloat(getComputedStyle(part).scale) || 1;
    part.getAnimations()
        .filter((animation) => animation.id === "glide")
        .forEach((animation) => animation.cancel());

    const startX = from.x + x - to.x;
    const startY = from.y + y - to.y;
    const startScale = to.size ? (from.size * scale) / to.size : 1;
    part.animate(
        [
            { translate: `${startX}px ${startY}px`, scale: startScale },
            { translate: "0px 0px", scale: 1 },
        ],
        { id: "glide", duration: 250, easing: "ease-out" },
    );
}

new ResizeObserver(() => {
    const newPlaces = [...parts].map(getPlace);
    if (stacked.matches !== wasStacked && !reducedMotion.matches) {
        parts.forEach((part, i) => {
            if (places[i] && newPlaces[i]) {
                glide(part, places[i], newPlaces[i]);
            }
        });
    }
    wasStacked = stacked.matches;
    places = newPlaces;
}).observe(document.body);

$("action").addEventListener("click", () => {
    const type = auth === "connected" ? "openSpotify" : "connect";
    vscode.postMessage({ type });
});

for (const link of [...songLinks, $("playlist")]) {
    const open = () => {
        const isPlaylist =
            link.id === "playlist" ||
            (link.id === "art-frame" && showsPlaylistCover(playback.state));
        vscode.postMessage({ type: isPlaylist ? "openPlaylist" : "openSong" });
    };
    link.addEventListener("click", open);
    link.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            open();
        }
    });
}

setInterval(renderPosition, 500);

window.addEventListener("message", (event) => {
    const { type } = event.data;
    if (type === "settings") {
        renderSettings(event.data.settings);
    } else if (type === "playback") {
        playback = event.data.playback;
        render();
    } else if (type === "levels") {
        visualizer.hear(event.data.levels);
    } else if (type === "auth") {
        auth = event.data.status;
        if (auth !== "connected") {
            playback = undefined;
        }
        render();
    }
});

vscode.postMessage({ type: "ready" });
