// The Electron build the overlay runs on. Each platform's .vsix carries its own (build/package.js),
// in the extension's electron/ folder: unpacked on Windows and Linux, with the overlay as its app;
// as Electron's zip on macOS, since VS Code installs an extension's symlinks as plain files, and
// Electron.app is made of them. That zip is unpacked once into the extension's global storage, at
// the first start. Pure node, vscode-free, so it can be unit-tested.

import * as crypto from "crypto";
import * as nodeFs from "fs";
import * as path from "path";
import { pipeline } from "stream/promises";
import * as yauzl from "yauzl";

/**
 * fs without Electron's asar support. VS Code's extension host runs on Electron, whose fs takes a
 * path ending in .asar for an archive to look into: Electron's own zip carries
 * resources/default_app.asar, which can't be written through it (unpacking hung there for good),
 * and stats as a directory, so a build can't be removed through it either. Plain Node (tests, CI)
 * has no original-fs, and needs none.
 */
const fs: typeof nodeFs = (() => {
    try { return require("original-fs"); } catch { return nodeFs; }
})();

/** The extension's folder that carries Electron. */
export const BUNDLE_DIR = "electron";

/** Written last into an unpacked build: its presence means the build is complete. */
const READY = ".euterpe-ready";

/** The executable inside an Electron build (unpacked, or a dev checkout's node_modules/electron/dist). */
export function executableIn(dir: string, platform: string = process.platform): string {
    if (platform === "win32") { return path.join(dir, "electron.exe"); }
    if (platform === "darwin") { return path.join(dir, "Electron.app", "Contents", "MacOS", "Electron"); }
    return path.join(dir, "electron");
}

/** Electron's zip, carried by the extension, and where it's unpacked to (macOS). */
export interface Packed {
    zip: string;
    /** In the extension's global storage, named after the zip ("electron-v44.4.5-darwin-arm64"). */
    dir: string;
    exe: string;
}

/** What the extension carries: Electron ready to run, its zip to unpack first, or nothing (a package made for no platform). */
export type Bundled = { kind: "exe"; exe: string } | ({ kind: "zip" } & Packed) | null;

export function bundledElectron(extensionRoot: string, storageDir: string, platform: string = process.platform): Bundled {
    const dir = path.join(extensionRoot, BUNDLE_DIR);
    const exe = executableIn(dir, platform);
    if (fs.existsSync(exe)) { return { kind: "exe", exe }; }
    let zip: string | undefined;
    try { zip = fs.readdirSync(dir).find((n) => /^electron-v.+\.zip$/.test(n)); } catch { /* none */ }
    if (!zip) { return null; }
    const into = path.join(storageDir, zip.replace(/\.zip$/, ""));
    return { kind: "zip", zip: path.join(dir, zip), dir: into, exe: executableIn(into, platform) };
}

export interface ElectronSources {
    /** euterpe.electronPath: an Electron executable the writer points at ("" = none). */
    override: string;
    /** The extension's directory: the Electron it carries, or a development checkout's in node_modules. */
    extensionRoot: string;
    /** The extension's global storage, where the macOS build is unpacked. */
    storageDir: string;
    platform?: string;
}

/**
 * The Electron to run: the writer's own, a development checkout's, or the one the extension
 * carries. Null when there's none, or the carried zip isn't unpacked yet.
 */
export function findElectron(s: ElectronSources): string | null {
    const platform = s.platform ?? process.platform;
    if (s.override.trim()) {
        const exe = s.override.trim();
        if (!fs.existsSync(exe)) {
            throw new Error(`euterpe.electronPath points to ${exe}, which doesn't exist.`);
        }
        return exe;
    }
    const dev = executableIn(path.join(s.extensionRoot, "node_modules", "electron", "dist"), platform);
    if (fs.existsSync(dev)) { return dev; }
    const bundled = bundledElectron(s.extensionRoot, s.storageDir, platform);
    if (bundled?.kind === "exe") { return bundled.exe; }
    if (bundled?.kind === "zip" && fs.existsSync(path.join(bundled.dir, READY))) { return bundled.exe; }
    return null;
}

/**
 * Unpack the carried zip into storage; returns its executable. Safe against two windows doing it
 * at once: each works in its own folder, and whoever finishes second keeps the first one's build.
 */
