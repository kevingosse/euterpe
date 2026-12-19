// Chapter 18: Euterpe's mind on the writer's Grok plan (Sign in with Grok).
"use strict";

const { HELLO, wake, startSession, panelShows, settingsInstead, chat } = require("./lib");

const LOGIN = "euterpe.grok.login";
const ACCOUNT = { subject: "xai-7Qp2Lm", email: "writer@example.com" };
/** A sign-in made earlier, good for an hour (or as long as `expires` says, from now). */
const login = (expires = 3600_000) => JSON.stringify({ ...ACCOUNT, access: "grok-access-0", refresh: "grok-refresh-0", expires: Date.now() + expires });
/** The Grok plan, set up: the provider, and (unless `signedIn` is false) a sign-in. */
const plan = ({ signedIn = true, settings = {}, ...extra } = {}) => () => ({
    provider: "grok",
    settings,
    ...(signedIn ? { secrets: { [LOGIN]: login() } } : {}),
    ...extra,
});
const GROK_HELLO = { ...HELLO, say: "Hey you. Piper here, on your Grok plan today. A benchmark post that admits the benchmark lied? I'm hooked." };

/** The writer goes to xAI's page for the code (the bench's stand-in), answering it so. */
async function signInPage(t, answer = "allow") {
    const page = await t.browser.next({ url: /accounts\.x\.ai/ });
    return { page, answer: () => page.answer(answer) };
}
const signedIn = (t) => t.until(() => /signed in to Grok/.test(t.output()), { what: "the Grok sign-in", timeout: 20_000 });

