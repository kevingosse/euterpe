// Where Euterpe stands when it stays in VS Code's window (main.js, "staying in VS Code's window"):
// its body inside that window, and, when the window moves or changes size, at the same distance
// from its nearest sides. Plain geometry in screen DIPs, for the tests too.
//
// The overlay window's bottom-right corner holds the stage, 80 × 64 art pixels of `scale` DIPs (in
// its natural bounds: see layoutIn). A body fills at most its middle 48 columns, from row 11 to row
// 58 (mascot packs are at most 48 wide and 46 tall, standing on row 57: renderer/clawd/pack.js), so
// the stage may stick out of VS Code's window by its empty part, never by the body.
"use strict";

const STAGE = { w: 80, h: 64 };
/** Where the body stands on the stage (its feet: renderer/clawd/stage.js's gx, gy). */
const GROUND = { x: 40, y: 57 };
const BODY = { left: 16, right: 16, top: 11, bottom: 6 };

/** The body's box for a window at `b` ({ x, y, width, height }). */
function bodyOf(b, scale) {
    const right = b.x + b.width, bottom = b.y + b.height;
    return {
        left: right - (STAGE.w - BODY.left) * scale, right: right - BODY.right * scale,
        top: bottom - (STAGE.h - BODY.top) * scale, bottom: bottom - BODY.bottom * scale,
    };
}

/** How far the window's right and bottom edges may go, its body staying in `host`. */
function limits(host, scale) {
    return {
        minRight: host.x + (STAGE.w - BODY.left) * scale, maxRight: host.x + host.width + BODY.right * scale,
        minBottom: host.y + (STAGE.h - BODY.top) * scale, maxBottom: host.y + host.height + BODY.bottom * scale,
    };
}

/** `b` moved (not resized) as little as needed for its body to be in `host`. In a window too small for it, the body keeps to its right and bottom. */
function clampInto(b, host, scale) {
    const l = limits(host, scale);
    const right = Math.min(Math.max(b.x + b.width, l.minRight), l.maxRight);
    const bottom = Math.min(Math.max(b.y + b.height, l.minBottom), l.maxBottom);
    return { x: Math.round(right - b.width), y: Math.round(bottom - b.height), width: b.width, height: b.height };
}

/** Where the body is in `host`: its distance from the nearer side, horizontally and vertically. */
function anchorOf(b, host, scale) {
    const body = bodyOf(b, scale);
    const left = (body.left + body.right) / 2 < host.x + host.width / 2;
    const top = (body.top + body.bottom) / 2 < host.y + host.height / 2;
    return {
        h: left ? "left" : "right", dx: Math.round(left ? body.left - host.x : host.x + host.width - body.right),
        v: top ? "top" : "bottom", dy: Math.round(top ? body.top - host.y : host.y + host.height - body.bottom),
    };
}

/** The window of `size` with its body where `anchor` says in `host` (and in it). */
function placeAt(anchor, size, host, scale) {
    const right = anchor.h === "left"
        ? host.x + anchor.dx + (STAGE.w - BODY.left) * scale
        : host.x + host.width - anchor.dx + BODY.right * scale;
    const bottom = anchor.v === "top"
        ? host.y + anchor.dy + (STAGE.h - BODY.top) * scale
        : host.y + host.height - anchor.dy + BODY.bottom * scale;
    return clampInto({ x: right - size.width, y: bottom - size.height, ...size }, host, scale);
}

/**
 * Clawd's feet on the screen (DIPs) for an arrival from VS Code's panel (main.js): a screen point
 * the page saw the pointer at (sx, sy), plus the way from it to his feet in the page's CSS pixels
 * (dx, dy), which VS Code's zoom scales: the page's devicePixelRatio over the screen's scale factor.
 */
function arrivalFeet(a, scaleFactor) {
    let zoom = a.dpr / (scaleFactor || 1);
    if (Math.abs(zoom - 1) < 0.02) zoom = 1;
    return { x: a.sx + a.dx * zoom, y: a.sy + a.dy * zoom };
}

