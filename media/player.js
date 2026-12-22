const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);

let lastVolume = 50; // what unmuting goes back to
let settings = {};
let artColor = "";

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

function setVolume(volumePercent) {
    vscode.postMessage({ type: "volume", volumePercent });
}

function renderState(state) {
    $("playlist").textContent =
        state.playlist && `Playing from ${state.playlist}`;
    $("title").textContent = state.title;
    $("artist").textContent = state.artist;
    $("album").textContent = state.album;

    renderArt(state.artUrl);

    setSlider($("seek"), state.positionMs, state.durationMs);
    $("position").textContent = formatTime(state.positionMs);
    $("duration").textContent = formatTime(state.durationMs);

    if (state.volumePercent > 0) {
        lastVolume = state.volumePercent;
    }
    setSlider($("volume"), state.volumePercent, 100);
    $("mute").setAttribute(
        "aria-label",
        state.volumePercent ? "Mute" : "Unmute",
    );

    document.body.classList.toggle("muted-volume", state.volumePercent === 0);
    document.body.classList.toggle("playing", state.isPlaying);
    $("toggle").setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
}

function renderArt(url) {
    const art = $("art");
    art.hidden = !url;
    if (!url) {
        art.removeAttribute("src");
        artColor = "";
        applyAccent();
    } else if (art.src !== url) {
        art.src = url; // the "load" listener below picks the color
    }
}

function renderSettings(newSettings) {
    settings = newSettings;
    $("art-frame").classList.toggle(
        "vinyl",
        settings.albumArtStyle === "vinyl",
    );
    applyAccent();
}

function applyAccent() {
    const choices = { custom: settings.accentColor, albumArt: artColor };
    const color = choices[settings.accentSource] ?? "";

    if (CSS.supports("color", color)) {
        document.body.style.setProperty("--accent", color);
    } else {
        document.body.style.removeProperty("--accent"); // back to the theme color
    }
}

// Finds the most common hue in an image, or "" if it has no real color.
function pickColor(image) {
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
    for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const max = Math.max(r, g, b);
        const chroma = max - Math.min(r, g, b);
        if (chroma < 40) {
            continue; // black, white or gray
        }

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

    const best = groups.reduce((a, b) => (b.weight > a.weight ? b : a));
    if (best.weight < size * size * 2) {
        return "";
    }

    // Keep the hue, but use a lightness that shows up on the current theme.
    const isLight = document.body.matches(
        ".vscode-light, .vscode-high-contrast-light",
    );
    const hue = Math.round(best.hue / best.weight);
    const sat = Math.round(Math.min(best.sat / best.weight, 0.8) * 100);
    return `hsl(${hue} ${sat}% ${isLight ? 40 : 60}%)`;
}

for (const id of ["previous", "toggle", "next"]) {
    $(id).addEventListener("click", () => vscode.postMessage({ type: id }));
}

// "input" fires while dragging, "change" fires once on release.
$("seek").addEventListener("input", () => {
    paintSlider($("seek"));
    $("position").textContent = formatTime(Number($("seek").value));
});
$("seek").addEventListener("change", () => {
    vscode.postMessage({ type: "seek", positionMs: Number($("seek").value) });
});

$("volume").addEventListener("input", () => paintSlider($("volume")));
$("volume").addEventListener("change", () =>
    setVolume(Number($("volume").value)),
);
$("mute").addEventListener("click", () => {
    setVolume(Number($("volume").value) > 0 ? 0 : lastVolume);
});

$("art").addEventListener("load", () => {
    artColor = pickColor($("art"));
    applyAccent();
});

window.addEventListener("message", (event) => {
    if (event.data.type === "state") {
        renderState(event.data.state);
    } else if (event.data.type === "settings") {
        renderSettings(event.data.settings);
    }
});

vscode.postMessage({ type: "ready" });
