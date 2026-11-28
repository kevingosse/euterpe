import * as assert from "node:assert/strict";
import { test } from "node:test";
import { AvatarRuntime, RuntimeDeps } from "../avatarRuntime";
import type { Packed } from "../electronRuntime";

const PACKED: Packed = { zip: "/ext/electron/electron-v44.4.5-darwin-arm64.zip", dir: "/storage/electron-v44.4.5-darwin-arm64", exe: "/storage/electron-v44.4.5-darwin-arm64/Electron.app/Contents/MacOS/Electron" };

/** A carried zip (macOS) whose unpacking the test drives: done or failed. */
function world(over: Partial<RuntimeDeps> = {}) {
    let installed: string | null = null;
    let unpacks = 0;
    let finish: (() => void) | undefined;
    let fail: ((e: Error) => void) | undefined;
    const deps: RuntimeDeps = {
        find: () => installed,
        packed: () => PACKED,
        unpack: (p) => {
            unpacks++;
            return new Promise<string>((resolve, reject) => {
                finish = () => { installed = p.exe; resolve(p.exe); };
                fail = reject;
            });
        },
        missing: "no Electron here",
        log: () => { /* quiet */ },
        ...over,
    };
    return {
        runtime: new AvatarRuntime(deps),
        get unpacks() { return unpacks; },
        finish: () => finish?.(),
        fail: (m: string) => fail?.(new Error(m)),
    };
}

test("the carried zip is unpacked once, and whoever waits gets the runtime", async () => {
    const w = world();
    let changes = 0;
    w.runtime.onChange(() => { changes++; });
    w.runtime.prepare();
    const a = w.runtime.obtain(), b = w.runtime.obtain();   // a session and Check Setup, say: the same unpacking
    w.runtime.prepare();
    assert.equal(w.unpacks, 1);
    assert.deepEqual(w.runtime.status(), { kind: "unpacking" });
    w.finish();
    assert.equal(await a, PACKED.exe);
    assert.equal(await b, PACKED.exe);
    assert.deepEqual(w.runtime.status(), { kind: "ready" });
    assert.equal(await w.runtime.obtain(), PACKED.exe);
    assert.equal(w.unpacks, 1);
    assert.equal(changes, 2);   // begun, ended
});

test("an unpacking that failed says why, and starts again only when asked", async () => {
    const w = world();
    w.runtime.prepare();
    const waiting = w.runtime.obtain();
    w.fail("no space left on device");
    assert.equal(await waiting, null);
    assert.deepEqual(w.runtime.status(), { kind: "failed", message: "no space left on device" });
    w.runtime.prepare();
    assert.equal(w.unpacks, 1);
    w.runtime.prepare(true);   // Try Again, or a click on Euterpe
    assert.equal(w.unpacks, 2);
    assert.deepEqual(w.runtime.status(), { kind: "unpacking" });
    w.finish();
    assert.equal(await w.runtime.obtain(), PACKED.exe);
});

test("Electron ready to run (Windows, Linux) needs no unpacking", async () => {
    const w = world({ find: () => "/ext/electron/electron.exe", packed: () => null });
    w.runtime.prepare();
    assert.equal(w.unpacks, 0);
    assert.deepEqual(w.runtime.status(), { kind: "ready" });
    assert.equal(await w.runtime.obtain(), "/ext/electron/electron.exe");
});

test("nothing to unpack for what unpacking can't fix: a setting that points nowhere, a package without Electron", async () => {
    const wrong = world({ find: () => { throw new Error("euterpe.electronPath points to /nope, which doesn't exist."); } });
    wrong.runtime.prepare(true);
    assert.equal(await wrong.runtime.obtain(), null);
    assert.equal(wrong.unpacks, 0);
    assert.deepEqual(wrong.runtime.status(), { kind: "problem", message: "euterpe.electronPath points to /nope, which doesn't exist.", setting: true });

    const none = world({ packed: () => null });
    none.runtime.prepare(true);
    assert.equal(await none.runtime.obtain(), null);
    assert.equal(none.unpacks, 0);
    assert.deepEqual(none.runtime.status(), { kind: "problem", message: "no Electron here", setting: true });
});
