import * as fs from "fs";
import * as path from "path";
import type { PerceptionReason } from "./perception";

/** The blanks in mind/system-prompt.md. */
export interface PromptFill {
    /** mind/first-meeting.md until Euterpe and the writer have met (haveMet); else "". */
    firstMeeting: string;
    /** She wakes in VS Code's panel, not already out of it: the first meeting says she can be dragged out (its {{IN_PANEL}} line). */
    inPanel: boolean;
    /** The persona's Markdown. */
    persona: string;
    /** Euterpe's home: memory and working directory. */
    memoryDir: string;
    /** The writer's OS, as the mind should hear it (platformName). */
    platform: string;
    /** The editor's name (vscode.env.appName). */
    editor: string;
    /** How often the mind looks (reading.ts, CADENCE). */
    cadence: string;
    /** The body it wears on screen, described (Mascot.body). */
    body: string;
    /** docs/mascots.md in the extension: how to draw a mascot. */
    mascotGuide: string;
    /** What the mind can do on the web ("search and fetch the web"). */
    web: string;
    /** Its own tools that write files, which the writer's text doesn't go through ("Write or Edit"). */
    fileTools: string;
}

/** The mind's system prompt: the template with its blanks filled in. */
export function assemblePrompt(template: string, fill: PromptFill): string {
    // The first meeting's part first, so the blanks in it are filled too. Any other time, its line
    // goes, with the blank line after it.
    const meeting = fill.firstMeeting.replace(/\r\n/g, "\n").trim()
        .replace(/^.*\{\{IN_PANEL\}\}.*(?:\n|$)/gm, (line) => (fill.inPanel ? line.replace("{{IN_PANEL}}", "") : ""));
    // Replacement functions, so a `$&` or `$1` in a persona stays as written.
    return template
        .replace(/^\{\{FIRST_MEETING\}\}[ \t]*\r?\n(?:[ \t]*\r?\n)?/m, () => (meeting ? `${meeting}\n\n` : ""))
        .replaceAll("{{MEMORY_DIR}}", () => fill.memoryDir.replace(/\\/g, "/"))
        .replaceAll("{{PLATFORM}}", () => fill.platform)
        .replaceAll("{{EDITOR}}", () => fill.editor)
        .replaceAll("{{CADENCE}}", () => fill.cadence)
        .replaceAll("{{BODY}}", () => fill.body)
        .replaceAll("{{WEB}}", () => fill.web)
        .replaceAll("{{FILE_TOOLS}}", () => fill.fileTools)
        .replaceAll("{{MASCOT_GUIDE}}", () => fill.mascotGuide.replace(/\\/g, "/"))
        .replaceAll("{{PERSONA}}", () => fill.persona);
}

/**
 * In Euterpe's home once the ice is broken (breaksTheIce): it and the writer have met. The home goes
 * with the writer, so a writer it met in another editor is one it knows.
 */
export const MET_FILE = ".met";

/** Whether Euterpe and the writer have met (MET_FILE in its home): until then, sessions open with the first meeting. */
export function haveMet(home: string): boolean {
    return fs.existsSync(path.join(home, MET_FILE));
}

/** The ice is broken: remembered in Euterpe's home, in words for whoever opens the file. */
export function markMet(home: string, at = new Date()): void {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, MET_FILE), `Euterpe met you on ${at.toISOString().slice(0, 10)}: its sessions skip the introductions. Delete this file to meet again.\n`, "utf8");
}

/**
 * Whether Euterpe answering a turn breaks the ice: it answered something the writer did (wrote and
 * paused, talked to it, carried or shook it, decided on its edit). A writer who leaves after the hello
 * hasn't met it yet: their next session is a first meeting again.
 */
export function breaksTheIce(reason: PerceptionReason | undefined): boolean {
    return reason === "pause" || reason === "chat" || reason === "picked_up" || reason === "edit_review";
}

/** "macOS (Apple silicon)", "Windows (x64)", "Linux (arm64)"… */
export function platformName(platform: string = process.platform, arch: string = process.arch): string {
    if (platform === "darwin") { return `macOS (${arch === "arm64" ? "Apple silicon" : "Intel"})`; }
    const os = platform === "win32" ? "Windows" : platform === "linux" ? "Linux" : platform;
    return `${os} (${arch})`;
}
