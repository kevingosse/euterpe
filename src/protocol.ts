// Shared message shapes between the mind, the extension, and the overlay.
// The overlay (plain JS) mirrors EXPRESSIONS/ACTIONS in overlay/renderer/clawd/acting.js;
// keep the two lists in sync.

import type { Provider } from "./providers";

/**
 * Where an edit Euterpe proposed stands (see proposals.ts): in a diff ("pending"), or, an edit it
 * offered unasked, waiting in the chat ("offered"); then how it ended.
 */
export type ProposalState = "offered" | "pending" | "accepted" | "rejected" | "dismissed" | "stale" | "superseded" | "withdrawn";

/** An edit Euterpe offered unasked (offer_edit): shown under its words, for the writer to apply. */
export interface Offer {
    id: string;
    file: string;
    /** What it does, in a few words: its caption in the chat. */
    label: string;
}

/** A picture for the model to look at (base64). */
export interface Picture {
    data: string;
    mimeType: string;
}

/** A picture the writer pasted into the chat; `thumb`: a small one (a data URL) for the chat to show. */
export interface PastedPicture extends Picture {
    thumb: string;
}

/** What Euterpe replies with, every turn. */
export interface MindResponse {
    expression: Expression;
    say: string | null;
    /** The notes it holds back for the writer, each as they'll read it (notes.ts). */
    notes: string[];
    /** Optional one-shot gesture, played once on top of the expression. */
    action: Action | null;
}

/**
 * Moods. Each one is a face, a colour and its own idle motion on the avatar.
 * Energetic ones (laugh, excited, surprised, idea...) settle by themselves
 * after a few seconds — nobody laughs for ten minutes — and every mood but
 * sleepy relaxes into neutral half a minute after the mind last expressed it
 * (see overlay/renderer/clawd/director.js).
 */
export const EXPRESSIONS = [
    "neutral",    // calm, present
    "reading",    // reading along attentively, eyes following the lines
    "happy",      // pleased, warm
    "laugh",      // laughing out loud (settles to happy)
    "excited",    // thrilled, bouncing (settles to happy)
    "love",       // adoring — a sentence Euterpe loves (settles to happy)
    "proud",      // proud of the writer
    "smug",       // teasing, self-satisfied
    "mischief",   // plotting a tease
    "playful",    // cheeky, tongue out
    "wink",       // knowing wink
    "thinking",   // pondering, looking up
    "curious",    // interested, head tilt
    "idea",       // lightbulb moment (settles to happy)
    "confused",   // puzzled
    "surprised",  // taken aback (settles to curious)
    "concerned",  // worried
    "sad",        // sad, a little rain cloud
    "shy",        // bashful, blushing
    "sleepy",     // drowsy, zzz
    "bored",      // bored, sighing
    "determined", // let's do this
    "cool",       // sunglasses — nailed it
] as const;
export type Expression = (typeof EXPRESSIONS)[number];

/** One-shot gestures (about 1–3 s), played once, then back to the expression. */
export const ACTIONS = [
    "wave",      // hello / goodbye
    "nod",       // yes, agreed, noted
    "headshake", // no, not quite
    "jump",      // a joyful hop
    "bounce",    // a couple of happy little bounces
    "clap",      // applause
    "cheer",     // arms up, celebration
    "shrug",     // who knows / your call
    "facepalm",  // affectionate exasperation
    "peek",      // leans in to look closer at the text
    "stretch",   // a big stretch (long session)
    "yawn",      // a yawn
    "spin",      // a celebratory spin
    "dance",     // a little dance (finished a draft!)
    "startle",   // a jolt of surprise
] as const;
export type Action = (typeof ACTIONS)[number];

export function isExpression(x: unknown): x is Expression {
    return typeof x === "string" && (EXPRESSIONS as readonly string[]).includes(x);
}

export function isAction(x: unknown): x is Action {
    return typeof x === "string" && (ACTIONS as readonly string[]).includes(x);
}

