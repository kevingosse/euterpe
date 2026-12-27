import * as crypto from "crypto";
import * as path from "path";
import * as vscode from "vscode";
import { applyReplacements, parseEdits, planEdits, TextEdit } from "./edits";
import { McpTool, McpToolResult } from "./mcpServer";
import { Offer, ProposalState } from "./protocol";

/** The proposed side of a diff: a virtual document computed from the live one. */
export const PROPOSAL_SCHEME = "euterpe-proposal";

/** How a proposal ended. "stale": accepted too late, the text it targeted had changed. */
export type ProposalOutcome = Exclude<ProposalState, "pending" | "offered">;
/** The endings the mind didn't cause itself (by proposing again, or by the session ending). */
export type Decision = Exclude<ProposalOutcome, "superseded" | "withdrawn">;

/** The longest caption an offer's row takes. */
const LABEL_MAX = 60;

interface Proposal {
    id: string;
    target: vscode.Uri;
    name: string;
    edits: TextEdit[];
    /** false: accepting creates the file. */
    exists: boolean;
    /** Left side: the live document, or an empty virtual one for a new file. */
    original: vscode.Uri;
    /** Right side: the live document with the edits applied. */
    proposed: vscode.Uri;
    /** An offer (offer_edit): its caption in the chat. null: an edit the writer asked for (propose_edit). */
    label: string | null;
    /** An offer the chat shows (with the words of the turn that made it, or with the notes it goes with). */
    shown: boolean;
    /** An offer that goes with a note Euterpe holds: it waits, unseen, for the writer to ask for the notes. */
    withNotes: boolean;
}

export interface ProposalHooks {
    log(msg: string): void;
    /** The tool's `file` argument as a URI; undefined = the document the writer is on. */
    resolve(file: string | undefined): vscode.Uri;
    /** Name as perceptions show it (path relative to the workspace). */
    displayName(uri: vscode.Uri): string;
    /** Apply the accepted edit (the session keeps it out of the writer's typing trace). */
    apply(edit: vscode.WorkspaceEdit): Thenable<boolean>;
    /** A proposal opened or ended, or an offer's diff opened or closed (for the overlay's chat). */
    onState(id: string, name: string, state: ProposalState, label: string | null): void;
    /** The writer decided (or the edit could no longer apply): the mind should hear about it. */
    onDecided(name: string, decision: Decision, label: string | null): void;
}

/**
 * Edits the mind proposes, reviewed by the writer in a diff editor: nothing touches the buffer
 * until they accept, and an accepted edit is one undo step. One diff is open at a time; a newer
 * one replaces it.
 *
 * Offers are edits the writer didn't ask for: nothing opens. They wait in the chat, under the
 * words of the turn that made them (takeOffers), for the writer to apply them, or to see one in a
 * diff first. Several can wait at once; one the writer's own writing overtakes lapses. One that goes
 * with a note Euterpe holds back waits, unseen, till the writer asks for the notes (takeNoteOffers).
 */
export class EditProposals implements vscode.Disposable, vscode.TextDocumentContentProvider {
    /** The edit in a diff: one the writer asked for, or an offer they're looking at. */
    private pending: Proposal | null = null;
    /** The offers still standing (one of them may be the pending one). */
    private readonly offers = new Map<string, Proposal>();
    /** Offers made since the chat last showed the mind's words. */
    private fresh: Proposal[] = [];
    private readonly changed = new vscode.EventEmitter<vscode.Uri>();
    readonly onDidChange = this.changed.event;
    private readonly subscriptions: vscode.Disposable[];
    private refreshTimer: NodeJS.Timeout | undefined;
    private lapseTimer: NodeJS.Timeout | undefined;

    constructor(private readonly hooks: ProposalHooks) {
        this.subscriptions = [
            this.changed,
            vscode.workspace.registerTextDocumentContentProvider(PROPOSAL_SCHEME, this),
            vscode.workspace.onDidChangeTextDocument((e) => {
                const uri = e.document.uri.toString();
                // The writer keeps writing while the diff is open: keep the proposed side
                // in step, so the diff only ever shows Euterpe's change.
                const p = this.pending;
                if (p && p.target.toString() === uri) {
                    clearTimeout(this.refreshTimer);
                    this.refreshTimer = setTimeout(() => this.changed.fire(p.proposed), 250);
                }
                if ([...this.offers.values()].some((o) => o.target.toString() === uri)) {
                    clearTimeout(this.lapseTimer);
                    this.lapseTimer = setTimeout(() => this.lapse(), 300);
                }
            }),
            // Closing the diff without a decision is a no; an offer stays on offer.
            vscode.window.tabGroups.onDidChangeTabs((e) => {
                const p = this.pending;
                if (!p || !e.closed.some((t) => this.isTabOf(t, p))) { return; }
                if (p.label === null) { this.settle(p, "dismissed"); } else { this.unview(p); }
            }),
        ];
        setPendingContext(false);
    }

