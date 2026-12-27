// Links to the writer's own text in what Euterpe says: "[the second paragraph](text:So the finalizer)".
// The mind quotes a few words of the passage (it can't count lines, and they move). Here those words
// are found in the document, even copied a little wrong, and the passage is followed as the writer
// writes on, so that a click later still goes to the right place. Pure and vscode-free, for the tests.

import { stripMarkers } from "./edits";

/** A part of a document, in characters. */
export interface Span {
    start: number;
    end: number;
}

const LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\(\s*(<?)\s*text:/gi;
/** The longest passage a link quotes. */
const WORDS_MAX = 2000;
/** How many closing brackets are tried as a link's end, before and after the one that balances its own. */
const ENDS_AROUND = 2;

/**
 * What Euterpe says, for the chat to show: each link to a passage becomes [label](passage:<id>), with
 * the id `place` gives the words it quotes; where it finds none (null), only the label is left (and
 * `lost` hears the words). A fenced block is text to copy: it stays as it is.
 */
export function linkPassages(say: string, place: (words: string) => number | null, lost: (words: string) => void = () => {}): string {
    return say.split(/(^[ \t]*```[^\n]*(?:\n[\s\S]*?(?:^[ \t]*```[^\n]*$|$(?![\s\S]))|$(?![\s\S])))/m)
        .map((part, i) => (i % 2 ? part : linkProse(part, place, lost))).join("");
}

function linkProse(text: string, place: (words: string) => number | null, lost: (words: string) => void): string {
    let out = "";
    let at = 0;
    for (const m of text.matchAll(LINK)) {
        if (m.index < at) { continue; }   // (within the words of the one before)
        const from = m.index + m[0].length;
        // (within its paragraph, before the next link)
        const rest = text.slice(from, from + WORDS_MAX).split(/\n\s*\n|\]\(\s*<?\s*text:/i)[0];
        const { ends, balanced } = closings(rest);
        if (!ends.length) { continue; }
        const label = m[1];
        const quoted = (end: number) => {
            const words = rest.slice(0, end).trim();
            return (m[2] ? words.replace(/>$/, "") : words) || label;
        };
        let end = balanced, id: number | null = null;
        for (const e of ends) {
            id = place(quoted(e));
            if (id !== null) { end = e; break; }
        }
        if (id === null) { lost(quoted(end)); }
        out += text.slice(at, m.index) + (id === null ? label : `[${label}](passage:${id})`);
        at = from + end + 1;
    }
    return out + text.slice(at);
}

/**
 * Where the link may end: at the bracket that balances its own, or at one nearby, if the words have a
 * lone one ("b) the second"). The longest quote comes first: the document has it, or it isn't one.
 */
function closings(s: string): { ends: number[]; balanced: number } {
    const all: number[] = [];
    let at = -1, depth = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === "(") { depth++; }
        else if (s[i] === ")") {
            if (depth-- === 0 && at < 0) { at = all.length; }
            all.push(i);
        }
    }
    if (at < 0) { at = 0; }   // (none balances it: "starts (JIT" is quoted)
    const balanced = all[at];
    const ends = all.slice(Math.max(0, at - ENDS_AROUND), at + ENDS_AROUND + 1)
        // (what follows "…" may be Euterpe's own words: findPassage would only look for what's before)
        .filter((i) => i <= balanced || !/…|\.{3}/.test(s.slice(balanced, i)));
    return { ends: ends.reverse(), balanced };
}

/**
 * Where the document says `words`, the place nearest to `near` if it says them more than once; null
 * if it doesn't. Copied exactly, or else but for the case, the spacing, the Markdown and the kind of
 * quotes and dashes.
 */
export function findPassage(text: string, words: string, near: number): Span | null {
    const quotes = readings(words);
    for (const q of quotes) {
        const spans = occurrences(text, q).map((i) => ({ start: i, end: i + q.length }));
        if (spans.length) { return nearest(text, spans, near); }
    }
    const plain = fold(text);
    for (const q of quotes) {
        const p = fold(q).text.trim();
        if (!/[\p{L}\p{N}]/u.test(p)) { continue; }
        const spans = occurrences(plain.text, p).map((i) => ({ start: plain.at[i], end: plain.at[i + p.length - 1] + 1 }));
        if (spans.length) { return nearest(text, spans, near); }
    }
    return null;
}

