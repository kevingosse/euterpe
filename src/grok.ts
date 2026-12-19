// Euterpe's mind on the writer's Grok plan (SuperGrok, or X Premium) instead of an API key, with
// xAI's sign-in for coding agents: Grok Build's, which xAI has opened to some apps beyond its own
// (it announced Hermes, OpenClaw, OpenCode, Kilo Code and Warp; there's no program to join). OAuth's device flow: xAI's page, in the writer's
// browser, shows a code they approve, while Euterpe asks xAI's sign-in every few seconds whether
// they have. Access tokens last hours, renewed with a refresh token that changes each time, so one
// renewal at a time, across VS Code windows. The mind then calls the Responses API of xAI's service
// for Grok plans with the access token (openaiMind.ts): xAI's public API bills an API key instead.
// Written from xAI's sign-in (auth.x.ai's OpenID configuration) and Grok Build's source
// (github.com/xai-org/grok-build). vscode-free, for the tests.

import { randomUUID } from "crypto";
import { jwtClaims, LoginStore, PlanModel, SignInCancelled, SignInNeeded } from "./chatgpt";
import { GROK_BASE_URL, signInExpired } from "./providers";

/** xAI's sign-in. */
export const ISSUER = "https://auth.x.ai";
const DEVICE_URL = `${ISSUER}/oauth2/device/code`;
const TOKEN_URL = `${ISSUER}/oauth2/token`;
const REVOKE_URL = `${ISSUER}/oauth2/revoke`;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** xAI's public client for coding agents, Grok Build's: its sign-in page may name Grok Build. */
export const CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
/** The account, a refresh token, and the use of the plan (grok-cli:access) on xAI's service for it. */
export const SCOPE = "openid profile email offline_access grok-cli:access api:access";
/**
 * The version of Grok Build's way of talking to that service which Euterpe follows. The service
 * turns away an older client (HTTP 426): as of December 2026, it takes 1.0.13 and later.
 */
export const PROTOCOL_VERSION = "1.0.13";
/** What the writer hears when the Grok sign-in ends, whatever ended it (xAI's answer goes to the log). */
export const GROK_SIGN_IN_EXPIRED = signInExpired("grok");
/** An access token this close to expiring is renewed first. */
const REFRESH_MARGIN_MS = 5 * 60_000;
/** xAI's sign-in answers within a second or two: a request that hangs is given up, well before another window would take the renewal's lock for abandoned. */
const REQUEST_TIMEOUT_MS = 20_000;
/** The longest a sign-in waits for the writer, whatever xAI's code allows. */
const SIGN_IN_WAIT_MS = 15 * 60_000;
/** Polls that can't reach xAI in a row before the sign-in gives up (the network blinked). */
const POLL_FAILURES = 3;

/** A Grok sign-in, as Euterpe keeps it (in VS Code's secret storage). */
export interface GrokLogin {
    access: string;
    refresh: string;
    /** When `access` expires (ms since the epoch). */
    expires: number;
    /** The xAI account (the ID token's subject), and its address. */
    subject: string;
    email?: string;
}

/** A Grok sign-in that ended (xAI wouldn't renew it), kept in its place without its tokens: why, for the writer. */
export interface GrokEnded {
    subject: string;
    email?: string;
    /** Why it ended, in words for the writer. */
    ended: string;
    /** When (ms since the epoch). */
    at: number;
}

/** A login as kept (JSON), or undefined when it isn't one. */
export function parseGrokLogin(text: string | undefined): GrokLogin | undefined {
    if (!text) { return undefined; }
    try {
        const l = JSON.parse(text);
        return ["access", "refresh", "subject"].every((k) => typeof l?.[k] === "string") && typeof l.expires === "number" ? l : undefined;
    } catch {
        return undefined;
    }
}