    get pendingId(): string | undefined {
        return this.pending?.id;
    }

    /** The mind's tools: propose_edit (an edit the writer asked for), offer_edit (one they didn't). */
    tools(): McpTool[] {
        const editsSchema = {
            type: "array",
            minItems: 1,
            items: {
                type: "object",
                properties: {
                    old_text: { type: "string", description: "The exact text to replace, copied from the document." },
                    new_text: { type: "string", description: "What replaces it." },
                    replace_all: { type: "boolean", description: "Replace every occurrence of old_text (default false)." },
                },
                required: ["old_text", "new_text"],
                additionalProperties: false,
            },
        };
        const fileSchema = {
            type: "string",
            description: "The file to change: absolute, or relative to the workspace. Omit it for the document the writer is working on.",
        };
        const matching = [
            "Copy each old_text exactly from the document as you last saw it (⟨cursor⟩ and ⟨selection⟩ markers are ignored); it must match exactly once unless replace_all is set.",
            "All the edits of one call are matched against the document as it is now, not one after another, and must not overlap.",
        ];
        const file = (args: Record<string, unknown>) => (typeof args.file === "string" ? args.file : undefined);
        return [
            {
                name: "propose_edit",
                description: [
                    "Change the writer's text — only when they have explicitly asked you to.",
                    "The change opens as a diff in place of their document in VS Code; nothing is modified until the writer accepts it (they may reject it instead), and an accepted edit is a single undo step in their editor.",
                    ...matching,
                    "An empty old_text fills an empty or not-yet-existing file.",
                    "One proposal is open at a time: a new call replaces an unreviewed one.",
                ].join(" "),
                inputSchema: {
                    type: "object",
                    properties: { file: fileSchema, edits: editsSchema },
                    required: ["edits"],
                    additionalProperties: false,
                },
                call: (args) => this.propose(file(args), args.edits),
            },
            {
                name: "offer_edit",
                description: [
                    "Offer the writer a fix they haven't asked for, one you point out in what you say this turn: a typo, a doubled word, a wrong name, the links you found for them.",
                    "Nothing opens and nothing changes: under your words in their chat, a button applies it (a single undo step in their editor), and another shows it as a diff first. Ignoring it costs them nothing.",
                    "Offer fixes, never rewrites of their prose. One call per fix; several can stand at once. One the writer's own writing overtakes lapses.",
                    "For a note you hold back rather than say, set with_notes: the fix waits with your notes, and shows under them when the writer clicks your badge.",
                    ...matching,
                ].join(" "),
                inputSchema: {
                    type: "object",
                    properties: {
                        label: {
                            type: "string",
                            description: `The fix in a few words, in the writer's language: its caption in the chat ("Drop the extra a", "Add the three links"). At most ${LABEL_MAX} characters.`,
                        },
                        file: fileSchema,
                        edits: editsSchema,
                        with_notes: { type: "boolean", description: "The fix goes with a note in your `notes`, not with what you say this turn (default false)." },
                    },
                    required: ["label", "edits"],
                    additionalProperties: false,
                },
                call: (args) => {
                    const label = typeof args.label === "string" ? args.label.replace(/\s+/g, " ").trim() : "";
                    if (!label) { return Promise.resolve({ text: "`label` must say what the fix does, in a few words.", isError: true }); }
                    if (label.length > LABEL_MAX) { return Promise.resolve({ text: `\`label\` is a caption: keep it under ${LABEL_MAX} characters.`, isError: true }); }
                    return this.propose(file(args), args.edits, label, args.with_notes === true);
                },
            },
        ];
    }

