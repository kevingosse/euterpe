// Finding the Antigravity CLI (agy), which Euterpe's mind runs on with the Antigravity provider, and
// the models it offers. Its installers put it in ~/.local/bin (macOS, Linux) or
// %LOCALAPPDATA%\agy\bin (Windows), which an editor started from the desktop doesn't always have on
// PATH: those are looked in too. Pure node, vscode-free.

import { execFile } from "child_process";
import * as path from "path";
import { Machine, THIS_MACHINE } from "./claudeCli";
import { AGY_DEFAULT_NAME } from "./models";

/** Where the Antigravity CLI's installation is explained. */
export const AGY_SETUP_URL = "https://antigravity.google/docs/install/";

/** The Antigravity CLI is nowhere Euterpe looks (and no euterpe.agyPath points elsewhere). */
export class AgyNotFound extends Error { }

export interface AgyInstall {
    path: string;
    /** Where it was found, for the log and Check Setup. */
    source: string;
    version: string;
}

/** Every place agy may be, most deliberate first: the writer's setting, PATH, then the installers' directories. Only existing files; deduplicated. */
export function agyCandidates(setting: string, m: Machine = THIS_MACHINE): { path: string; source: string }[] {
    const win = m.platform === "win32";
    const pathApi = win ? path.win32 : path.posix;
    const exe = win ? "agy.exe" : "agy";
    const out: { path: string; source: string }[] = [];
    const add = (p: string, source: string) => {
        const seen = out.some((c) => (win ? c.path.toLowerCase() === p.toLowerCase() : c.path === p));
        if (p && !seen && m.exists(p)) { out.push({ path: p, source }); }
    };
    const wanted = setting.trim();
    if (wanted && wanted !== "agy") {
        // A bare name is looked up on PATH like a shell would; anything else is a path.
        if (!/[\\/]/.test(wanted)) {
            for (const dir of pathDirs(m)) { add(pathApi.join(dir, wanted), "euterpe.agyPath"); }
        } else {
            add(wanted, "euterpe.agyPath");
        }
        return out;   // an explicit choice isn't second-guessed
    }
    for (const dir of pathDirs(m)) { add(pathApi.join(dir, exe), "PATH"); }
    if (win) {
        add(pathApi.join(m.env.LOCALAPPDATA || pathApi.join(m.home, "AppData", "Local"), "agy", "bin", exe), "installer");
    } else {
        add(pathApi.join(m.home, ".local", "bin", exe), "installer");
    }
    return out;
}

function pathDirs(m: Machine): string[] {
    const raw = m.env.PATH ?? m.env.Path ?? "";
    return raw.split(m.platform === "win32" ? ";" : ":").map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
}

/** `agy --version` says "1.5.28", alone on its line; anything else isn't agy. */
export function parseAgyVersion(output: string): string | null {
    return output.match(/^\s*(\d+\.\d+\.\d+)\s*$/m)?.[1] ?? null;
}

/** Ask an executable its version. Null when it isn't agy (or doesn't answer). */
export function probeAgy(exe: string, env: NodeJS.ProcessEnv): Promise<string | null> {
    return new Promise((resolve) => {
        execFile(exe, ["--version"], { timeout: 20_000, windowsHide: true, env }, (err, stdout) => {
            resolve(err ? null : parseAgyVersion(String(stdout)));
        });
    });
}

/** The agy to run the mind with. Throws a message meant for the writer when there's none. */
export async function resolveAgy(
    setting: string,
    env: NodeJS.ProcessEnv,
    log: (msg: string) => void,
    m: Machine = THIS_MACHINE,
    probe: (exe: string, env: NodeJS.ProcessEnv) => Promise<string | null> = probeAgy,
): Promise<AgyInstall> {
    for (const c of agyCandidates(setting, m)) {
        const version = await probe(c.path, env);
        if (version) { return { ...c, version }; }
        log(`not the Antigravity CLI, or it didn't answer: ${c.path}`);
    }
    if (setting.trim() && setting.trim() !== "agy") {
        throw new Error(`euterpe.agyPath is set to ${setting.trim()}, which isn't a working Antigravity CLI.`);
    }
    throw new AgyNotFound("The Antigravity CLI isn't installed.");
}

/** The environment of every agy Euterpe runs: it doesn't update itself under a session (the writer's own agy does). */
export function agyEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return { ...base, AGY_CLI_DISABLE_AUTO_UPDATE: "1" };
}

// ---------- models ----------

/** A model agy offers, as `agy models` lists it: "gemini-4-neon-high", "Gemini 4 Neon (High)". */
export interface AgyModel {
    id: string;
    name: string;
}

/** `agy models`: one "slug<TAB>name" line per model. */
export function parseAgyModels(output: string): AgyModel[] {
    const out: AgyModel[] = [];
    for (const line of output.split(/\r?\n/)) {
        const [id, name] = line.split("\t").map((s) => s?.trim());
        if (id && name && !/\s/.test(id) && !out.some((m) => m.id === id)) { out.push({ id, name }); }
    }
    return out;
}

/** Why agy couldn't list its models: in the writer's words when it's the sign-in. */
export class AgyModelsFailed extends Error {
    constructor(message: string, readonly signIn: boolean) { super(message); }
}

/** The words agy (or the service behind it) has for a missing or expired sign-in. */
const SIGN_IN_FAILURE = /authentication required|not (signed|logged) in|unauthenticated|login required|sign in again|re-?authenticat|invalid[_ ]grant|token (has )?expired/i;

export function isAgySignInFailure(text: string): boolean {
    return SIGN_IN_FAILURE.test(text);
}

