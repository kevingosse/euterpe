// app.js: the overlay's view. Renders what the mind says and does, forwards what the writer
// types. The only autonomy here is Clawd's body (clawd/director.js): reflexes, not judgment.
(function () {
    "use strict";
    const C = window.Clawd, E = window.euterpe, MD = window.Markdown;
    // In VS Code's panel (panel.js, a webview) rather than a window of its own (preload.js): the
    // page is the panel, and Clawd stands, and is carried, in it.
    const PANEL = !!E.panel;
    if (PANEL) document.documentElement.classList.add("in-panel");

    const params = new URLSearchParams(PANEL ? E.params() : location.search);
    const PORT = params.get("port");
    const TOKEN = params.get("token") || "";
    const DEMO = params.get("demo") === "1";
    // A window waiting, hidden, for the writer to carry Euterpe out of VS Code's panel (main.js,
    // take-over): Clawd shows when it takes over, already in the writer's hand.
    const STANDBY = !PANEL && params.get("standby") === "1";
    // Each pixel of the art is avatarScale × avatarScale pixels (euterpe.avatarScale; another comes in a "scale" message).
    let avatarScale = Math.max(1, Math.min(6, Math.round(+params.get("scale") || 3)));
    const CHARS_PER_SEC = 62;
    const MDX = {
        openExternal: E.openExternal, copy: E.copy,
        // a link to the writer's own text: VS Code goes there, and so does the keyboard (the chat stays open)
        goTo(id) {
            if (!send({ type: "passage", id })) return;
            if (!PANEL && chatOpen()) E.blurWindow(true);
        },
    };

    const frameWidth = () => document.documentElement.style.setProperty("--px", `${Math.max(2, Math.round(avatarScale * 0.75))}px`);
    frameWidth();
    // Euterpe's colour (euterpe.accentColor; another comes in an "accent" message): the chat's shades of it (accent.js).
    const paint = (accent) => { for (const [k, v] of Object.entries(window.Accent.overlay(accent))) document.documentElement.style.setProperty(k, v); };
    paint(params.get("accent"));

    // The body Euterpe wears: Clawd (only a mind on Claude asks for him), or a mascot pack
    // (clawd/pack.js). A pack that can't be drawn leaves the default mascot on stage, whatever the mind.
    const FALLBACK = (E.fallbackMascot && E.fallbackMascot()) || null;
    function compile(m) {
        try {
            return C.compileMascot(m.pack, m.id);
        } catch (err) {
            console.error(`mascot ${m.id}: ${err.message}`);
            return null;
        }
    }
    function wear(m) {
        if (!m || !m.pack) { C.useMascot(null); return; }
        C.useMascot(compile(m) || (FALLBACK && FALLBACK.pack ? compile(FALLBACK) : null));
    }
    wear(E.initialMascot());

    const director = new C.Director();
    const stage = new C.Stage(document.getElementById("stage"), { scale: avatarScale, director });
    const now = () => stage.now();
    stage.start();
    // In the panel she's there already, asleep until a session wakes her (setMode).
    if (STANDBY) document.getElementById("stage").style.visibility = "hidden";
    else if (!PANEL) director.enter(now() + 0.3);
    // While the first turn runs (Euterpe is reading memory and the draft), Clawd reads, however
    // long it takes. The first answer replaces this: a new expression supersedes a change still pending.
    if (PANEL) director.setExpression("sleepy", now(), { hold: true });
    else if (!DEMO && !STANDBY) director.setExpression("reading", now() + C.ENTER + 0.3, { hold: true });

    const $ = (id) => document.getElementById(id);
    const bubble = $("bubble"), bubbleContent = $("bubble-content"), bubbleOffers = $("bubble-offers"), tail = $("bubble-tail");
    const panel = $("chat-panel"), log = $("chat-log"), input = $("chat-input");
    const badge = $("notes-badge"), badgeCount = $("notes-count");
    // In VS Code's panel the page stays from one session to the next, and shows Euterpe as she is
    // (setMode): asleep there between sessions ("asleep": the home card says what stands in the way,
    // and how to wake her), in it during one ("here"), or away in a window of her own ("away": the
    // panel shows the chat, and the way to call her back).
    const topEl = $("top"), homeEl = $("home"), barEl = $("bar");
    let mode = PANEL ? "asleep" : "here";
    let home = { state: "asleep", problem: null, minds: null };

    let ws = null, wsRetries = 0, wsEverOpen = false, leaving = false;
    let thinkingRow = null;

    // ---------- layout ----------
    // Where Clawd's stage is: the window's bottom-right corner, except in VS Code's window, where
    // the window is moved to keep the chat in it (main.js, "staying in VS Code's window"). There the
    // chat and the bubble may be below Clawd, and sides of the chat VS Code's window holds don't
    // resize.
    let place = E.initialPlace() || { right: 0, bottom: 0, below: false, held: "" };
    const stageEl = $("stage");

    // In a panel, Clawd's feet are anywhere in it, kept as fractions of the room he has there (0 to
    // 1 across and down); he's as big as the avatar scale, or smaller to fit. While the chat is
    // open it takes most of the panel, and he stands under it, smaller still.
    let spot = (PANEL && E.initialSpot()) || { fx: 0.5, fy: 1 };
    let feet = null, room = null, placing = false;
    const MARGIN = 8;
    // The body around its ground point, in art pixels, with room for a jump or arms up.
    function bodyBox() {
        const m = C.mascot;
        return { left: m.halfWidth + 3, right: m.halfWidth + 3, top: 3 - m.top, bottom: 3 };
    }
    // (in whole device pixels per art pixel: the edges stay crisp)
    function panelScale(chat) {
        const dpr = window.devicePixelRatio || 1, b = bodyBox();
        const w = window.innerWidth - 2 * MARGIN, h = window.innerHeight - 2 * MARGIN - topInset();
        let k = Math.min(Math.round(avatarScale * dpr), Math.floor((w * dpr) / (b.left + b.right)), Math.floor((h * dpr) / (b.top + b.bottom)));
        if (chat) k = Math.min(Math.round(k / 2), Math.floor((h * 0.22 * dpr) / (b.top + b.bottom)));
        return Math.max(1, k) / dpr;
    }
    // Where his feet are at k CSS px per art pixel, and the room they have.
    function feetAt(k, chat) {
        const b = bodyBox(), w = window.innerWidth, h = window.innerHeight;
        const r = { x0: MARGIN + b.left * k, x1: w - MARGIN - b.right * k, y0: MARGIN + topInset() + b.top * k, y1: h - MARGIN - b.bottom * k };
        const x = r.x1 > r.x0 ? r.x0 + spot.fx * (r.x1 - r.x0) : w / 2;
        return { x, y: chat || r.y1 <= r.y0 ? r.y1 : r.y0 + spot.fy * (r.y1 - r.y0), room: r };
    }
    function placeInPanel() {
        const chat = !panel.classList.contains("hidden"), b = bodyBox(), m = C.mascot;
        const h = window.innerHeight, dpr = window.devicePixelRatio || 1;
        let s = panelScale(chat), at = feetAt(s, chat);
        // A bubble that fits neither above him nor below (a short panel): while it's up, he stands
        // at the bottom, smaller, under it.
        if (!chat && !bubble.classList.contains("hidden")) {
            sizeBubble(cssPx());
            const need = bubble.offsetHeight + 10 + 5 * cssPx() + 4;
            if (need > at.y + (m.top - 1) * s && need > h - (at.y + 2 * s)) {
                s = Math.max(1, Math.min(Math.round(s * dpr), Math.floor(((h - MARGIN - need) * dpr) / (b.top + b.bottom)))) / dpr;
                at = feetAt(s, true);
            }
        }
        if (Math.abs(stage.scale - s) > 1e-6) { placing = true; stage.setScale(s); placing = false; }
        const k = stage.cssPx, { x, y } = at;
        room = at.room;
        feet = { x, y, top: y - b.top * k };
        stageEl.style.left = `${Math.round(x - stage.gx * k)}px`;
        stageEl.style.top = `${Math.round(y - stage.gy * k)}px`;
        // toward the middle of the panel, where there's room to look
        director.gazeDir = x > window.innerWidth / 2 ? -1 : 1;
    }
    function applyPlace() {
        // from the window's bottom edge, or its top (tether.js: the edge that moves with him)
        const fromTop = Number.isFinite(place.top);
        stageEl.style.right = `${place.right}px`;
        stageEl.style.bottom = fromTop ? "auto" : `${place.bottom}px`;
        if (!PANEL) stageEl.style.top = fromTop ? `${place.top}px` : "auto";
        bubble.classList.toggle("below", place.below);
        for (const side of "lrtb") panel.classList.toggle(`held-${side}`, place.held.includes(side));
        layout();
    }
    E.onPlace((p) => { place = p; applyPlace(); });
    function drawTail() {
        const rows = ["icccci.", ".iccci.", "..icci.", "...ici.", "....ii."];
        const g = tail.getContext("2d");
        g.clearRect(0, 0, 7, 5);
        rows.forEach((row, y) => [...row].forEach((ch, x) => {
            if (ch === ".") return;
            g.fillStyle = ch === "i" ? "#2B2233" : "#FFF5E2";
            g.fillRect(x, y, 1, 1);
        }));
    }
    function layout() {
        if (placing) return;
        if (PANEL) placeInPanel();
        const a = stage.anchor();
        if (PANEL) {
            panel.style.top = `${10 + topInset()}px`;
            panel.style.bottom = mode === "away" ? "10px" : `${Math.round(window.innerHeight - feet.top + 6)}px`;
        } else if (place.below) {
            panel.style.top = `${Math.round(a.ground + 12)}px`;
            panel.style.bottom = "10px";
        } else {
            panel.style.top = "10px";
            panel.style.bottom = `${Math.max(30 * avatarScale, window.innerHeight - a.headTop + 30)}px`;
        }
        // by the upper-left corner of Clawd's head (emotes pop up on the right), or its right if
        // he's at the window's left side
        const left = a.left - badge.offsetWidth - 10;
        badge.style.left = `${Math.round(left >= 4 ? left : a.right + 10)}px`;
        badge.style.top = `${Math.round(Math.max(4, a.headTop - 16))}px`;
        if (!bubble.classList.contains("hidden")) positionBubble();
    }
    // In the panel, what's at its top (setMode): what stands in the way of a session, the way to wake
    // her, or to call her back.
    function topInset() {
        if (!PANEL) return 0;
        // (the strip and the home card, at the top: the chat starts 8px under them)
        const h = topEl.offsetHeight;
        return h ? h - 10 + 8 : 0;
    }
    function cssPx() {
        return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--px")) || 3;
    }
    function positionBubble() {
        const a = stage.anchor(), px = cssPx();
        // above Clawd's head, or below his feet; long answers scroll inside the bubble rather than
        // run off the top of a short screen
        let room;
        if (PANEL) placeBubbleInPanel(a, px);
        else if (place.below) {
            const top = Math.round(a.ground + 6 + 5 * px);
            bubble.style.top = `${top}px`;
            bubble.style.bottom = "";
            room = window.innerHeight - top - 24 - 4 * px;
        } else {
            const bottom = Math.round(window.innerHeight - a.headTop + 10 + 5 * px);
            bubble.style.bottom = `${bottom}px`;
            bubble.style.top = "";
            room = window.innerHeight - bottom - 24 - 4 * px;
        }
        if (!PANEL) bubbleContent.style.maxHeight = `${Math.max(80, Math.min(340, room - offersHeight()))}px`;
        const w = bubble.offsetWidth;
        const right = Math.min(window.innerWidth - 10 - px, a.x + 70);
        const left = Math.max(8 + px, right - w);
        bubble.style.left = `${Math.round(left)}px`;
        tail.style.left = `${Math.round(Math.min(w - 8 * px, Math.max(px, a.x - left - 3 * px)))}px`;
    }
    // In a panel: as wide and tall as it holds; above Clawd, or below him if there's more room
    // there and it doesn't fit above; over him if it fits neither (a small panel).
    function sizeBubble(px) {
        bubble.style.maxWidth = `${Math.min(300, window.innerWidth - 20 - 2 * px)}px`;
        // (at most two thirds of the panel: long answers scroll)
        bubbleContent.style.maxHeight = `${Math.max(40, Math.min(340, window.innerHeight * 0.67 - 24 - 4 * px - offersHeight()))}px`;
    }
    // The edits offered under the bubble's words (they don't scroll with them).
    const offersHeight = () => (bubbleOffers.classList.contains("hidden") ? 0 : bubbleOffers.offsetHeight);
    function placeBubbleInPanel(a, px) {
        const h0 = window.innerHeight, pad = 4;
        sizeBubble(px);
        const h = bubble.offsetHeight, over = a.headTop - 10 - 5 * px, under = a.ground + 6 + 5 * px;
        const below = h > over - pad && h0 - pad - under > over - pad;
        bubble.classList.toggle("below", below);
        bubble.style.top = `${Math.round(below ? Math.max(pad, Math.min(under, h0 - pad - h)) : Math.max(pad, over - h))}px`;
        bubble.style.bottom = "";
    }
    drawTail();
    applyPlace();
    window.addEventListener("resize", layout);
    stage.onScale = layout;
    setTimeout(layout, 50);

    // ---------- speech ----------
    const talkDuration = (text) => Math.min(6, 0.35 + text.length / CHARS_PER_SEC);
    // After the bubble has finished writing itself: long enough to be caught with a glance
    // after finishing a sentence, longer for longer words.
    const readingTime = (text) => Math.min(45, Math.max(14, 8 + text.length * 0.06));
    let typer = null, hideTimer = null, bubbleText = "", typingEndsAt = 0;

    function textNodes(root) {
        const out = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement.closest(".copy-btn")) out.push(n);
        return out;
    }
    function stopTyping() {
        if (!typer) return;
        typer.clock?.stop();
        for (const s of typer.slots) { s.shown.data = s.full; s.ghost.remove(); }
        for (const b of typer.boxes) { b.el.classList.remove("ahead"); b.el.style.clipPath = ""; }
        typer = null;
        typingEndsAt = Date.now();
    }
    // What shows without words of its own (a code span's gray, a code block, a quote's bar, a
    // list's bullets), each with the number of characters before it.
    function boxesOf(root, nodes) {
        return [...root.querySelectorAll("code, pre, blockquote, li")].map((el) => {
            const before = nodes.filter((n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING);
            const css = getComputedStyle(el);
            return {
                el, at: before.reduce((n, t) => n + t.data.length, 0),
                byLine: el.matches("pre, blockquote"), line: parseFloat(css.lineHeight), top: parseFloat(css.paddingTop), bottom: parseFloat(css.paddingBottom),
            };
        });
    }
    // These come with their words: not before the first one, and a block grows a line at a time
    // (a code span's gray follows its letters: the rest of it is a ghost of its own).
    function showBoxes(boxes, shown, ghost) {
        for (const b of boxes) {
            b.el.classList.toggle("ahead", shown <= b.at);
            if (!b.byLine) continue;
            const line = ghost && b.el.contains(ghost) ? Math.round((ghost.offsetTop - b.top) / b.line) + 1 : 0;
            b.el.style.clipPath = line ? `inset(0 0 ${Math.max(0, b.el.offsetHeight - b.top - line * b.line - b.bottom)}px)` : "";
        }
    }
    // The bubble writes itself out while Clawd's mouth moves. The untyped rest is kept as
    // invisible text, so the bubble has its final size from the first frame.
    function showBubble(text, offers = [], error = false, question = null) {
        // (she's asking something: this waits for the answer)
        if (asking && !question) { holdForAnswer({ text, offers, error }); return; }
        clearTimeout(hideTimer);
        bubble.classList.remove("waiting");
        stopTyping();
        bubble.classList.remove("hidden", "leaving");
        bubble.classList.toggle("error", error);
        bubbleContent.innerHTML = MD.render(text);
        bubbleContent.classList.toggle("hidden", !text);
        bubbleOffers.replaceChildren(...offers.map((o) => proposalView(o.id, true)), ...(question ? [question] : []));
        bubbleOffers.classList.toggle("hidden", !offers.length && !question);
        MD.wire(bubbleContent, MDX);
        bubbleContent.scrollTop = 0;
        bubbleText = text;
        if (PANEL) layout();   // (Clawd may make room for it)
        else positionBubble();
        const nodes = textNodes(bubbleContent), boxes = boxesOf(bubbleContent, nodes);
        const slots = nodes.map((node) => {
            const code = node.parentElement.closest("code");
            const ghost = document.createElement(code ? "code" : "span");
            ghost.className = "ghost";
            ghost.textContent = node.data;
            (code || node).after(ghost);
            const full = node.data;
            node.data = "";
            return { shown: node, ghost, full };
        });
        const total = slots.reduce((n, s) => n + s.full.length, 0);
        // (as many characters as the time since it began allows: a late wake-up catches up)
        let shown = 0;
        const began = performance.now();
        typingEndsAt = Date.now() + (total / CHARS_PER_SEC) * 1000;
        const step = () => {
            shown = Math.min(total, Math.max(shown + 1, Math.floor(((performance.now() - began) / 1000) * CHARS_PER_SEC)));
            let left = shown;
            for (const s of slots) {
                const k = Math.max(0, Math.min(s.full.length, left));
                s.shown.data = s.full.slice(0, k);
                s.ghost.textContent = s.full.slice(k);
                left -= s.full.length;
            }
            if (shown >= total) stopTyping();
            else showBoxes(boxes, shown, slots.find((s) => s.ghost.textContent)?.ghost);
        };
        const mine = typer = { slots, boxes, clock: null };
        mine.clock = C.ticker(30, step);
        if (typer !== mine) mine.clock.stop();   // (all written at its first step)
        scheduleHide();
    }
    // Hide once the bubble has finished typing plus its reading time, never mid-sentence.
    function scheduleHide(minSeconds = 0) {
        clearTimeout(hideTimer);
        if (asking || bubble.classList.contains("waiting")) return;   // (till they answer, till she wakes)
        const typingLeft = Math.max(0, typingEndsAt - Date.now()) / 1000;
        const delay = Math.max(minSeconds, typingLeft + readingTime(bubbleText));
        hideTimer = setTimeout(() => hideBubble(), delay * 1000);
    }
    function hideBubble(instant = false) {
        clearTimeout(hideTimer);
        stopTyping();
        if (bubble.classList.contains("hidden")) return;
        const gone = () => { bubble.classList.add("hidden"); if (PANEL) layout(); };   // (Clawd takes the room back)
        if (instant) { gone(); return; }
        bubble.classList.add("leaving");
        setTimeout(() => { if (bubble.classList.contains("leaving")) gone(); }, 220);
    }
    bubble.addEventListener("click", (e) => {
        if (e.target.closest("a, .copy-btn, #bubble-offers") || window.getSelection().toString()) return;
        typer ? stopTyping() : asking ? answered() : hideBubble();
    });
    bubble.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    // brushing past it shouldn't cut a long message short: at least 5 s more, and never mid-typing
    bubble.addEventListener("mouseleave", () => {
        if (asking || bubble.classList.contains("hidden") || bubble.classList.contains("waiting")) return;
        clearTimeout(hideTimer);
        const typingLeft = Math.max(0, typingEndsAt - Date.now()) / 1000;
        hideTimer = setTimeout(() => hideBubble(), Math.max(5, typingLeft + 5) * 1000);
    });

    // What Euterpe says, and the edits it offers with it (Apply, or see the diff first).
    function say(text, offers = []) {
        if (text) {
            appendChat("euterpe", text);
            director.talk(now(), talkDuration(text));
        }
        for (const o of offers) showProposal({ ...o, state: "offered" });
        if (!chatOpen()) showBubble(text, offers);
    }

    // ---------- where she goes, out of the panel ----------
    // The first time she's out of it (the extension knows: "ask-place"), she asks, once she's put
    // down: in VS Code's window, or anywhere (euterpe.stayInWindow)? What she says meanwhile waits
    // for the answer, or till the question has been up long enough to be read. Without one, she goes
    // where the setting says.
    const PLACES = [
        [true, "In VS Code's window", "I stay within the window, and get minimized with it"],
        [false, "Anywhere, always on top", "I live on your desktop, you can drag me over any window"],
    ];
    const ASKED_MS = 30_000, LANDING_MS = 500;
    let asking = null;   // { since: when the question came up (0: not yet), held: what waits for the answer, mood: hers before it }
    let stays = null;    // euterpe.stayInWindow, as the extension last said
    let askTimer = null;
    function askPlace() {
        if (PANEL || leaving || asking || !E.canStay()) return;
        asking = { since: 0, held: null, mood: null };
        askSoon();
    }
    function askSoon() {
        setTimeout(() => {
            if (!asking || leaving || dragging || chatOpen()) return;   // (once she's put down, once the chat closes)
            if (asking.since && !bubble.classList.contains("hidden")) return;
            const t = now();
            if (!asking.since) {
                asking.since = Date.now();
                asking.mood = asleep ? "sleepy" : director.expressionAt(t);
                director.setExpression("curious", t, { hold: true });
            }
            const text = "Where do you want me?";
            director.talk(t, talkDuration(text));
            showBubble(text, [], false, placeView());
            if (asking.held) holdForAnswer(asking.held);
        }, LANDING_MS);
    }
    function placeView() {
        const div = document.createElement("div");
        div.className = "question";
        for (const [stay, name, what] of PLACES) {
            const b = document.createElement("button");
            b.className = "choice";
            b.dataset.stay = String(stay);
            b.innerHTML = "<strong></strong><span></span>";
            b.firstChild.textContent = name;
            b.lastChild.textContent = what;
            b.addEventListener("click", () => answered({ stay }));
            div.append(b);
        }
        const p = document.createElement("p"), a = document.createElement("button");
        a.className = "to-settings";
        a.textContent = "settings";
        a.addEventListener("click", () => answered({ settings: true }));
        p.append("You can change it later in the ", a, ".");
        div.append(p);
        return div;
    }
    function holdForAnswer(what) {
        asking.held = what;
        clearTimeout(askTimer);
        if (!asking.since) return;
        const wait = () => {
            if (!asking) return;
            if (bubble.matches(":hover")) { askTimer = setTimeout(wait, 3000); return; }   // (they're at it)
            answered();
        };
        askTimer = setTimeout(wait, Math.max(0, asking.since + ASKED_MS - Date.now()));
    }
    // stay: the writer's answer; settings: they'd rather see the settings; neither: none.
    function answered({ stay, settings = false } = {}) {
        if (!asking) return;
        const { held, mood } = asking, t = now();
        dropQuestion();
        send(typeof stay === "boolean" ? { type: "stay", stay } : { type: "place-asked", settings });
        if (asleep) director.setExpression("sleepy", t, { hold: true });
        else if (mood && mood !== "sleepy") director.setExpression(mood, t, { hold: mood === "reading" });
        if (held && !chatOpen()) showBubble(held.text, held.offers, held.error);
        else if (asleep && waitingFor) showWaiting();
        else hideBubble();
    }
    function dropQuestion() {
        clearTimeout(askTimer);
        asking = null;
    }

    // ---------- chat log ----------
    const chatOpen = () => !panel.classList.contains("hidden");
    function scrollLog() { log.scrollTop = log.scrollHeight; }
    // A new row goes above the thinking dots, if they're showing.
    function appendRow(div) {
        log.insertBefore(div, thinkingRow && thinkingRow.parentElement === log ? thinkingRow : null);
        scrollLog();
    }
    // (thumbs: the pictures the writer pasted with it, small)
    function appendChat(role, text, thumbs = []) {
        const div = document.createElement("div");
        div.className = `msg ${role} pixel-frame`;
        div.innerHTML = MD.render(text);
        MD.wire(div, MDX);
        if (thumbs.length) {
            const row = document.createElement("div");
            row.className = "pictures";
            for (const t of thumbs) {
                const img = document.createElement("img");
                img.alt = "";
                img.onload = scrollLog;   // (it has its height only now)
                img.src = t;
                row.append(img);
            }
            div.prepend(row);
        }
        appendRow(div);
    }
    function appendSystem(text, error = false) {
        const div = document.createElement("div");
        div.className = `msg system${error ? " error" : ""}`;
        div.textContent = text;
        appendRow(div);
    }

    // An edit Euterpe proposed when asked: the diff is in VS Code; the chat keeps a row with the
    // same Accept / Reject, and a button to bring the diff back. One it offered unasked waits under
    // its words, in the chat and the bubble: Apply, or Diff to see it first (Reject is the diff's).
    // A row stays as a record once decided.
    const proposals = new Map();   // id -> { file, label (an offer's), state }
    const PROPOSAL_ENDINGS = {
        accepted: "accepted", rejected: "rejected", dismissed: "closed without a decision",
        stale: "not applied: the text had changed", superseded: "replaced by a newer one", withdrawn: "withdrawn",
    };
    const OFFER_ENDINGS = { accepted: "applied", rejected: "rejected", stale: "the text has changed since", withdrawn: "withdrawn" };
    const undecided = (state) => state === "pending" || state === "offered";
    function proposalView(id, inBubble) {
        const p = proposals.get(id);
        const div = document.createElement("div");
        div.className = inBubble ? "offer" : `msg proposal${p.label ? " offer" : ""} pixel-frame`;
        div.dataset.proposal = id;
        div.innerHTML = '<div class="proposal-title"></div><div class="proposal-actions"></div>';
        const buttons = p.label ? [["accept", "Apply"], ["show", "Diff"]] : [["accept", "Accept"], ["reject", "Reject"], ["show", "Diff"]];
        for (const [decision, text] of buttons) {
            const b = document.createElement("button");
            b.dataset.decision = decision;
            b.textContent = text;
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                if (!send({ type: "proposal", id, decision }) && DEMO && decision !== "show") {
                    showProposal({ id, file: p.file, state: decision === "accept" ? "accepted" : "rejected" });
                }
            });
            div.lastChild.appendChild(b);
        }
        if (p.label) div.title = p.file;
        paintProposal(div, p);
        return div;
    }
    function paintProposal(div, p) {
        const title = div.querySelector(".proposal-title");
        if (undecided(p.state)) {
            title.textContent = p.label ? `✎ ${p.label}` : `✎ An edit to ${p.file}, open in VS Code`;
            return;
        }
        const ending = (p.label ? OFFER_ENDINGS : PROPOSAL_ENDINGS)[p.state] || p.state;
        title.textContent = p.label ? `✎ ${p.label}: ${ending}` : `✎ The edit to ${p.file}: ${ending}`;
        div.classList.add("settled", p.state);
        div.querySelector(".proposal-actions")?.remove();
    }
    function showProposal(msg) {
        const p = proposals.get(msg.id);
        if (!p) {
            if (!undecided(msg.state)) return;
            proposals.set(msg.id, { file: msg.file, label: msg.label || null, state: msg.state });
            appendRow(proposalView(msg.id, false));
            return;
        }
        // (an offer's diff opening and closing changes nothing here)
        if (!undecided(p.state) || undecided(msg.state)) return;
        p.state = msg.state;
        document.querySelectorAll(`[data-proposal="${msg.id}"]`).forEach((v) => paintProposal(v, p));
        if (PANEL && !bubble.classList.contains("hidden")) layout();   // (the bubble's offer may be shorter)
    }
    // While a chat turn is in flight Clawd looks thoughtful; if it ends without an answer
    // (a failed turn), the mood from before comes back.
    let moodBeforeThinking = null;
    function setThinking(on, answered = false) {
        const t = now();
        if (on && moodBeforeThinking === null) {
            moodBeforeThinking = director.expressionAt(t);
            director.setThinking(true, t);
        } else if (!on && moodBeforeThinking !== null) {
            if (!answered && director.expressionAt(t + C.LEAD) === "thinking") director.setExpression(moodBeforeThinking, t);
            moodBeforeThinking = null;
        }
        if (on && !thinkingRow) {
            thinkingRow = document.createElement("div");
            thinkingRow.className = "thinking-row pixel-frame";
            thinkingRow.innerHTML = "<span></span><span></span><span></span>";
            log.appendChild(thinkingRow);
            scrollLog();
        } else if (!on && thinkingRow) {
            thinkingRow.remove();
            thinkingRow = null;
        }
    }
    // One more note than a moment ago: the badge hops, so the new one gets noticed. (The first
    // note's badge pops in anyway.)
    let notes = 0;
    function setNotes(n) {
        const more = notes > 0 && n > notes;
        notes = n;
        badgeCount.textContent = String(n);
        badge.classList.toggle("hidden", !n);
        badge.classList.remove("bump");
        if (more) {
            void badge.offsetWidth;   // (so the hop starts over)
            badge.classList.add("bump");
        }
        layout();
    }
    badge.addEventListener("animationend", (e) => { if (e.animationName === "badge-bump") badge.classList.remove("bump"); });

    // The window only takes the keyboard while the chat is open (see main.js).
    function openChat(focus) {
        const wasOpen = chatOpen();
        panel.classList.remove("hidden");
        hideBubble(true);
        if (asking) asking.held = null;   // (it's in the chat)
        layout();
        scrollLog();
        E.setFocusable(true);
        if (focus) {
            E.focusWindow();
            setTimeout(() => input.focus(), 40);
            // Windows can refuse a focus request; one retry, and a click in the box always works
            setTimeout(() => { if (chatOpen() && !document.hasFocus()) { E.focusWindow(); input.focus(); } }, 350);
        }
        if (!wasOpen) refreshIgnore(true);
    }
    // keepFocus: the page keeps the keyboard (and the pointer: she's carried back into the panel)
    function closeChat(keepFocus = false) {
        // (away in her window, the panel is the chat)
        if (!chatOpen() || (PANEL && mode === "away")) return;
        panel.classList.add("hidden");
        if (!keepFocus) {
            input.blur();
            E.blurWindow();   // the keyboard goes back to the editor
        }
        if (PANEL) layout();   // Clawd grows back
        if (asking) askSoon();
        refreshIgnore(true);
    }
    let lastToggle = 0;
    function toggleChat() {
        if (Date.now() - lastToggle < 400) return;   // a double-click isn't open-then-close
        lastToggle = Date.now();
        chatOpen() ? closeChat() : openChat(true);
    }

    // ---------- the mind ----------
    function onMessage(msg) {
        const t = now();
        switch (msg.type) {
            case "mind":
                setThinking(false, true);
                if (asking) asking.mood = null;   // (this one is hers now)
                // a mood repeated in silence is the mind keeping its face steady, not a new feeling
                director.setExpression(msg.expression || "neutral", t, { fresh: !!(msg.say || msg.action) });
                if (msg.action) director.play(msg.action, t);
                else if (msg.looked) director.looked(t);
                setNotes(Math.max(0, msg.notes | 0));
                if (msg.say || (msg.offers && msg.offers.length)) say(msg.say || "", msg.offers || []);
                break;
            case "status":
                setThinking(msg.state === "thinking");
                break;
            case "notes":
                // the notes Euterpe held, all at once (the writer clicked the badge)
                setNotes(0);
                say(msg.text, msg.offers || []);
                break;
            case "user-echo":
                appendChat("user", msg.text, msg.thumbs);
                break;
            case "activity":
                director.typing(!!msg.typing, t);
                break;
            case "error":
                setThinking(false);
                appendSystem(msg.text || "Something went wrong.", true);
                // (with the chat closed, the bubble says it: else nobody would read it)
                if (!chatOpen()) showBubble(msg.text || "Something went wrong.", [], true);
                director.hiccup(t);
                break;
            case "proposal":
                showProposal(msg);
                break;
            case "mascot":
                changeBody(msg);
                break;
            case "scale":
                rescale(msg.scale);
                break;
            case "accent":
                paint(msg.accent);
                break;
            case "history":
                replay(msg);
                break;
            case "shutdown":
                // (in the panel she stays, asleep)
                asleep = false;
                waitingFor = null;
                if (PANEL) fallAsleep();
                else leave(!!msg.instant);
                break;
            case "mode":
                setMode(msg.mode, msg.at);
                break;
            case "sleep":
                sleep(!!msg.on, msg.waiting || null);
                break;
            case "home":
                home = msg.home || home;
                renderHome();
                break;
            case "ask-mind": {
                const el = $("home-minds");
                el.classList.remove("flash");
                void el.offsetWidth;   // (again from the start)
                el.classList.add("flash");
                break;
            }
            case "over":
                document.body.classList.toggle("drop-here", !!msg.on);
                break;
            case "take-over":
                takeOver(msg.at, !!msg.drag, !!msg.pop);
                break;
            case "drop":
                if (dragging) endClawdDrag();
                break;
            case "standby":
                standBy();
                break;
            case "panel-rect":
                E.panelRect?.(msg.rect || null);
                break;
            case "handoff": {
                // (in the panel: a window is to take over just out of it, beside where Clawd stands, if the page can tell)
                send({ type: "handoff", at: whereOnScreen(true) });
                break;
            }
            case "host":
                // VS Code's focus and euterpe.stayInWindow: main.js keeps the window in VS Code's
                E.host?.({ focused: !!msg.focused, stay: msg.stay !== false });
                // (set elsewhere while she was asking: that's the answer)
                if (asking && stays !== null && stays !== (msg.stay !== false)) answered();
                stays = msg.stay !== false;
                break;
            case "ask-place":
                askPlace();
                break;
            case "put-down":
                endStrain();
                break;
        }
    }

    // A new window for the session (the last one went away): the chat as it was, the notes, the
    // mood the last one settled into. Nothing is said or acted out again.
    function replay(h) {
        for (const r of h.rows || []) {
            if (r.kind === "user" || r.kind === "euterpe") appendChat(r.kind, r.text, r.thumbs);
            else if (r.kind === "error") appendSystem(r.text, true);
            else if (r.kind === "proposal") {
                showProposal({ id: r.id, file: r.file, label: r.label, state: r.label ? "offered" : "pending" });
                if (!undecided(r.state)) showProposal(r);
            }
        }
        setNotes(Math.max(0, h.notes | 0));
        if (h.expression) {
            let mood = h.expression;
            for (let s = C.settleOf(mood), n = 0; s && n < 8; s = C.settleOf(mood), n++) mood = s[1];
            director.setExpression(mood, now());   // instead of reading, as if waiting for a first answer
        }
        if (h.thinking) setThinking(true);
        if (h.asleep) sleep(true, h.asleep.waiting || null);
    }

    // ---------- asleep while the session gets ready ----------
    // Her mind is on the way (it can take a while: GitHub Copilot starting, say): she sleeps,
    // wherever she is, and can be carried about. Once it takes a while, what she waits for is said:
    // in her window, in her bubble; in the panel, on its button, or in the chat while she's away.
    let asleep = false, waitingFor = null, waitRow = null;
    function sleep(on, waiting) {
        const t = now();
        if (on) {
            if (!asleep && !PANEL) director.setExpression("sleepy", t, { hold: true });
            asleep = true;
            waitingFor = waiting;
        } else if (asleep) {
            asleep = false;
            waitingFor = null;
            if (asking) asking.mood = null;
            // (in the panel, she wakes as its mode changes)
            if (!PANEL) {
                director.play("stretch", t);
                director.setExpression("reading", t + 1.2, { hold: true });
            }
        } else {
            return;
        }
        if (PANEL) renderHome();
        else showWaiting();
    }
    function showWaiting() {
        if (asking) return;
        if (asleep && waitingFor) {
            showBubble(`Waiting for ${waitingFor}…`);
            stopTyping();
            clearTimeout(hideTimer);
            bubble.classList.add("waiting");
        } else if (bubble.classList.contains("waiting")) {
            bubble.classList.remove("waiting");
            hideBubble();
        }
    }
    // (the panel's chat while she's away asleep: the line about what she waits for)
    function renderWaitRow() {
        const text = PANEL && mode === "away" && asleep && waitingFor ? `Waiting for ${waitingFor}…` : null;
        if (!text) { waitRow?.remove(); waitRow = null; return; }
        if (!waitRow || !waitRow.isConnected) {
            waitRow = document.createElement("div");
            waitRow.className = "msg system";
            appendRow(waitRow);
        }
        waitRow.textContent = text;
    }

    // ---------- the panel's modes (VS Code's panel only) ----------
    function setMode(m, at) {
        if (!PANEL || !["asleep", "here", "away"].includes(m)) return;
        const was = mode;
        mode = m;
        for (const k of ["asleep", "here", "away"]) document.body.classList.toggle(`mode-${k}`, k === m);
        document.body.classList.remove("drop-here");
        const t = now();
        if (m !== "asleep" && was === "asleep") {
            // a new session: a clean chat, no notes, and she wakes, reading while its first turn runs
            log.replaceChildren();
            attached = [];
            showAttached();
            thinkingRow = null;
            moodBeforeThinking = null;
            setNotes(0);
            director.setExpression("reading", t, { hold: true });
            director.play("stretch", t);
        }
        if (m === "asleep") {
            // the session's over, or its mind is still on the way: she dozes where she stands (or
            // where she was put down, back from her window)
            setThinking(false);
            closeChat();
            hideBubble(true);
            setNotes(0);
            stageEl.style.visibility = "";
            if (was !== "away") director.play("yawn", t);
            director.setExpression("sleepy", t + (was === "away" ? 0 : 1.2), { hold: true });
            if (at && Number.isFinite(at.cx) && Number.isFinite(at.cy)) standAt(at.cx, at.cy);
        } else if (m === "away") {
            // in her window: the panel keeps the chat
            endStrain();
            stageEl.style.visibility = "hidden";
            hideBubble(true);
            openChat(false);
        } else {
            stageEl.style.visibility = "";
            if (was === "away") closeChat(true);
            // put down over the panel: where she was let go
            if (at && Number.isFinite(at.cx) && Number.isFinite(at.cy)) standAt(at.cx, at.cy);
        }
        renderHome();
    }
    // (a client point in the panel: her feet there, as near as the room she has allows)
    function standAt(cx, cy) {
        const at = feetAt(stage.cssPx, chatOpen());
        const frac = (v, a, b) => (b > a ? Math.max(0, Math.min(1, (v - a) / (b - a))) : 0.5);
        spot = { fx: frac(cx, at.room.x0, at.room.x1), fy: frac(cy, at.room.y0, at.room.y1) };
        E.saveSpot(spot);
        layout();
    }
    function renderHome() {
        if (!PANEL) return;
        const p = home.problem;
        $("home-problem").classList.toggle("hidden", !p);
        if (p) {
            $("home-problem-text").textContent = p.text;
            $("home-fix").textContent = p.button || "";
            $("home-fix").classList.toggle("hidden", !p.button);
        }
        renderMinds();
        $("home-wake-row").classList.toggle("hidden", !!home.minds);
        const wake = $("home-wake");
        wake.disabled = home.state === "waking";
        wake.textContent = home.state === "waking" ? (waitingFor ? `Waiting for ${waitingFor}…` : "Waking…") : "Wake Euterpe";
        renderWaitRow();
        homeEl.classList.toggle("hidden", mode !== "asleep" && !p);
        barEl.classList.toggle("hidden", mode === "asleep");
        $("bar-move-label").textContent = mode === "away" ? "Call back" : "Let out";
        $("bar-move").title = mode === "away" ? "Call Euterpe back into the panel" : "Let Euterpe out of the panel (or drag it out)";
        layout();
    }
    // What Euterpe can think with, for a writer who hasn't picked yet. The rows stay where they are as
    // what's ready comes in: nothing moves under the pointer.
    const mindRows = new Map();
    function renderMinds() {
        $("home-minds").classList.toggle("hidden", !home.minds);
        for (const m of home.minds || []) {
            let row = mindRows.get(m.id);
            if (!row) {
                const part = (cls, text = "") => { const el = document.createElement("span"); el.className = cls; el.textContent = text; return el; };
                row = document.createElement("button");
                row.className = "mind";
                row.dataset.mind = m.id;
                row.append(part("mind-name", m.name), part("mind-ready"), part("mind-detail", m.detail));
                row.addEventListener("click", () => send({ type: "mind", provider: m.id }));
                mindRows.set(m.id, row);
                $("home-minds").appendChild(row);
            }
            row.classList.toggle("is-ready", m.ready === true);
            row.classList.toggle("is-looking", m.ready === null);
            row.querySelector(".mind-ready").textContent = m.ready ? "Ready" : m.ready === null ? "…" : "";
        }
    }
    function fallAsleep() {
        endStrain();
        setMode("asleep");
        setTimeout(() => E.quit(), 1300);
    }
    if (PANEL) {
        document.body.classList.add("mode-asleep");
        $("home-wake").addEventListener("click", () => send({ type: "wake" }));
        $("home-fix").addEventListener("click", () => send({ type: "fix" }));
        $("home-settings").addEventListener("click", () => send({ type: "settings" }));
        $("bar-move").addEventListener("click", () => send({ type: mode === "away" ? "callBack" : "letOut" }));
        $("bar-end").addEventListener("click", () => send({ type: "close" }));
        $("bar-settings").addEventListener("click", () => send({ type: "settings" }));
        renderHome();
    }

    // ---------- a window waiting for her (not in the panel) ----------
    // Carried out of the panel: Clawd shows already in the writer's hand, and main.js moves the
    // window with the pointer until the panel says they let go ("drop"). Once the window's on
    // screen, the panel hears it and lets her go: an instant with both, never none.
    let taking = false;
    // pop: they let go before it was there, and she's been straining against the panel's edge since:
    // out she pops, where they let go, and lands.
    const POP_MS = 450;
    function takeOver(at, drag, pop = false) {
        if (PANEL || leaving || (!at && drag)) return;
        hideBubble(true);
        stageEl.style.visibility = "";
        if (drag) {
            press = { x: 0, y: 0 };
            dragging = true;
            dropping = null;
            director.dragStart(now());
            director.popOut(now());   // (through the panel's edge at last)
        } else if (pop) {
            director.dragStart(now());
            director.popOut(now());
            setTimeout(() => { if (!dragging) director.dragEnd(now()); }, POP_MS);
        }
        taking = true;
        E.takeOver(at, drag);
        // (asleep, she still says what she waits for)
        if (asleep) showWaiting();
    }
    E.onShown?.(() => {
        if (!taking) return;
        taking = false;
        E.log?.("shown: the panel lets her go");
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => send({ type: "taken" }), 60)));
    });
    // back into the panel before they let go: hidden again, waiting
    function standBy() {
        if (PANEL) return;
        taking = false;
        if (dragging) { dragging = false; press = null; director.dragEnd(now()); }
        dropping = null;
        dropQuestion();   // (asked again the next time she's out)
        stageEl.style.visibility = "hidden";
        hideBubble(true);
        E.standby();
    }
    E.onOverPanel?.((on) => send({ type: "over-panel", on: !!on }));

    // In a panel, where the page is on the screen: a webview can't tell, but the pointer can. Its
    // screen and page coordinates as last seen in the page, with VS Code's window moves since: the
    // window works VS Code's zoom out (main.js, arrival). None once the panel, or VS Code's window,
    // changed size: the panel may have moved.
    let seen = null;
    if (PANEL) {
        for (const k of ["pointermove", "pointerdown", "pointerout", "contextmenu"]) {
            window.addEventListener(k, (e) => {
                seen = { sx: e.screenX, sy: e.screenY, cx: e.clientX, cy: e.clientY, wx: window.screenX, wy: window.screenY, w: innerWidth, h: innerHeight, ow: outerWidth, oh: outerHeight };
            }, true);
        }
    }
    // Where the panel is, for a window carrying Euterpe to tell she's over it (the pointer as last
    // seen, VS Code's window moves since included); unknown once the panel changed size.
    // (now and then: the panel may have moved in VS Code's window without changing size)
    let sentRect = null, sentAt = 0;
    function reportRect() {
        if (!PANEL || performance.now() - sentAt < 500) return;
        const fresh = seen && seen.w === innerWidth && seen.h === innerHeight && seen.ow === outerWidth && seen.oh === outerHeight;
        const rect = fresh ? { sx: seen.sx + (window.screenX - seen.wx), sy: seen.sy + (window.screenY - seen.wy), cx: seen.cx, cy: seen.cy, w: innerWidth, h: innerHeight, dpr: window.devicePixelRatio || 1 } : null;
        const key = rect ? [rect.sx, rect.sy, rect.cx, rect.cy, rect.w, rect.h, rect.dpr].join() : "";
        if (key === sentRect) return;
        sentRect = key;
        sentAt = performance.now();
        send({ type: "rect", rect });
    }
    if (PANEL) {
        for (const k of ["pointermove", "pointerdown"]) window.addEventListener(k, reportRect);
        setInterval(reportRect, 1000);
    }
    // (out: a step past the panel's edge, at the same height, on the side toward the middle of VS Code's window)
    function whereOnScreen(out = false) {
        if (!seen || leaving || seen.w !== innerWidth || seen.h !== innerHeight || seen.ow !== outerWidth || seen.oh !== outerHeight) return null;
        const r = stage.canvas.getBoundingClientRect(), k = stage.cssPx;
        const sx = seen.sx + (window.screenX - seen.wx), sy = seen.sy + (window.screenY - seen.wy);
        let fx = r.left + stage.gx * k;
        if (out) {
            const panelMid = sx + innerWidth / 2 - seen.cx, windowMid = window.screenX + outerWidth / 2;
            fx = panelMid > windowMid ? -(r.width / 2 + 12) : innerWidth + r.width / 2 + 12;
        }
        return { sx, sy, dx: fx - seen.cx, dy: r.top + stage.gy * k - seen.cy, dpr: window.devicePixelRatio || 1 };
    }

    // A new body mid-session: the old one walks off, the new one walks in.
    let bodyChange = 0;
    function changeBody(m) {
        const n = ++bodyChange;
        director.exit(now());
        const swap = () => {
            if (n !== bodyChange || leaving) return;
            if (!director.exitDone(now())) { setTimeout(swap, 100); return; }
            wear(m);
            layout();
            director.enter(now() + 0.2);
        };
        swap();
    }

    // Another size, at once: in the panel, as big as there's room for; in a window, which grows or
    // shrinks around him, his feet where they were (main.js).
    function rescale(s) {
        s = Math.round(+s);
        if (!(s >= 1 && s <= 6) || s === avatarScale) return;
        avatarScale = s;
        frameWidth();
        if (PANEL) { layout(); return; }
        E.rescale(s);
        stage.setScale(s);
    }

    function send(msg) {
        if (PANEL) return E.send(msg);
        if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(msg)); return true; }
        return false;
    }
    function sendChat(text, pictures = []) {
        if (send({ type: "chat", text, ...(pictures.length ? { pictures } : {}) })) return;
        if (DEMO) { appendChat("user", text, pictures.map((p) => p.thumb)); demoReply(); return; }
        appendSystem("Not connected to VS Code — the session may have ended.", true);
    }

    // The line to VS Code. It can drop while VS Code is still there (the computer slept, say): call
    // it back, more and more patiently, for as long as VS Code is there (main.js sends Euterpe off
    // once it's gone). A page's first call says so (fresh): the extension shows a new window the
    // session so far.
    const WS_RETRIES = 60;   // about five minutes: a VS Code still there would have answered
    function connect() {
        if (!PORT || PORT === "0") return;
        ws = new WebSocket(`ws://127.0.0.1:${PORT}/?token=${encodeURIComponent(TOKEN)}${wsEverOpen ? "" : "&fresh=1"}`);
        ws.onopen = () => {
            if (wsRetries && wsEverOpen) E.log(`back in touch with VS Code (after ${wsRetries} ${wsRetries === 1 ? "try" : "tries"})`);
            wsRetries = 0;
            wsEverOpen = true;
        };
        ws.onmessage = (ev) => { try { onMessage(JSON.parse(ev.data)); } catch (err) { console.error(err); } };
        ws.onclose = () => {
            if (leaving) return;
            if (wsRetries === 0 && wsEverOpen) E.log("lost the line to VS Code: calling it back");
            if (++wsRetries > WS_RETRIES) { E.log("VS Code doesn't answer: leaving"); leave(); return; }
            setTimeout(connect, Math.min(5000, 1000 * wsRetries));
        };
    }
    E.onLeave(leave);

    // Walk off, then quit; or vanish (instant: a window took over where Clawd stood in the panel).
    function leave(instant = false) {
        if (leaving) return;
        leaving = true;
        dropQuestion();
        if (instant) {
            document.body.style.visibility = "hidden";
            hideBubble(true);
            closeChat();
            setTimeout(() => E.quit(), 0);
            return;
        }
        const t = now();
        setThinking(false);
        endResize();
        closeChat();
        endClawdDrag();
        director.exit(t);   // the walk-off overrides any gesture: done well inside the extension's 4 s
        setTimeout(() => hideBubble(), 400);
        const wait = () => (director.exitDone(now()) ? setTimeout(() => E.quit(), 150) : setTimeout(wait, 100));
        wait();
    }

    // ---------- input ----------
    async function submit() {
        const text = input.value.trim(), pictures = attached;
        if (!text && !pictures.length) return;
        input.value = "";
        autogrow();
        if (!pictures.length) { sendChat(text); return; }
        attached = [];
        showAttached();
        // (one just pasted may still be getting ready; one that couldn't be read said so)
        const ready = (await Promise.all(pictures.map((p) => p.ready))).filter(Boolean);
        if (text || ready.length) sendChat(text, ready);
    }
    // Pictures pasted into the chat wait over the input for the message they go with.
    let attached = [];   // { ready: a promise of what pictures.js makes of it (null: it couldn't), thumb }
    function showAttached() {
        const row = $("chat-pictures");
        row.replaceChildren(...attached.map((p) => {
            const div = document.createElement("div"), img = document.createElement("img"), x = document.createElement("button");
            div.className = "picture";
            img.alt = "";
            if (p.thumb) img.src = p.thumb;
            x.textContent = "✕";
            x.title = "Remove";
            x.addEventListener("click", () => { attached = attached.filter((a) => a !== p); showAttached(); input.focus(); });
            div.append(img, x);
            return div;
        }));
        row.classList.toggle("hidden", !attached.length);
        scrollLog();
    }
    function attach(file) {
        const p = { thumb: null, ready: null };
        p.ready = window.Pictures.read(file).then((read) => {
            p.thumb = read.thumb;
            if (attached.includes(p)) showAttached();
            return read;
        }, (err) => {
            console.error(err);
            attached = attached.filter((a) => a !== p);
            showAttached();
            appendSystem("Euterpe can't read that image.", true);
            return null;
        });
        attached.push(p);
        showAttached();
    }
    document.addEventListener("paste", (e) => {
        const files = chatOpen() ? window.Pictures.onClipboard(e.clipboardData) : [];
        if (!files.length) return;
        e.preventDefault();
        files.forEach(attach);
        input.focus();
    });
    function autogrow() {
        input.style.height = "auto";
        input.style.height = `${Math.min(110, input.scrollHeight)}px`;
    }
    input.addEventListener("input", autogrow);
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && chatOpen()) { e.preventDefault(); closeChat(); }
    });
    $("chat-send").addEventListener("click", submit);
    $("chat-close").addEventListener("click", () => closeChat());
    $("chat-default-size").addEventListener("click", () => E.defaultSize());
    E.onResized((resized) => $("chat-default-size").classList.toggle("hidden", !resized));
    badge.addEventListener("click", () => {
        openChat(false);
        if (send({ type: "notes" })) return;
        if (DEMO) onMessage({ type: "notes", text: "- You wrote *actually* three times in the intro.\n- The second heading promises a benchmark the section never delivers." });
        else appendSystem("Not connected to VS Code — the session may have ended.", true);
    });
    // Nothing gets dropped onto the overlay (a dropped file would replace the page).
    document.addEventListener("dragover", (e) => e.preventDefault());
    document.addEventListener("drop", (e) => e.preventDefault());

    // ---------- the window: click-through except over Clawd and the UI ----------
    // #stage has pointer-events: none; everything about Clawd is hit-tested here against the
    // body's own pixels (not the emotes), so the canvas never blocks the bubble, badge or chat.
    let ignoring = true, press = null, dragging = false, resizing = false, lastPointer = null;
    const UI = "#chat-panel:not(.hidden), #bubble:not(.hidden), #notes-badge:not(.hidden)";
    const onUi = (el) => !!(el && el.closest && el.closest(UI));
    const interactiveAt = (x, y) => stage.hit(x, y) || onUi(document.elementFromPoint(x, y));
    // while the window moves or grows under the pointer, it keeps the mouse
    const holding = () => dragging || resizing;
    function setIgnore(v) {
        if (v === ignoring) return;
        ignoring = v;
        E.setIgnoreMouse(v);
    }
    function refreshIgnore(force) {
        if (holding()) return;
        if (force) ignoring = null;
        setIgnore(!lastPointer || !interactiveAt(lastPointer.x, lastPointer.y));
    }
    function pointerAt(x, y) {
        lastPointer = { x, y };
        if (!holding()) setIgnore(!interactiveAt(x, y));
        const a = stage.toArt(x, y);
        director.lookAt(a.x, a.y, now());
    }
    function pointerGone() {
        lastPointer = null;
        if (!holding()) setIgnore(true);
        director.lookClear();
    }
    document.addEventListener("mousemove", (e) => pointerAt(e.clientX, e.clientY));
    document.addEventListener("mouseleave", pointerGone);
    // on macOS and Linux, main.js says where the pointer is too (see trackPointer there)
    E.onPointer((at) => (at ? pointerAt(at.x, at.y) : pointerGone()));
    // re-check as things move under a still mouse (Clawd walks in, a bubble appears...)
    stage.onDraw = () => { if (lastPointer && !holding()) setIgnore(!interactiveAt(lastPointer.x, lastPointer.y)); };

    // Clawd: click = boop + chat, drag = carry Clawd around (dangling). A window of his own is
    // moved by main.js; in a panel, he's moved in it here.
    let carry = null;
    function endClawdDrag(e) {
        press = null;
        if (!dragging) return;
        dragging = false;
        if (PANEL && outside) {
            // let go out of the panel: her window puts her down there (it says where, and how). Till
            // it has come, letting go changes nothing to what they see: she strains on.
            outside = false;
            const at = e && Number.isFinite(e.screenX) && carry ? outAt(e) : null;
            carry = null;
            if (mode === "away") director.dragEnd(now());
            else straining = true;
            send({ type: "drop", at });
            return;
        }
        // shaken: as the director sees it (dizzy, see its drop)
        const d = director.dragEnd(now()), shaken = !!d && d.shakes >= 3;
        if (PANEL) {
            const moved = !!carry && Math.hypot(feet.x - carry.x0, feet.y - carry.y0) >= MOVED;
            carry = null;
            E.saveSpot(spot);
            carried(shaken, moved ? inPanel() : null);
        } else {
            dropping = { shaken };
            E.dragEnd();
        }
    }
    // Let go past the panel's edge before her window was up: she strains against it till the window
    // has her, or none will come, or she's picked up again.
    let straining = false;
    function endStrain() {
        if (!straining) return;
        straining = false;
        director.dragEnd(now());
        E.saveSpot(spot);
    }
    // The mind hears where the writer put Clawd, and whether they shook him (handling.ts). Where
    // is main.js's to say in a window of his own ("dropped"); in a panel, it's the page's.
    const MOVED = 60;   // CSS px
    let dropping = null;   // Clawd put down, main.js yet to say where
    function carried(shaken, to) {
        if (shaken || to) send({ type: "carried", shaken, to });
    }
    E.onDropped((to, into) => {
        // (put down over VS Code's panel: she goes back into it, there)
        if (into) send({ type: "into-panel", cx: into.cx, cy: into.cy });
        else if (dropping) carried(dropping.shaken, to || null);
        dropping = null;
        if (asking && !into) askSoon();
    });
    // Clawd's body as fractions of the panel
    function inPanel() {
        const c = stage.canvas.getBoundingClientRect(), b = stage.box, W = window.innerWidth, H = window.innerHeight;
        if (!b || !W || !H) return null;
        return { in: "panel", left: (c.left + b.x) / W, top: (c.top + b.y) / H, right: (c.left + b.x + b.w) / W, bottom: (c.top + b.y + b.h) / H };
    }
    function carryStart(e) {
        carry = { dx: e.clientX - feet.x, dy: e.clientY - feet.y, x: feet.x, y: feet.y, x0: feet.x, y0: feet.y, t: performance.now() };
        // (a window gets ready, should she be carried out)
        send({ type: "carry" });
    }
    // Carried past the panel's edge (the page keeps the pointer: it hears of it anywhere on the
    // screen), a window takes her there, and gives her back if the pointer comes back in. Till it
    // does (it can take a moment to come up), the edge stops her, and she strains against it
    // toward the pointer.
    let outside = false;
    function leftPanel(e) {
        if (mode === "away" && !outside) return;
        const W = window.innerWidth, H = window.innerHeight;
        const out = e.clientX < 0 || e.clientY < 0 || e.clientX >= W || e.clientY >= H;
        if (out === outside) return;
        outside = out;
        send(out ? { type: "out", at: outAt(e) } : { type: "in" });
        if (!out) { director.squeeze(null, now()); return; }
        // (how far her ground point is from that edge, in art pixels, from where the canvas is; at
        // the top, the edge is the strip's)
        const x = e.clientX < 0 ? -1 : e.clientX >= W ? 1 : 0, y = x ? 0 : e.clientY < 0 ? -1 : 1, k = stage.cssPx;
        const c = stage.canvas.getBoundingClientRect(), gx = c.left + stage.gx * k, gy = c.top + stage.gy * k;
        const edge = x < 0 ? gx / k : x > 0 ? (W - gx) / k : y > 0 ? (H - gy) / k : (gy - Math.max(0, topInset() - MARGIN)) / k;
        director.squeeze({ x, y, edge }, now());
    }
    // (the pointer on the screen, and from it to her feet in the page)
    function outAt(e) {
        return { sx: e.screenX, sy: e.screenY, dx: -carry.dx, dy: -carry.dy, dpr: window.devicePixelRatio || 1 };
    }
    function carryMove(e) {
        const frac = (v, a, b) => (b > a ? Math.max(0, Math.min(1, (v - a) / (b - a))) : 0.5);
        spot = { fx: frac(e.clientX - carry.dx, room.x0, room.x1), fy: chatOpen() ? spot.fy : frac(e.clientY - carry.dy, room.y0, room.y1) };
        layout();
        const t = performance.now(), dt = Math.max(1, t - carry.t);
        director.dragMove(now(), ((feet.x - carry.x) * 1000) / dt, ((feet.y - carry.y) * 1000) / dt);
        Object.assign(carry, { x: feet.x, y: feet.y, t });
    }
    document.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || (PANEL && mode === "away") || onUi(e.target) || !stage.hit(e.clientX, e.clientY)) return;
        press = { x: e.screenX, y: e.screenY };
        document.body.setPointerCapture(e.pointerId);
    });
    // The pointer on her in the panel, during a session: her window gets ready, should she be picked
    // up and carried out (it takes a moment to come up; it waits a minute, hidden).
    let warmedAt = -Infinity;
    function warm(e) {
        if (!PANEL || mode !== "here" || performance.now() - warmedAt < 10_000 || !stage.hit(e.clientX, e.clientY)) return;
        warmedAt = performance.now();
        send({ type: "warm" });
    }
    document.addEventListener("pointermove", (e) => {
        if (!press) { warm(e); return; }
        if (dragging) { if (carry) { carryMove(e); leftPanel(e); } return; }
        if (Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) {
            dragging = true;
            dropping = null;
            endStrain();
            if (PANEL) carryStart(e);
            else E.dragStart();
            director.dragStart(now());
        }
    });
    document.addEventListener("pointerup", (e) => {
        if (!press) return;
        if (dragging) endClawdDrag(e);
        else {
            press = null;
            director.boop(now());
            if (straining) return;   // (she's on her way out)
            if (PANEL && mode === "asleep") send({ type: "wake" });
            else toggleChat();
        }
    });
    // if the button-up never arrives (a menu opened, Alt+Tab), stop carrying Clawd
    document.addEventListener("pointercancel", endClawdDrag);
    document.body.addEventListener("lostpointercapture", () => { if (dragging) endClawdDrag(); });
    // (not while she's carried out of the panel: her window may come up meanwhile)
    window.addEventListener("blur", () => { if (dragging && !outside) endClawdDrag(); });

    // the chat header drags the window too, once the pointer really moves
    $("chat-header").addEventListener("pointerdown", (e) => {
        if (PANEL || e.button !== 0 || e.target.closest("button")) return;
        const el = e.currentTarget, sx = e.screenX, sy = e.screenY;
        el.setPointerCapture(e.pointerId);
        let moving = false;
        const move = (ev) => {
            if (moving || Math.hypot(ev.screenX - sx, ev.screenY - sy) <= 4) return;
            moving = dragging = true;
            E.dragStart();
            director.dragStart(now());
        };
        const end = () => {
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", end);
            el.removeEventListener("pointercancel", end);
            el.removeEventListener("lostpointercapture", end);
            // (moving the chat isn't carrying Clawd: the mind doesn't hear of it)
            if (moving && dragging) { dragging = false; dropping = null; E.dragEnd(); director.dragEnd(now()); }
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", end);
        el.addEventListener("pointercancel", end);
        el.addEventListener("lostpointercapture", end);
    });
    E.onDragMove((v) => director.dragMove(now(), v.vx, v.vy));
    E.onGaze((dir) => { director.gazeDir = dir; });

    // The chat's edges and corners resize it: main.js moves the side of the window held while
    // it's held (see resize-start there).
    function endResize() {
        if (!resizing) return;
        resizing = false;
        E.resizeEnd();
        refreshIgnore(true);
    }
    panel.querySelectorAll(".resize-edge").forEach((el) => {
        el.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 || holding()) return;
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            resizing = true;
            E.resizeStart(el.dataset.edge);
        });
        el.addEventListener("pointerup", endResize);
        el.addEventListener("pointercancel", endResize);
        el.addEventListener("lostpointercapture", endResize);
    });
    window.addEventListener("blur", endResize);

    document.addEventListener("contextmenu", (e) => {
        if (PANEL) {
            // VS Code's own menu: Euterpe's on Clawd, Cut/Copy/Paste on text, none elsewhere
            const ui = onUi(e.target), clawd = !ui && stage.hit(e.clientX, e.clientY);
            document.body.dataset.vscodeContext = JSON.stringify(clawd ? { webviewSection: "mascot", preventDefaultContextMenuItems: true } : ui ? {} : { preventDefaultContextMenuItems: true });
            return;
        }
        e.preventDefault();
        if (onUi(e.target)) {
            const editable = e.target === input;
            const selection = editable ? input.value.slice(input.selectionStart, input.selectionEnd) : window.getSelection().toString();
            E.showTextMenu(selection, editable);
        } else if (stage.hit(e.clientX, e.clientY)) {
            E.showContextMenu();
        }
    });
    E.onMenu((cmd) => {
        if (cmd === "talk") openChat(true);
        else if (cmd === "close") { if (!send({ type: "close" })) leave(); }
        else if (cmd === "panel") send({ type: "panel" });
    });
    E.onStay?.((stay) => { if (asking) answered({ stay }); else send({ type: "stay", stay }); });

    // ---------- demo (npm run demo): a scripted tour, no VS Code needed ----------
    function demoReply() {
        setTimeout(() => onMessage({ type: "status", state: "thinking" }), 300);
        setTimeout(() => onMessage({ type: "mind", expression: "curious", action: null, notes: 2, say: "Mm. What does the reader need to know *before* that sentence lands?" }), 2600);
    }
    function runDemo() {
        const script = [
            [3.2, { type: "mind", expression: "happy", action: "wave", notes: 0, say: "Hey you. Draft's open, I'm reading along — holler if you get stuck." }],
            [9.5, { type: "activity", typing: true }],
            [14, { type: "activity", typing: false }],
            [15, { type: "mind", expression: "reading", action: null, notes: 1, say: null }],
            [21, { type: "mind", expression: "smug", action: null, notes: 2, say: "Third *actually* in this paragraph. I'm counting, just so you know." }],
            [29, { type: "mind", expression: "love", action: "clap", notes: 2, say: "Okay, that last line? **Chef's kiss.** Keep that one." }],
            [37, { type: "mind", expression: "idea", action: null, notes: 2, say: "What if the benchmark came *first*? You'd have them at the numbers." }],
            [45, { type: "mind", expression: "thinking", action: null, notes: 2, say: null }],
            [50, { type: "mind", expression: "laugh", action: "facepalm", notes: 2, say: "You just deleted the whole paragraph. Bold. I respect it." }],
            [58, { type: "mind", expression: "cool", action: "dance", notes: 2, say: "Draft done. Ship it." }],
        ];
        for (const [at, msg] of script) setTimeout(() => onMessage(msg), at * 1000);
    }

    if (DEMO) runDemo();
    else if (PANEL) E.connect(onMessage);
    else connect();
    // for dev tooling (sheets, the end-to-end test script): type as the writer would
    window.__euterpe = { director, stage, onMessage, openChat, closeChat, type(text) { openChat(true); input.value = text; submit(); } };
})();
