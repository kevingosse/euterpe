import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { panelHtml, PanelInit } from "../panelPage";
import { Scene } from "../presence";

// The overlay's own page, as the panel shows it.
const PAGE = fs.readFileSync(path.join(__dirname, "..", "..", "overlay", "renderer", "index.html"), "utf8");
const uri = (f: string) => `https://webview.test/renderer/${f}`;
const INIT: PanelInit = { params: "scale=3&accent=%23D1B06E", mascot: null, fallback: null, spot: { fx: 0.25, fy: 1 } };
const scripts = (html: string) => [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ attrs: m[1], body: m[2] }));

test("the panel's page loads its files from the webview's addresses, under the webview's policy", () => {
    const html = panelHtml(PAGE, uri, "https://webview.test", INIT);
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? "";
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src https:\/\/webview\.test;/);
    // (no socket: the panel talks through VS Code's messages)
    assert.doesNotMatch(csp, /connect-src|ws:|'unsafe-eval'/);
    assert.equal(html.match(/Content-Security-Policy/g)?.length, 1);
    assert.match(html, /href="https:\/\/webview\.test\/renderer\/style\.css"/);
    for (const s of scripts(html).filter((x) => / src=/.test(x.attrs))) {
        assert.match(s.attrs, /src="https:\/\/webview\.test\/renderer\/[\w./-]+\.js"/);
    }
});

test("panel.js comes first, after what the page knows when it opens, and nothing else is inline", () => {
    const html = panelHtml(PAGE, uri, "https://webview.test", INIT);
    const all = scripts(html);
    assert.equal(all[0].attrs, ' type="application/json" id="euterpe-init"');
    assert.deepEqual(JSON.parse(all[0].body), INIT);
    assert.match(all[1].attrs, /renderer\/panel\.js"/);
    assert.match(all[2].attrs, /renderer\/clawd\/core\.js"/);
    assert.match(all[all.length - 1].attrs, /renderer\/app\.js"/);
    assert.equal(all.filter((s) => s.body.trim()).length, 1);
    assert.equal(all.filter((s) => /panel\.js/.test(s.attrs)).length, 1);
});

test("a mascot's text can't close the block it's in", () => {
    const pack = { name: "</script><script>alert(1)</script>" };
    const html = panelHtml(PAGE, uri, "https://webview.test", { ...INIT, mascot: { id: "x", pack } });
    const init = scripts(html)[0];
    assert.doesNotMatch(init.body, /<\/script/i);
    assert.deepEqual((JSON.parse(init.body) as PanelInit).mascot?.pack, pack);
});

test("the scene a body leaves is the one the next one starts from", () => {
    const scene = new Scene();
    scene.record({ type: "mind", expression: "happy", action: null, say: "Hey you.", notes: 2 });
    scene.record({ type: "user-echo", text: "Is the intro too long?" });
    scene.record({ type: "status", state: "thinking" });
    const snap = scene.snapshot();
    assert.equal(snap.type, "history");
    if (snap.type !== "history") { return; }
    assert.deepEqual(snap.rows, [{ kind: "euterpe", text: "Hey you." }, { kind: "user", text: "Is the intro too long?" }]);
    assert.equal(snap.notes, 2);
    assert.equal(snap.expression, "happy");
    assert.equal(snap.thinking, true);
});
