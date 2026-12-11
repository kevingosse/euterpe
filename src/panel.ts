// Euterpe in VS Code's panel rather than in a window of her own (euterpe.panel): the overlay's
// page (overlay/renderer) in a webview view, talking to the session through the webview's
// messages (overlay/renderer/panel.js). Electron isn't involved.

import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { panelHtml } from "./panelPage";
import { Presence, Scene } from "./presence";
import { Arrival, FromOverlay, FromPanel, ToOverlay, ToPanel } from "./protocol";
import type { Provider } from "./providers";

/** The view (package.json): it shows while a session is in it (IN_PANEL). */
export const PANEL_VIEW = "euterpe.panel";
const IN_PANEL = "euterpe.inPanel";
/** Where the writer put Clawd down in it last (globalState). */
const SPOT = "euterpe.panelSpot";

type Spot = { fx: number; fy: number };
type Worn = { id: string; pack: object | null };

/**
 * VS Code's side: the view, for as long as VS Code keeps it, and the session's PanelBridge in it,
 * if one is. One for the extension, registered when it starts.
 */
export class PanelHost implements vscode.WebviewViewProvider {
    private view: vscode.WebviewView | null = null;
    private bridge: PanelBridge | null = null;

    constructor(private readonly state: vscode.Memento) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.onDidDispose(() => {
            if (this.view !== view) { return; }
            this.view = null;
            this.bridge?.lost();
        });
        view.webview.onDidReceiveMessage((msg: FromPanel) => { if (this.view === view) { this.bridge?.receive(msg); } });
        if (this.bridge) { this.bridge.render(view); }
    }

    get spot(): Spot | null {
        const s = this.state.get<Spot>(SPOT);
        return s && Number.isFinite(s.fx) && Number.isFinite(s.fy) ? s : null;
    }

    saveSpot(fx: number, fy: number): void {
        const clamp = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5);
        void this.state.update(SPOT, { fx: clamp(fx), fy: clamp(fy) });
    }

    /** A session comes into the panel: the view shows, without taking the keyboard. */
    async attach(bridge: PanelBridge): Promise<void> {
        const old = this.bridge;
        this.bridge = bridge;
        old?.lost();
        await vscode.commands.executeCommand("setContext", IN_PANEL, true);
        if (this.bridge !== bridge) { return; }
        if (this.view) { bridge.render(this.view); }
        await vscode.commands.executeCommand(`${PANEL_VIEW}.open`, { preserveFocus: true });
    }

    /** It leaves: the view goes. */
    detach(bridge: PanelBridge): void {
        if (this.bridge !== bridge) { return; }
        this.bridge = null;
        void vscode.commands.executeCommand("setContext", IN_PANEL, false);
        if (this.view) { this.view.webview.html = ""; }
    }

    /** The keyboard to the view (Talk to Euterpe). */
    focus(): Thenable<unknown> {
        return vscode.commands.executeCommand(`${PANEL_VIEW}.focus`);
    }

    /** To the page, if it's this bridge's. */
    post(msg: ToPanel, from: PanelBridge): boolean {
        if (!this.view || this.bridge !== from) { return false; }
        void this.view.webview.postMessage(msg);
        return true;
    }

    /** The view is on screen (not in a closed side bar, or behind another view). */
    get visible(): boolean {
        return !!this.view?.visible;
    }
}

export interface PanelOptions {
    /** overlay/renderer: the page and its files. */
    pageDir: string;
    /** Avatar pixel scale (1..6): his size where the panel has room for it. */
    scale: number;
    theme: Provider;
    mascot: Worn | null;
    fallback: Worn | null;
    /** The session's scene: a page that wasn't the first, or the first after a window, shows the session so far. */
    scene: Scene;
    resume: boolean;
    log: (msg: string) => void;
}

/** A session in the panel. See Presence. */
export class PanelBridge extends EventEmitter implements Presence {
    readonly where = "panel";
    /** The page is up and listening. */
    private ready = false;
    private pages = 0;
    private pending: ToPanel[] = [];
    private gone: (() => void) | null = null;
    private answer: ((arrival: Arrival | null) => void) | null = null;
    private closed = false;

    constructor(private readonly panel: PanelHost, private readonly opts: PanelOptions) {
        super();
    }

    async start(): Promise<void> {
        if (!this.closed) { await this.panel.attach(this); }
    }

    send(msg: ToOverlay): void {
        this.opts.scene.record(msg);
        this.post(msg);
    }

    wear(mascot: Worn): void {
        this.opts.mascot = { id: mascot.id, pack: mascot.pack };
    }