/** What the mind may have meant by the words it quoted: as they are, then without what it added around or cut out of them. */
function readings(words: string): string[] {
    const raw = stripMarkers(words).trim();
    let decoded = raw;
    if (/%[0-9a-f]{2}/i.test(raw)) { try { decoded = decodeURIComponent(raw); } catch { /* a percent sign of the writer's */ } }
    const bare = decoded.replace(/^[\s"'“”‘’«»…]+|[\s"'“”‘’«»….]+$/g, "");
    const pieces = bare.split(/…|\.{3}/).map((s) => s.trim()).filter(Boolean);
    return [...new Set([raw, ...[decoded, bare, pieces[0] ?? ""].filter((s) => /[\p{L}\p{N}]/u.test(s))])].filter(Boolean);
}

function occurrences(text: string, words: string): number[] {
    const found: number[] = [];
    for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + words.length)) { found.push(i); }
    return found;
}

/** (whole words before parts of one: "art" isn't in "start" if it's on its own elsewhere) */
function nearest(text: string, spans: Span[], near: number): Span {
    const inWord = (i: number) => i > 0 && i < text.length && /[\p{L}\p{N}]/u.test(text[i - 1]) && /[\p{L}\p{N}]/u.test(text[i]);
    const whole = spans.filter((s) => !inWord(s.start) && !inWord(s.end));
    return (whole.length ? whole : spans).reduce((a, b) => (Math.abs(b.start - near) < Math.abs(a.start - near) ? b : a));
}

const SAME: Record<string, string> = {
    "“": "\"", "”": "\"", "„": "\"", "«": "\"", "»": "\"", "‘": "'", "’": "'", "‚": "'",
    "–": "-", "—": "-", "‑": "-", "−": "-", "…": "...",
};

/** The text as it reads, lowercase: without its Markdown, with single spaces and plain quotes and dashes; `at`: where each character comes from. */
function fold(text: string): { text: string; at: number[] } {
    const out: string[] = [], at: number[] = [];
    const add = (s: string, i: number) => { for (const c of s.split("")) { out.push(c); at.push(i); } };
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (/\s/.test(c)) {
            if (out.length && out[out.length - 1] !== " ") { add(" ", i); }
        } else if (c === "]" && text[i + 1] === "(") {
            const end = /^\((?:[^\s()]|\([^\s()]*\))*(?:\s+"[^"\n]*")?\)/.exec(text.slice(i + 1, i + 1 + WORDS_MAX));   // (a link reads as its label)
            if (end) { i += end[0].length; }
        } else if (!"*_`~#>[]\\".includes(c)) {
            add((SAME[c] ?? c).toLowerCase(), i);
        }
    }
    return { text: out.join(""), at };
}

/** A passage a link goes to. */
export interface Passage extends Span {
    /** Its text when Euterpe spoke of it. */
    words: string;
    /** The document was closed since: what happened to it meanwhile isn't known. */
    lost: boolean;
}

/** Where a span is after a change: `removed` characters at `at` became `added` others. One that's gone is empty, where it was. */
export function shifted(s: Span, at: number, removed: number, added: number): Span {
    const end = at + removed, by = added - removed;
    if (end <= s.start) { return { start: s.start + by, end: s.end + by }; }
    if (at >= s.end) { return { start: s.start, end: s.end }; }
    if (at <= s.start && end >= s.end) { return { start: at, end: at }; }
    if (at < s.start) { return { start: end + by, end: s.end + by }; }
    return { start: s.start, end: end > s.end ? at : s.end + by };
}

/** Where a passage is in the document now: where it was followed to, reworded or not; gone from there, wherever its words are; else where it was. */
export function whereNow(text: string, p: Passage): Span {
    if (p.end > p.start && (!p.lost || text.slice(p.start, p.end) === p.words)) { return { start: p.start, end: p.end }; }
    const start = Math.min(p.start, text.length);
    return findPassage(text, p.words, start) ?? { start, end: start };
}
