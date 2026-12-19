import { ChildProcess, spawn } from "child_process";
import * as crypto from "crypto";
import { EventEmitter } from "events";
import { WebSocket, WebSocketServer } from "ws";
import { linuxSwitches, needsNoSandbox } from "./electronRuntime";
import { Presence, Scene } from "./presence";
import { FromOverlay, HostState, ToOverlay } from "./protocol";

/**
 * A window that went away unasked opens again after these waits (a computer waking up can take a
 * few seconds to settle its display); one more within RESPAWN_WINDOW_MS, and the session ends.
 */
const RESPAWN_DELAYS_MS = [1_000, 4_000, 15_000];
const RESPAWN_WINDOW_MS = 120_000;

export interface OverlayOptions {
    overlayDir: string;
    /** The Electron executable that runs it (see electronRuntime.ts). */
    electronPath: string;
    /** Avatar pixel scale (1..6), passed through to the overlay. */
    scale: number;
    /** The mascot pack to wear (mascots.ts); null wears Clawd. */
    mascotFile?: string | null;
    /** The pack to wear when the chosen one doesn't hold up; null: Clawd. */
    fallbackMascotFile?: string | null;
    /** Euterpe's colour (euterpe.accentColor, #RRGGBB): her chat and its buttons take their shades of it. */
    accent?: string;
    /** VS Code's focus and euterpe.stayInWindow, as the window opens (then: host()). */
    host?: HostState;
    /** The process that owns VS Code's windows: the extension host's parent, VS Code's main process. */
    vscodePid?: number;
    log: (msg: string) => void;
    /** Waits before opening a new window (tests); RESPAWN_DELAYS_MS by default. */
    respawnDelaysMs?: number[];
    /** The session's scene (it outlives this window, and the session keeps it); one of its own by default. */
    scene?: Scene;
    /** The window opens hidden, and waits for Euterpe to be carried out of VS Code's panel (control: take-over). */
    standby?: boolean;
    /** The session was there before the window: the first one shows the session so far too. */
    resume?: boolean;
}

/** What a window is told to do rather than show: it gets them even when it's new (see control). */
const CONTROLS = new Set<string>(["take-over", "standby", "drop", "panel-rect"]);


/** A page connecting for the first time since it loaded (it says so), rather than one connecting again. */
function freshPage(url: string | undefined): boolean {
    try {
        return new URL(url ?? "/", "http://127.0.0.1").searchParams.get("fresh") === "1";
    } catch {
        return false;
    }
}

/**
 * Hosts a localhost WebSocket server and spawns the Electron overlay that connects to it, and
 * forwards messages both ways. A window that goes away unasked (it crashed, or the computer's sleep
 * took it down) is opened again, and shown what the last one showed: the session is the mind's, and
 * outlives its window.
 *
 * Events: "message" (FromOverlay), "died" (the overlay is gone for good, unasked: with the reason
 * when it couldn't be started at all, and `again` when it kept going away).
 */
export class OverlayBridge extends EventEmitter implements Presence {
    readonly where = "window";
    private server: WebSocketServer | null = null;
    private socket: WebSocket | null = null;
    private proc: ChildProcess | null = null;
    private exited: Promise<void> = Promise.resolve();
    private pending: ToOverlay[] = [];
    private closing = false;
    private readonly scene: Scene;
    /** A window has come up this session. */
    private connected = false;
    /** When windows went away unasked, lately. */
    private deaths: number[] = [];
    private respawnTimer: NodeJS.Timeout | null = null;
    /** Windows opened so far. */
    private spawns = 0;
    /** The window waits, hidden, to take Euterpe over (a new one opens hidden too). */
    private waiting: boolean;
    /** The size the last window opened at, and the size its page has (it opened at it, or was told since). */
    private spawnScale = 0;
    private pageScale = 0;
    /** Likewise, the colour. */
    private spawnAccent = "";
    private pageAccent = "";
    // Any local process can reach a localhost port; only the overlay we
    // spawned knows this.
    private readonly token = crypto.randomBytes(24).toString("hex");