    host(): void { /* the panel is VS Code's own */ }

    talk(): boolean {
        if (this.closed) { return false; }
        void this.panel.focus().then(() => this.post({ type: "menu", cmd: "talk" }));
        return true;
    }

    /** Where Euterpe stands on the screen, if the page can tell (it's in view, and has seen the pointer since it last moved). */
    async handoff(timeoutMs = 600): Promise<Arrival | null> {
        if (this.closed || !this.ready || !this.panel.visible) { return null; }
        const answer = new Promise<Arrival | null>((resolve) => { this.answer = resolve; });
        this.post({ type: "handoff" });
        const arrival = await Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))]);
        this.answer = null;
        return arrival;
    }

    async shutdown(timeoutMs = 4000, instant = false): Promise<void> {
        if (this.closed) { return; }
        this.closed = true;
        if (this.ready) {
            const gone = new Promise<void>((resolve) => { this.gone = resolve; });
            this.post({ type: "shutdown", ...(instant ? { instant } : {}) });
            await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
        }
        this.panel.detach(this);
    }

    dispose(): void {
        this.closed = true;
        this.gone?.();
        this.panel.detach(this);
    }

    /** A new page in the view: the panel's first, or VS Code made the view again. */
    render(view: vscode.WebviewView): void {
        this.ready = false;
        const dir = vscode.Uri.file(this.opts.pageDir);
        view.webview.options = { enableScripts: true, localResourceRoots: [dir] };
        const page = fs.readFileSync(path.join(this.opts.pageDir, "index.html"), "utf8");
        const params = new URLSearchParams({ scale: String(this.opts.scale) });
        if (this.opts.theme !== "claude") { params.set("theme", this.opts.theme); }
        const worn = (m: Worn | null) => (m?.pack ? { id: m.id, pack: m.pack } : null);
        view.webview.html = panelHtml(page, (f) => view.webview.asWebviewUri(vscode.Uri.joinPath(dir, ...f.split("/"))).toString(), view.webview.cspSource, {
            params: params.toString(), mascot: worn(this.opts.mascot), fallback: worn(this.opts.fallback), spot: this.panel.spot,
        });
    }

    /** The page went with its view (VS Code disposed it), or another session took the panel. */
    lost(): void {
        this.ready = false;
        this.gone?.();
    }

    receive(msg: FromPanel): void {
        switch (msg.type) {
            case "ready": this.opened(); break;
            case "spot": this.panel.saveSpot(msg.fx, msg.fy); break;
            case "copy": if (typeof msg.text === "string") { void vscode.env.clipboard.writeText(msg.text); } break;
            case "open": if (typeof msg.url === "string" && /^https?:\/\//i.test(msg.url)) { void vscode.env.openExternal(vscode.Uri.parse(msg.url)); } break;
            case "log": this.opts.log(`[panel] ${String(msg.text).slice(0, 500)}`); break;
            case "blur": void vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup"); break;
            case "gone": this.gone?.(); break;
            case "handoff": this.answer?.(validArrival(msg.arrival)); break;
            default: if (!this.closed || msg.type === "close") { this.emit("message", msg as FromOverlay); }
        }
    }

    private post(msg: ToPanel): void {
        if (this.ready && this.panel.post(msg, this)) { return; }
        // (a page that comes back gets the scene, not each thing it missed)
        if ((this.pages === 0 && !this.opts.resume) || msg.type === "shutdown" || msg.type === "menu") { this.pending.push(msg); }
    }

    /**
     * The page is listening: what it missed. A page that isn't the first (or comes after a window)
     * opened wearing today's body and gets the session so far, not each thing it missed.
     */
    private opened(): void {
        const replay = this.pages > 0 || this.opts.resume;
        this.pages++;
        this.ready = true;
        let missed = this.pending.splice(0);
        if (replay) { missed = [this.opts.scene.snapshot(), ...missed.filter((m) => m.type === "shutdown" || m.type === "menu")]; }
        for (const m of missed) { this.panel.post(m, this); }
    }
}

/** What the page said, if it's numbers (they go on a command line). */
function validArrival(a: Arrival | null | undefined): Arrival | null {
    const at = a?.at;
    if (!at || ![at.sx, at.sy, at.dx, at.dy, at.dpr].every((v) => typeof v === "number" && Number.isFinite(v)) || at.dpr <= 0) { return null; }
    return { at: { sx: at.sx, sy: at.sy, dx: at.dx, dy: at.dy, dpr: at.dpr }, bubble: typeof a.bubble === "string" && a.bubble ? a.bubble : null };
}
