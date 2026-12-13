import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { readModelCache } from "../vscodeModels";

const { DatabaseSync } = require("node:sqlite");

/** A VS Code user folder, its state database holding `rows`, and Euterpe's global storage in it. */
function userFolder(rows: Record<string, string | Uint8Array>, profile?: string): string {
    const user = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-vscdb-"));
    fs.mkdirSync(path.join(user, "globalStorage"));
    const db = new DatabaseSync(path.join(user, "globalStorage", "state.vscdb"));
    db.exec("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    for (const [k, v] of Object.entries(rows)) { db.prepare("INSERT INTO ItemTable VALUES (?, ?)").run(k, v); }
    db.close();
    const storage = profile ? path.join(user, "profiles", profile, "globalStorage", "kevingosse.euterpe") : path.join(user, "globalStorage", "kevingosse.euterpe");
    fs.mkdirSync(storage, { recursive: true });
    return storage;
}

test("VS Code's list of its models, read from its state database beside Euterpe's storage (a profile's too)", () => {
    const list = JSON.stringify([{ identifier: "copilot/auto", metadata: { id: "auto" } }]);
    assert.equal(readModelCache(userFolder({ "chat.cachedLanguageModels.v2": list, other: "x" })), list);
    assert.equal(readModelCache(userFolder({ "chat.cachedLanguageModels.v2": new TextEncoder().encode(list) })), list, "kept as bytes");
    assert.equal(readModelCache(userFolder({ "chat.cachedLanguageModels.v2": list }, "-4f2a1c")), list);
    assert.equal(readModelCache(userFolder({ "chat.cachedLanguageModels": "[]" })), undefined, "only the list VS Code 1.150 keeps");
    assert.equal(readModelCache(path.join(os.tmpdir(), "no-such-vscode", "globalStorage", "kevingosse.euterpe")), undefined);
    assert.equal(readModelCache(""), undefined);
});

test("A state database that isn't one reads as no list", () => {
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), "euterpe-vscdb-"));
    fs.writeFileSync(path.join(storage, "state.vscdb"), "not a database");
    assert.equal(readModelCache(path.join(storage, "kevingosse.euterpe")), undefined);
});
