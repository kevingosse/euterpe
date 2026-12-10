// Inside a webview: what VS Code gives its page (acquireVsCodeApi, the theme's body class),
// wired to the bench's page around it.
(function () {
    "use strict";
    const panel = new URL(document.currentScript.src).searchParams.get("panel");
    const P = window.parent.benchWebview;
    const report = window.parent.__benchError || (() => { });
    window.addEventListener("error", (e) => report("webview", `${e.message} @ ${e.filename}:${e.lineno}`));
    window.addEventListener("unhandledrejection", (e) => report("webview", `unhandled: ${e.reason && (e.reason.stack || e.reason)}`));
    document.addEventListener("securitypolicyviolation", (e) => report("webview", `CSP blocked ${e.blockedURI} (${e.violatedDirective})`));
    let acquired = false;
    const theme = () => { if (document.body) { document.body.classList.add(P.themeClass()); document.body.dataset.vscodeThemeKind = P.themeClass(); } };
    window.acquireVsCodeApi = function () {
        if (acquired) { throw new Error("An instance of the VS Code API has already been acquired"); }
        acquired = true;
        theme();
        return Object.freeze({
            postMessage: (m) => P.post(panel, m),
            getState: () => P.getState(panel),
            setState: (s) => { P.setState(panel, s); return s; },
        });
    };
    document.addEventListener("DOMContentLoaded", theme);
    // The screen is the bench's desktop (scale factor 1, as Euterpe's window sees it: electron.js):
    // a pointer's screen coordinates, and VS Code's window's (which stays put), are the desktop's.
    const desk = () => P.deskOffset(panel);
    for (const [k, c] of [["screenX", "clientX"], ["screenY", "clientY"]]) {
        Object.defineProperty(MouseEvent.prototype, k, { configurable: true, get() { return desk()[k === "screenX" ? "x" : "y"] + this[c]; } });
    }
    Object.defineProperty(window, "screenX", { configurable: true, get: () => 0 });
    Object.defineProperty(window, "screenY", { configurable: true, get: () => 0 });
    // VS Code's context menu: the page's data-vscode-context, from the element clicked up (unless the
    // page handled the click itself).
    window.addEventListener("contextmenu", (e) => {
        if (e.defaultPrevented) { return; }
        e.preventDefault();
        let context = {};
        for (let el = e.target instanceof Element ? e.target : null; el; el = el.parentElement) {
            el = el.closest("[data-vscode-context]");
            if (!el) { break; }
            try { context = { ...JSON.parse(el.dataset.vscodeContext), ...context }; } catch { /* VS Code ignores it too */ }
        }
        P.contextMenu(panel, { x: e.clientX, y: e.clientY, context, selection: String(window.getSelection() || "") });
    });
})();
