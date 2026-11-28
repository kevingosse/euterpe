// Packages Euterpe for a platform, with the Electron its avatar runs on:
//   npm run package [-- --target <win32-x64|win32-arm64|darwin-x64|darwin-arm64|linux-x64|linux-arm64|all>] [--out <file or folder>]
// The target is this computer's by default. Electron's zip comes from its GitHub release (kept in
// .cache/electron), checked against the checksums pinned below, and goes into the package's
// electron/ folder: unpacked on Windows and Linux, with the overlay as its app; as the zip itself on
// macOS, where VS Code would install Electron.app's symlinks as plain files (the extension unpacks
// it at its first start: src/electronRuntime.ts).
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");
const { spawnSync } = require("child_process");
const { pipeline } = require("stream/promises");
const yauzl = require("yauzl");

const ROOT = path.join(__dirname, "..");
const PKG = require("../package.json");
const OVERLAY_PKG = require("../overlay/package.json");

const ELECTRON_VERSION = "44.4.5";
/** SHA-256 of the official zips, from the release's SHASUMS256.txt. */
const SHA256 = {
    "darwin-arm64": "a212eee63ba2f45fd83bd28f77a3e3313a336ad17a4c25adf617942eef5e0e2c",
    "darwin-x64": "778350cc572c36484dd56c130cae96ad1a9a5b695ba22dd06abd23ba0a46c9de",
    "linux-arm64": "3bf0acab49c4ea3c9283cdb86bf3dd7204bd52a6fba6c8ae51101bdba2adae0e",
    "linux-x64": "04586a0ec46c3283fbdaef85530f561f71f0b5e136ad0cb9ef63683615609780",
    "win32-arm64": "92c19d550a80a8bd62fc801325b8135d4c45733a7d7fac2b5d6b95f2eed71b5f",
    "win32-x64": "11c395820a5aaa8ebcc0686b476d0ac98a730274ebfbdc8cf5538a7c2815cb5d",
};
const CACHE = path.join(ROOT, ".cache", "electron");
const STAGE = path.join(ROOT, "electron");
const MAX_REDIRECTS = 5;

function option(name) {
    const args = process.argv.slice(2);
    const i = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
    if (i < 0) return null;
    return args[i].includes("=") ? args[i].slice(args[i].indexOf("=") + 1) : args[i + 1] ?? null;
}

function fail(msg) {
    console.error(`package: ${msg}`);
    process.exit(1);
}

/** Download url (following redirects) into file; resolves with the content's SHA-256. */
function fetchTo(url, file, redirects = 0) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": "euterpe-build" } }, (res) => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                if (redirects >= MAX_REDIRECTS) { reject(new Error("too many redirects")); return; }
                fetchTo(new URL(res.headers.location, url).toString(), file, redirects + 1).then(resolve, reject);
                return;
            }
            if (status !== 200) { res.resume(); reject(new Error(`HTTP ${status} for ${url}`)); return; }
            const hash = crypto.createHash("sha256");
            res.on("data", (chunk) => hash.update(chunk));
            pipeline(res, fs.createWriteStream(file)).then(() => resolve(hash.digest("hex")), reject);
        });
        req.setTimeout(60_000, () => req.destroy(new Error(`download stalled: ${url}`)));
        req.on("error", reject);
    });
}

