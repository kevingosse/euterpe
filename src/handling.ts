// What the writer does to Euterpe's body with the mouse: carries it somewhere, shakes it. The body
// reacts by itself (overlay/renderer/clawd/director.js); the mind hears of it at its next look, in a
// "since your last look:" line, and is woken for it now and then. Those wake-ups are a cost throttle,
// like the sensors': whether it's worth a word is the mind's call. vscode-free, for the tests.

import { formatDuration } from "./perception";
import { Whereabouts } from "./protocol";

/** No two wake-ups for the writer's hands closer than this. */
export const HANDLED_GAP_MS = 45_000;
/** Moves without a shake wake the mind this many times a session at most; later ones wait for its next look. */
export const MOVE_WAKES = 3;
/** Within this share of the room from a side, Euterpe is at that side. */
const SIDE = 0.08;

interface Handled {
    shaken: boolean;
    to: Whereabouts | null;
    /** When it last happened (ms). */
    at: number;
}

/** What the writer did to Euterpe's body that the mind hasn't heard yet, and when to wake it for it. */
export class Handling {
    /** A new object at each change: a look that took one in clears it only if nothing happened since. */
    private news: Handled | null = null;
    private lastWake = -Infinity;
    private moveWakes = 0;

    constructor(private readonly platform: string = process.platform) {}

    /** The writer put Euterpe down, shaken or somewhere new: whether to wake the mind for it now. */
    carried(shaken: boolean, to: Whereabouts | null, now: number): boolean {
        if (!shaken && !to) { return false; }
        const before = this.news;
        this.news = { shaken: shaken || !!before?.shaken, to: to ?? before?.to ?? null, at: now };
        if (now - this.lastWake < HANDLED_GAP_MS || (!shaken && this.moveWakes >= MOVE_WAKES)) { return false; }
        if (!shaken) { this.moveWakes++; }
        this.lastWake = now;
        return true;
    }

    /** The line for the mind's next look, if there's news; heard() once that look went through. */
    pending(now: number): { line: string; heard: () => void } | null {
        const news = this.news;
        if (!news) { return null; }
        return {
            line: describeHandled(news, now, this.platform),
            heard: () => { if (this.news === news) { this.news = null; } },
        };
    }
}

function describeHandled(h: Handled, now: number, platform: string): string {
    const where = h.to ? describeWhereabouts(h.to, platform) : "";
    const what = h.shaken && h.to ? `shook you dizzy and carried you to ${where}`
        : h.shaken ? "picked you up and shook you dizzy"
        : `carried you to ${where}`;
    const age = now - h.at;
    return `the writer ${what} (${age < 5_000 ? "just now" : `${formatDuration(age)} ago`}).`;
}

/** Where Euterpe stands, in words: "the top-right corner of VS Code's window, next to its close button". */
export function describeWhereabouts(w: Whereabouts, platform: string = process.platform): string {
    const room = w.in === "window" ? "VS Code's window" : w.in === "panel" ? "the panel you stand in" : w.newScreen ? "another screen" : "the screen";
    const v = w.top < SIDE ? "top" : w.bottom > 1 - SIDE ? "bottom" : null;
    const h = w.left < SIDE ? "left" : w.right > 1 - SIDE ? "right" : null;
    if (v && h) {
        // VS Code's window buttons: on the left on macOS, on the right elsewhere
        const close = w.in === "window" && v === "top" && h === (platform === "darwin" ? "left" : "right");
        return `the ${v}-${h} corner of ${room}${close ? ", next to its close button" : ""}`;
    }
    const cx = (w.left + w.right) / 2, cy = (w.top + w.bottom) / 2;
    const across = cx < 0.4 ? "left" : cx > 0.6 ? "right" : null;
    const down = cy < 0.4 ? "top" : cy > 0.6 ? "bottom" : null;
    if (v) { return `the ${v} of ${room}${across ? `, toward the ${across}` : ""}`; }
    if (h) { return `the ${h} side of ${room}${down ? `, toward the ${down}` : ""}`; }
    if (!across && !down) { return `the middle of ${room}${w.in === "window" ? ", where their text usually is" : ""}`; }
    return `the ${down === "top" ? "upper" : down === "bottom" ? "lower" : "middle"} ${across ?? "middle"} of ${room}`;
}

/** A place, as the overlay says it, if it is one: fractions are kept within the room. */
export function validWhereabouts(w: unknown): Whereabouts | null {
    if (!w || typeof w !== "object") { return null; }
    const o = w as Record<string, unknown>;
    if (o.in !== "window" && o.in !== "panel" && o.in !== "screen") { return null; }
    const box = [o.left, o.top, o.right, o.bottom];
    if (!box.every((v) => typeof v === "number" && Number.isFinite(v))) { return null; }
    const [left, top, right, bottom] = (box as number[]).map((v) => Math.max(0, Math.min(1, v)));
    return { in: o.in, left, top, right, bottom, ...(o.newScreen === true ? { newScreen: true } : {}) };
}
