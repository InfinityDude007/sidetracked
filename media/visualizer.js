// Moves the bars and the glow ring and makes up its own beat for each song.
const visualizer = (() => {
    const bars = [...document.querySelectorAll(".visualizer i")];
    const cover = document.querySelector(".cover");
    const ring = document.querySelector(".ring");
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    const FRAME_MS = 1000 / 30;
    const POINTS = 60; // corners in the ring's outline

    const levels = bars.map(() => 0); // how high each bar is, 0 to 1
    const targets = bars.map(() => 0); // where each bar is heading
    const swells = bars.map(() => 0); // the same as levels, but slower

    let isPlaying = false;
    let isRunning = false;
    let lastFrame = 0;
    let beatMs = 550;
    let untilBeat = 0;
    let isOffbeat = false;
    let energy = 0.8; // songs have calmer and busier parts
    let nextEnergy = 0.8;
    let untilEnergy = 0;
    let turn = Math.random() * 360; // which way the ring faces, in degrees
    let coverSize = 0;

    const random = (min, max) => min + Math.random() * (max - min);

    // Moves a value towards another, taking about `time` ms.
    const approach = (from, to, ms, time) =>
        to + (from - to) * Math.exp(-ms / time);

    // The same song always gets the same tempo, from 80 to 140 beats a minute.
    function setSong(name) {
        let hash = 0;
        for (const letter of name) {
            hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
        }
        beatMs = 60000 / (80 + (hash % 61));
    }

    function beat() {
        isOffbeat = !isOffbeat;
        targets.forEach((target, i) => {
            const isBass = i < 2;
            const chance = isOffbeat ? (isBass ? 0.25 : 0.6) : 0.85;
            if (Math.random() < chance) {
                targets[i] = Math.max(target, random(0.4, 1.5) * energy);
            }
        });
        untilBeat += (beatMs / 2) * random(0.92, 1.08);
    }

    function move(ms) {
        if (isPlaying) {
            untilBeat -= ms;
            if (untilBeat <= 0) {
                beat();
            }
            untilEnergy -= ms;
            if (untilEnergy <= 0) {
                nextEnergy = random(0.55, 1);
                untilEnergy = random(3000, 9000);
            }
            energy = approach(energy, nextEnergy, ms, 1500);
            turn = (turn + ms * 0.012) % 360;
        }
        levels.forEach((level, i) => {
            const isRising = targets[i] > level;
            levels[i] = approach(level, targets[i], ms, isRising ? 60 : 160);
            targets[i] = approach(targets[i], 0, ms, isPlaying ? 420 : 120);
            swells[i] = approach(swells[i], levels[i], ms, 130);
        });
    }

    // Each bar pushes out its own part of the ring, blending into the next.
    function getSwell(angle) {
        const place = (angle / (2 * Math.PI)) * swells.length;
        const i = Math.floor(place) % swells.length;
        const blend = (1 - Math.cos((place % 1) * Math.PI)) / 2;
        const next = swells[(i + 1) % swells.length];
        return swells[i] * (1 - blend) + next * blend;
    }

    function draw() {
        bars.forEach((bar, i) => {
            bar.style.transform = `scaleY(${0.1 + 0.9 * Math.min(levels[i], 1)})`;
        });
        if (document.body.classList.contains("no-glow")) {
            return;
        }

        // The limits stop big covers from glowing more than small ones.
        const reach = Math.min(coverSize * 0.2, 26);
        const facing = (turn * Math.PI) / 180;
        const outline = [];
        for (let i = 0; i < POINTS; i++) {
            const angle = (i / POINTS) * 2 * Math.PI;
            const x = Math.cos(angle);
            const y = Math.sin(angle);
            // Between a circle and a square, so it also shows near the corners.
            const round = (Math.abs(x) ** 3 + Math.abs(y) ** 3) ** (-1 / 3);
            const swell = getSwell((angle + facing) % (2 * Math.PI));
            const radius = (coverSize / 2) * round + reach * swell ** 1.3;
            outline.push(
                `calc(50% + ${(x * radius).toFixed(1)}px) ` +
                    `calc(50% + ${(y * radius).toFixed(1)}px)`,
            );
        }
        ring.style.clipPath = `polygon(${outline.join()})`;
        ring.style.setProperty("--turn", `${-turn}deg`);
    }

    function frame(now) {
        const ms = now - lastFrame;
        if (ms >= FRAME_MS - 2) {
            lastFrame = now;
            move(Math.min(ms, 100)); // after a break, don't jump ahead
            draw();
        }
        const isStill = !isPlaying && Math.max(...levels, ...swells) < 0.01;
        if (isStill || reducedMotion.matches) {
            isRunning = false;
        } else {
            requestAnimationFrame(frame);
        }
    }

    function start() {
        if (reducedMotion.matches) {
            levels.fill(isPlaying ? 0.5 : 0);
            swells.fill(isPlaying ? 0.4 : 0);
            draw();
        } else if (!isRunning) {
            isRunning = true;
            requestAnimationFrame(frame);
        }
    }

    function setPlaying(value) {
        if (value !== isPlaying) {
            isPlaying = value;
            start();
        }
    }

    new ResizeObserver(() => {
        coverSize = cover.offsetWidth;
        draw();
    }).observe(cover);
    reducedMotion.addEventListener("change", start);

    return { setSong, setPlaying, draw };
})();