function sha256Of(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** The pinned Electron zip for target, from the cache or its GitHub release. */
async function electronZip(target) {
    const name = `electron-v${ELECTRON_VERSION}-${target}.zip`;
    const file = path.join(CACHE, name);
    if (fs.existsSync(file) && sha256Of(file) === SHA256[target]) return file;
    fs.mkdirSync(CACHE, { recursive: true });
    const url = `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${name}`;
    console.log(`downloading ${url}`);
    const part = `${file}.part`;
    const sha = await fetchTo(url, part);
    if (sha !== SHA256[target]) {
        fs.rmSync(part, { force: true });
        throw new Error(`${name}'s checksum doesn't match the one pinned in build/package.js`);
    }
    fs.renameSync(part, file);
    return file;
}

/** Unpack a Windows or Linux Electron zip: files with their modes, and directories (it has no symlinks). */
function unzip(zip, dir) {
    return new Promise((resolve, reject) => {
        yauzl.open(zip, { lazyEntries: true }, (err, zipfile) => {
            if (err) { reject(err); return; }
            const bad = (e) => { zipfile.close(); reject(e); };
            zipfile.on("error", bad);
            zipfile.on("end", resolve);
            zipfile.on("entry", (entry) => {
                const dest = path.join(dir, entry.fileName);
                const mode = entry.externalFileAttributes >>> 16;
                const type = mode & 0o170000;
                if (entry.fileName.endsWith("/") || type === 0o040000) {
                    fs.mkdirSync(dest, { recursive: true });
                    zipfile.readEntry();
                    return;
                }
                if (type === 0o120000) { bad(new Error(`${entry.fileName} is a symlink, which a .vsix can't carry`)); return; }
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                zipfile.openReadStream(entry, (err, stream) => {
                    if (err) { bad(err); return; }
                    pipeline(stream, fs.createWriteStream(dest, { mode: (mode & 0o777) || 0o644 })).then(() => zipfile.readEntry(), bad);
                });
            });
            zipfile.readEntry();
        });
    });
}

/**
 * Electron for target, in electron/. Windows and Linux: unpacked, with the overlay as its app
 * (resources/app, whose package.json points at overlay/main.js; it bears the overlay's name, so the
 * overlay keeps its place in the writer's settings folder), and without default_app.asar, which
 * runs an app named on the command line instead. macOS: the zip.
 */
async function stage(target) {
    const zip = await electronZip(target);
    fs.rmSync(STAGE, { recursive: true, force: true });
    fs.mkdirSync(STAGE, { recursive: true });
    if (target.startsWith("darwin-")) {
        fs.copyFileSync(zip, path.join(STAGE, path.basename(zip)));
        return;
    }
    await unzip(zip, STAGE);
    fs.rmSync(path.join(STAGE, "resources", "default_app.asar"), { force: true });
    const app = path.join(STAGE, "resources", "app");
    fs.mkdirSync(app, { recursive: true });
    const main = path.relative(app, path.join(ROOT, "overlay", "main.js")).split(path.sep).join("/");
    fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({
        name: OVERLAY_PKG.name, version: OVERLAY_PKG.version, private: true, main,
    }, null, 2) + "\n");
}

function vsce(target, out) {
    const bin = path.join(ROOT, "node_modules", "@vscode", "vsce", "vsce");
    const r = spawnSync(process.execPath, [bin, "package", "--no-dependencies", "--target", target, "--out", out], { cwd: ROOT, stdio: "inherit" });
    if (r.status !== 0) fail(`vsce failed for ${target}`);
}

async function main() {
    if (PKG.devDependencies.electron !== ELECTRON_VERSION) {
        fail(`package.json's development Electron (${PKG.devDependencies.electron}) isn't the one packaged (${ELECTRON_VERSION}): change both, and the checksums`);
    }
    const asked = option("target") || `${process.platform}-${process.arch}`;
    const targets = asked === "all" ? Object.keys(SHA256) : asked.split(",");
    for (const t of targets) {
        if (!SHA256[t]) fail(`no Electron for ${t}: one of ${Object.keys(SHA256).join(", ")}, or all`);
        // On Windows, files have no executable bit for vsce to keep.
        if (t.startsWith("linux-") && process.platform === "win32") fail(`a Linux package can only be made on Linux or macOS (its executables need their modes)`);
    }
    const out = option("out");
    const single = targets.length === 1 && out && out.endsWith(".vsix");
    if (out && !single) fs.mkdirSync(out, { recursive: true });
    for (const t of targets) {
        await stage(t);
        vsce(t, single ? out : path.join(out || ROOT, `${PKG.name}-${t}-${PKG.version}.vsix`));
    }
}

main().catch((err) => fail(err.message));