/** Extension -> overlay */
export type ToOverlay =
    /**
     * Asleep while the session gets ready (its mind is on the way), with what she waits for once it
     * takes a while (`waiting`); awake (`on: false`): she wakes, and reads while the first turn runs.
     */
    | { type: "sleep"; on: boolean; waiting?: string }
    /**
     * A mind turn completed; with the edits it offered, if it did. `looked`: it read what the writer
     * had just written, at their pause, and said and did nothing: the body may nod along. `notes`: how
     * many it holds, for the badge.
     */
    | { type: "mind"; expression: Expression; say: string | null; notes: number; action: Action | null; offers?: Offer[]; looked?: boolean }
    /** A chat turn is in flight ("thinking") or done ("idle"). Perception turns never show thinking. */
    | { type: "status"; state: "thinking" | "idle" }
    /** The writer clicked the badge: the notes Euterpe held, in its words, with the fixes it had ready for them. */
    | { type: "notes"; text: string; offers?: Offer[] }
    /** Echo of what the writer said (overlay chat, "Talk to Euterpe" box, debug console), for the chat log; `thumbs`: the pictures pasted with it, small. */
    | { type: "user-echo"; text: string; thumbs?: string[] }
    /** Raw writer activity, for body reflexes (gaze follows typing, waking from a doze). Throttled. */
    | { type: "activity"; typing: boolean }
    /** The mind failed a turn or restarted; shown in the chat log, avatar looks dizzy. */
    | { type: "error"; text: string }
    /**
     * An edit Euterpe proposed opened for review (pending) or ended; the chat shows it with Accept/Reject.
     * An offer's (`label`): its diff opened (pending) or closed (offered again), or it ended.
     */
    | { type: "proposal"; id: string; file: string; state: ProposalState; label?: string }
    /** A new body: a mascot pack (see mascots.ts), or null for Clawd. The old one walks off, the new one in. */
    | { type: "mascot"; id: string; pack: object | null }
    /** Another size (euterpe.avatarScale), at once: each pixel of the art becomes `scale` × `scale` pixels. */
    | { type: "scale"; scale: number }
    /** Another colour (euterpe.accentColor, #RRGGBB), at once: the page takes its shades of it (renderer/accent.js). */
    | { type: "accent"; accent: string }
    /** A new window, or panel page, for the session: what the old one showed, without acting it out again. */
    | { type: "history"; rows: HistoryRow[]; notes: number; expression: Expression | null; thinking: boolean; asleep?: { waiting?: string } }
    /** Session over: play the exit animation, then quit (instant: no exit, another body took over). The extension kills the process if it lingers. */
    | { type: "shutdown"; instant?: boolean }
    /** VS Code has (or lost) the focus, or euterpe.stayInWindow changed: the window stays in VS Code's, or anywhere. */
    | { type: "host"; focused: boolean; stay: boolean }
    /**
     * A window waiting for Euterpe (spawned hidden: OverlayOptions.standby) takes her over from VS
     * Code's panel: it shows her with her feet where `at` says (null: where it is), following the
     * pointer (drag) until "drop". `pop`: the writer let go before it was up, and she was straining
     * to get out since: she pops out there, and lands.
     */
    | { type: "take-over"; at: ArrivalAt | null; drag: boolean; pop?: boolean }
    /** The first time she's out of the panel: once she's put down, she asks the writer where she goes, VS Code's window or anywhere (euterpe.stayInWindow). */
    | { type: "ask-place" }
    /** The writer let go of her (the panel saw it, as it kept the pointer): she's put down where she is. */
    | { type: "drop" }
    /** She went back into the panel before they let go: hidden again, waiting. */
    | { type: "standby" }
    /** Where VS Code's panel is on the screen (null: unknown), so she can be put down in it. */
    | { type: "panel-rect"; rect: PanelRect | null };

/** What the window needs to stay in VS Code's: whether VS Code has the focus (its active window is then the one), and euterpe.stayInWindow. */
export interface HostState {
    focused: boolean;
    stay: boolean;
}

/** A row of the chat log, as a new window gets it back. */
export type HistoryRow =
    | { kind: "user"; text: string; thumbs?: string[] }
    | { kind: "euterpe" | "error"; text: string }
    | { kind: "proposal"; id: string; file: string; state: ProposalState; label?: string };

/** Overlay -> extension */
export type FromOverlay =
    /** The writer typed a message, or pasted pictures, or both. */
    | { type: "chat"; text: string; pictures?: PastedPicture[] }
    /** The writer clicked the notes badge: they get the notes it holds (a `notes` message back). */
    | { type: "notes" }
    /** The writer clicked a link to their own text ([label](passage:<id>), passageLinks.ts): VS Code goes there. */
    | { type: "passage"; id: number }
    /** The writer asked to end the session from the overlay (its menu, or closing its window). */
    | { type: "close" }
    /** The writer clicked a button on a proposed or offered edit, in the chat or the bubble ("accept": an offer's Apply). */
    | { type: "proposal"; id: string; decision: "accept" | "reject" | "show" }
    /** The writer asked for Euterpe in VS Code's panel (her window's menu). */
    | { type: "panel" }
    /** The writer said where she goes (her question, or her window's menu): VS Code's window, or anywhere. */
    | { type: "stay"; stay: boolean }
    /** Her question went without an answer: waved away, left unanswered, or for the settings (`settings`: show them where it's set). */
    | { type: "place-asked"; settings: boolean }
    /** A waiting window shows her (take-over): the panel can let go. */
    | { type: "taken" }
    /** Carried over VS Code's panel (true), or off it again. */
    | { type: "over-panel"; on: boolean }
    /** Put down over VS Code's panel, at that point in its page (CSS pixels): she goes back in, there. */
    | { type: "into-panel"; cx: number; cy: number }
    /** The writer put Euterpe down after carrying it: whether they shook it, and where it stands if that's somewhere else (null: about where it was). */
    | { type: "carried"; shaken: boolean; to: Whereabouts | null };