export async function unpackElectron(p: Packed): Promise<string> {
    const storageDir = path.dirname(p.dir);
    fs.mkdirSync(storageDir, { recursive: true });
    const staging = path.join(storageDir, `unpack-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
    try {
        await unzip(p.zip, staging);
        fs.writeFileSync(path.join(staging, READY), `${path.basename(p.zip)}\n`);
        if (!fs.existsSync(path.join(p.dir, READY))) {
            fs.rmSync(p.dir, { recursive: true, force: true });
            await renameWithRetry(staging, p.dir);
        }
        return p.exe;
    } finally {
        // A handle still closing can hold it on Windows; sweepStorage removes it later.
        try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* next time */ }
    }
}

/**
 * Unpack zip into dir, through the fs above: files with their modes, directories, and the
 * symlinks macOS's Electron.app is made of. (yauzl refuses entries that would land outside dir.)
 */
export function unzip(zip: string, dir: string): Promise<void> {
    return new Promise((resolve, reject) => {
        yauzl.open(zip, { lazyEntries: true }, (err, zipfile) => {
            if (err) { reject(err); return; }
            const fail = (e: Error) => { zipfile.close(); reject(e); };
            zipfile.on("error", fail);
            zipfile.on("end", () => resolve());
            zipfile.on("entry", (entry: yauzl.Entry) => {
                const dest = path.join(dir, entry.fileName);
                const mode = entry.externalFileAttributes >>> 16;
                const type = mode & 0o170000;
                const dosDirectory = entry.versionMadeBy >> 8 === 0 && (entry.externalFileAttributes & 0x10) !== 0;
                if (entry.fileName.endsWith("/") || type === 0o040000 || dosDirectory) {
                    fs.mkdirSync(dest, { recursive: true });
                    zipfile.readEntry();
                    return;
                }
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                zipfile.openReadStream(entry, (err, stream) => {
                    if (err) { fail(err); return; }
                    const written = type === 0o120000
                        ? readAll(stream).then((target) => fs.symlinkSync(target.toString("utf8"), dest))
                        : pipeline(stream, fs.createWriteStream(dest, { mode: (mode & 0o777) || 0o644, fs }));
                    written.then(() => zipfile.readEntry(), fail);
                });
            });
            zipfile.readEntry();
        });
    });
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) { chunks.push(chunk as Buffer); }
    return Buffer.concat(chunks);
}

/** Antivirus scanners briefly hold freshly unpacked files on Windows; a rename can fail meanwhile. */
async function renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        try {
            fs.renameSync(from, to);
            return;
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (attempt >= 10 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) { throw err; }
            await new Promise((r) => setTimeout(r, 300));
        }
    }
}

/**
 * Clear the storage of the Electron builds not in use: `keep` (the unpacked macOS build) stays.
 * Earlier versions of Euterpe downloaded Electron there. An unpacking (or a download) less than an
 * hour old may be another window's, still running.
 */
export async function sweepStorage(storageDir: string, keep: string | null): Promise<string[]> {
    let names: string[];
    try { names = fs.readdirSync(storageDir); } catch { return []; }
    const removed: string[] = [];
    const now = Date.now();
    for (const name of names) {
        const full = path.join(storageDir, name);
        try {
            const stale = /^electron-v/.test(name) ? name !== keep
                : /^(download|unpack)-/.test(name) && now - fs.statSync(full).mtimeMs > 3_600_000;
            if (stale) {
                await fs.promises.rm(full, { recursive: true, force: true });
                removed.push(name);
            }
        } catch { /* in use: next time */ }
    }
    return removed;
}

/**
 * Linux-only Electron switches. Under Wayland (Electron's default there) a window can't stay on
 * top, place itself or know where the pointer is; X11, through XWayland if need be, can.
 */
export function linuxSwitches(noSandbox: boolean, platform = process.platform): string[] {
    if (platform !== "linux") { return []; }
    return ["--ozone-platform=x11", ...(noSandbox ? ["--no-sandbox"] : [])];
}

/**
 * Electron refused to start because Chromium's sandbox isn't usable: Euterpe's Electron's
 * chrome-sandbox helper isn't setuid root (only root can make it so), and the distribution
 * restricts the user namespaces that would stand in for it (Ubuntu 24.04 and later).
 */
export function needsNoSandbox(stderr: string): boolean {
    return /SUID sandbox helper binary|No usable sandbox/i.test(stderr);
}
