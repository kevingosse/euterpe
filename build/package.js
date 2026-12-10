// Packages Euterpe for a platform, with the Electron its avatar runs on and the koffi it calls the
// system with (overlay/host-window.js):
//   npm run package [-- --target <win32-x64|win32-arm64|darwin-x64|darwin-arm64|linux-x64|linux-arm64|all>] [--out <file or folder>]
// The target is this computer's by default. Electron's zip comes from its GitHub release (kept in
// .cache/electron), checked against the checksums pinned below, and goes into the package's
// electron/ folder: unpacked on Windows and Linux, with the overlay as its app; as the zip itself on
// macOS, where VS Code would install Electron.app's symlinks as plain files (the extension unpacks
// it at its first start: src/electronRuntime.ts). The platform's koffi.node comes from its npm
// package (kept in .cache/koffi), checked the same way, and goes into electron/koffi/.
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");
const { spawnSync } = require("child_process");
const { pipeline } = require("stream/promises");
const zlib = require("zlib");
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
const KOFFI_VERSION = "3.5.0";
/** SHA-256 of @koromix/koffi-<target>'s npm tarballs (whose sha512 the registry publishes). */
const KOFFI_SHA256 = {
    "darwin-arm64": "210e940fb9d3fbd0ccbf77feb6cb90cf14d8d389fe90be4a5aabb9d69c57c9df",
    "darwin-x64": "fa6822ff30992acdc70125c399449b3e7e51878789d28176a12c9429ffe550fe",
    "linux-arm64": "364598d9cf564218dbf915688c5e9362445247c9e494ad6e3dc8be17c7b8cd0a",
    "linux-x64": "4ac8ca884adf1091cce44e7be79ac3772ff3a81541ae03a00f8d65ebb6da2996",
    "win32-arm64": "99977d0b6c1b383c2487369f367459764d5674faff37473aac80303a719421f2",
    "win32-x64": "76b640135c29775b5807fff29f977e0bea099b26844381e55439a7861aacdf55",
};
const CACHE = path.join(ROOT, ".cache", "electron");
const KOFFI_CACHE = path.join(ROOT, ".cache", "koffi");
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

/** The pinned koffi package for target, from the cache or the npm registry. */
async function koffiTarball(target) {
    const name = `koffi-${target}-${KOFFI_VERSION}.tgz`;
    const file = path.join(KOFFI_CACHE, name);
    if (fs.existsSync(file) && sha256Of(file) === KOFFI_SHA256[target]) return file;
    fs.mkdirSync(KOFFI_CACHE, { recursive: true });
    const url = `https://registry.npmjs.org/@koromix/koffi-${target}/-/${name}`;
    console.log(`downloading ${url}`);
    const part = `${file}.part`;
    const sha = await fetchTo(url, part);
    if (sha !== KOFFI_SHA256[target]) {
        fs.rmSync(part, { force: true });
        throw new Error(`${name}'s checksum doesn't match the one pinned in build/package.js`);
    }
    fs.renameSync(part, file);
    return file;
}

/** A file's bytes out of a .tgz (a plain ustar archive, as npm makes them). */
function fromTarball(tgz, wanted) {
    const tar = zlib.gunzipSync(fs.readFileSync(tgz));
    const text = (at, len) => tar.subarray(at, at + len).toString("utf8").replace(/\0.*$/s, "");
    for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
        const name = [text(at + 345, 155), text(at, 100)].filter(Boolean).join("/");
        const size = parseInt(text(at + 124, 12).trim() || "0", 8);
        if (name === wanted) return tar.subarray(at + 512, at + 512 + size);
        at += 512 + Math.ceil(size / 512) * 512;
    }
    throw new Error(`${wanted} isn't in ${path.basename(tgz)}`);
}

/** koffi for target, in electron/koffi/: its native module (all of it the overlay loads), and its licence. */
async function stageKoffi(target) {
    const dir = path.join(STAGE, "koffi");
    fs.mkdirSync(dir, { recursive: true });
    const node = fromTarball(await koffiTarball(target), `package/${target.replace("-", "_")}/koffi.node`);
    fs.writeFileSync(path.join(dir, "koffi.node"), node, { mode: 0o755 });
    fs.copyFileSync(path.join(ROOT, "node_modules", "koffi", "LICENSE.txt"), path.join(dir, "LICENSE.txt"));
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
    await stageKoffi(target);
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
    if (PKG.devDependencies.koffi !== KOFFI_VERSION) {
        fail(`package.json's koffi (${PKG.devDependencies.koffi}) isn't the one packaged (${KOFFI_VERSION}): change both, and the checksums`);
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
