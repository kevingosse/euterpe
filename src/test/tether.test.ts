import * as assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

// Where Euterpe stands in VS Code's window (overlay/tether.js, the overlay's main process's).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const T = require(path.join(__dirname, "..", "..", "overlay", "tether.js"));

const scale = 4;
const size = { width: 400, height: 606 };
const vscode = { x: 100, y: 50, width: 1200, height: 800 };

test("in VS Code's window, Clawd's body stays inside; where his window would be, around him, may stick out", () => {
    const far = T.clampInto({ x: 5000, y: 5000, ...size }, vscode, scale);
    assert.equal(T.bodyOf(far, scale).right, vscode.x + vscode.width);
    assert.equal(T.bodyOf(far, scale).bottom, vscode.y + vscode.height);

    const up = T.clampInto({ x: -5000, y: -5000, ...size }, vscode, scale);
    assert.equal(T.bodyOf(up, scale).left, vscode.x);
    assert.equal(T.bodyOf(up, scale).top, vscode.y);
    assert.ok(up.x < vscode.x && up.y < vscode.y, "the room above and to the left of him sticks out (layoutIn moves it in)");

    const inside = { x: 500, y: 200, ...size };
    assert.deepEqual(T.clampInto(inside, vscode, scale), inside);
});

test("the corner of VS Code's window is where the corner of the screen would be", () => {
    assert.deepEqual(T.placeAt(T.cornerAnchor(scale), size, vscode, scale),
        { x: vscode.x + vscode.width - 8 - size.width, y: vscode.y + vscode.height - size.height, ...size });
});

test("when VS Code's window moves or changes size, Clawd keeps his distance from its nearest sides", () => {
    const moved = { x: 300, y: 120, width: 900, height: 600 };

    const topLeft = T.clampInto({ x: -5000, y: -5000, ...size }, vscode, scale);
    const a = T.anchorOf(topLeft, vscode, scale);
    assert.deepEqual([a.h, a.v], ["left", "top"]);
    const there = T.bodyOf(T.placeAt(a, size, moved, scale), scale);
    assert.deepEqual([there.left - moved.x, there.top - moved.y], [a.dx, a.dy]);

    const corner = T.anchorOf(T.placeAt(T.cornerAnchor(scale), size, vscode, scale), vscode, scale);
    assert.deepEqual([corner.h, corner.v], ["right", "bottom"]);
    const still = T.bodyOf(T.placeAt(corner, size, moved, scale), scale);
    assert.deepEqual([moved.x + moved.width - still.right, moved.y + moved.height - still.bottom], [corner.dx, corner.dy]);
});

test("a window too small for where Clawd was moves him in, and he goes back when it grows", () => {
    const anchor = { h: "left", dx: 700, v: "top", dy: 100 };
    const narrow = { x: 100, y: 50, width: 500, height: 800 };
    assert.equal(T.bodyOf(T.placeAt(anchor, size, narrow, scale), scale).right, narrow.x + narrow.width);
    assert.equal(T.bodyOf(T.placeAt(anchor, size, vscode, scale), scale).left - vscode.x, 700);
});

/** `b` inside `host`. */
const within = (b: Rect, host: Rect) => b.x >= host.x && b.y >= host.y && b.x + b.width <= host.x + host.width && b.y + b.height <= host.y + host.height;
interface Rect { x: number; y: number; width: number; height: number }

test("where the chat fits above Clawd, the window is his, with room for the chat below him too: it changes sides without moving the window", () => {
    const tall = { x: 100, y: 50, width: 1200, height: 1400 };
    const n = { x: 500, y: 200, ...size };
    const below = size.height - 64 * scale;
    const bounds = { ...n, height: size.height + below };
    assert.deepEqual(T.layoutIn(n, tall, scale), { bounds, stage: { right: 0, bottom: below }, side: "above", held: "" });
    assert.deepEqual(T.layoutIn(n, tall, scale, "below", true), { bounds, stage: { right: 0, bottom: below }, side: "below", held: "" });
});

