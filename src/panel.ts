// Euterpe's home in VS Code: a view in the side bar (euterpe.panel), behind its own icon in the
// activity bar (a view of the secondary side bar has none while that bar is closed). It
// shows the overlay's page (overlay/renderer, talking through overlay/renderer/panel.js), which
// stays from one session to the next: Euterpe asleep in it between sessions, with what stands in the
// way of one and the way to wake her; in it during one; or, while she's away in a window of her own,
// the session's chat and the way to call her back. Electron isn't involved.

import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { panelHtml } from "./panelPage";
import { Presence, Scene } from "./presence";
import { ArrivalAt, FromOverlay, FromPanel, HomeState, PanelMode, PanelRect, ToOverlay, ToPanel } from "./protocol";

/** The view (package.json). */
export const PANEL_VIEW = "euterpe.panel";
/** Where the writer put Clawd down in it last (globalState). */
const SPOT = "euterpe.panelSpot";

type Spot = { fx: number; fy: number };
type Worn = { id: string; pack: object | null };

/** What the page wears when it's made: the page, its body. (Its size and colour are the writer's at any time: HomeHooks.scale, accent.) */
export interface Look {
    /** overlay/renderer: the page and its files. */
    pageDir: string;
    mascot: Worn | null;
    fallback: Worn | null;
}

/** What the writer asks of the panel between sessions (extension.ts), and what it tells. */
export interface HomeHooks {
    /** What the page wears between sessions: what's set now. */
    look(): Look;
    /** Avatar pixel scale (1..6, euterpe.avatarScale): his size where the panel has room for it, during a session too. */
    scale(): number;
    /** Euterpe's colour (euterpe.accentColor, #RRGGBB), during a session too. */
    accent(): string;
    wake(): void;
    /** The button of what stands in the way. */
    fix(): void;
    settings(): void;
    /** The writer picked what Euterpe thinks with. */
    chooseMind(provider: string): void;
    /**
     * Picked up asleep: that wakes her (the session that starts hears the rest of it: carried out of
     * the panel, she's in a window there). False when no session is on the way.
     */
    pickedUp(): boolean;
    /** The view came into sight. */
    shown(): void;
    log(msg: string): void;
}

const lookKey = (l: Look) => JSON.stringify([l.pageDir, l.mascot?.id ?? null, l.fallback?.id ?? null]);

/**
 * VS Code's side: the view, for as long as VS Code keeps it, its page, and the session's
 * PanelBridge, while one is on. One for the extension, registered when it starts.
 */
export class PanelHost implements vscode.WebviewViewProvider {
    private view: vscode.WebviewView | null = null;
    /** The page is up and listening. */
    private ready = false;
    private bridge: PanelBridge | null = null;
    /** The look the page was made with. */
    private worn = "";
    /** The size the page has: the one it was made with, or was told since. */
    private scale = 0;
    /** Likewise, its colour. */
    private accent = "";
    private home: HomeState = { state: "asleep", problem: null, minds: null };
    /** Where the page is on the screen, as it last said. */
    rect: PanelRect | null = null;
    /** Picked up asleep: what the session that wakes her hears once it's there. */
    private carried: FromPanel[] = [];