    constructor(private readonly opts: OverlayOptions) {
        super();
        this.scene = opts.scene ?? new Scene();
        this.waiting = !!opts.standby;
    }

    /** A window is up, and listening. */
    get ready(): boolean {
        return !!this.socket && this.socket.readyState === WebSocket.OPEN;
    }

    async start(): Promise<void> {
        const port = await new Promise<number>((resolve, reject) => {
            this.server = new WebSocketServer({
                host: "127.0.0.1",
                port: 0,
                verifyClient: (info: { req: { url?: string } }) => this.authorized(info.req.url),
            }, () => {
                const addr = this.server!.address();
                if (typeof addr === "object" && addr) {
                    resolve(addr.port);
                } else {
                    reject(new Error("could not bind overlay port"));
                }
            });
            this.server.on("error", reject);
        });
        // (Euterpe left before her window came: she moved to the panel meanwhile)
        if (this.closing) {
            this.server?.close();
            this.server = null;
            return;
        }

        this.server!.on("connection", (socket, req) => {
            this.opts.log("overlay connected");
            // A page that just loaded, after the session's first (a new window, or the page reloaded
            // after a crash), is blank: it gets what the last one showed, not what it missed (but
            // still a new body, or the end, if they came meanwhile).
            const replay = (this.connected || !!this.opts.resume) && freshPage(req.url);
            this.connected = true;
            this.socket = socket;
            if (replay) {
                this.opts.log("a new window: showing it the session so far");
                const still = this.pending.filter((m) => m.type === "mascot" || m.type === "shutdown" || CONTROLS.has(m.type));
                this.pending = [];
                socket.send(JSON.stringify(this.scene.snapshot()));
                for (const msg of still) {
                    socket.send(JSON.stringify(msg));
                }
            } else {
                for (const msg of this.pending.splice(0)) {
                    socket.send(JSON.stringify(msg));
                }
            }
            // (what it heard when it opened may be old by now)
            if (this.opts.host) { socket.send(JSON.stringify({ type: "host", ...this.opts.host } satisfies ToOverlay)); }
            if (freshPage(req.url)) { this.pageScale = this.spawnScale; this.pageAccent = this.spawnAccent; }
            this.tellScale();
            this.tellAccent();
            socket.on("message", (data) => {
                try {
                    const msg = JSON.parse(data.toString()) as FromOverlay;
                    // The writer sent Euterpe off: a window that goes away now stays gone.
                    if (msg.type === "close") { this.closing = true; }
                    this.emit("message", msg);
                } catch {
                    this.opts.log(`bad overlay message: ${data.toString().slice(0, 100)}`);
                }
            });
            socket.on("close", (code) => {
                if (this.socket !== socket) { return; }
                this.socket = null;
                if (!this.closing) { this.opts.log(`overlay disconnected (${code})`); }
            });
        });

        this.spawnOverlay(this.opts.electronPath, port);
    }

