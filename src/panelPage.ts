// The overlay's page as VS Code's panel shows it (panel.ts). Apart from VS Code, for the tests.

/** What the page in the panel knows when it opens (overlay/renderer/panel.js). */
export interface PanelInit {
    /** What a window's page has in its address: the scale, the colour. */
    params: string;
    /** The body it wears (null: Clawd), and the one a pack that doesn't hold up leaves on stage. */
    mascot: { id: string; pack: object } | null;
    fallback: { id: string; pack: object } | null;
    /** Where the writer put Clawd down last (fractions of the room he has), or null. */
    spot: { fx: number; fy: number } | null;
}

/**
 * The overlay's page (overlay/renderer/index.html) for a webview: its files at the webview's
 * addresses (`uri`), the webview's Content Security Policy, and panel.js before the rest, in
 * place of the window's preload.js, with what it knows when it opens.
 */
export function panelHtml(page: string, uri: (file: string) => string, cspSource: string, init: PanelInit): string {
    const csp = `default-src 'none'; img-src ${cspSource} data:; style-src ${cspSource} 'unsafe-inline'; font-src ${cspSource}; script-src ${cspSource};`;
    // (a JSON block isn't run, and "<" can't close it)
    const data = JSON.stringify(init).replace(/</g, "\\u003c");
    let first = true;
    return page
        .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="${csp}" />`)
        .replace(/href="([\w./-]+\.css)"/g, (_m, f: string) => `href="${uri(f)}"`)
        .replace(/<script src="([\w./-]+\.js)"><\/script>/g, (_m, f: string) => {
            const tag = `<script src="${uri(f)}"></script>`;
            if (!first) { return tag; }
            first = false;
            return `<script type="application/json" id="euterpe-init">${data}</script>\n    <script src="${uri("panel.js")}"></script>\n    ${tag}`;
        });
}