    constructor(private readonly state: vscode.Memento, private readonly hooks: HomeHooks) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.onDidDispose(() => {
            if (this.view !== view) { return; }
            this.view = null;
            this.ready = false;
            this.rect = null;
            this.bridge?.lost();
        });
        view.onDidChangeVisibility(() => { if (this.view === view && view.visible) { this.hooks.shown(); } });
        view.webview.onDidReceiveMessage((msg: FromPanel) => { if (this.view === view) { this.receive(msg); } });
        this.render(this.bridge?.look ?? this.hooks.look());
        this.hooks.shown();
    }

    get spot(): Spot | null {
        const s = this.state.get<Spot>(SPOT);
        return s && Number.isFinite(s.fx) && Number.isFinite(s.fy) ? s : null;
    }

    saveSpot(fx: number, fy: number): void {
        const clamp = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5);
        void this.state.update(SPOT, { fx: clamp(fx), fy: clamp(fy) });
    }

    /** The page wears what's set now: the size and colour at once, and between sessions the rest (the writer changed the mascot, the mind…). */
    refreshLook(): void {
        if (!this.view) { return; }
        const look = this.bridge ? null : this.hooks.look();
        if (look && lookKey(look) !== this.worn) { this.render(look); }
        else { this.rescale(); this.recolor(); }
    }

    /** The size set now, in the page as it is (a page still loading gets it once it's up). */
    private rescale(): void {
        const scale = this.hooks.scale();
        if (scale !== this.scale && this.post({ type: "scale", scale })) { this.scale = scale; }
    }

    /** Likewise, the colour (also one the settings window's picker is trying). */
    recolor(): void {
        const accent = this.hooks.accent();
        if (accent !== this.accent && this.post({ type: "accent", accent })) { this.accent = accent; }
    }

    /** What the panel says of the session to come, or of what stands in the way of this one. */
    setHome(home: Partial<HomeState>): void {
        this.home = { ...this.home, ...home };
        if (this.home.state === "asleep" && !this.bridge && this.carried.length) {
            this.carried = [];
            this.post({ type: "put-down" });   // (no session came: no window will)
        }
        this.post({ type: "home", home: this.home });
    }

    /** The writer asked for her before picking what she thinks with: the view in sight, the choice calling for them. */
    askMind(): void {
        this.post({ type: "ask-mind" });
        void this.reveal();
    }

    /** A session comes in: the page wears its body and colours, and shows (`reveal`), without taking the keyboard. */
    async attach(bridge: PanelBridge, reveal: boolean): Promise<void> {
        const old = this.bridge;
        this.bridge = bridge;
        old?.lost();
        if (this.view && lookKey(bridge.look) !== this.worn) { this.render(bridge.look); }
        else if (this.ready) { bridge.opened(); }
        // (she was carried out of the panel to wake her: her window takes her there, however long
        // ago they let go: she's been straining against the panel's edge since. The last time she was
        // picked up is the one that counts.)
        const carried = this.carried.splice(0);
        for (const m of carried.slice(Math.max(0, carried.map((m) => m.type).lastIndexOf("carry")))) { bridge.receive(m); }
        if (reveal) { await this.reveal(); }
    }

    /** It's over: the page stays, Euterpe asleep in it. */
    detach(bridge: PanelBridge): void {
        if (this.bridge !== bridge) { return; }
        this.bridge = null;
        this.post({ type: "put-down" });
        this.post({ type: "home", home: this.home });
        this.refreshLook();
    }

    /** The view in sight, without taking the keyboard. */
    reveal(): Thenable<unknown> {
        return vscode.commands.executeCommand(`${PANEL_VIEW}.open`, { preserveFocus: true });
    }

    /** The keyboard to the view (Talk to Euterpe). */
    focus(): Thenable<unknown> {
        return vscode.commands.executeCommand(`${PANEL_VIEW}.focus`);
    }

    /** To the page, if it's this bridge's. */
    postFor(msg: ToPanel, from: PanelBridge): boolean {
        return this.bridge === from && this.post(msg);
    }

    /** The view is on screen (not in a closed side bar, or behind another view). */
    get visible(): boolean {
        return !!this.view?.visible;
    }

    private post(msg: ToPanel): boolean {
        if (!this.view || !this.ready) { return false; }
        void this.view.webview.postMessage(msg);
        return true;
    }

    /** A new page in the view: its first, VS Code made the view again, or it wears another look. */
    private render(look: Look): void {
        const view = this.view;
        if (!view) { return; }
        this.ready = false;
        this.worn = lookKey(look);
        this.scale = this.hooks.scale();
        this.accent = this.hooks.accent();
        const dir = vscode.Uri.file(look.pageDir);
        view.webview.options = { enableScripts: true, localResourceRoots: [dir] };
        const page = fs.readFileSync(path.join(look.pageDir, "index.html"), "utf8");
        const params = new URLSearchParams({ scale: String(this.scale), accent: this.accent });
        const worn = (m: Worn | null) => (m?.pack ? { id: m.id, pack: m.pack } : null);
        view.webview.html = panelHtml(page, (f) => view.webview.asWebviewUri(vscode.Uri.joinPath(dir, ...f.split("/"))).toString(), view.webview.cspSource, {
            params: params.toString(), mascot: worn(look.mascot), fallback: worn(look.fallback), spot: this.spot,
        });
    }

    private receive(msg: FromPanel): void {
        switch (msg.type) {
            case "ready":
                this.ready = true;
                this.post({ type: "home", home: this.home });
                this.rescale();
                this.recolor();
                this.bridge?.opened();
                return;
            case "spot": this.saveSpot(msg.fx, msg.fy); return;
            case "copy": if (typeof msg.text === "string") { void vscode.env.clipboard.writeText(msg.text); } return;
            case "open": if (typeof msg.url === "string" && /^https?:\/\//i.test(msg.url)) { void vscode.env.openExternal(vscode.Uri.parse(msg.url)); } return;
            case "log": this.hooks.log(`[panel] ${String(msg.text).slice(0, 500)}`); return;
            case "blur": void vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup"); return;
            case "wake": this.hooks.wake(); return;
            case "fix": this.hooks.fix(); return;
            case "settings": this.hooks.settings(); return;
            case "mind": this.hooks.chooseMind(msg.provider); return;
            case "rect":
                this.rect = validRect(msg.rect);
                this.bridge?.receive({ type: "rect", rect: this.rect });
                return;
        }
        if (this.bridge) { this.bridge.receive(msg); return; }
        // Asleep, picked up: that wakes her, and her window starts coming up at once (it takes a
        // moment), should they carry her out of the panel.
        switch (msg.type) {
            case "carry":
                if (this.carried.length || this.hooks.pickedUp()) { this.carried.push(msg); }
                return;
            case "out": {
                const at = validAt(msg.at);
                if (at && this.carried.length) { this.carried.push({ type: "out", at }); }
                return;
            }
            case "in": case "drop":
                if (this.carried.length) { this.carried.push(msg); }
                else if (msg.type === "drop") { this.post({ type: "put-down" }); }   // (no session on the way)
                return;
        }
    }
}