/** Where the page draws the stage's bottom-right corner with `stage` (maybe not yet told of the window's move) in a window at `b`. */
function drawnAt(stage: { right: number; bottom?: number; top?: number }, b: Rect) {
    return {
        x: b.x + b.width - stage.right,
        y: stage.top !== undefined ? b.y + stage.top + 64 * scale : b.y + b.height - (stage.bottom as number),
    };
}

test("wherever Clawd is in VS Code's window, the chat is in it too, and the page is told where he is", () => {
    for (let x = -5000; x <= 5000; x += 37) {
        for (let y = -5000; y <= 5000; y += 41) {
            const n = T.clampInto({ x, y, ...size }, vscode, scale);
            const l = T.layoutIn(n, vscode, scale);
            assert.ok(within(l.bounds, vscode), JSON.stringify({ n, l }));
            // the stage's bottom-right corner, drawn by the page, is the natural one's
            assert.deepEqual(drawnAt(l.stage, l.bounds), { x: n.x + n.width, y: n.y + n.height });
            // whichever side the chat is on
            const other = T.layoutIn(n, vscode, scale, l.side === "above" ? "below" : "above", true);
            assert.deepEqual([other.bounds, other.stage], [l.bounds, l.stage]);
            // and Clawd's body is in the window
            const body = T.bodyOf(n, scale);
            assert.ok(body.left >= l.bounds.x && body.right <= l.bounds.x + l.bounds.width && body.top >= l.bounds.y && body.bottom <= l.bounds.y + l.bounds.height);
        }
    }
});

test("dragged anywhere in VS Code's window, Clawd is never drawn more than a step from the pointer, even before the page hears the window moved", () => {
    const step = 6;
    for (const host of [vscode, { x: 100, y: 50, width: 1200, height: 1400 }, { x: 100, y: 50, width: 1200, height: 500 }]) {
        // up and down VS Code's window, at a slant, there and back
        let n = T.clampInto({ x: host.x, y: host.y, ...size }, host, scale), l = T.layoutIn(n, host, scale), sides = new Set([l.side]);
        for (let i = 0; i < 4 * (host.height / step); i++) {
            const dy = (Math.floor(i / (host.height / step)) % 2 ? -1 : 1) * step;
            const next = T.clampInto({ ...n, x: n.x + step / 3, y: n.y + dy }, host, scale);
            const l2 = T.layoutIn(next, host, scale, l.side);
            const was = drawnAt(l.stage, l2.bounds), is = { x: next.x + next.width, y: next.y + next.height };
            assert.ok(Math.abs(was.x - is.x) <= step && Math.abs(was.y - is.y) <= step, JSON.stringify({ host, n, next, l, l2, was, is }));
            n = next; l = l2; sides.add(l.side);
        }
        if (host.height === 800) assert.deepEqual([...sides].sort(), ["above", "below"], "the chat changed sides on the way");
    }
});

test("by VS Code's left side, the chat stretches right of Clawd, and that side of it holds", () => {
    const n = T.clampInto({ x: -5000, y: 500, ...size }, vscode, scale);
    const l = T.layoutIn(n, vscode, scale);
    assert.equal(l.bounds.x, vscode.x);
    assert.equal(l.bounds.width, size.width);
    assert.ok(l.stage.right > 0);
    assert.equal(l.held, "l");
});

test("near VS Code's top, the chat goes below Clawd, and comes back above only once it clearly fits there", () => {
    const high = T.clampInto({ x: 500, y: -5000, ...size }, vscode, scale);
    const l = T.layoutIn(high, vscode, scale);
    assert.equal(l.side, "below");
    // from the top of the stage (but for its empty part above VS Code's top), the chat's whole height
    assert.equal(l.bounds.y + l.bounds.height, high.y + high.height - 64 * scale + size.height);
    assert.equal(l.held, "");

    // just past the point where it fits above: it stays below, and goes above a bit further down
    const tall = { x: 100, y: 50, width: 1200, height: 1400 };
    const fits = { x: 500, y: tall.y, ...size };
    assert.equal(T.layoutIn(fits, tall, scale, "above").side, "above");
    assert.equal(T.layoutIn(fits, tall, scale, "below").side, "below");
    assert.equal(T.layoutIn({ ...fits, y: tall.y + 30 }, tall, scale, "below").side, "above");
    // and the other way, it goes below as soon as it doesn't fit above
    assert.equal(T.layoutIn({ ...fits, y: tall.y - 1 }, tall, scale, "above").side, "below");
    // while the writer resizes the chat, it stays where it is
    assert.equal(T.layoutIn(high, vscode, scale, "above", true).side, "above");
});

