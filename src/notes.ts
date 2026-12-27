// The notes Euterpe holds back for the writer (a typo, a repeated word): the mind writes each one out
// when it takes it, so they're all there the moment the writer clicks the badge, with no turn to wait
// for. The mind gives its whole list in every reply, and hears at its next look that they were read.
// vscode-free, for the tests.

export class HeldNotes {
    /** The mind's list, as of its last reply; `shown`: each as the writer reads it. */
    private held: { note: string; shown: string }[] = [];
    /** Read by the writer, and the mind hasn't heard: a turn already on its way may still list them. */
    private read: string[] = [];
    /** The conversation was summarized: the mind may have lost its list. */
    private lost = false;

    get count(): number {
        return this.held.length;
    }

    /**
     * The list in the reply of a turn that just ended; notes read while it ran don't come back. A new
     * one is made ready to show there and then (`ready`: its links to the writer's text, passageLinks.ts).
     */
    update(notes: readonly string[], ready: (note: string) => string = (n) => n): void {
        const before = this.held;
        this.held = notes.filter((n) => !this.read.includes(n))
            .map((note) => before.find((h) => h.note === note) ?? { note, shown: ready(note) });
    }

    /** The writer clicked the badge: the notes as Euterpe says them (Markdown), or null if there are none. */
    handOver(): string | null {
        const notes = this.held;
        if (!notes.length) { return null; }
        this.held = [];
        this.read.push(...notes.map((n) => n.note));
        return notes.length === 1 ? notes[0].shown : notes.map((n) => `- ${n.shown}`).join("\n");
    }

    /** The conversation was summarized: the mind's next look lists the notes it holds. */
    remind(): void {
        this.lost = true;
    }

    /** The lines for the mind's next look; heard() once that look went through. */
    pending(): { lines: string[]; heard: () => void } {
        const read = this.read.length, lost = this.lost;
        const lines: string[] = [];
        if (lost && this.held.length) { lines.push(`the notes you're holding: ${quoted(this.held.map((h) => h.note))}.`); }
        if (read) { lines.push(`the writer clicked your badge and read your notes: ${quoted(this.read)}.`); }
        return { lines, heard: () => { this.read.splice(0, read); if (lost) { this.lost = false; } } };
    }
}

const quoted = (notes: readonly string[]) => notes.map((n) => JSON.stringify(n)).join(", ");

/** The notes of a mind's reply, each on one line, once; anything else than a list of them is none. */
export function parseNotes(v: unknown): string[] {
    const list = typeof v === "string" ? [v] : Array.isArray(v) ? v : [];
    const notes = list.filter((n): n is string => typeof n === "string").map((n) => n.replace(/\s+/g, " ").replace(/^ ?[-*•] /, "").trim());
    return [...new Set(notes.filter(Boolean))];
}
