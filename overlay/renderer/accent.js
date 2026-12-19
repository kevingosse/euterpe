// accent.js: Euterpe's colour (euterpe.accentColor), and the shades each page takes of it so that
// what's written on it, or in it, stays readable: the overlay's, on its ink and in its cream bubble
// (style.css), and the settings window's, on VS Code's editor in any theme (settings/settings.css).
// Browser script, for both pages (and the tests).
(function () {
    "use strict";
    /** Her icon's papyrus (media/build-icons.js): the colour when none is set, as package.json and src/settingsModel.ts have it. */
    const DEFAULT = "#D1B06E";
    const INK = [0x2b, 0x22, 0x33], CREAM = [0xff, 0xf5, 0xe2], BLACK = [0, 0, 0], WHITE = [0xff, 0xff, 0xff];

    /** "#RRGGBB" as [r, g, b]; null when it isn't one. */
    function parse(color) {
        const m = /^#([0-9a-f]{6})$/i.exec(String(color == null ? "" : color).trim());
        return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
    }
    /** A colour as the page computes it (rgb(…), rgba(…)); null when it isn't one, or can't be seen. */
    function parseComputed(css) {
        const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(String(css || "").trim());
        if (!m || (m[4] !== undefined && parseFloat(m[4]) === 0)) return null;
        return [+m[1], +m[2], +m[3]];
    }
    const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    const linear = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    /** WCAG's relative luminance. */
    const luminance = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
    /** WCAG's contrast ratio, from 1 to 21. */
    function contrast(a, b) {
        const x = luminance(a), y = luminance(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    }
    /** `c`, taken toward `to` only as far as it must go to stand `ratio` to 1 against `against` (all the way when even that won't). */
    function reach(c, to, against, ratio) {
        if (contrast(c, against) >= ratio) return c;
        if (contrast(to, against) < ratio) return to;
        let lo = 0, hi = 1;
        for (let i = 0; i < 24; i++) {
            const mid = (lo + hi) / 2;
            if (contrast(mix(c, to, mid), against) >= ratio) hi = mid; else lo = mid;
        }
        return mix(c, to, hi);
    }
    /** `c` to fill with, and the words on it: cream or ink, whichever reads better, the fill moved away from them (darker under cream, lighter under ink) till they read. */
    function filled(c) {
        const text = contrast(c, CREAM) >= contrast(c, INK) ? CREAM : INK;
        return { fill: reach(c, text === CREAM ? BLACK : WHITE, text, 4.5), text };
    }

    /** The overlay's shades: its chat is ink, its bubble cream. */
    function overlay(color) {
        const c = parse(color) || parse(DEFAULT);
        const f = filled(c);
        return {
            "--accent": hex(f.fill),                                            // buttons (their words: --on-accent), frames, marks
            "--on-accent": hex(f.text),
            "--accent-lt": hex(reach(mix(c, WHITE, 0.35), WHITE, INK, 4.5)),    // links on the ink; behind ink words, pointed at
            "--accent-dk": hex(reach(mix(c, BLACK, 0.3), BLACK, CREAM, 4.5)),   // the chat's header (cream words), links in the cream bubble
            "--accent-user": hex(reach(mix(c, INK, 0.6), INK, CREAM, 7)),       // the writer's messages (cream words)
        };
    }

    /** The settings window's shades, on VS Code's editor (`background`, as the page computes it). */
    function page(color, background) {
        const c = parse(color) || parse(DEFAULT);
        const bg = parseComputed(background) || [0x1f, 0x1f, 0x1f];
        // (lighter on a dark editor, darker on a light one)
        const away = contrast(bg, WHITE) >= contrast(bg, BLACK) ? WHITE : BLACK;
        const f = filled(c);
        return {
            "--accent": hex(reach(c, away, bg, 3)),            // frames and marks: 3 to 1 against the editor
            "--accent-text": hex(reach(c, away, bg, 4.5)),     // small words
            "--accent-strong": hex(f.fill),                    // behind words (--on-accent)
            "--on-accent": hex(f.text),
        };
    }

    window.Accent = { DEFAULT, parse, contrast, overlay, page };
})();