    /** An edit for the writer: in a diff (they asked for it), or on offer in their chat (`label`). */
    async propose(file: string | undefined, rawEdits: unknown, label: string | null = null, withNotes = false): Promise<McpToolResult> {
        const edits = parseEdits(rawEdits);
        if (typeof edits === "string") { return { text: edits, isError: true }; }
        let target: vscode.Uri;
        try {
            target = this.hooks.resolve(file?.trim() || undefined);
        } catch (err) {
            return { text: (err as Error).message, isError: true };
        }
        const name = this.hooks.displayName(target);
        const doc = await openIfExists(target);
        if (!doc && target.scheme !== "file") {
            return { text: `${name} isn't open anymore.`, isError: true };
        }
        const plan = planEdits(doc?.getText() ?? "", edits, name);
        if (!plan.ok) { return { text: plan.error, isError: true }; }

        const id = crypto.randomBytes(6).toString("hex");
        const virtual = (side: string) => vscode.Uri.from({ scheme: PROPOSAL_SCHEME, path: "/" + name.replace(/\\/g, "/"), query: `id=${id}&side=${side}` });
        const p: Proposal = {
            id, target, name, edits, label, withNotes,
            exists: !!doc,
            original: doc ? target : virtual("original"),
            proposed: virtual("proposed"),
            shown: false,
        };
        const changes = plan.replacements.length;
        const counted = `${changes} change${changes === 1 ? "" : "s"} to ${name}${p.exists ? "" : " (a new file)"}`;
        if (label !== null) {
            this.offers.set(id, p);
            this.fresh.push(p);
            this.hooks.log(`edit ${withNotes ? "kept with a note" : "offered"} for ${name}: ${label} (${changes} change${changes === 1 ? "" : "s"})`);
            if (withNotes) {
                return {
                    text: `Kept "${label}" with your notes: ${counted}. It shows under them when the writer clicks your badge, with a button that applies it and one that shows the diff first. ` +
                        "Nothing has changed; you'll hear if the writer applies it.",
                };
            }
            return {
                text: `Offered "${label}": ${counted}. It shows under what you say this turn, with a button that applies it and one that shows the diff first. ` +
                    "Nothing has changed; you'll hear if the writer applies it.",
            };
        }

        // One diff at a time: an edit they haven't reviewed is replaced; an offer they were looking at stays on offer.
        const previous = this.pending;
        if (previous) {
            if (previous.label === null) { this.settle(previous, "superseded"); } else { this.unview(previous); }
        }
        this.hooks.log(`edit proposed for ${name} (${changes} change${changes === 1 ? "" : "s"})`);
        await this.view(p);
        return {
            text: `Proposed: ${counted}. ` +
                "The writer sees a diff in place of their text, with Accept and Reject buttons (in VS Code, and in their chat with you). Nothing has changed yet; " +
                "you'll learn what they decided in a later perception." +
                (previous?.label === null ? ` This replaces your proposal for ${previous.name}, which they hadn't reviewed.` : ""),
        };
    }

    /** The offers made since the last call, for the chat to show with the turn's words; those that go with a note stay with the notes. */
    takeOffers(): Offer[] {
        const fresh = this.fresh;
        this.fresh = [];
        // (a fix that waited with the notes and is offered again, with them or said out loud, shows once)
        for (const p of this.unseenWithNotes()) {
            if (fresh.some((f) => f !== p && f.target.toString() === p.target.toString() && (f.label === p.label || JSON.stringify(f.edits) === JSON.stringify(p.edits)))) { this.offers.delete(p.id); }
        }
        return shownNow(fresh.filter((p) => !p.withNotes));
    }

    /** The writer asked for the notes: the offers that go with them. (Not those of a turn still running: its notes aren't there yet.) */
    takeNoteOffers(): Offer[] {
        return shownNow(this.unseenWithNotes().filter((p) => !this.fresh.includes(p)));
    }

    /** Euterpe holds no note any longer: the offers that went with them go unseen. */
    dropNoteOffers(): void {
        for (const p of this.unseenWithNotes()) { this.offers.delete(p.id); }
    }

    private unseenWithNotes(): Proposal[] {
        return [...this.offers.values()].filter((p) => p.withNotes && !p.shown);
    }

    /** The turn that made them failed, its words with it: its offers go unseen. */
    dropOffers(): void {
        for (const p of this.fresh) { this.offers.delete(p.id); }
        this.fresh = [];
    }

