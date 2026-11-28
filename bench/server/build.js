// The extension, as the bench runs it: src/extension.ts bundled as `npm run bundle` does, with a
// source map (so a dialog knows its line), and `vscode` left for the host to provide.
"use strict";

const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..");
const CACHE = path.join(REPO, "bench", ".cache");

async function buildExtension({ onLog = () => { } } = {}) {
    const esbuild = require(require.resolve("esbuild", { paths: [REPO] }));
    fs.mkdirSync(CACHE, { recursive: true });
    const outfile = path.join(CACHE, "extension.js");
    const started = Date.now();
    const result = await esbuild.build({
        entryPoints: [path.join(REPO, "src", "extension.ts")],
        bundle: true,
        platform: "node",
        target: "node20",
        format: "cjs",
        external: ["vscode", "original-fs", "bufferutil", "utf-8-validate"],
        sourcemap: "linked",
        sourcesContent: false,
        outfile,
        logLevel: "silent",
        absWorkingDir: REPO,
    });
    for (const w of result.warnings) { onLog(`esbuild: ${w.text}`); }
    onLog(`built the extension in ${Date.now() - started} ms`);
    return { bundle: outfile };
}

module.exports = { buildExtension, CACHE, REPO };
