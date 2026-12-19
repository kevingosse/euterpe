import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));

// VS Code's rule (its icons extension point): at least two segments, component-iconname. One id that breaks it and
// VS Code drops the whole list, saying so only in its log: whatever wears one of them goes blank.
test("Euterpe's icons have ids VS Code takes, and what wears one names one of them", () => {
    const ids = Object.keys(manifest.contributes.icons);
    for (const id of ids) { assert.match(id, /^[A-Za-z0-9]+(-[A-Za-z0-9]+)+$/); }
    const worn = [...JSON.stringify(manifest.contributes).matchAll(/\$\((euterpe[^)]*)\)/g)].map((m) => m[1]);
    assert.ok(worn.length > 0);
    for (const id of worn) { assert.ok(ids.includes(id), `$(${id}) isn't one of Euterpe's icons`); }
});

// A file in media/ the code names (`"media", "icon.png"`, or one built from a template) that isn't there: VS Code
// shows nothing in its place, and says nothing.
test("the media files the extension names are there, and in the package", () => {
    const root = path.join(__dirname, "..", "..");
    const media = fs.readdirSync(path.join(root, "media"));
    const shipped = fs.readFileSync(path.join(root, ".vscodeignore"), "utf8");
    const src = path.join(root, "src");
    const named: string[] = [];
    for (const f of fs.readdirSync(src).filter((n) => n.endsWith(".ts"))) {
        const text = fs.readFileSync(path.join(src, f), "utf8");
        for (const m of text.matchAll(/"media",\s*(["`])([^"`]+)\1/g)) {
            // (a template: some file of its shape)
            const shape = new RegExp(`^${m[2].split(/\$\{[^}]*\}/).map((s) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&")).join(".+")}$`);
            const found = media.filter((n) => shape.test(n));
            assert.ok(found.length > 0, `${f} names media/${m[2]}, which isn't there`);
            for (const n of found) { assert.ok(shipped.includes(`!media/${n}`), `media/${n} isn't in the package (.vscodeignore)`); }
            named.push(m[2]);
        }
    }
    assert.ok(named.includes("icon.png"));
});
