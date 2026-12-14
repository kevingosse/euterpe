// Waits until a store serves a version for every platform a release has a package for:
//   node build/published.js <marketplace|open-vsx> <version> <folder of the release's .vsix files>
// A store shows a version only once its scans are done, and vsce has reported a platform as
// published that the Marketplace never got (microsoft/vscode-vsce#1354): publish.yml's last word.
"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const PKG = require("../package.json");
const ID = `${PKG.publisher}.${PKG.name}`;
const MINUTES = 40;

function fail(msg, code = 1) {
    console.error(msg);
    process.exit(code);
}

const [store, version, folder] = process.argv.slice(2);
if (!["marketplace", "open-vsx"].includes(store) || !version || !folder) {
    fail("usage: node build/published.js <marketplace|open-vsx> <version> <folder of .vsix files>", 2);
}
const named = new RegExp(`^${PKG.name}-(.+)-${version.replace(/\./g, "\\.")}\\.vsix$`);
const targets = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).map((f) => named.exec(f)?.[1]).filter(Boolean).sort();
if (!targets.length) fail(`no ${PKG.name}-<platform>-${version}.vsix in ${folder}`, 2);

/** The platforms the Marketplace lists the version for (none while it can't be asked). */
function onMarketplace() {
    const vsce = path.join(__dirname, "..", "node_modules", "@vscode", "vsce", "vsce");
    return new Promise((resolve) => {
        execFile(process.execPath, [vsce, "show", ID, "--json"], { maxBuffer: 64 << 20 }, (err, out) => {
            if (err) { resolve([]); return; }
            try {
                resolve(JSON.parse(out).versions.filter((v) => v.version === version).map((v) => v.targetPlatform));
            } catch {
                resolve([]);
            }
        });
    });
}

/** The platforms Open VSX serves the version for. */
async function onOpenVsx() {
    const found = [];
    for (const t of targets) {
        try {
            const res = await fetch(`https://open-vsx.org/api/${PKG.publisher}/${PKG.name}/${t}/${version}`);
            if (res.ok) found.push(t);
        } catch {
            // (asked again next time)
        }
    }
    return found;
}

async function main() {
    const deadline = Date.now() + MINUTES * 60_000;
    for (;;) {
        const found = store === "marketplace" ? await onMarketplace() : await onOpenVsx();
        const missing = targets.filter((t) => !found.includes(t));
        if (!missing.length) {
            console.log(`${ID} ${version} is on ${store} for ${targets.join(", ")}.`);
            return;
        }
        if (Date.now() > deadline) {
            const where = store === "marketplace"
                ? `marketplace.visualstudio.com/manage says why (a version still in its scan, or rejected); running publish.yml again sends what's missing`
                : `open-vsx.org/extension/${PKG.publisher}/${PKG.name} says why (a version under review waits for Open VSX's admins)`;
            console.error(`::error::After ${MINUTES} minutes, ${store} still has no ${ID} ${version} for ${missing.join(", ")}: ${where}.`);
            // (not process.exit: on Windows, exiting under fetch's open connections trips a libuv assertion)
            process.exitCode = 1;
            return;
        }
        console.log(`waiting for ${missing.join(", ")}`);
        await new Promise((r) => setTimeout(r, 60_000));
    }
}

main().catch((err) => {
    console.error(err.stack || String(err));
    process.exitCode = 1;
});