test("in a VS Code window too short for the chat either way, it takes the side with more room, and that side holds", () => {
    const short = { x: 100, y: 50, width: 1200, height: 500 };
    const low = T.layoutIn(T.clampInto({ x: 500, y: 5000, ...size }, short, scale), short, scale);
    assert.deepEqual([low.side, low.held, low.bounds.y], ["above", "t", short.y]);
    assert.ok(low.bounds.height < size.height);
    const high = T.layoutIn(T.clampInto({ x: 500, y: -5000, ...size }, short, scale), short, scale);
    assert.deepEqual([high.side, high.held], ["below", "b"]);
    assert.ok(within(high.bounds, short));
});

test("only a whole anchor is taken from the saved state", () => {
    assert.ok(T.isAnchor({ h: "right", dx: 72, v: "bottom", dy: 24 }));
    for (const bad of [null, {}, { h: "middle", dx: 1, v: "top", dy: 1 }, { h: "left", dx: "1", v: "top", dy: 1 }, { h: "left", dx: 1, v: "top" }]) {
        assert.equal(T.isAnchor(bad), false, JSON.stringify(bad));
    }
});

test("out of VS Code's panel, Clawd's feet go where they were on the screen, VS Code's zoom included", () => {
    // (as VS Code 1.150 reported it, zoomed in once, on a screen at 200%: the pointer at (125, 235)
    // in the page was at (1475, 553) on the screen, and the page's devicePixelRatio was 2.4)
    const seen = { sx: 1475, sy: 553, dx: 150 - 125, dy: 400 - 235, dpr: 2.4000000953674316 };
    const zoomed = T.arrivalFeet(seen, 2);
    assert.ok(Math.abs(zoomed.x - 1505) < 0.01 && Math.abs(zoomed.y - 751) < 0.01, JSON.stringify(zoomed));
    // unzoomed, the page's pixels are the screen's DIPs
    assert.deepEqual(T.arrivalFeet({ ...seen, dpr: 2 }, 2), { x: 1500, y: 718 });
    assert.deepEqual(T.arrivalFeet({ ...seen, dpr: 1.5 }, 1.5), { x: 1500, y: 718 });

    // his window around his feet: the stage at its bottom-right corner, his feet on its ground point
    const feet = { x: 1500, y: 718 };
    const n = T.aroundFeet(feet, size, scale);
    assert.equal(n.x + n.width - (T.STAGE.w - T.GROUND.x) * scale, feet.x);
    assert.equal(n.y + n.height - (T.STAGE.h - T.GROUND.y) * scale, feet.y);
    // in VS Code's window, that's where he stays
    const host = { x: 234, y: 190, width: 1452, height: 906 };
    assert.deepEqual(T.placeAt(T.anchorOf(n, host, scale), size, host, scale), n);
});

test("another size keeps his feet where they were, his body in VS Code's window", () => {
    const n = T.clampInto({ x: 500, y: 100, ...size }, vscode, scale);
    const feet = T.feetOf(n, scale);
    assert.deepEqual(T.aroundFeet(feet, size, scale), n);
    // bigger, with a bigger default window: the feet stay
    const big = { width: 520, height: 734 };
    const grown = T.clampInto(T.aroundFeet(feet, big, 6), vscode, 6);
    assert.deepEqual(T.feetOf(grown, 6), feet);
    // in the bottom-right corner at the smallest size, the biggest would stick out: he's moved in, no further
    const corner = T.placeAt(T.cornerAnchor(1), size, vscode, 1);
    const moved = T.clampInto(T.aroundFeet(T.feetOf(corner, 1), big, 6), vscode, 6);
    assert.equal(T.bodyOf(moved, 6).right, vscode.x + vscode.width);
    assert.equal(T.feetOf(moved, 6).y, T.feetOf(corner, 1).y);
});