    /** Apply an edit: the one in the diff, or the offer `id`. `id` also guards against a stale button. */
    async accept(id?: string): Promise<void> {
        const p = id ? this.find(id) : this.pending;
        if (!p) { return; }
        const viewed = p === this.pending;
        const doc = await openIfExists(p.target);
        // A file that vanished, or a new one that appeared meanwhile, changed under the edit too.
        const plan = !!doc === p.exists ? planEdits(doc?.getText() ?? "", p.edits, p.name) : null;
        if (!plan?.ok) {
            // (an offer applied from the chat: its row there says so)
            if (viewed) { void vscode.window.showWarningMessage(`The text Euterpe's edit was meant for has changed in ${p.name} since — nothing was applied.`); }
            this.settle(p, "stale");
            return;
        }
        const edit = new vscode.WorkspaceEdit();
        if (doc) {
            for (const r of plan.replacements) {
                edit.replace(p.target, new vscode.Range(doc.positionAt(r.start), doc.positionAt(r.end)), r.text);
            }
        } else {
            edit.createFile(p.target, { ignoreIfExists: false });
            edit.insert(p.target, new vscode.Position(0, 0), applyReplacements("", plan.replacements));
        }
        const group = viewed ? this.tabOf(p)?.group : undefined;
        if (!(await this.hooks.apply(edit))) {
            void vscode.window.showErrorMessage(`VS Code couldn't apply Euterpe's edit to ${p.name}.`);
            return;
        }
        this.settle(p, "accepted");
        // Closing the diff brings back what it stood in for. A file with no tab of its own
        // (a new one, one that wasn't open) takes the diff's place instead, or its unsaved
        // change would be out of sight — with the keyboard, if the diff's group had it.
        // An offer applied from the chat opens it beside the writer's text, leaving the keyboard be.
        const hasTab = vscode.window.tabGroups.all.some((g) => g.tabs.some((t) =>
            t.input instanceof vscode.TabInputText && t.input.uri.toString() === p.target.toString()));
        if (!hasTab) {
            void vscode.window.showTextDocument(p.target, {
                preview: false,
                preserveFocus: group ? !group.isActive : true,
                viewColumn: group?.viewColumn ?? vscode.ViewColumn.Active,
            });
        }
    }

    reject(id?: string): void {
        const p = this.pending;
        if (!p || (id && id !== p.id)) { return; }
        this.settle(p, "rejected");
    }

    /** Bring the diff back into view, or show an offer's (the chat's "Diff" button). */
    async show(id?: string): Promise<void> {
        const p = id ? this.find(id) : this.pending;
        if (!p) { return; }
        if (p === this.pending) {
            await vscode.commands.executeCommand("vscode.diff", p.original, p.proposed, diffTitle(p),
                { preview: false, viewColumn: this.tabOf(p)?.group.viewColumn ?? writerColumn(p.target) });
            return;
        }
        // An offer, to look at before applying it: if it no longer applies, it lapses instead.
        const doc = await openIfExists(p.target);
        if (!!doc !== p.exists || !planEdits(doc?.getText() ?? "", p.edits, p.name).ok) {
            this.settle(p, "stale", false);
            return;
        }
        // It takes the place of the diff that's open: an edit they haven't reviewed is a no.
        const open = this.pending;
        if (open) {
            if (open.label === null) { this.settle(open, "dismissed"); } else { this.unview(open); }
        }
        this.changed.fire(p.proposed);   // (a diff of it shown before shows the text as it is now)
        await this.view(p);
    }

    /** The proposal id carried by a diff's URI (editor title buttons pass the resource). */
    static idOf(uri: unknown): string | undefined {
        if (!(uri instanceof vscode.Uri) || uri.scheme !== PROPOSAL_SCHEME) { return undefined; }
        return new URLSearchParams(uri.query).get("id") ?? undefined;
    }

