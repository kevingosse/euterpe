// panel.js: what the page asks of its window (preload.js, in Euterpe's own window), in VS Code's
// panel instead: a webview of the extension's (src/panel.ts). The page is the panel; the line to
// VS Code is the webview's messages, not a socket; the menus are VS Code's (package.json,
// webview/context). What the page knows when it opens is in #euterpe-init.
(function () {
    "use strict";
    const vscode = acquireVsCodeApi();
    const init = JSON.parse(document.getElementById("euterpe-init").textContent);
    const post = (msg) => vscode.postMessage(msg);
    let listener = null;
    const menus = [];
    window.addEventListener("message", (e) => {
        const msg = e.data;
        if (!msg || typeof msg.type !== "string") return;
        if (msg.type === "menu") menus.forEach((cb) => cb(msg.cmd));
        else listener?.(msg);
    });
    const none = () => {};
    window.euterpe = {
        panel: true,
        params: () => init.params,
        initialMascot: () => init.mascot,
        fallbackMascot: () => init.fallback,
        initialSpot: () => init.spot,
        saveSpot: (spot) => post({ type: "spot", fx: spot.fx, fy: spot.fy }),
        connect(onMessage) { listener = onMessage; post({ type: "ready" }); },
        send(msg) { post(msg); return true; },
        initialPlace: () => null,
        onPlace: none,
        setIgnoreMouse: none,
        dragStart: none,
        dragEnd: none,
        onDragMove: none,
        onDropped: none,
        // (a window's own: carried out of the panel, see src/panel.ts)
        takeOver: none,
        standby: none,
        panelRect: none,
        onOverPanel: none,
        canStay: () => false,
        onStay: none,
        onShown: none,
        resizeStart: none,
        resizeEnd: none,
        defaultSize: none,
        rescale: none,
        onResized: none,
        onGaze: none,
        onPointer: none,
        showContextMenu: none,
        showTextMenu: none,
        onMenu: (cb) => menus.push(cb),
        copy: (text) => post({ type: "copy", text }),
        openExternal: (url) => post({ type: "open", url }),
        focusWindow: none,
        setFocusable: none,
        host: none,
        // the chat closed: the keyboard goes back to the editor, if it was here
        blurWindow: () => { if (document.hasFocus()) post({ type: "blur" }); },
        quit: () => post({ type: "gone" }),
        onLeave: none,
        log: (text) => post({ type: "log", text }),
    };
})();
