// Moves the bars and the glow ring to a made-up beat. Podcasts get the rhythm
// of someone talking instead, with ripples around the cover.
const visualizer = (() => {
    const bars = [...document.querySelectorAll(".visualizer i")];
    const cover = document.querySelector(".cover");
    const ring = document.querySelector(".ring");
    const ripples = [...document.querySelectorAll(".ripples i")];
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    const FRAME_MS = 1000 / 30;
    const POINTS = 60; // corners in the ring's outline
    const RIPPLE_MS = 2200; // time between podcast ripples

    const levels = bars.map(() => 0); // how high each bar is, 0 to 1
    const targets = bars.map(() => 0); // where each bar is heading
    const swells = bars.map(() => 0); // how far each part of the ring is out
    const speeds = bars.map(() => 0); // how fast those parts are moving

    let isPlaying = false;
    let isRunning = false;
    let isPodcast = false;
    let syllables = 0; // how many are left before the next pause
    let untilRipple = 0;
    let nextRipple = 0;
    let lastFrame = 0;
    let beatMs = 550;
    let untilBeat = 0;
    let isOffbeat = false;
    let energy = 0.8; // songs have calmer and busier parts
    let nextEnergy = 0.8;
    let untilEnergy = 0;
    let untilTug = 0; // a rest between tugs, so they stay special
    let tug; // which side gets pulled along next, and when
    let turn = Math.random() * 360; // which way the ring faces, in degrees
    let coverSize = 0;

    const random = (min, max) => min + Math.random() * (max - min);

    // Moves a value towards another, taking about `time` ms.
    const approach = (from, to, ms, time) =>
        to + (from - to) * Math.exp(-ms / time);

    // The same song always gets the same tempo, from 80 to 140 beats a minute.
    function setSong(name, isTalking) {
        isPodcast = isTalking;
        untilBeat = 0;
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
                const jump = random(0.4, 1.5) * energy;
                targets[i] = Math.max(target, jump);
                if (jump > 1.1 && untilTug <= 0) {
                    tug = { side: i, delay: 130 };
                    untilTug = random(3000, 8000);
                }
            }
        });
        untilBeat += (beatMs / 2) * random(0.92, 1.08);
    }

    // Words come in gentle bursts, then a short pause for breath.
    function talk() {
        if (syllables <= 0) {
            syllables = random(8, 20);
            untilBeat += random(300, 600);
            return;
        }
        syllables -= 1;
        untilBeat += random(160, 280);
        const strength = random(0.3, 0.6);
        targets.forEach((target, i) => {
            // Voices are strongest in the middle.
            const share = 1 - Math.abs(i - 2) * 0.25;
            targets[i] = Math.max(target, strength * share * random(0.8, 1.2));
        });
    }

    function ripple() {
        const reach = Math.min(coverSize * 0.16, 16);
        ripples[nextRipple].animate(
            [
                { scale: 1, opacity: 0.4 },
                { scale: 1 + (2 * reach) / coverSize, opacity: 0 },
            ],
            { duration: 4500 },
        );
        nextRipple = (nextRipple + 1) % ripples.length;
    }

    function move(ms) {
        if (isPlaying) {
            untilBeat -= ms;
            untilRipple -= ms;
            if (isPodcast && untilRipple <= 0) {
                ripple();
                untilRipple = RIPPLE_MS;
            }
            if (untilBeat <= 0) {
                isPodcast ? talk() : beat();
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
            const fade = isPodcast ? 260 : 420;
            targets[i] = approach(targets[i], 0, ms, isPlaying ? fade : 120);
        });
    }

    // When one side jumps really far, the opposite side follows a little.
    function pullAlong(ms) {
        untilTug -= ms;
        if (!tug) {
            return;
        }
        tug.delay -= ms;
        if (tug.delay <= 0) {
            const count = swells.length;
            speeds[(tug.side + 2) % count] += 0.007;
            speeds[(tug.side + 3) % count] += 0.007;
            tug = undefined;
        }
    }

    // The ring hangs on springs, so it overshoots a bit and settles.
    function spring(ms) {
        const steps = Math.ceil(ms / 17);
        const step = ms / steps;
        for (let n = 0; n < steps; n++) {
            swells.forEach((swell, i) => {
                const pull = (levels[i] - swell) * 0.0002;
                const drag = speeds[i] * 0.014;
                speeds[i] += (pull - drag) * step;
                swells[i] += speeds[i] * step;
            });
        }
    }

    function getSwell(angle) {
        const count = swells.length;
        return swells.reduce((sum, swell, i) => {
            const away = angle - (i / count) * 2 * Math.PI;
            const wave = 1 + 2 * Math.cos(away) + 2 * Math.cos(2 * away);
            return sum + (swell * wave) / count;
        }, 0);
    }

    // Skips points that sit in a dip, so the outline never bends inwards.
    function removeDips(points) {
        const size = ([x, y]) => x * x + y * y;
        const first = points.reduce(
            (best, point, i) => (size(point) > size(points[best]) ? i : best),
            0,
        );
        const outline = [];
        for (let i = 0; i <= points.length; i++) {
            const next = points[(first + i) % points.length];
            while (outline.length > 1 && isDip(...outline.slice(-2), next)) {
                outline.pop();
            }
            outline.push(next);
        }
        return outline;
    }

    function isDip([ax, ay], [bx, by], [cx, cy]) {
        return (bx - ax) * (cy - by) - (by - ay) * (cx - bx) <= 0;
    }

    function draw() {
        bars.forEach((bar, i) => {
            bar.style.transform = `scaleY(${0.1 + 0.9 * Math.min(levels[i], 1)})`;
        });
        if (isPodcast || document.body.classList.contains("no-glow")) {
            return;
        }

        // The limits stop big covers from glowing more than small ones.
        const reach = Math.min(coverSize * 0.18, 20);
        const facing = (turn * Math.PI) / 180;
        const points = [];
        for (let i = 0; i < POINTS; i++) {
            const angle = (i / POINTS) * 2 * Math.PI;
            const x = Math.cos(angle);
            const y = Math.sin(angle);
            const swell = Math.min(Math.max(getSwell(angle + facing), 0), 1.1);
            // 2 is a circle, and higher is closer to a square. Swelling parts
            // get squarer, so they also show around the cover's corners.
            const shape = 2.6 + 4.4 * swell;
            const corner =
                (Math.abs(x) ** shape + Math.abs(y) ** shape) ** (-1 / shape);
            const radius = (coverSize / 2 + reach * swell) * corner;
            points.push([x * radius, y * radius]);
        }
        const outline = removeDips(points).map(
            ([x, y]) =>
                `calc(50% + ${x.toFixed(1)}px) calc(50% + ${y.toFixed(1)}px)`,
        );
        ring.style.clipPath = `polygon(${outline.join()})`;
        ring.style.setProperty("--turn", `${-turn}deg`);
    }

    function frame(now) {
        const ms = now - lastFrame;
        if (ms >= FRAME_MS - 2) {
            lastFrame = now;
            const passed = Math.min(ms, 100); // after a break, don't jump ahead
            move(passed);
            pullAlong(passed);
            spring(passed);
            draw();
        }
        const isStill =
            !isPlaying && Math.max(...levels, ...swells.map(Math.abs)) < 0.01;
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
            speeds.fill(0);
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