/**
 * Where the writer put Euterpe down: its body's box as fractions of the room it stands in (0 to 1,
 * left to right and top to bottom). The room is VS Code's window ("window"), the panel Euterpe is in
 * ("panel"), or the screen, when Euterpe floats free of VS Code's window ("screen"; `newScreen`: not
 * the one it was carried from).
 */
export interface Whereabouts {
    in: "window" | "panel" | "screen";
    left: number;
    top: number;
    right: number;
    bottom: number;
    newScreen?: boolean;
}

/**
 * Where Euterpe stands in the panel, on the screen, for her window to take her over there. The
 * screen point of a pointer event in the page (sx, sy: screen DIPs, VS Code's window moves since
 * included), and from it to Clawd's feet in the page's CSS pixels (dx, dy), which VS Code's zoom
 * scales: the window works the zoom out from the page's devicePixelRatio (dpr) and its screen's
 * scale factor.
 */
export interface ArrivalAt { sx: number; sy: number; dx: number; dy: number; dpr: number }

/**
 * Where VS Code's panel is on the screen, as the page in it last saw the pointer: a screen point
 * (DIPs) and the same point in the page (CSS pixels), the page's size, and its devicePixelRatio
 * (which works VS Code's zoom out, as for an ArrivalAt).
 */
export interface PanelRect { sx: number; sy: number; cx: number; cy: number; w: number; h: number; dpr: number }

/**
 * Where Euterpe is, as VS Code's panel shows her: asleep there, between sessions; here, in it, during
 * one; or away, in a window of her own (the panel shows the session's chat, and the way back).
 */
export type PanelMode = "asleep" | "here" | "away";

/** Something Euterpe can think with, as the panel offers it: whether a session would start on it right away (null: being looked at). */
export interface MindOffer {
    id: Provider;
    name: string;
    detail: string;
    ready: boolean | null;
}

/** What the panel says of the session to come: whether it's on its way, and what stands in the way (also during one: a sign-in that ended). */
export interface HomeState {
    state: "asleep" | "waking";
    /** What's wrong, and the button that sees to it (extension.ts knows what it does). */
    problem: { text: string; button: string } | null;
    /** The writer hasn't picked what Euterpe thinks with yet: what there is, to pick from (null: they have). */
    minds: MindOffer[] | null;
}

/** Extension -> the page in VS Code's panel (overlay/renderer/panel.js): what a window hears, its menu's picks, the question before a window takes over, and how the panel shows Euterpe. */
export type ToPanel = ToOverlay
    | { type: "menu"; cmd: "talk" }
    | { type: "handoff" }
    /** Where she is now; back in the panel where the writer put her down over it (`at`, CSS pixels). */
    | { type: "mode"; mode: PanelMode; at?: { cx: number; cy: number } }
    | { type: "home"; home: HomeState }
    /** The writer asked for her before picking what she thinks with: the choice calls for their attention. */
    | { type: "ask-mind" }
    /** Carried over the panel from her window (true), or off it: she can be put down there. */
    | { type: "over"; on: boolean }
    /** Let go out of the panel, and no window comes for her: she stops straining against its edge, and stays in it. */
    | { type: "put-down" };

/** The page in VS Code's panel -> extension: what a window says, and what its window would do for it. */
export type FromPanel =
    | FromOverlay
    /** The page is up and listening. */
    | { type: "ready" }
    /** The writer put Clawd down: where his feet are, as fractions of the room he has. */
    | { type: "spot"; fx: number; fy: number }
    | { type: "copy"; text: string }
    | { type: "open"; url: string }
    | { type: "log"; text: string }
    /** The chat closed with the keyboard in it: give it back to the editor. */
    | { type: "blur" }
    /** The exit is played: the page can go. */
    | { type: "gone" }
    /** Where Euterpe stands on the screen (null: the page can't tell), for a window to take over there. */
    | { type: "handoff"; at: ArrivalAt | null }
    /** The writer asked to wake her (her, or the button), for what stands in the way to be seen to, or for the settings. */
    | { type: "wake" }
    | { type: "fix" }
    | { type: "settings" }
    /** The writer picked what Euterpe thinks with (HomeState.minds). */
    | { type: "mind"; provider: string }
    /** During a session, the strip at the panel's top: let her out into a window where she stands, or call her back from it. */
    | { type: "letOut" }
    | { type: "callBack" }
    /** The writer picked her up in the panel (asleep, that wakes her): a window gets ready, should they carry her out. */
    | { type: "carry" }
    /** The pointer is on her in the panel: a window gets ready, should they pick her up and carry her out. */
    | { type: "warm" }
    /** Carried out of the panel (the pointer's past its edge: at), back in, or let go out there (at: where). */
    | { type: "out"; at: ArrivalAt }
    | { type: "in" }
    | { type: "drop"; at: ArrivalAt | null }
    /** Where the panel is on the screen, as the pointer last said (null: it changed size since). */
    | { type: "rect"; rect: PanelRect | null };
