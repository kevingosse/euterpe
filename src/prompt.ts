/** The blanks in mind/system-prompt.md. */
export interface PromptFill {
    /** mind/first-meeting.md when Euterpe meets the writer for the first time (firstMeeting); else "". */
    firstMeeting: string;
    /** The persona's Markdown. */
    persona: string;
    /** Euterpe's home: memory and working directory. */
    memoryDir: string;
    /** The writer's OS, as the mind should hear it (platformName). */
    platform: string;
    /** The editor's name (vscode.env.appName). */
    editor: string;
    /** How often the mind looks (Attention.cadence). */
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
    const meeting = fill.firstMeeting.replace(/\r\n/g, "\n").trim();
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
 * Euterpe meets the writer for the first time: no session has answered them in this editor yet
 * (`met`), and its memory (memory.md's text, null if there's none) holds nothing but headings.
 * Memory carried over from another editor is a writer it knows; a memory they emptied, one it has met.
 */
export function firstMeeting(met: boolean, memory: string | null): boolean {
    return !met && !(memory ?? "").split(/\r?\n/).some((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
}

/** "macOS (Apple silicon)", "Windows (x64)", "Linux (arm64)"… */
export function platformName(platform: string = process.platform, arch: string = process.arch): string {
    if (platform === "darwin") { return `macOS (${arch === "arm64" ? "Apple silicon" : "Intel"})`; }
    const os = platform === "win32" ? "Windows" : platform === "linux" ? "Linux" : platform;
    return `${os} (${arch})`;
}
