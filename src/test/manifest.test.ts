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
