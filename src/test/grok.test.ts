import * as assert from "node:assert/strict";
import { test } from "node:test";
import { LoginStore, SignInCancelled, SignInNeeded } from "../chatgpt";
import {
    CLIENT_ID, DeviceSignIn, endGrokLogin, finishSignIn, GROK_SIGN_IN_EXPIRED, GrokAuth, GrokLogin, grokModels, parseGrokEnded, parseGrokLogin, PROTOCOL_VERSION,
    refreshLogin, revokeLogin, SCOPE, serviceHeaders, startSignIn,
} from "../grok";
import { GROK_BASE_URL } from "../providers";

// ---------- a fake xAI: its sign-in and its service for Grok plans ----------

interface Call { url: string; init: RequestInit; form: URLSearchParams }
type Reply = { status?: number; body: unknown; headers?: Record<string, string> } | Error;

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** An ID token as xAI's sign-in gives it (unsigned here: Euterpe reads it, as it came straight from xAI over https). */
const idToken = (claims: object) => `${b64({ alg: "ES256", typ: "JWT" })}.${b64(claims)}.sig`;

/** xAI's endpoints, answering from `routes` (by path), one reply per call when a route gives a list. */
function fakeXai(routes: Record<string, Reply | Reply[]>) {
    const calls: Call[] = [];
    const f = (async (url: string | URL, init: RequestInit = {}) => {
        const u = new URL(String(url));
        calls.push({ url: String(url), init, form: new URLSearchParams(typeof init.body === "string" ? init.body : "") });
        const route = routes[u.pathname];
        const r = Array.isArray(route) ? route.shift() : route;
        if (!r) { return new Response(JSON.stringify({ error: "not_found" }), { status: 404 }); }
        if (r instanceof Error) { throw r; }
        return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
    }) as typeof fetch;
    return { f, calls };
}

const DEVICE = { device_code: "dev-1", user_code: "43TF-JBQZ", verification_uri: "https://accounts.x.ai/oauth2/device", verification_uri_complete: "https://accounts.x.ai/oauth2/device?user_code=43TF-JBQZ", expires_in: 1800, interval: 5 };
const GRANT = { access_token: "at-1", refresh_token: "rt-1", token_type: "Bearer", expires_in: 21600, id_token: idToken({ iss: "https://auth.x.ai", aud: CLIENT_ID, sub: "xai-user-1", email: "writer@example.com" }) };
const noWait = async (_ms: number, signal?: AbortSignal) => { if (signal?.aborted) { throw new SignInCancelled(); } };
const started = (o: Partial<DeviceSignIn> = {}): DeviceSignIn => ({ code: "43TF-JBQZ", page: DEVICE.verification_uri_complete, deviceCode: "dev-1", interval: 5000, deadline: Date.now() + 60_000, ...o });
const login = (o: Partial<GrokLogin> = {}): GrokLogin => ({ access: "at-1", refresh: "rt-1", expires: Date.now() + 3_600_000, subject: "xai-user-1", email: "writer@example.com", ...o });

// ---------- signing in ----------

test("a sign-in starts with a code from xAI's sign-in, for xAI's own page, as xAI's coding-agent client", async () => {
    const x = fakeXai({ "/oauth2/device/code": { body: DEVICE } });
    const s = await startSignIn({ fetch: x.f });
    assert.equal(x.calls[0].url, "https://auth.x.ai/oauth2/device/code");
    assert.equal(x.calls[0].init.method, "POST");
    assert.equal(x.calls[0].form.get("client_id"), CLIENT_ID);
    assert.equal(x.calls[0].form.get("scope"), SCOPE);
    assert.ok(SCOPE.split(" ").includes("grok-cli:access") && SCOPE.split(" ").includes("offline_access"));
    assert.equal(s.code, "43TF-JBQZ");
    assert.equal(s.page, DEVICE.verification_uri_complete, "the page with the code filled in");
    assert.equal(s.interval, 5000);
    assert.ok(s.deadline > Date.now() && s.deadline <= Date.now() + 15 * 60_000, "never waits longer than a quarter of an hour");
});

