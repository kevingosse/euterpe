import { ArrivalAt, Expression, FromOverlay, HistoryRow, HostState, Offer, ToOverlay } from "./protocol";

/** The chat rows a new page gets back. */
const HISTORY_ROWS = 200;

/**
 * Where Euterpe is during a session: a window of her own (OverlayBridge), or VS Code's panel
 * (PanelBridge). The session talks to whichever she's in, and moves her from one to the other.
 *
 * Events: "message" (FromOverlay), "died" (the window is gone for good, unasked: with the reason
 * when it couldn't be started at all, and `again` when it kept going away; never in the panel).
 */
export interface Presence {
    readonly where: "window" | "panel";
    start(): Promise<void>;
    send(msg: ToOverlay): void;
    /** The body a new page wears (the writer changed it during the session). */
    wear(mascot: { id: string; pack: object | null; file: string | null }): void;
    /** VS Code's focus, or euterpe.stayInWindow, changed. */
    host(state: HostState): void;
    /** The writer asked to talk (Talk to Euterpe): true if the chat opened for it. */
    talk(): boolean;
    /** Play the exit, then go; or vanish (instant: a window took over where she stood). */
    shutdown(timeoutMs?: number, instant?: boolean): Promise<void>;
    /** Where she stands on the screen, for a window to take over there (the panel; null: unknown). */
    handoff?(): Promise<ArrivalAt | null>;
    /** Go at once (VS Code is shutting down). */
    dispose(): void;
    on(event: "message", listener: (msg: FromOverlay) => void): this;
    on(event: "died", listener: (why?: string, again?: boolean) => void): this;
}

type ProposalRow = Extract<HistoryRow, { kind: "proposal" }>;

/**
 * What the page shows that a new one should show too: the chat's rows, the notes badge, the mood
 * the mind last asked for, the thinking dots. A session keeps one: it outlives the windows that
 * went away, and the moves between a window and the panel.
 */
export class Scene {
    private rows: HistoryRow[] = [];
    private notes = 0;
    private expression: Expression | null = null;
    private thinking = false;
    /** Asleep while the mind gets ready, and what she waits for. */
    private asleep: { waiting?: string } | null = null;

    record(msg: ToOverlay): void {
        switch (msg.type) {
            case "sleep":
                this.asleep = msg.on ? { ...(msg.waiting ? { waiting: msg.waiting } : {}) } : null;
                break;
            case "mind":
                this.thinking = false;
                this.expression = msg.expression;
                this.notes = msg.notes;
                this.said(msg.say, msg.offers);
                break;
            case "notes":
                this.notes = 0;
                this.said(msg.text, msg.offers);
                break;
            case "status":
                this.thinking = msg.state === "thinking";
                break;
            case "user-echo":
                this.add({ kind: "user", text: msg.text, ...(msg.thumbs?.length ? { thumbs: msg.thumbs } : {}) });
                break;
            case "error":
                this.thinking = false;
                this.add({ kind: "error", text: msg.text });
                break;
            case "proposal": {
                const row = this.rows.find((r): r is ProposalRow => r.kind === "proposal" && r.id === msg.id);
                if (row) { row.state = msg.state; }
                else if (msg.state === "pending") { this.add({ kind: "proposal", id: msg.id, file: msg.file, state: msg.state }); }
                break;
            }
        }
    }

    snapshot(): ToOverlay {
        return { type: "history", rows: this.rows.map((r) => ({ ...r })), notes: this.notes, expression: this.expression, thinking: this.thinking, ...(this.asleep ? { asleep: { ...this.asleep } } : {}) };
    }

    private said(text: string | null, offers: Offer[] = []): void {
        if (text) { this.add({ kind: "euterpe", text }); }
        for (const o of offers) { this.add({ kind: "proposal", id: o.id, file: o.file, state: "offered", label: o.label }); }
    }

    private add(row: HistoryRow): void {
        this.rows.push(row);
        if (this.rows.length > HISTORY_ROWS) { this.rows.splice(0, this.rows.length - HISTORY_ROWS); }
    }
}
