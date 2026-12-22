const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);

function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const seconds = String(total % 60).padStart(2, "0");
    return `${Math.floor(total / 60)}:${seconds}`;
}

function render(state) {
    $("title").textContent = state.title;
    $("artist").textContent = state.artist;
    $("album").textContent = state.album;

    $("art").hidden = !state.artUrl;
    if (state.artUrl) {
        $("art").src = state.artUrl;
    }

    $("seek").max = state.durationMs;
    $("seek").value = state.positionMs;
    $("position").textContent = formatTime(state.positionMs);
    $("duration").textContent = formatTime(state.durationMs);

    $("toggle").classList.toggle("playing", state.isPlaying);
    $("toggle").setAttribute("aria-label", state.isPlaying ? "Pause" : "Play");
}

for (const id of ["previous", "toggle", "next"]) {
    $(id).addEventListener("click", () => vscode.postMessage({ type: id }));
}

// "input" fires while dragging, "change" fires once on release.
$("seek").addEventListener("input", () => {
    $("position").textContent = formatTime(Number($("seek").value));
});
$("seek").addEventListener("change", () => {
    vscode.postMessage({ type: "seek", positionMs: Number($("seek").value) });
});

window.addEventListener("message", (event) => {
    if (event.data.type === "state") {
        render(event.data.state);
    }
});

vscode.postMessage({ type: "ready" });
