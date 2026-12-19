import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import { test } from "node:test";
import { ACCENT_DEFAULT } from "../settingsModel";

// Euterpe's colour (overlay/renderer/accent.js) is browser script, run here as the pages load it.
const ROOT = path.join(__dirname, "..", "..");
function accent(): any {
    const window: any = {};
    vm.runInContext(fs.readFileSync(path.join(ROOT, "overlay", "renderer", "accent.js"), "utf8"), vm.createContext({ window }), { filename: "accent.js" });
    return window.Accent;
}
const A = accent();
const INK = "#2B2233", CREAM = "#FFF5E2";
const ratio = (a: string, b: string): number => A.contrast(A.parse(a), A.parse(b));
const css = (hex: string) => `rgb(${A.parse(hex).join(", ")})`;

/** Colours across the wheel, light to dark, greys and the extremes among them. */
function swatches(): string[] {
    const out: string[] = [];
    for (let h = 0; h < 360; h += 30) {
        for (const l of [0.15, 0.35, 0.5, 0.65, 0.85]) {
            for (const s of [0, 0.5, 1]) {
                const k = (n: number) => (n + h / 30) % 12;
                const a = s * Math.min(l, 1 - l);
                const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
                out.push("#" + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join(""));
            }
        }
    }
    return [...out, "#000000", "#FFFFFF", ACCENT_DEFAULT];
}

test("the colour when none is set is the papyrus of Euterpe's icon, as package.json and the settings have it", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const setting = manifest.contributes.configuration.map((s: any) => s.properties["euterpe.accentColor"]).find(Boolean);
    assert.equal(A.DEFAULT, ACCENT_DEFAULT);
    assert.equal(setting.default, ACCENT_DEFAULT);
    const icons = fs.readFileSync(path.join(ROOT, "media", "build-icons.js"), "utf8");
    assert.match(icons, /"icon\.png": palette\(\[0xd1, 0xb0, 0x6e\]/, "the icon's tile");
    assert.equal(ACCENT_DEFAULT, "#D1B06E");
});

test("in the overlay, what's written on or in each shade reads, whatever the colour", () => {
    for (const c of swatches()) {
        const s = A.overlay(c);
        assert.ok(ratio(s["--accent"], s["--on-accent"]) >= 4.5, `${c}: a button's words`);
        assert.ok([INK, CREAM].includes(s["--on-accent"]), `${c}: ink or cream words`);
        assert.ok(ratio(s["--accent-lt"], INK) >= 4.5, `${c}: links on the ink, ink words pointed at`);
        assert.ok(ratio(s["--accent-dk"], CREAM) >= 4.5, `${c}: the chat's header, links in the bubble`);
        assert.ok(ratio(s["--accent-user"], CREAM) >= 7, `${c}: the writer's messages`);
    }
});

test("in the settings window, on a dark editor or a light one, what's written reads, and what marks a choice shows", () => {
    for (const bg of ["#1F1F1F", "#1E1E1E", "#002B36", "#FFFFFF", "#F3F3F3", "#FDF6E3"]) {
        for (const c of swatches()) {
            const s = A.page(c, css(bg));
            assert.ok(ratio(s["--accent"], bg) >= 3, `${c} on ${bg}: frames and marks`);
            assert.ok(ratio(s["--accent-text"], bg) >= 4.5, `${c} on ${bg}: small words`);
            assert.ok(ratio(s["--accent-strong"], s["--on-accent"]) >= 4.5, `${c} on ${bg}: a button's words`);
        }
    }
});

test("a colour that reads already is taken as it is: the papyrus has ink words, deeper only as small words on a light editor", () => {
    assert.deepEqual(A.overlay(ACCENT_DEFAULT)["--accent"], ACCENT_DEFAULT);
    assert.equal(A.overlay(ACCENT_DEFAULT)["--on-accent"], INK);
    const dark = A.page(ACCENT_DEFAULT, "rgb(31, 31, 31)"), light = A.page(ACCENT_DEFAULT, "rgb(255, 255, 255)");
    assert.deepEqual([dark["--accent"], dark["--accent-text"], dark["--accent-strong"]], [ACCENT_DEFAULT, ACCENT_DEFAULT, ACCENT_DEFAULT]);
    assert.equal(light["--accent-strong"], ACCENT_DEFAULT);
    assert.notEqual(light["--accent-text"], ACCENT_DEFAULT);
    // (a deep colour keeps cream words)
    assert.equal(A.overlay("#1557B0")["--on-accent"], CREAM);
});

test("what isn't a colour is the default's; an editor's background that can't be read is a dark one's", () => {
    for (const c of [undefined, null, "", "blue", "#12345", "#GGGGGG", "D1B06E"]) {
        assert.deepEqual(A.overlay(c), A.overlay(ACCENT_DEFAULT), String(c));
    }
    assert.deepEqual([...A.parse(" #d1b06e ")], [0xd1, 0xb0, 0x6e], "as settingsModel's colorValue reads it: trimmed, any case");
    assert.deepEqual(A.page("#336699", "rgba(0, 0, 0, 0)"), A.page("#336699", "rgb(31, 31, 31)"));
    assert.deepEqual(A.page("#336699", "transparent"), A.page("#336699", "rgb(31, 31, 31)"));
});
