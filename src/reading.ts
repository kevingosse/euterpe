// How Euterpe reads along: how often the mind gets a look, and how much of the session it keeps in
// mind. These are cost throttles, not behaviour: what a look *means* stays the mind's call. Each look
// is a turn that re-reads the whole conversation (mostly from the prompt cache), so the longer the
// conversation it keeps, the more each look costs.

/** When the mind gets a look while the writer writes. */
export interface Cadence {
    /** Quiet this long after typing: a look. */
    pauseMs: number;
    /** During sustained typing, a look at least this often. */
    heartbeatMs: number;
    /** Never two looks closer than this. */
    minGapMs: number;
    /** The system prompt's account of it ("While they write, you look …"). */
    text: string;
}

export const CADENCE: Cadence = {
    pauseMs: 1_500,
    heartbeatMs: 15_000,
    minGapMs: 5_000,
    text: "every few seconds: at each breath they take, and at least every quarter of a minute when they type straight through. That keeps you right behind them, so a typo can go to your notes while it's still fresh.",
};

/**
 * euterpe.contextSize: how long the mind's conversation grows, in tokens, before it's summarized.
 * The settings window's slider goes from the least to the most, a step at a time, and snaps to the
 * default (settings/settings.js).
 */
export const CONTEXT_MIN = 100_000;
export const CONTEXT_MAX = 1_000_000;
export const CONTEXT_STEP = 10_000;
export const DEFAULT_CONTEXT = 250_000;
/**
 * What summarizing needs below a model's own window: the turn that takes the conversation past its
 * size (a look can bring the whole document), and the summary itself. Claude Code summarizes about
 * this much short of its window.
 */
export const CONTEXT_MARGIN = 33_000;

/** The setting's size, a whole number of tokens from the least to the most; anything else (none set) reads as the default. */
export function contextFor(setting: unknown, fallback = DEFAULT_CONTEXT): number {
    return isContextSize(setting) ? setting : fallback;
}

/**
 * The size Euterpe takes when the writer has set none: the default, or, on a model that costs more
 * past a size (`dearFrom`: a GitHub Copilot model's, copilot.ts), the most that keeps clear of it,
 * with room for the summary (a step at a time, never under the least).
 */
export function defaultContext(dearFrom?: number): number {
    if (!(dearFrom && dearFrom > 0)) { return DEFAULT_CONTEXT; }
    const under = Math.floor((dearFrom - CONTEXT_MARGIN) / CONTEXT_STEP) * CONTEXT_STEP;
    return Math.max(CONTEXT_MIN, Math.min(DEFAULT_CONTEXT, under));
}

export function isContextSize(v: unknown): v is number {
    return typeof v === "number" && Number.isInteger(v) && v >= CONTEXT_MIN && v <= CONTEXT_MAX;
}

/**
 * The size, within a model's window (`window`, in tokens: 0 when unknown), with room left for the
 * summary; never under half the window.
 */
export function contextWithin(size: number, window: number): number {
    if (!(window > 0)) { return size; }
    return Math.min(size, Math.max(Math.floor(window / 2), window - CONTEXT_MARGIN));
}

/** "250K", "1M": a context size as the settings show it. */
export function contextLabel(tokens: number): string {
    return tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(1)}M` : `${Math.round(tokens / 1_000)}K`;
}
