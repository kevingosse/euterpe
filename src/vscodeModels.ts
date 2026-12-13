// VS Code's own list of the language models it offers, as its model picker reads it: what its
// Language Model API doesn't lend extensions, such as the two sizes Copilot offers a model in (VS
// Code 1.150, Copilot Chat 0.78: a model with a long-context price defaults to the cheaper size).
// It's a cache in VS Code's state database (chat.cachedLanguageModels.v2), not an API: when it moves
// or can't be read, Euterpe goes without it.

import * as fs from "fs";
import * as path from "path";

const KEY = "chat.cachedLanguageModels.v2";

interface Db {
    prepare(sql: string): { get(...params: unknown[]): { value?: unknown } | undefined };
    close(): void;
}

/**
 * The list's JSON, from the state database beside Euterpe's global storage (`globalStorage`: its
 * folder); undefined when there's none to read. VS Code keeps the database open: it's read, never written.
 */
export function readModelCache(globalStorage: string): string | undefined {
    if (!globalStorage) { return undefined; }
    const dir = path.dirname(globalStorage);
    // (a profile's storage is under User/profiles/<id>/globalStorage; the list, under User/globalStorage)
    const root = path.join(dir, "..", "..", "..", "globalStorage");
    for (const file of [path.join(dir, "state.vscdb"), path.join(root, "state.vscdb")]) {
        if (!fs.existsSync(file)) { continue; }
        let db: Db | undefined;
        try {
            const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (file: string, o: { readOnly: boolean }) => Db };
            db = new DatabaseSync(file, { readOnly: true });
            const value = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get(KEY)?.value;
            if (typeof value === "string") { return value; }
            if (value instanceof Uint8Array) { return Buffer.from(value).toString("utf8"); }
        } catch {
            // (busy, or a Node without SQLite)
        } finally {
            db?.close();
        }
    }
    return undefined;
}