/** An ended sign-in as kept (JSON), or undefined when it isn't one. */
export function parseGrokEnded(text: string | undefined): GrokEnded | undefined {
    if (!text) { return undefined; }
    try {
        const l = JSON.parse(text);
        return typeof l?.ended === "string" && typeof l.subject === "string" && typeof l.at === "number" ? l : undefined;
    } catch {
        return undefined;
    }
}

/** What's kept of a login once it ends. */
export function endGrokLogin(login: GrokLogin, why: SignInNeeded): GrokEnded {
    return { subject: login.subject, email: login.email, ended: why.message, at: Date.now() };
}

// ---------- signing in ----------

/** A sign-in under way: the code the writer approves on xAI's page, and what Euterpe asks xAI's sign-in with meanwhile. */
export interface DeviceSignIn {
    /** The code, as xAI's page shows it. */
    code: string;
    /** xAI's page, the code filled in. */
    page: string;
    deviceCode: string;
    /** How long to wait between questions (ms). */
    interval: number;
    /** When the code stops working (ms since the epoch). */
    deadline: number;
}

export interface SignInOptions {
    /** The writer gave up. */
    signal?: AbortSignal;
    fetch?: typeof fetch;
}

/** The first half of signing in to Grok: a code from xAI's sign-in, for the writer to approve on its page. */
export async function startSignIn(o: SignInOptions = {}): Promise<DeviceSignIn> {
    if (o.signal?.aborted) { throw new SignInCancelled(); }
    let res: Response;
    try {
        res = await post(o.fetch ?? fetch, DEVICE_URL, { client_id: CLIENT_ID, scope: SCOPE }, o.signal);
    } catch (err) {
        if (o.signal?.aborted) { throw new SignInCancelled(); }
        throw new Error(`Euterpe couldn't reach xAI's sign-in: ${(err as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) { throw new Error(`xAI's sign-in didn't start (${res.status}): ${errorMessage(text)}`); }
    const d = errorBody(text);
    const deviceCode = typeof d?.device_code === "string" ? d.device_code : "";
    const code = typeof d?.user_code === "string" ? d.user_code : "";
    const page = [d?.verification_uri_complete, d?.verification_uri].find((u) => typeof u === "string" && xaiPage(u)) as string | undefined;
    if (!deviceCode || !code) { throw new Error("xAI's sign-in didn't give Euterpe a code to approve: try again."); }
    if (!page) { throw new Error("xAI's sign-in didn't send Euterpe to a page of xAI's: try again."); }
    const lasts = typeof d.expires_in === "number" && d.expires_in > 0 ? d.expires_in * 1000 : SIGN_IN_WAIT_MS;
    return {
        code,
        page,
        deviceCode,
        interval: Math.max(1, typeof d.interval === "number" ? d.interval : 5) * 1000,
        deadline: Date.now() + Math.min(lasts, SIGN_IN_WAIT_MS),
    };
}

/**
 * The second half: Euterpe asks xAI's sign-in, as often as it allows, whether the writer approved the
 * code, and gets the login once they did.
 */
export async function finishSignIn(s: DeviceSignIn, o: SignInOptions & { wait?: (ms: number, signal?: AbortSignal) => Promise<void> } = {}): Promise<GrokLogin> {
    const f = o.fetch ?? fetch;
    const wait = o.wait ?? pause;
    const late = () => new Error("The Grok sign-in wasn't finished in time: try again.");
    let interval = s.interval;
    for (let failures = 0; ;) {
        await wait(interval, o.signal);
        if (o.signal?.aborted) { throw new SignInCancelled(); }
        if (Date.now() > s.deadline) { throw late(); }
        let r: Response;
        try {
            r = await post(f, TOKEN_URL, { grant_type: DEVICE_GRANT, client_id: CLIENT_ID, device_code: s.deviceCode }, o.signal);
        } catch (err) {
            if (o.signal?.aborted) { throw new SignInCancelled(); }
            if (++failures >= POLL_FAILURES) { throw new Error(`Euterpe couldn't reach xAI's sign-in: ${(err as Error).message}`); }
            continue;
        }
        failures = 0;
        const t = await r.text();
        if (r.ok) { return loginFrom(errorBody(t)); }
        switch (errorCode(t)) {
            case "authorization_pending": continue;
            case "slow_down": interval += 5_000; continue;
            case "access_denied":
            case "authorization_denied":
                throw new Error("You didn't let Euterpe use your Grok plan. (Sign in again whenever you like.)");
            case "expired_token": throw late();
        }
        throw new Error(`The Grok sign-in didn't finish (${r.status}): ${errorMessage(t)}`);
    }
}

/** A page of xAI's own, over https: the only place the sign-in sends the writer. */
function xaiPage(url: string): boolean {
    try {
        const u = new URL(url);
        return u.protocol === "https:" && (u.hostname === "x.ai" || u.hostname.endsWith(".x.ai"));
    } catch {
        return false;
    }
}

/** Waits `ms`, unless the writer gives up first. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(new SignInCancelled()); return; }
        const done = () => { signal?.removeEventListener("abort", stop); resolve(); };
        const timer = setTimeout(done, ms);
        const stop = () => { clearTimeout(timer); reject(new SignInCancelled()); };
        signal?.addEventListener("abort", stop, { once: true });
    });
}

/**
 * The login a token response comes to (`base`: what it doesn't say again). The ID token names the
 * account: it comes straight from xAI's sign-in, over https, so its signature needs no checking
 * (OpenID Connect Core, 3.1.3.7).
 */
function loginFrom(t: any, base?: GrokLogin): GrokLogin {
    if (typeof t?.access_token !== "string" || !t.access_token) { throw new Error("xAI's sign-in gave no access token."); }
    const refresh = typeof t.refresh_token === "string" && t.refresh_token ? t.refresh_token : base?.refresh;
    if (!refresh) { throw new Error("xAI's sign-in gave no refresh token."); }
    const claims = typeof t.id_token === "string" && t.id_token ? jwtClaims(t.id_token) : {};
    const subject = typeof claims.sub === "string" && claims.sub ? claims.sub : base?.subject ?? (jwtClaims(t.access_token).sub as string | undefined) ?? "";
    const email = typeof claims.email === "string" && claims.email ? claims.email : base?.email;
    const expiresIn = typeof t.expires_in === "number" && t.expires_in > 0 ? t.expires_in : 3600;
    return { access: t.access_token, refresh, expires: Date.now() + expiresIn * 1000, subject, ...(email ? { email } : {}) };
}

// ---------- staying signed in ----------

/**
 * The login's tokens, renewed: the refresh token is used once, and comes back new. A renewal xAI
 * refuses for good ends the sign-in (SignInNeeded, with xAI's answer for the log).
 */
export async function refreshLogin(login: GrokLogin, f: typeof fetch = fetch): Promise<GrokLogin> {
    const res = await post(f, TOKEN_URL, { grant_type: "refresh_token", client_id: CLIENT_ID, refresh_token: login.refresh });
    const text = await res.text();
    if (!res.ok) {
        const dead = ["invalid_grant", "invalid_token", "expired_token", "invalid_client", "unauthorized_client"];
        if (dead.includes(errorCode(text)) || res.status === 401) { throw new SignInNeeded(GROK_SIGN_IN_EXPIRED, `${res.status} ${errorMessage(text)}`); }
        // (a 403 is xAI turning the plan down, not the sign-in: signing in again wouldn't change it)
        throw new Error(grokRefusal(res.status, errorMessage(text)) ?? `Euterpe couldn't renew its Grok sign-in (${res.status}): ${errorMessage(text)}`);
    }
    return loginFrom(errorBody(text), login);
}

/** Signing out: the refresh token is revoked; false if that couldn't be confirmed. */
export async function revokeLogin(login: GrokLogin, f: typeof fetch = fetch): Promise<boolean> {
    try {
        return (await post(f, REVOKE_URL, { token: login.refresh, token_type_hint: "refresh_token", client_id: CLIENT_ID })).ok;
    } catch {
        return false;
    }
}

/**
 * The headers a request on the plan carries, from a login renewed shortly before it expires: one
 * renewal at a time, under the store's lock, and only if no other window renewed it meanwhile (a
 * refresh token works once). A newer login in the store (the writer signed in again) is taken up.
 */
export class GrokAuth {
    private renewing: Promise<GrokLogin> | null = null;

    constructor(private login: GrokLogin, private readonly store: LoginStore<GrokLogin>, private readonly f: typeof fetch = fetch) {}

    get account(): GrokLogin { return this.login; }

    /** `force`: the service just refused the token, fresh as it looked. `request`: the conversation and model a request is for. */
    async headers(force = false, request?: { conversation: string; model: string }): Promise<Record<string, string>> {
        const l = await this.current(force);
        return { ...serviceHeaders(l.access), ...(request ? requestHeaders(request) : {}) };
    }

    private async current(force: boolean): Promise<GrokLogin> {
        if (!force && !due(this.login)) { return this.login; }
        this.renewing ??= this.store.lock(() => this.renew(force)).finally(() => { this.renewing = null; });
        return this.renewing;
    }

    private async renew(force: boolean): Promise<GrokLogin> {
        const stored = await this.store.load();
        if (!stored) { throw new SignInNeeded("Euterpe isn't signed in to Grok anymore."); }
        // Another window renewed it already, or the writer signed in again.
        if (stored.access !== this.login.access && !due(stored)) { return (this.login = stored); }
        if (!force && !due(stored)) { return (this.login = stored); }
        let fresh: GrokLogin;
        try {
            fresh = await refreshLogin(stored, this.f);
        } catch (err) {
            if (err instanceof SignInNeeded) { await this.store.end(stored, err); }
            throw err;
        }
        await this.store.save(fresh);
        this.login = fresh;
        return fresh;
    }
}

function due(l: GrokLogin): boolean {
    return l.expires - Date.now() < REFRESH_MARGIN_MS;
}

/**
 * What every request to xAI's service for Grok plans carries, as Grok Build sends it: the token, and
 * that it's a coding agent's (which the service checks); the client is Euterpe, by name.
 */
export function serviceHeaders(access: string): Record<string, string> {
    return {
        Authorization: `Bearer ${access}`,
        "X-XAI-Token-Auth": "xai-grok-cli",
        "x-authenticateresponse": "authenticate-response",
        "x-grok-client-identifier": "euterpe",
        "x-grok-client-version": PROTOCOL_VERSION,
        "x-grok-client-mode": "interactive",
    };
}

/** What a model request adds: the conversation, which keeps it on servers that have it cached, and the model. */
function requestHeaders(o: { conversation: string; model: string }): Record<string, string> {
    return {
        "x-grok-conv-id": o.conversation,
        "x-grok-session-id": o.conversation,
        "x-grok-req-id": randomUUID(),
        "x-grok-model-override": o.model,
    };
}

/**
 * xAI's service turning the plan away, in words: its check of the plan (a 403 that isn't about a
 * model) and its gate on the client's version (a 426, whose words are for Grok's CLI: left out);
 * undefined for anything else.
 */
export function grokRefusal(status: number, message: string): string | undefined {
    if (status === 403 && !/model/i.test(message)) { return `xAI didn't let Euterpe use your Grok plan (${message.slice(0, 200)}).`; }
    if (status === 426) { return "xAI turned this version of Euterpe away: update Euterpe."; }
    return undefined;
}

// ---------- the plan's models ----------

/**
 * The models the writer's Grok plan offers, in xAI's order: the catalog this account sees, minus the
 * hidden ones, those for an API key, and those that don't speak the Responses API.
 */
export async function grokModels(headers: Record<string, string>, f: typeof fetch = fetch): Promise<PlanModel[]> {
    const res = await f(`${GROK_BASE_URL}/models-v2`, { headers: { ...headers, Accept: "application/json" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) {
        const message = errorMessage(text);
        // (xAI's own words go to the log when Euterpe's say it better: `detail`)
        throw Object.assign(new Error(grokRefusal(res.status, message) ?? `xAI didn't list your Grok plan's models (${res.status}): ${message}`), { status: res.status, detail: `${res.status} ${message}` });
    }
    const body = errorBody(text);
    const rows: unknown[] = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
    const models: PlanModel[] = [];
    for (const row of rows) {
        const m = catalogModel(row);
        if (m && !models.some((x) => x.id.toLowerCase() === m.id.toLowerCase())) { models.push(m); }
    }
    return models;
}

/** One row of xAI's catalog, read as Grok Build reads it (its fields in either spelling, or under _meta); null when it's not for Euterpe. */
function catalogModel(row: unknown): PlanModel | null {
    if (!row || typeof row !== "object") { return null; }
    const r = row as Record<string, any>;
    const meta: Record<string, any> = r._meta && typeof r._meta === "object" ? r._meta : {};
    const pick = (...keys: string[]): unknown => {
        for (const k of keys) { if (r[k] !== undefined) { return r[k]; } }
        for (const k of keys) { if (meta[k] !== undefined) { return meta[k]; } }
        return undefined;
    };
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const id = text(r.model) ?? text(r.modelId) ?? text(r.id) ?? text(meta.model) ?? text(meta.modelId);
    if (!id || pick("hidden") === true) { return null; }
    if (["apiKey", "api_key", "envKey", "env_key"].some((k) => r[k] !== undefined)) { return null; }
    const backend = text(pick("apiBackend", "api_backend"));
    if (backend && backend.toLowerCase() !== "responses") { return null; }
    const windows = pick("contextWindows", "context_windows");
    const window = pick("contextWindow", "context_window", "totalContextTokens") ?? (Array.isArray(windows) ? windows.find((w) => typeof w === "number" && w > 0) : undefined);
    const listed = pick("reasoningEfforts", "reasoning_efforts");
    const offered = Array.isArray(listed) && listed.length ? listed : r.capabilities?.reasoning_effort;
    const efforts = (Array.isArray(offered) ? offered : [])
        .map((e: any) => (typeof e === "string" ? e : e?.value))
        .filter((e: unknown): e is string => typeof e === "string" && !!e)
        .map((e: string) => e.toLowerCase());
    return {
        id,
        name: text(pick("name")) ?? id,
        detail: text(pick("description")) ?? "",
        efforts,
        ...(typeof window === "number" && window > 0 ? { context: window } : {}),
    };
}

// ---------- requests and errors ----------

/** A form POST to xAI's sign-in, given up after a while, or once the writer gives up. */
function post(f: typeof fetch, url: string, form: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    const patience = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    return f(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(form).toString(),
        signal: signal ? AbortSignal.any([signal, patience]) : patience,
    });
}

function errorBody(text: string): any {
    try { return JSON.parse(text); } catch { return null; }
}

/** An OAuth error's code (authorization_pending, invalid_grant...). */
function errorCode(text: string): string {
    const b = errorBody(text);
    const code = typeof b?.error === "string" ? b.error : b?.error?.code ?? b?.code;
    return typeof code === "string" ? code.toLowerCase() : "";
}

/** An error's words: xAI's, or the title of a page in its place (a gateway's, say). */
function errorMessage(text: string): string {
    const b = errorBody(text);
    const m = b?.error_description ?? b?.error?.message ?? b?.message ?? (typeof b?.error === "string" ? b.error : undefined);
    if (typeof m === "string" && m) { return m.slice(0, 300); }
    if (/^\s*</.test(text)) { return text.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim().slice(0, 120) || "an error page"; }
    return text.slice(0, 300);
}
