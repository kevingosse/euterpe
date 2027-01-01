// Changing Euterpe's settings from its own UI: the choosers, the settings window, an offer
// from the mind.

import * as vscode from "vscode";
import { ACCENT_DEFAULT, colorValue, MACHINE_SETTINGS } from "./settingsModel";

/**
 * A setting VS Code doesn't know yet: it read Euterpe's settings from an older version (one
 * updated in place, like a copy in development), and won't write the new ones until a reload.
 */
export class UnknownSettingError extends Error {
    constructor(readonly key: string) {
        super(`VS Code doesn't know the setting euterpe.${key} yet: it still has an older version of Euterpe's settings. Reload the window, then try again.`);
    }
}

/**
 * Set euterpe.<key> where it takes effect: in this workspace's settings when they set it already
 * (they would win over the writer's own), else in the writer's own settings, where a default
 * value is removed rather than written. Paths and the API's address are machine settings, which
 * only the writer's own settings hold. `keepDefault`: the default value is written too (the context
 * size, whose default follows the model: none set and 250K set differ; the provider, where none set
 * means the writer hasn't picked one).
 */
export async function updateSetting(key: string, value: unknown, keepDefault = false): Promise<void> {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    const seen = cfg.inspect(key);
    // Every Euterpe setting has a default: none means VS Code hasn't registered it.
    if (seen?.defaultValue === undefined) { throw new UnknownSettingError(key); }
    if (seen?.workspaceValue !== undefined && !(MACHINE_SETTINGS as readonly string[]).includes(key)) {
        await cfg.update(key, value, vscode.ConfigurationTarget.Workspace);
        return;
    }
    const isDefault = value === undefined || (!keepDefault && JSON.stringify(value) === JSON.stringify(seen?.defaultValue));
    await cfg.update(key, isDefault ? undefined : value, vscode.ConfigurationTarget.Global);
}

/** Whether the writer, or this workspace, set euterpe.provider: none set isn't a choice of the default. */
export function providerSet(): boolean {
    const seen = vscode.workspace.getConfiguration("euterpe").inspect("provider");
    return [seen?.workspaceFolderValue, seen?.workspaceValue, seen?.globalValue].some((v) => v !== undefined);
}

/** euterpe.avatarScale: how many screen pixels across each pixel of Euterpe's art takes (1 to 6). */
export function avatarScale(): number {
    const v = Math.round(Number(vscode.workspace.getConfiguration("euterpe").get<number>("avatarScale") ?? 3));
    return Number.isFinite(v) ? Math.min(6, Math.max(1, v)) : 3;
}

/** A colour the settings window's picker is trying, not picked yet: Euterpe wears it meanwhile. */
let tryingAccent: string | null = null;

/** euterpe.accentColor: Euterpe's colour, #RRGGBB (her icon's papyrus when it isn't one); meanwhile, the one the picker is trying. */
export function accentColor(): string {
    return tryingAccent ?? colorValue(vscode.workspace.getConfiguration("euterpe").get<string>("accentColor")) ?? ACCENT_DEFAULT;
}

/** The settings window's picker tries `color` (null: it's done, the setting's is worn again). True when what Euterpe wears changes. */
export function tryAccent(color: string | null): boolean {
    const before = accentColor();
    tryingAccent = color === null ? null : (colorValue(color) ?? tryingAccent);
    return accentColor() !== before;
}

/** euterpe.contextSize as the writer or this workspace set it: undefined when neither did, and the model's default applies (reading.ts). */
export function chosenContextSize(): unknown {
    const seen = vscode.workspace.getConfiguration("euterpe").inspect("contextSize");
    return seen?.workspaceFolderValue ?? seen?.workspaceValue ?? seen?.globalValue;
}