module.exports = {
    id: "grok",
    title: "18. On a Grok plan",
    intro: "Euterpe's mind on the writer's Grok plan (SuperGrok or X Premium), a mind of its own: signing in with Grok (a code to confirm on xAI's page), a session on the plan, what happens when xAI says no.",
    scenarios: [
        {
            id: "grok-settings",
            title: "The settings window, on Grok",
            summary: "The writer switches the mind to Grok, not signed in yet.",
            world: {},
            async run(t) {
                t.run("euterpe.openSettings");
                await t.webview.do("wait", "#persona");
                await t.wait(400);
                await t.webview.do("click", '[data-set="provider"][data-value="grok"]');
                await t.webview.do("wait", '[data-run="signIn"]');
                await t.wait(600);
                await t.webview.do("top");
                await t.screen("switch", "Grok", "The mind's fifth choice, in graphite (xAI's black and white). Right under it, the sign-in to the writer's Grok plan.");
                await t.webview.do("scroll", "#mind");
                await t.screen("no-models", "No models yet", "Not until the writer signs in.");
            },
        },
        {
            id: "grok-first-session",
            title: "The first session on a Grok plan",
            summary: "A writer who chose the Grok plan starts their first session: the sign-in, the plan's models, the session.",
            world: plan({ signedIn: false }),
            async run(t) {
                await settingsInstead(t, { selector: '[data-run="signIn"]' });
                await t.screen("sign-in-first", "Continue with Grok first", "Not signed in yet: Euterpe's settings open at the choice of mind, on Grok, where the sign-in is.");
                await t.webview.do("click", '[data-run="signIn"]');
                const { page, answer } = await signInPage(t);
                await t.progress({ title: /continue with Grok in your browser \(code [A-Z0-9]{4}-[A-Z0-9]{4}\)/ });
                await t.screen("waiting", "Waiting for the sign-in", "The browser opens xAI's page for the code (the bench's stand-in: pick how it goes); VS Code shows the same code while it waits, with a way to cancel.");
                answer();
                await signedIn(t);
                page.close();
                await t.wait(1200);
                await t.screen("signed-in", "Signed in", "Back from xAI's page: Euterpe's settings say who's signed in, and list the plan's models.");
                const first = t.mind.turn({ kind: "session_start" });
                await wake(t);
                const turn = await first;
                const answered = t.session.response();
                turn.reply(GROK_HELLO);
                await answered;
                await t.panel.bubble();
                await t.screen("session", "A session on the plan", "In Grok's graphite. With no model chosen, Euterpe's pick: the first the plan lists.");
            },
        },
        {
            id: "grok-sign-in-outcomes",
            title: "Sign-ins that don't work out",
            summary: "Sign In with Grok: the writer denies it on xAI's page, lets the code expire, signs in twice, cancels; xAI's sign-in turns Euterpe away; the browser won't open.",
            world: plan({ signedIn: false }),
            async run(t) {
                const attempt = async (answer, key, title, notes, expect) => {
                    t.run("euterpe.signInGrok");
                    const p = await signInPage(t, answer);
                    p.answer();
                    const n = await t.notification({ text: expect, timeout: 20_000 });
                    await t.wait(800);
                    await t.screen(key, title, notes);
                    n.close();
                    p.page.close();
                };
                await attempt("deny", "denied", "The writer says no", "On xAI's page, then in VS Code.", /You didn't let Euterpe use your Grok plan/);
                await attempt("expire", "expired", "The code expired", "Not confirmed on xAI's page in time.", /wasn't finished in time/);
                // signing in again while a sign-in waits, then cancelling it
                t.run("euterpe.signInGrok");
                await signInPage(t);
                const p = await t.progress({ title: /continue with Grok/ });
                t.run("euterpe.signInGrok");
                const busy = await t.notification({ text: /waiting for you to sign in to Grok/ });
                await t.screen("waiting", "Already waiting", "");
                busy.close();
                p.cancel();
                await p.done;
                await t.wait(600);
                await t.screen("cancelled", "Cancelled", "The writer cancels: nothing more is said.");
                // xAI's sign-in refuses Euterpe before any page opens (as it would if xAI stopped taking its sign-ins)
                t.world.spec.grok = { device: { status: 400, body: { error: "invalid_client", error_description: "Client authentication failed." } } };
                t.run("euterpe.signInGrok");
                const refused = await t.notification({ text: /didn't start \(400\)/ });
                await t.screen("refused", "xAI's sign-in turns Euterpe away", "Before any page opens: what the writer would see if xAI stopped taking sign-ins from Euterpe.");
                refused.close();
                t.world.spec.grok = {};
                t.world.openExternalFails = true;
                t.run("euterpe.signInGrok");
                await t.notification({ text: /couldn't open your browser for the Grok sign-in/ });
                await t.screen("no-browser", "The browser didn't open", "");
                t.world.openExternalFails = false;
            },
        },
        {
            id: "grok-session",
            title: "A session on the plan",
            summary: "Signed in: a session, and Choose Model with the plan's own models.",
            world: plan(),
            async run(t) {
                await startSession(t, { hello: GROK_HELLO });
                t.world.spec.network = { ...(t.world.spec.network || {}), hold: ["/models-v2"] };
                t.run("euterpe.chooseModel");
                await t.quickPick({ title: "Euterpe's Model", busy: true });
                await t.screen("listing", "Listing the plan's models", "Choose Model opens at once, and says what it waits for while the plan lists its models (the bench holds the answer here).");
                t.release("network");
                const qp = await t.quickPick({ title: "Euterpe's Model" });
                await t.screen("models", "The plan's models", "Listed from xAI's catalog (the bench's), in its order, with xAI's names and descriptions; models it hides, and those that don't speak the Responses API, are left out.");
                qp.hide();
            },
        },
        {
            id: "grok-refused",
            title: "When xAI says no",
            summary: "xAI's service turns the plan away (a plan without it), or this version of Euterpe (below the version it takes); mid-session, a usage limit, and a sign-in it refuses.",
            world: plan(),
            async run(t) {
                // (before a session: with no model chosen, listing the plan's models is the first thing xAI refuses)
                t.world.spec.grok = { tier: false };
                await wake(t);
                const tier = await t.notification({ text: /didn't let Euterpe use your Grok plan/ });
                await t.screen("tier", "A plan without it", "xAI's service answers only plans that include it (SuperGrok, X Premium…): the account's doesn't.");
                tier.close();
                t.world.spec.grok = { floor: "1.0.40" };
                await wake(t);
                const gate = await t.notification({ text: /turned this version of Euterpe away/ });
                await t.screen("version", "This version turned away", "xAI's service takes coding agents from a version up; Euterpe says it's at the one xAI asked for. Once xAI raises it, only a new version of Euterpe gets through. (xAI's own words, for its CLI, go to the log.)");
                gate.close();
                t.world.spec.grok = {};
                await startSession(t, { hello: GROK_HELLO });
                await t.panel.do("openChat");
                await chat(t, "Read the last paragraph again?", { error: { status: 429, body: { error: "You have reached your usage limit for this period." } } }, { open: false });
                await t.panel.chat("usage limit");
                await t.screen("limit", "A usage limit", "In the chat: xAI's words, and what spends less of the plan. (No usage page to send the writer to: xAI has none for this.)");
                await chat(t, "Still there?", { error: { status: 401, body: { error: "Invalid or expired credentials (auth_kind=bearer, upstream=Unauthenticated, reason=token rejected)" } } }, { open: false });
                await t.notification({ text: /Grok refused Euterpe's sign-in/, timeout: 30_000 });
                await t.wait(800);
                await t.screen("refused", "Grok refuses the sign-in", "Even after a renewal: the session waits for a new sign-in.");
            },
        },
        {
            id: "grok-signed-out",
            title: "The sign-in ends mid-session",
            summary: "xAI won't renew the sign-in: the session waits for a new one, and goes on once the writer signs in again.",
            world: plan(),
            async run(t) {
                await startSession(t, { hello: GROK_HELLO });
                t.world.spec.grok = { refresh: "reused" };
                t.warp(3600_000);
                await t.type(" One more sentence.", { at: "end" });
                const n = await t.notification({ text: /Grok sign-in expired/, timeout: 30_000 });
                await t.wait(800);
                await t.screen("ended", "The sign-in expired", "A notice in VS Code, the panel asking for a sign-in, and a line in the chat.");
                await t.panel.do("openChat");
                await t.panel.do("type", "Are you there?");
                await t.panel.chat("answers once you continue");
                await t.screen("waiting", "Euterpe waits", "What the writer says meanwhile waits too.");
                t.world.spec.grok = {};
                n.click("Continue with Grok");
                const p = await signInPage(t);
                const answered = t.session.response();
                p.answer();
                await answered;
                await t.wait(1000);
                p.page.close();
                await panelShows(t, (h) => !h.problem, "the panel's word on the sign-in to go");
                await t.wait(600);
                await t.screen("back", "Back", "Signed in again: the turns that waited go, and so does the panel's word on the sign-in.");
            },
        },
        {
            id: "grok-renewal-fails",
            title: "Renewals xAI refuses",
            summary: "As a session starts: a renewal xAI refuses for good, then one it refuses for the plan, then one that fails for now.",
            world: plan({ signedIn: false }),
            async run(t) {
                t.world.spec.grok = { refresh: "reused" };
                await t.secret(LOGIN, login(60_000));
                await settingsInstead(t, { selector: '[data-run="signIn"]' });
                await t.screen("expired", "It expired", "Renewing the sign-in as the session starts, xAI refuses: Euterpe's settings open where the sign-in is.");
                t.world.spec.grok = { refresh: "tier" };
                await t.secret(LOGIN, login(60_000));
                await wake(t);
                const tier = await t.notification({ text: /didn't let Euterpe use your Grok plan/ });
                await t.screen("tier", "Refused for the plan", "Signing in again wouldn't change it: the sign-in stays.");
                tier.close();
                t.world.spec.grok = { refresh: "down" };
                await wake(t);
                await t.notification({ text: /couldn't renew its Grok sign-in/ });
                await t.screen("down", "xAI's sign-in is down", "A renewal that fails for now: with no model chosen, the session can't start.");
            },
        },
        {
            id: "grok-sign-out",
            title: "Signing out of Grok",
            summary: "Sign Out of Grok, then again with no sign-in.",
            world: plan({ grok: { revoke: "fail" } }),
            async run(t) {
                t.run("euterpe.signOutGrok");
                const m = await t.modal({ text: /Sign Euterpe out of Grok/ });
                await t.screen("ask", "Sign out?", "");
                m.click("Sign Out");
                await t.until(() => /signed out of Grok/.test(t.output()), { what: "the sign-out" });
                await t.wait(600);
                await t.screen("signed-out", "Signed out", "xAI didn't confirm the sign-in ended there (the bench's xAI fails here): Euterpe forgets it all the same, and only its log says so, as xAI has no page to send the writer to.");
                t.run("euterpe.signOutGrok");
                await t.notification({ text: /isn't signed in to Grok/ });
                await t.screen("not-signed-in", "Not signed in", "");
            },
        },
    ],
};