/** The window's natural bounds of `size` with Clawd's feet at `f`. */
function aroundFeet(f, size, scale) {
    return { x: Math.round(f.x + (STAGE.w - GROUND.x) * scale - size.width), y: Math.round(f.y + (STAGE.h - GROUND.y) * scale - size.height), ...size };
}

/** Where Clawd's feet are for natural bounds `b`. */
function feetOf(b, scale) {
    return { x: b.x + b.width - (STAGE.w - GROUND.x) * scale, y: b.y + b.height - (STAGE.h - GROUND.y) * scale };
}

/** The bottom-right corner, as on a screen (main.js's cornerBounds): the window 8 DIPs from the right side, on the bottom. */
function cornerAnchor(scale) {
    return { h: "right", dx: 8 + BODY.right * scale, v: "bottom", dy: BODY.bottom * scale };
}

// The chat and the bubble stay in VS Code's window too. The window holding them is as it would be
// with Clawd at its bottom-right corner (its "natural" bounds, which the functions above move),
// unless that sticks out of VS Code's: then it's moved sideways into it, and the chat goes below
// Clawd when there's no room above him. The page draws Clawd where he is in it.
//
// The window has room for the chat below Clawd as well as above him (as far as VS Code's window
// goes), so the chat changing sides only redraws the page. The window never moves at the same time
// as the page moves Clawd in it: the system shows the window where it goes at once, and the page,
// told later, would draw Clawd off for a frame (a jump while he was dragged across the point of
// flipping). For the same reason the page measures where he is from the window's edge that moves
// with him: its top when its bottom is held by VS Code's, else its bottom.
const FLIP_SLACK = 24;   // DIPs the chat stays on its side past the point of flipping, not to flip back and forth

/**
 * The window for natural bounds `n` (Clawd's body in `host`) in `host`: { bounds, stage: { right,
 * bottom } or { right, top } (from the window's right and bottom or top edges to the stage's,
 * positive inward), side: "above" or "below" (the chat, from Clawd), held: the sides of the chat
 * VS Code's window holds there, which don't resize ("l", "r", "t", "b") }. `side` is the chat's
 * side so far: kept if `keep` (while the writer resizes the chat), else left only when the other
 * side has room it hasn't.
 */
function layoutIn(n, host, scale, side = "above", keep = false) {
    const cx = n.x + n.width, cy = n.y + n.height;
    const right = host.x + host.width, bottom = host.y + host.height;
    // across: where it is, or moved into VS Code's window
    const width = Math.min(n.width, host.width);
    const x = Math.max(host.x, Math.min(n.x, right - width));
    // up and down: the chat above Clawd if it fits, else below him if it fits there, else on the side with more room
    const stageTop = cy - STAGE.h * scale;
    const roomAbove = Math.min(n.height, cy - host.y), roomBelow = Math.min(n.height, bottom - stageTop);
    if (!keep) {
        side = side === "below"
            ? (cy - n.height >= host.y + FLIP_SLACK || roomAbove > roomBelow + FLIP_SLACK ? "above" : "below")
            : (roomAbove < n.height && roomBelow > roomAbove ? "below" : "above");
    }
    // room for the chat on both sides
    const top = Math.max(host.y, cy - n.height), end = Math.min(bottom, stageTop + n.height);
    const held = (x > n.x ? "l" : "") + (x + width < cx ? "r" : "")
        + (side === "above" && cy - n.height < host.y ? "t" : "") + (side === "below" && stageTop + n.height > bottom ? "b" : "");
    const fromTop = end === bottom && top > host.y;
    return {
        bounds: { x, y: top, width, height: Math.max(1, end - top) },
        stage: fromTop ? { right: x + width - cx, top: stageTop - top } : { right: x + width - cx, bottom: end - cy },
        side, held,
    };
}

/** A saved anchor, if it is one. */
function isAnchor(a) {
    return !!a && (a.h === "left" || a.h === "right") && (a.v === "top" || a.v === "bottom")
        && Number.isFinite(a.dx) && Number.isFinite(a.dy);
}

module.exports = { STAGE, BODY, bodyOf, limits, clampInto, anchorOf, placeAt, cornerAnchor, layoutIn, isAnchor, GROUND, arrivalFeet, aroundFeet, feetOf };