    send(msg: ToOverlay): void {
        // (a session's scene is the session's to keep)
        if (!this.opts.scene) { this.scene.record(msg); }
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(msg));
        } else {
            this.pending.push(msg);
        }
    }

    /**
     * Euterpe carried out of the panel (take-over), back in it (standby), let go (drop), or where the
     * panel is: what the window is to do, not what it shows. Before it's up, only the last move counts.
     */
    control(msg: Extract<ToOverlay, { type: "take-over" | "standby" | "drop" | "panel-rect" }>): void {
        if (msg.type === "take-over") { this.waiting = false; }
        else if (msg.type === "standby") { this.waiting = true; }
        if (this.ready) {
            this.socket!.send(JSON.stringify(msg));
            return;
        }
        const moves = new Set(["take-over", "standby", "drop"]);
        this.pending = this.pending.filter((m) => m.type !== msg.type && !(moves.has(msg.type) && moves.has(m.type)));
        this.pending.push(msg);
    }

    /** The body a new window wears (the writer changed it during the session). */
    wear(mascot: { file: string | null }): void {
        this.opts.mascotFile = mascot.file;
    }

    /** Another size (euterpe.avatarScale): the window takes it on now, a new one opens at it. */
    rescale(scale: number): void {
        this.opts.scale = scale;
        this.tellScale();
    }

    private tellScale(): void {
        if (!this.ready || this.pageScale === this.opts.scale) { return; }
        this.socket!.send(JSON.stringify({ type: "scale", scale: this.opts.scale } satisfies ToOverlay));
        this.pageScale = this.opts.scale;
    }

    /** Another colour (euterpe.accentColor): the window takes it on now, a new one opens in it. */
    recolor(accent: string): void {
        this.opts.accent = accent;
        this.tellAccent();
    }

    private tellAccent(): void {
        const accent = this.opts.accent ?? "";
        if (!this.ready || !accent || this.pageAccent === accent) { return; }
        this.socket!.send(JSON.stringify({ type: "accent", accent } satisfies ToOverlay));
        this.pageAccent = accent;
    }

    /** "Talk to Euterpe" asks in VS Code: a window doesn't take the keyboard from the editor. */
    talk(): boolean {
        return false;
    }

    /** VS Code's focus, or euterpe.stayInWindow, changed: the window hears of it now, a new one when it opens. */
    host(state: HostState): void {
        this.opts.host = state;
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({ type: "host", ...state } satisfies ToOverlay));
        }
    }

    /** Ask the overlay to play its exit (or vanish: instant) and quit; kill it if it lingers. */
    async shutdown(timeoutMs = 4000, instant = false): Promise<void> {
        this.closing = true;
        this.cancelRespawn();
        const proc = this.proc;
        if (proc) {
            this.send({ type: "shutdown", ...(instant ? { instant } : {}) });
            await Promise.race([this.exited, new Promise((r) => setTimeout(r, timeoutMs))]);
            if (this.proc === proc) {
                this.opts.log("overlay didn't quit in time — killing it");
                try { proc.kill(); } catch { /* ignore */ }
            }
        }
        this.proc = null;
        this.server?.close();
        this.server = null;
    }

    /** Immediate teardown (VS Code is shutting down). */
    dispose(): void {
        this.closing = true;
        this.cancelRespawn();
        try { this.proc?.kill(); } catch { /* ignore */ }
        this.proc = null;
        this.server?.close();
        this.server = null;
    }

    private authorized(url: string | undefined): boolean {
        try {
            return new URL(url ?? "/", "http://127.0.0.1").searchParams.get("token") === this.token;
        } catch {
            return false;
        }
    }

    private cancelRespawn(): void {
        if (this.respawnTimer) { clearTimeout(this.respawnTimer); }
        this.respawnTimer = null;
    }

    /** spawn, saying what couldn't be run: a file that isn't a program fails there and then on Windows ("spawn UNKNOWN"). */
    private run(bin: string, args: string[], options: Parameters<typeof spawn>[2]): ChildProcess {
        try {
            return spawn(bin, args, options);
        } catch (err) {
            throw new Error(`${bin} can't be run as Euterpe's window (${(err as Error).message}). Is it an Electron executable? (euterpe.electronPath)`);
        }
    }

    private spawnOverlay(bin: string, port: number, noSandbox = false): void {
        this.opts.log(`spawning overlay: ${bin} (port ${port})`);
        // The extension host sets ELECTRON_RUN_AS_NODE; if inherited, the
        // overlay binary runs as plain Node and require("electron") breaks.
        // The token travels in the environment, not on the command line: on macOS and Linux
        // every user of the computer can read the command lines of the others' processes, and
        // whoever holds the token can talk to the mind as the writer. The overlay leaves once
        // this process (the extension host) is gone.
        // It stays in the window of VS Code's main process that has the focus (overlay/host-window.js).
        const env: NodeJS.ProcessEnv = {
            ...process.env, EUTERPE_OVERLAY_TOKEN: this.token, EUTERPE_HOST_PID: String(process.pid),
            EUTERPE_VSCODE_PID: String(this.opts.vscodePid ?? process.ppid),
        };
        delete env.ELECTRON_RUN_AS_NODE;
        this.spawnScale = this.opts.scale;
        this.spawnAccent = this.opts.accent ?? "";
        const proc = this.run(bin, [
            this.opts.overlayDir,
            `--euterpe-port=${port}`,
            `--euterpe-scale=${this.opts.scale}`,
            ...(this.opts.mascotFile ? [`--euterpe-mascot=${this.opts.mascotFile}`] : []),
            ...(this.opts.fallbackMascotFile ? [`--euterpe-fallback-mascot=${this.opts.fallbackMascotFile}`] : []),
            ...(this.opts.accent ? [`--euterpe-accent=${this.opts.accent}`] : []),
            `--euterpe-stay=${this.opts.host?.stay === false ? 0 : 1}`,
            // (the first always waits: it's told where to show her; one opened again waits if she's in the panel)
            ...((this.spawns++ === 0 ? this.opts.standby : this.waiting) ? ["--euterpe-standby"] : []),
            ...(this.opts.host?.focused ? ["--euterpe-host-focused"] : []),
            ...linuxSwitches(noSandbox),
        ], {
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: false,
            env,
        });
        this.proc = proc;
        // (one that never started has no exit, only an error)
        const started = () => proc.pid !== undefined;
        this.exited = new Promise((resolve) => { proc.on("exit", () => resolve()); proc.on("error", () => { if (!started()) { resolve(); } }); });
        let errors = "";
        // (Electron writes a blank line or two of its own)
        const say = (tag: string, d: unknown) => { const text = String(d).trim(); if (text) { this.opts.log(`[${tag}] ${text}`); } };
        proc.stdout!.on("data", (d) => say("overlay", d));
        proc.stderr!.on("data", (d) => {
            if (errors.length < 8192) { errors += String(d); }
            say("overlay err", d);
        });
        // An executable that can't be run (not one, or gone) never exits: without this the session
        // would go on with a mind and no body.
        proc.on("error", (err) => {
            this.opts.log(`overlay ${started() ? "" : "spawn "}error: ${err.message}`);
            if (started() || this.proc !== proc) { return; }
            this.proc = null;
            if (!this.closing) { this.emit("died", err.message); }
        });
        proc.on("exit", (code) => {
            this.opts.log(`overlay exited (${code})`);
            if (this.proc === proc) { this.proc = null; }
            if (this.closing) { return; }
            if (!noSandbox && needsNoSandbox(errors)) {
                this.opts.log("Chromium's sandbox isn't available here (its helper isn't setuid root, and user namespaces are restricted): starting the avatar's window without it. It only ever shows Euterpe's own page.");
                this.spawnOverlay(bin, port, true);
                return;
            }
            this.respawn(bin, port, noSandbox);
        });
    }

    /**
     * The window went away unasked. The session goes on in a new one, unless the first never came
     * up (a second won't either), or they keep going away.
     */
    private respawn(bin: string, port: number, noSandbox: boolean): void {
        if (!this.connected) {
            this.emit("died");
            return;
        }
        const now = Date.now();
        this.deaths = this.deaths.filter((t) => now - t < RESPAWN_WINDOW_MS);
        this.deaths.push(now);
        const delays = this.opts.respawnDelaysMs ?? RESPAWN_DELAYS_MS;
        if (this.deaths.length > delays.length) {
            this.emit("died", undefined, true);
            return;
        }
        const delay = delays[this.deaths.length - 1];
        this.opts.log(`opening a new window in ${delay / 1000} s (${this.deaths.length} of ${delays.length})`);
        this.respawnTimer = setTimeout(() => {
            this.respawnTimer = null;
            if (this.closing) { return; }
            try {
                this.spawnOverlay(bin, port, noSandbox);
            } catch (err) {
                this.emit("died", (err as Error).message);
            }
        }, delay);
    }
}
