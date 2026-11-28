// Euterpe's avatar runs on the Electron the extension carries (electronRuntime.ts). On macOS that's
// a zip, unpacked once into the extension's storage, in the background from the extension's start,
// so it's there by the first click. One unpacking at a time, shared by all who wait for it: a
// session on its way, the settings window's banner, Check Setup. vscode-free, for the tests.

import type { Packed } from "./electronRuntime";

/** Where the avatar's runtime stands (the settings window's banner shows it). */
export type RuntimeStatus =
    | { kind: "ready" }
    /** The carried zip being unpacked (macOS, once). */
    | { kind: "unpacking" }
    | { kind: "failed"; message: string }
    /** None to use: euterpe.electronPath points nowhere (`setting`), or this package carries no Electron for this computer. */
    | { kind: "problem"; message: string; setting: boolean };

export interface RuntimeDeps {
    /** The Electron that's there; throws when euterpe.electronPath points nowhere. */
    find(): string | null;
    /** The carried zip, when there's one to unpack (macOS). */
    packed(): Packed | null;
    /** Unpack it (electronRuntime.ts unpackElectron): its executable. */
    unpack(p: Packed): Promise<string>;
    /** Why there's no Electron at all: neither one to run nor one to unpack. */
    missing: string;
    log(msg: string): void;
}

export class AvatarRuntime {
    private run: Promise<string | null> | null = null;
    /** How the last unpacking ended, when it didn't bring the runtime. */
    private ended: { kind: "failed"; message: string } | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(private readonly deps: RuntimeDeps) { }

    /** Something about the runtime changed: an unpacking began or ended. */
    onChange(fn: () => void): { dispose(): void } {
        this.listeners.add(fn);
        return { dispose: () => { this.listeners.delete(fn); } };
    }

    status(): RuntimeStatus {
        let found: string | null;
        try {
            found = this.deps.find();
        } catch (err) {
            return { kind: "problem", message: (err as Error).message, setting: true };
        }
        if (found) { return { kind: "ready" }; }
        if (!this.deps.packed()) { return { kind: "problem", message: this.deps.missing, setting: true }; }
        // (not begun yet, only before the extension's start has called prepare)
        return this.run || !this.ended ? { kind: "unpacking" } : this.ended;
    }

    /** Begin unpacking when there's a zip to unpack and nothing under way. `again`: even after one failed. */
    prepare(again = false): void {
        if (this.run || (this.ended && !again)) { return; }
        const packed = this.packedToUnpack();
        if (packed) { this.begin(packed); }
    }

    /** The runtime's executable: there already, or once the unpacking (under way, or begun now) is done. Null when it can't be had: status() says why. */
    obtain(): Promise<string | null> {
        const s = this.status();
        if (s.kind === "ready") {
            try { return Promise.resolve(this.deps.find()); } catch { return Promise.resolve(null); }
        }
        if (s.kind === "problem") { return Promise.resolve(null); }
        if (!this.run) {
            const packed = this.packedToUnpack();
            if (!packed) { return Promise.resolve(null); }
            this.begin(packed);
        }
        return this.run!;
    }

    private packedToUnpack(): Packed | null {
        try {
            return this.deps.find() ? null : this.deps.packed();
        } catch {
            return null;   // euterpe.electronPath points nowhere: unpacking wouldn't help
        }
    }

    private begin(packed: Packed): void {
        this.ended = null;
        this.deps.log(`unpacking ${packed.zip} into ${packed.dir}`);
        const run = this.deps.unpack(packed).then(
            (exe): string | null => exe,
            (err: Error): string | null => {
                this.ended = { kind: "failed", message: err.message };
                this.deps.log(`unpacking Electron failed: ${err.message}`);
                return null;
            },
        ).finally(() => {
            if (this.run === run) { this.run = null; }
            this.changed();
        });
        this.run = run;
        this.changed();
    }

    private changed(): void {
        for (const fn of [...this.listeners]) {
            try { fn(); } catch { /* a listener's problem */ }
        }
    }
}