test("a sign-in goes nowhere but xAI's own pages, and says why it didn't start", async () => {
    const elsewhere = fakeXai({ "/oauth2/device/code": { body: { ...DEVICE, verification_uri: "https://evil.example/device", verification_uri_complete: "http://accounts.x.ai/device" } } });
    await assert.rejects(startSignIn({ fetch: elsewhere.f }), /didn't send Euterpe to a page of xAI's/);
    // the plain page, when the one with the code is missing
    const plain = fakeXai({ "/oauth2/device/code": { body: { ...DEVICE, verification_uri_complete: undefined } } });
    assert.equal((await startSignIn({ fetch: plain.f })).page, DEVICE.verification_uri);
    const codeless = fakeXai({ "/oauth2/device/code": { body: { ...DEVICE, user_code: "" } } });
    await assert.rejects(startSignIn({ fetch: codeless.f }), /didn't give Euterpe a code/);
    const refused = fakeXai({ "/oauth2/device/code": { status: 400, body: { error: "invalid_client", error_description: "Unknown client" } } });
    await assert.rejects(startSignIn({ fetch: refused.f }), /xAI's sign-in didn't start \(400\): Unknown client/);
    const gateway = fakeXai({ "/oauth2/device/code": { status: 403, body: "<html><head><title>Just a moment...</title></head></html>" } });
    await assert.rejects(startSignIn({ fetch: gateway.f }), /\(403\): Just a moment\.\.\.$/);
    const offline = fakeXai({ "/oauth2/device/code": new TypeError("fetch failed") });
    await assert.rejects(startSignIn({ fetch: offline.f }), /couldn't reach xAI's sign-in: fetch failed/);
    const gone = new AbortController();
    gone.abort();
    await assert.rejects(startSignIn({ fetch: offline.f, signal: gone.signal }), SignInCancelled);
});

test("then Euterpe asks as often as xAI allows, slows down when told, and gets the login once the writer approved", async () => {
    const x = fakeXai({
        "/oauth2/token": [
            { status: 400, body: { error: "authorization_pending" } },
            { status: 400, body: { error: "slow_down" } },
            new TypeError("fetch failed"),   // the network blinked
            { status: 400, body: { error: "authorization_pending" } },
            { body: GRANT },
        ],
    });
    const waits: number[] = [];
    const l = await finishSignIn(started(), { fetch: x.f, wait: async (ms) => { waits.push(ms); } });
    assert.deepEqual(waits, [5000, 5000, 10000, 10000, 10000]);
    assert.ok(x.calls.every((c) => c.form.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code" && c.form.get("device_code") === "dev-1" && c.form.get("client_id") === CLIENT_ID));
    assert.equal(l.access, "at-1");
    assert.equal(l.refresh, "rt-1");
    assert.equal(l.subject, "xai-user-1");
    assert.equal(l.email, "writer@example.com");
    assert.ok(Math.abs(l.expires - (Date.now() + 21_600_000)) < 5_000);
});

test("a sign-in the writer declines, lets lapse or cancels says so; one xAI can't be reached gives up after a few tries", async () => {
    const declined = fakeXai({ "/oauth2/token": { status: 400, body: { error: "access_denied" } } });
    await assert.rejects(finishSignIn(started(), { fetch: declined.f, wait: noWait }), /You didn't let Euterpe use your Grok plan/);
    const lapsed = fakeXai({ "/oauth2/token": { status: 400, body: { error: "expired_token" } } });
    await assert.rejects(finishSignIn(started(), { fetch: lapsed.f, wait: noWait }), /wasn't finished in time/);
    const late = fakeXai({ "/oauth2/token": { status: 400, body: { error: "authorization_pending" } } });
    await assert.rejects(finishSignIn(started({ deadline: Date.now() - 1 }), { fetch: late.f, wait: noWait }), /wasn't finished in time/);
    assert.equal(late.calls.length, 0, "a code past its time isn't asked about");
    const odd = fakeXai({ "/oauth2/token": { status: 500, body: { error: "server_error", error_description: "Try later" } } });
    await assert.rejects(finishSignIn(started(), { fetch: odd.f, wait: noWait }), /didn't finish \(500\): Try later/);
    const offline = fakeXai({ "/oauth2/token": [new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed")] });
    await assert.rejects(finishSignIn(started(), { fetch: offline.f, wait: noWait }), /couldn't reach xAI's sign-in/);
    assert.equal(offline.calls.length, 3);
    const ctl = new AbortController();
    const pending = fakeXai({ "/oauth2/token": { status: 400, body: { error: "authorization_pending" } } });
    const signing = finishSignIn(started({ interval: 60_000 }), { fetch: pending.f, signal: ctl.signal });
    ctl.abort();
    await assert.rejects(signing, SignInCancelled);
});

// ---------- staying signed in ----------

test("a renewal uses the refresh token once and keeps the new one, and whose account it is", async () => {
    const x = fakeXai({ "/oauth2/token": { body: { access_token: "at-2", refresh_token: "rt-2", expires_in: 21600 } } });
    const l = await refreshLogin(login(), x.f);
    assert.deepEqual(Object.fromEntries(x.calls[0].form), { grant_type: "refresh_token", client_id: CLIENT_ID, refresh_token: "rt-1" });
    assert.equal(l.access, "at-2");
    assert.equal(l.refresh, "rt-2");
    assert.equal(l.subject, "xai-user-1");
    assert.equal(l.email, "writer@example.com");
});

test("a renewal xAI refuses for good ends the sign-in; a plan it turns down doesn't", async () => {
    for (const reply of [{ status: 400, body: { error: "invalid_grant", error_description: "Refresh token reused" } }, { status: 401, body: { error: "unauthorized" } }]) {
        const x = fakeXai({ "/oauth2/token": reply });
        const err = await refreshLogin(login(), x.f).catch((e) => e);
        assert.ok(err instanceof SignInNeeded, JSON.stringify(reply));
        assert.equal(err.message, GROK_SIGN_IN_EXPIRED);
        assert.match(err.detail ?? "", new RegExp(`^${reply.status} `), "xAI's answer, for the log");
    }
    const tier = fakeXai({ "/oauth2/token": { status: 403, body: { error: "forbidden", error_description: "The caller does not have permission to execute the specified operation" } } });
    const turned = await refreshLogin(login(), tier.f).catch((e) => e);
    assert.ok(!(turned instanceof SignInNeeded), "signing in again wouldn't change it");
    assert.match(turned.message, /xAI didn't let Euterpe use your Grok plan \(The caller does not have permission/);
    const down = fakeXai({ "/oauth2/token": { status: 503, body: "upstream unavailable" } });
    assert.match((await refreshLogin(login(), down.f).catch((e) => e)).message, /couldn't renew its Grok sign-in \(503\): upstream unavailable/);
});

test("signing out revokes the refresh token; a revocation that fails says so", async () => {
    const x = fakeXai({ "/oauth2/revoke": { body: "" } });
    assert.equal(await revokeLogin(login(), x.f), true);
    assert.equal(x.calls[0].url, "https://auth.x.ai/oauth2/revoke");
    assert.deepEqual(Object.fromEntries(x.calls[0].form), { token: "rt-1", token_type_hint: "refresh_token", client_id: CLIENT_ID });
    assert.equal(await revokeLogin(login(), fakeXai({ "/oauth2/revoke": { status: 500, body: "" } }).f), false);
    assert.equal(await revokeLogin(login(), fakeXai({ "/oauth2/revoke": new TypeError("fetch failed") }).f), false);
});

/** A store as VS Code's secret storage would be: one login, shared; the lock just runs. */
function memoryStore(first?: GrokLogin) {
    let kept: GrokLogin | undefined = first;
    const ended: string[] = [];
    let locks = 0;
    const store: LoginStore<GrokLogin> = {
        load: async () => kept,
        save: async (l) => { kept = l; },
        end: async (_l, why) => { ended.push(why.message); kept = undefined; },
        lock: async (fn) => { locks++; return fn(); },
    };
    return { store, ended, get kept() { return kept; }, set kept(l) { kept = l; }, get locks() { return locks; } };
}

test("every request on the plan says it's a coding agent's, and which client: Euterpe, at the protocol version the service takes", async () => {
    const h = serviceHeaders("at-1");
    assert.equal(h.Authorization, "Bearer at-1");
    assert.equal(h["X-XAI-Token-Auth"], "xai-grok-cli");
    assert.equal(h["x-authenticateresponse"], "authenticate-response");
    assert.equal(h["x-grok-client-identifier"], "euterpe");
    assert.equal(h["x-grok-client-version"], PROTOCOL_VERSION);
    assert.ok(PROTOCOL_VERSION.split(".").map(Number).reduce((a, n) => a * 1000 + n, 0) >= 1_000_013, "the service turns away older ones (HTTP 426)");
    // a model request adds the conversation (for its cache) and the model; a fresh request ID each time
    const s = memoryStore(login());
    const auth = new GrokAuth(login(), s.store);
    const a = await auth.headers(false, { conversation: "sess-1", model: "grok-x" });
    const b = await auth.headers(false, { conversation: "sess-1", model: "grok-x" });
    assert.equal(a["x-grok-conv-id"], "sess-1");
    assert.equal(a["x-grok-session-id"], "sess-1");
    assert.equal(a["x-grok-model-override"], "grok-x");
    assert.notEqual(a["x-grok-req-id"], b["x-grok-req-id"]);
    assert.equal((await auth.headers())["x-grok-conv-id"], undefined, "a listing isn't a conversation's");
    assert.equal(s.locks, 0, "a fresh token isn't renewed");
});

test("a token about to expire is renewed under the lock, once, and a newer one another window got is taken up instead", async () => {
    const soon = login({ expires: Date.now() + 60_000 });
    const s = memoryStore(soon);
    const x = fakeXai({ "/oauth2/token": { body: { access_token: "at-2", refresh_token: "rt-2", expires_in: 21600 } } });
    const auth = new GrokAuth(soon, s.store, x.f);
    const [h1, h2] = await Promise.all([auth.headers(), auth.headers()]);
    assert.equal(h1.Authorization, "Bearer at-2");
    assert.equal(h2.Authorization, "Bearer at-2");
    assert.equal(x.calls.length, 1, "one renewal for both");
    assert.equal(s.kept?.refresh, "rt-2");
    // another window renewed it meanwhile: that one, no renewal of a refresh token that's spent
    const other = memoryStore(login({ access: "at-other", refresh: "rt-other" }));
    const y = fakeXai({});
    const stale = new GrokAuth(soon, other.store, y.f);
    assert.equal((await stale.headers()).Authorization, "Bearer at-other");
    assert.equal(y.calls.length, 0);
    // the service refused a token that looked fresh: renewed anyway
    const forced = memoryStore(login());
    const z = fakeXai({ "/oauth2/token": { body: { access_token: "at-3", refresh_token: "rt-3", expires_in: 21600 } } });
    assert.equal((await new GrokAuth(login(), forced.store, z.f).headers(true)).Authorization, "Bearer at-3");
});

test("a renewal refused for good ends the kept sign-in; signed out meanwhile, Euterpe says it isn't signed in", async () => {
    const soon = login({ expires: Date.now() + 60_000 });
    const s = memoryStore(soon);
    const x = fakeXai({ "/oauth2/token": { status: 400, body: { error: "invalid_grant" } } });
    await assert.rejects(new GrokAuth(soon, s.store, x.f).headers(), SignInNeeded);
    assert.deepEqual(s.ended, [GROK_SIGN_IN_EXPIRED]);
    const gone = memoryStore(undefined);
    await assert.rejects(new GrokAuth(soon, gone.store, x.f).headers(), /isn't signed in to Grok anymore/);
});

test("a sign-in is kept as JSON, and what's left once it ends", () => {
    const l = login();
    assert.deepEqual(parseGrokLogin(JSON.stringify(l)), l);
    for (const bad of [undefined, "", "{", "null", JSON.stringify({ ...l, refresh: 3 }), JSON.stringify({ ...l, expires: "soon" })]) { assert.equal(parseGrokLogin(bad), undefined, String(bad)); }
    const ended = endGrokLogin(l, new SignInNeeded(GROK_SIGN_IN_EXPIRED));
    assert.deepEqual({ ...ended, at: 0 }, { subject: "xai-user-1", email: "writer@example.com", ended: GROK_SIGN_IN_EXPIRED, at: 0 });
    assert.ok(!("refresh" in ended) && !("access" in ended), "no token outlives the sign-in");
    assert.deepEqual(parseGrokEnded(JSON.stringify(ended)), ended);
    assert.equal(parseGrokEnded(JSON.stringify(l)), undefined, "a live sign-in hasn't ended");
    assert.equal(parseGrokLogin(JSON.stringify(ended)), undefined, "an ended one isn't live");
});

// ---------- the plan's models ----------

test("the plan's models, from xAI's catalog as Grok Build reads it: in its order, minus what isn't for Euterpe", async () => {
    const x = fakeXai({
        "/v1/models-v2": {
            body: {
                data: [
                    { id: "grok-a", name: "Grok A", description: "The flagship.", context_window: 500000, api_backend: "responses", reasoning_efforts: [{ value: "low" }, { value: "HIGH" }] },
                    { modelId: "grok-b", contextWindows: [256000, 2000000], apiBackend: "responses", supportsReasoningEffort: false },
                    { _meta: { model: "grok-c", contextWindow: 128000, name: "Grok C" }, capabilities: { reasoning_effort: ["low", "medium"] } },
                    { id: "grok-hidden", api_backend: "responses", hidden: true },
                    { id: "grok-chat-only", api_backend: "chat_completions" },
                    { id: "grok-for-keys", api_backend: "responses", api_key: "byok" },
                    { id: "GROK-A", api_backend: "responses" },
                    { name: "no id" },
                    "junk",
                ],
            },
        },
    });
    const models = await grokModels(serviceHeaders("at-1"), x.f);
    assert.equal(x.calls[0].url, `${GROK_BASE_URL}/models-v2`);
    assert.equal((x.calls[0].init.headers as Record<string, string>).Authorization, "Bearer at-1");
    assert.deepEqual(models, [
        { id: "grok-a", name: "Grok A", detail: "The flagship.", efforts: ["low", "high"], context: 500000 },
        { id: "grok-b", name: "grok-b", detail: "", efforts: [], context: 256000 },
        { id: "grok-c", name: "Grok C", detail: "", efforts: ["low", "medium"], context: 128000 },
    ]);
});

test("a catalog that couldn't be listed says why, with its status; a plan or a version xAI turns away, in those words", async () => {
    const x = fakeXai({ "/v1/models-v2": { status: 500, body: { error: "Internal error" } } });
    const err = await grokModels(serviceHeaders("at-1"), x.f).catch((e) => e);
    assert.equal(err.status, 500);
    assert.equal(err.message, "xAI didn't list your Grok plan's models (500): Internal error");
    const gate = fakeXai({ "/v1/models-v2": { status: 426, body: { error: "Your Grok CLI version (none) is outdated. Please update to version 1.0.13 or later." } } });
    const outdated = await grokModels(serviceHeaders("at-1"), gate.f).catch((e) => e);
    assert.equal(outdated.status, 426);
    assert.equal(outdated.message, "xAI turned this version of Euterpe away: update Euterpe.", "xAI's words there are for its CLI");
    assert.match(outdated.detail, /^426 Your Grok CLI version \(none\) is outdated/, "for the log");
    const tier = fakeXai({ "/v1/models-v2": { status: 403, body: { error: "Your subscription doesn't include this service." } } });
    assert.equal((await grokModels(serviceHeaders("at-1"), tier.f).catch((e) => e)).message, "xAI didn't let Euterpe use your Grok plan (Your subscription doesn't include this service.).");
    assert.deepEqual(await grokModels(serviceHeaders("at-1"), fakeXai({ "/v1/models-v2": { body: {} } }).f), []);
});