/** The models agy offers: `agy models`, which also says whether it's signed in. */
export function listAgyModels(exe: string, env: NodeJS.ProcessEnv): Promise<AgyModel[]> {
    return new Promise((resolve, reject) => {
        execFile(exe, ["models"], { timeout: 30_000, windowsHide: true, env }, (err, stdout, stderr) => {
            const models = parseAgyModels(String(stdout));
            if (models.length) { resolve(models); return; }
            const said = `${String(stderr)}\n${String(stdout)}`.split(/\r?\n/).map((l) => l.trim())
                .filter((l) => l && !/^fetching available models/i.test(l)).join(" ").slice(0, 300);
            if (isAgySignInFailure(said)) {
                reject(new AgyModelsFailed("Not signed in to Antigravity: run agy in a terminal to sign in.", true));
            } else if (err) {
                reject(new AgyModelsFailed(`The Antigravity CLI couldn't list its models${said ? `: ${said}` : ` (${err.message})`}`, false));
            } else {
                resolve([]);
            }
        });
    });
}

/** Efforts, as agy's model slugs end in them ("gemini-4-neon-xhigh"), least first. */
const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];
const LEVEL_SLUG = new RegExp(`^(.+)-(${LEVELS.join("|")})$`);
const LEVEL_NAME = /\s*\((minimal|low|medium|high|x-?high|extra high|max)\)\s*$/i;

/**
 * A model as Euterpe offers it: agy lists one slug per effort ("gemini-4-neon-low" … "-xhigh"), and
 * Euterpe's own effort setting picks among them, so the writer picks the model ("gemini-4-neon").
 */
export interface AgyFamily {
    id: string;
    name: string;
    /** Its slugs by effort. */
    levels: Record<string, string>;
    /** A slug without an effort of its own ("gemini-pro-orchestrator"), which takes --effort. */
    plain?: string;
}

export function agyFamilies(models: readonly AgyModel[]): AgyFamily[] {
    const byId = new Map<string, AgyFamily>();
    for (const m of models) {
        const level = m.id.match(LEVEL_SLUG);
        const id = level ? level[1] : m.id;
        const family = byId.get(id) ?? { id, name: m.name.replace(LEVEL_NAME, "") || id, levels: {} };
        if (level) { family.levels[level[2]] = m.id; } else { family.plain = m.id; family.name = m.name || id; }
        byId.set(id, family);
    }
    return [...byId.values()];
}

/**
 * What agy is given for the model the writer chose and Euterpe's effort: a model offered in several
 * efforts runs in the one asked for, else the nearest (the highest below it, else the lowest above);
 * a slug with an effort of its own runs as it is (agy refuses --effort with it). "" is agy's default
 * model, at the effort asked for. A model agy doesn't offer goes as it is: agy says so.
 */
export function agyModelArgs(models: readonly AgyModel[], chosen: string, effort: string): { model: string; effort: string } {
    const wanted = chosen.trim();
    if (!wanted) { return { model: "", effort }; }
    const lower = wanted.toLowerCase();
    if (models.some((m) => m.id.toLowerCase() === lower && LEVEL_SLUG.test(m.id))) { return { model: wanted, effort: "" }; }
    const family = agyFamilies(models).find((f) => f.id.toLowerCase() === lower);
    if (!family) { return { model: wanted, effort: LEVEL_SLUG.test(wanted) ? "" : effort }; }
    if (effort && family.levels[effort]) { return { model: family.levels[effort], effort: "" }; }
    if (family.plain) { return { model: family.plain, effort }; }
    const offered = LEVELS.filter((l) => family.levels[l]);
    const at = LEVELS.indexOf(effort);
    const below = offered.filter((l) => LEVELS.indexOf(l) <= at);
    const level = below.length ? below[below.length - 1] : offered[0];
    return { model: family.levels[level], effort: "" };
}

/** Whether agy offers the model (a family, or one of its slugs); "" is its default, always there. */
export function agyOffers(models: readonly AgyModel[], chosen: string): boolean {
    const wanted = chosen.trim().toLowerCase();
    return !wanted || models.some((m) => m.id.toLowerCase() === wanted) || agyFamilies(models).some((f) => f.id.toLowerCase() === wanted);
}

/** The Antigravity CLI as a session would find it, and the models it offers; or what stands in the way. */
export type AgyStatus =
    | { ok: true; agy: AgyInstall; models: AgyModel[] }
    | { ok: false; missing: boolean; signIn: boolean; message: string };

/** Find agy (euterpe.agyPath, else where it's installed), and list its models, which also says whether it's signed in. */
export async function findAgy(
    setting: string,
    env: NodeJS.ProcessEnv,
    log: (msg: string) => void,
    find: typeof resolveAgy = resolveAgy,
    list: typeof listAgyModels = listAgyModels,
): Promise<AgyStatus> {
    let agy: AgyInstall;
    try {
        agy = await find(setting, env, log);
    } catch (err) {
        return { ok: false, missing: err instanceof AgyNotFound, signIn: false, message: (err as Error).message };
    }
    try {
        return { ok: true, agy, models: await list(agy.path, env) };
    } catch (err) {
        return { ok: false, missing: false, signIn: err instanceof AgyModelsFailed && err.signIn, message: (err as Error).message };
    }
}

/** What the writer chooses among: Antigravity's default (""), then its models, one per family. */
export function agyChoices(models: readonly AgyModel[]): { id: string; name: string; detail: string }[] {
    return [
        { id: "", name: AGY_DEFAULT_NAME, detail: "The model Antigravity starts on" },
        ...agyFamilies(models).map((f) => ({ id: f.id, name: f.name, detail: "" })),
    ];
}
