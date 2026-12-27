import * as vscode from "vscode";
import { findPassage, linkPassages, Passage, shifted, Span, whereNow } from "./passages";
import { openIfExists, writerColumn } from "./proposals";
import { isWatchable } from "./sensors";

/** How long the passage a link leads to stays marked. */
const MARKED_MS = 2_500;

/**
 * The passages of the writer's documents that Euterpe's words link to (passages.ts), followed from
 * the moment it speaks of them; a click on the link goes there.
 */
export class PassageLinks implements vscode.Disposable {
    private readonly passages = new Map<number, Passage & { uri: vscode.Uri }>();
    private last = 0;
    // (marked, not selected: the writer's next key would replace a selection)
    private readonly mark = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"), borderRadius: "2px",
    });
    private markTimer: NodeJS.Timeout | undefined;
    private readonly subscriptions: vscode.Disposable[];

    /** `reading`: the document Euterpe reads now. */
    constructor(private readonly reading: () => vscode.TextDocument | undefined, private readonly log: (msg: string) => void) {
        this.subscriptions = [
            this.mark,
            vscode.workspace.onDidChangeTextDocument((e) => {
                for (const p of this.of(e.document)) {
                    for (const c of e.contentChanges) { Object.assign(p, shifted(p, c.rangeOffset, c.rangeLength, c.text.length)); }
                }
            }),
            vscode.workspace.onDidCloseTextDocument((doc) => { for (const p of this.of(doc)) { p.lost = true; } }),
        ];
    }

    /** What Euterpe says, its links to the writer's text ready to click. One to words that aren't there is left as plain words. */
    link(say: string): string {
        return linkPassages(say, (words) => this.place(words),
            (words) => this.log(`a link goes nowhere: ${JSON.stringify(words.slice(0, 120))} isn't in the writer's documents`));
    }

    /** The writer clicked a link: to the passage, in its document. False if that document is gone. */
    async open(id: number): Promise<boolean> {
        const p = this.passages.get(id);
        if (!p) { return false; }
        let doc = await openIfExists(p.uri), at: Span | null = doc && whereNow(doc.getText(), p);
        if (!doc) {
            // (an untitled document that was saved is another one now)
            const reading = this.reading();
            doc = reading && !reading.isClosed ? reading : null;
            at = doc && findPassage(doc.getText(), p.words, p.start);
        }
        if (!doc || !at) { return false; }
        const range = new vscode.Range(doc.positionAt(at.start), doc.positionAt(at.end));
        const editor = await vscode.window.showTextDocument(doc, { viewColumn: writerColumn(doc.uri), selection: new vscode.Range(range.start, range.start) });
        editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        clearTimeout(this.markTimer);
        this.unmark();
        editor.setDecorations(this.mark, [range]);
        this.markTimer = setTimeout(() => this.unmark(), MARKED_MS);
        return true;
    }

    dispose(): void {
        clearTimeout(this.markTimer);
        this.passages.clear();
        this.subscriptions.forEach((s) => s.dispose());
    }

    /** The passage these words quote, in the document Euterpe reads, or another one that's open. */
    private place(words: string): number | null {
        const reading = this.reading();
        const docs = [...(reading ? [reading] : []), ...vscode.workspace.textDocuments.filter((d) => d !== reading && isWatchable(d))];
        for (const doc of docs) {
            const cursor = vscode.window.visibleTextEditors.find((e) => e.document === doc)?.selection.active;
            const text = doc.getText(), at = findPassage(text, words, cursor ? doc.offsetAt(cursor) : 0);
            if (!at) { continue; }
            this.passages.set(++this.last, { ...at, words: text.slice(at.start, at.end), lost: doc.isClosed, uri: doc.uri });
            return this.last;
        }
        return null;
    }

    private of(doc: vscode.TextDocument): Passage[] {
        const uri = doc.uri.toString();
        return [...this.passages.values()].filter((p) => p.uri.toString() === uri);
    }

    private unmark(): void {
        for (const e of vscode.window.visibleTextEditors) { e.setDecorations(this.mark, []); }
    }
}