/**
 * A session's line to the panel: Euterpe in it ("here"), or away in her window, the panel showing
 * the session's chat ("away"). It hears everything the session says, wherever she is. See Presence.
 */
export class PanelBridge extends EventEmitter implements Presence {
    readonly where = "panel";
    /** The page is the session's, and listening. */
    private ready = false;
    private pages = 0;
    private pending: ToPanel[] = [];
    private gone: (() => void) | null = null;
    private answer: ((at: ArrivalAt | null) => void) | null = null;
    private closed = false;
    private mode: PanelMode;

    constructor(private readonly panel: PanelHost, readonly look: Look, private readonly opts: {
        /** The session's scene: a page VS Code made again shows the session so far. */
        scene: Scene;
        /** Where she is at first: asleep in the panel while the mind gets ready, in it, or away in her window. */
        mode: PanelMode;
        /** The view comes into sight as the session starts. */
        reveal: boolean;
        log: (msg: string) => void;
    }) {
        super();
        this.mode = opts.mode;
    }

    async start(): Promise<void> {
        if (!this.closed) { await this.panel.attach(this, this.opts.reveal); }
    }

    send(msg: ToOverlay): void {
        this.post(msg);
    }

    /** Euterpe in the panel (asleep while the mind gets ready), or away in her window; back in it where the writer put her down (`at`). */
    setMode(mode: PanelMode, at?: { cx: number; cy: number }): void {
        this.mode = mode;
        this.post({ type: "mode", mode, ...(at ? { at } : {}) });
    }

    /** Carried over the panel from her window, or off it. */
    over(on: boolean): void {
        this.post({ type: "over", on });
    }

    /** Let go out of the panel, and no window comes for her: she stays in it. */
    putDown(): void {
        this.post({ type: "put-down" });
    }