    async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        const q = new URLSearchParams(uri.query);
        const p = this.find(q.get("id") ?? "");
        if (!p || q.get("side") === "original") { return ""; }
        const text = p.exists ? (await openIfExists(p.target))?.getText() ?? "" : "";
        const plan = planEdits(text, p.edits, p.name);
        // Once the writer has rewritten the targeted text, there's nothing left to propose.
        return plan.ok ? applyReplacements(text, plan.replacements) : text;
    }

    dispose(): void {
        // An edit still under review is withdrawn, its diff closed; the offers go with the chat.
        if (this.pending) { this.settle(this.pending, "withdrawn"); }
        this.offers.clear();
        this.fresh = [];
        clearTimeout(this.refreshTimer);
        clearTimeout(this.lapseTimer);
        this.subscriptions.forEach((s) => s.dispose());
    }

    private find(id: string): Proposal | undefined {
        return this.pending?.id === id ? this.pending : this.offers.get(id);
    }

    /** Open `p`'s diff, in place of the writer's text (it already shows on the diff's left side). */
    private async view(p: Proposal): Promise<void> {
        this.pending = p;
        setPendingContext(true);
        // Closing the diff brings the text back, and taking the keyboard means it returns there too.
        await vscode.commands.executeCommand("vscode.diff", p.original, p.proposed, diffTitle(p),
            { preview: false, viewColumn: writerColumn(p.target) });
        this.hooks.onState(p.id, p.name, "pending", p.label);
    }

    /** An offer's diff closes without a decision: it's still on offer in the chat. */
    private unview(p: Proposal): void {
        if (this.pending !== p) { return; }
        this.pending = null;
        setPendingContext(false);
        const tab = this.tabOf(p);
        if (tab) { void vscode.window.tabGroups.close(tab, false); }
        this.hooks.onState(p.id, p.name, "offered", p.label);
    }

    /** Offers the writer's own writing has overtaken lapse (the mind sees the text in its next look). */
    private lapse(): void {
        for (const o of [...this.offers.values()]) {
            if (o === this.pending) { continue; }
            const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === o.target.toString());
            if (doc && (!o.exists || !planEdits(doc.getText(), o.edits, o.name).ok)) { this.settle(o, "stale", false); }
        }
    }

    /** `tell`: the mind hears of it (when the writer did something about it). */
    private settle(p: Proposal, outcome: ProposalOutcome, tell = true): void {
        const viewed = this.pending === p;
        if (!viewed && !this.offers.has(p.id)) { return; }
        this.offers.delete(p.id);
        if (viewed) {
            this.pending = null;
            setPendingContext(false);
        }
        this.hooks.log(`${p.label === null ? "edit" : "offer"} for ${p.name}: ${outcome}`);
        const tab = this.tabOf(p);
        // Not preserving focus: if the writer was in the diff, the keyboard goes back to
        // their text (VS Code only moves it when the diff's group is the active one).
        if (tab) { void vscode.window.tabGroups.close(tab, false); }
        // An offer the chat hasn't shown yet just goes.
        if (p.label !== null && !p.shown) {
            this.fresh = this.fresh.filter((f) => f !== p);
            return;
        }
        this.hooks.onState(p.id, p.name, outcome, p.label);
        if (tell && outcome !== "superseded" && outcome !== "withdrawn") {
            this.hooks.onDecided(p.name, outcome, p.label);
        }
    }

    private tabOf(p: Proposal): vscode.Tab | undefined {
        return vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => this.isTabOf(t, p));
    }

    private isTabOf(tab: vscode.Tab, p: Proposal): boolean {
        return tab.input instanceof vscode.TabInputTextDiff && tab.input.modified.toString() === p.proposed.toString();
    }
}

/** Offers the chat shows from now on. */
function shownNow(offers: Proposal[]): Offer[] {
    for (const p of offers) { p.shown = true; }
    return offers.map((p) => ({ id: p.id, file: p.name, label: p.label ?? "" }));
}

function diffTitle(p: Proposal): string {
    return `${path.basename(p.name)} ↔ Euterpe's edit`;
}

export async function openIfExists(uri: vscode.Uri): Promise<vscode.TextDocument | null> {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (open) { return open; }
    if (uri.scheme !== "file") { return null; }
    try {
        await vscode.workspace.fs.stat(uri);
    } catch {
        return null;
    }
    return vscode.workspace.openTextDocument(uri);
}

/** The group where the writer sees `target` (the active editor first), else the active group. */
export function writerColumn(target: vscode.Uri): vscode.ViewColumn {
    const shows = (e: vscode.TextEditor | undefined): e is vscode.TextEditor =>
        e?.document.uri.toString() === target.toString() && e.viewColumn !== undefined;
    const active = vscode.window.activeTextEditor;
    const editor = shows(active) ? active : vscode.window.visibleTextEditors.find(shows);
    return editor?.viewColumn ?? vscode.ViewColumn.Active;
}

function setPendingContext(on: boolean): void {
    void vscode.commands.executeCommand("setContext", "euterpe.editPending", on);
}