    wear(mascot: Worn): void {
        this.look.mascot = { id: mascot.id, pack: mascot.pack };
    }

    host(): void { /* the panel is VS Code's own */ }

    talk(): boolean {
        if (this.closed) { return false; }
        void this.panel.focus().then(() => this.post({ type: "menu", cmd: "talk" }));
        return true;
    }

    /** Where Euterpe stands on the screen, if the page can tell (it's in view, and has seen the pointer since it last moved). */
    async handoff(timeoutMs = 600): Promise<ArrivalAt | null> {
        if (this.closed || !this.ready || !this.panel.visible) { return null; }
        const answer = new Promise<ArrivalAt | null>((resolve) => { this.answer = resolve; });
        this.post({ type: "handoff" });
        const at = await Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))]);
        this.answer = null;
        return at;
    }

    /** The session's over: she dozes off in the panel (from her window, she comes back to it asleep). */
    async shutdown(timeoutMs = 4000): Promise<void> {
        if (this.closed) { return; }
        this.closed = true;
        if (this.ready) {
            const gone = new Promise<void>((resolve) => { this.gone = resolve; });
            this.post({ type: "shutdown" });
            await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
        }
        this.panel.detach(this);
    }

    dispose(): void {
        this.closed = true;
        this.gone?.();
        this.panel.detach(this);
    }

    /**
     * The page is the session's, and listening: where she is, and what it missed. A page that isn't
     * the first (VS Code made the view again, or it wore another look) gets the session so far.
     */
    opened(): void {
        const replay = this.pages > 0;
        this.pages++;
        this.ready = true;
        let missed = this.pending.splice(0);
        if (replay) { missed = [this.opts.scene.snapshot(), ...missed.filter((m) => m.type === "shutdown" || m.type === "menu")]; }
        this.panel.postFor({ type: "mode", mode: this.mode }, this);
        for (const m of missed) { this.panel.postFor(m, this); }
    }

    /** The page went with its view (VS Code disposed it), or another session took the panel. */
    lost(): void {
        this.ready = false;
        this.gone?.();
    }

    receive(msg: FromPanel): void {
        switch (msg.type) {
            case "gone": this.gone?.(); break;
            case "handoff": this.answer?.(validAt(msg.at)); break;
            case "out": { const at = validAt(msg.at); if (at) { this.emit("message", { type: "out", at }); } break; }
            case "drop": this.emit("message", { type: "drop", at: validAt(msg.at) }); break;
            default: if (!this.closed || msg.type === "close") { this.emit("message", msg); }
        }
    }

    private post(msg: ToPanel): void {
        if (this.ready && this.panel.postFor(msg, this)) { return; }
        // (a page that comes back gets the scene, not each thing it missed)
        if (this.pages === 0 || msg.type === "shutdown" || msg.type === "menu") { this.pending.push(msg); }
    }
}

/** What the page said, if it's numbers. */
function validAt(at: ArrivalAt | null | undefined): ArrivalAt | null {
    if (!at || ![at.sx, at.sy, at.dx, at.dy, at.dpr].every((v) => typeof v === "number" && Number.isFinite(v)) || at.dpr <= 0) { return null; }
    return { sx: at.sx, sy: at.sy, dx: at.dx, dy: at.dy, dpr: at.dpr };
}

function validRect(r: PanelRect | null | undefined): PanelRect | null {
    if (!r || ![r.sx, r.sy, r.cx, r.cy, r.w, r.h, r.dpr].every((v) => typeof v === "number" && Number.isFinite(v)) || r.dpr <= 0 || r.w <= 0 || r.h <= 0) { return null; }
    return { sx: r.sx, sy: r.sy, cx: r.cx, cy: r.cy, w: r.w, h: r.h, dpr: r.dpr };
}

/** A message the panel's bridge passes on to the session: what a window says, and the panel's own. */
export type FromPanelSession = FromOverlay | Extract<FromPanel, { type: "carry" | "warm" | "out" | "in" | "drop" | "letOut" | "callBack" | "rect" }>;
