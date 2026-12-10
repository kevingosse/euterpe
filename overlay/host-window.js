// VS Code's window, as seen from the overlay's: which one it is, where it is, whether it's on
// screen, and the overlay kept right above it, so that Euterpe stays in it as if it were part of
// it (main.js, "staying in VS Code's window"). Electron knows only its own windows; the others are
// the system's: Win32, macOS's window list (CoreGraphics), X11 (XCB). koffi calls them.
// open() gives null where that can't be done (Wayland without XWayland, no koffi): Euterpe floats
// freely there, as when the setting is off.
//
// Windows are numbers: an HWND, a CGWindowID, an X11 window. Bounds are in the screen coordinates
// Electron uses (DIPs).
"use strict";

const path = require("path");

function loadKoffi() {
    // The package carries the platform's koffi.node next to its Electron (build/package.js);
    // a development checkout has the koffi package.
    try { return require(path.join(__dirname, "..", "electron", "koffi", "koffi.node")); } catch { /* not packaged */ }
    return require("koffi");
}

/**
 * The windows of process `pid` (VS Code's main process, which owns its windows), or null.
 * active(): the active window, if it's one of them (when VS Code says it has focus, it's the one).
 * state(id): { x, y, width, height, shown } (shown: not minimized, hidden or on another desktop),
 *   or null when it's gone.
 * above(id, own): is `own` (one of this process's windows) right above it, nothing in between?
 * putAbove(win, id): put the BrowserWindow `win` right above it.
 */
function open(pid, screen) {
    if (!pid) return null;
    const koffi = loadKoffi();
    switch (process.platform) {
        case "win32": return win32(koffi, pid, screen);
        case "darwin": return darwin(koffi, pid);
        case "linux": return linux(koffi, pid, screen);
        default: return null;
    }
}

/** A BrowserWindow's own number, as the functions above take it. */
function ownId(win) {
    // "window:<id>:0" (Electron's media source id: the HWND, the CGWindowID, the X11 window)
    const m = /^window:(\d+):/.exec(win.getMediaSourceId());
    return m ? Number(m[1]) : 0;
}

// ---------- Windows ----------
function win32(koffi, pid, screen) {
    const user32 = koffi.load("user32.dll"), dwm = koffi.load("dwmapi.dll");
    const RECT = koffi.struct("EuterpeRect", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
    const GetForegroundWindow = user32.func("intptr_t __stdcall GetForegroundWindow()");
    const GetAncestor = user32.func("intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32 flags)");
    const GetWindowThreadProcessId = user32.func("uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)");
    const IsWindow = user32.func("bool __stdcall IsWindow(intptr_t hwnd)");
    const IsWindowVisible = user32.func("bool __stdcall IsWindowVisible(intptr_t hwnd)");
    const IsIconic = user32.func("bool __stdcall IsIconic(intptr_t hwnd)");
    const GetWindow = user32.func("intptr_t __stdcall GetWindow(intptr_t hwnd, uint32 cmd)");
    const GetWindowLongPtrW = user32.func("intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)");
    const SetWindowPos = user32.func("bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32 flags)");
    const GetWindowRect = user32.func("bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ EuterpeRect *rect)");
    const DwmBounds = dwm.func("DwmGetWindowAttribute", "int32", ["intptr_t", "uint32", koffi.out(koffi.pointer(RECT)), "uint32"]);
    const DwmFlag = dwm.func("DwmGetWindowAttribute", "int32", ["intptr_t", "uint32", koffi.out(koffi.pointer("uint32")), "uint32"]);
    const GA_ROOTOWNER = 3, GW_HWNDPREV = 3, GWL_EXSTYLE = -20, WS_EX_TOPMOST = 0x8;
    const DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_CLOAKED = 14;
    const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;

    const owner = (hwnd) => { const p = [0]; GetWindowThreadProcessId(hwnd, p); return p[0]; };
    // Cloaked: on another virtual desktop (or a suspended app's window), drawn by nobody.
    const cloaked = (hwnd) => { const c = [0]; return DwmFlag(hwnd, DWMWA_CLOAKED, c, 4) === 0 && c[0] !== 0; };
    return {
        active() {
            const fg = Number(GetForegroundWindow());
            if (!fg) return null;
            const top = Number(GetAncestor(fg, GA_ROOTOWNER)) || fg;
            return owner(top) === pid ? top : null;
        },
        state(hwnd) {
            if (!IsWindow(hwnd)) return null;
            // The visible frame: GetWindowRect also counts the invisible borders that resize it.
            const r = {};
            if (DwmBounds(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, 16) !== 0 && !GetWindowRect(hwnd, r)) return null;
            const px = { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
            const dip = screen.screenToDipRect ? screen.screenToDipRect(null, px) : px;
            return { ...dip, shown: IsWindowVisible(hwnd) && !IsIconic(hwnd) && !cloaked(hwnd) };
        },
        above(hwnd, own) {
            // (windows nobody sees in between don't count)
            let w = Number(GetWindow(hwnd, GW_HWNDPREV));
            for (let i = 0; w && w !== own && !IsWindowVisible(w) && i < 64; i++) w = Number(GetWindow(w, GW_HWNDPREV));
            return w === own;
        },
        putAbove(win, hwnd) {
            // Right below the window above it; at the top of the ordinary windows if that one is an
            // always-on-top one (or there's none).
            const prev = Number(GetWindow(hwnd, GW_HWNDPREV)), own = ownId(win);
            if (prev === own) return;
            const after = !prev || (Number(GetWindowLongPtrW(prev, GWL_EXSTYLE)) & WS_EX_TOPMOST) ? 0 : prev;
            SetWindowPos(own, after, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        },
        // The overlay itself left on another virtual desktop than the one VS Code is on now.
        ownHidden: (win) => cloaked(ownId(win)),
    };
}

// ---------- macOS ----------
function darwin(koffi, pid) {
    const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
    const cg = koffi.load("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics");
    const CGRect = koffi.struct("EuterpeCGRect", { x: "double", y: "double", width: "double", height: "double" });
    const CopyWindowInfo = cg.func("void *CGWindowListCopyWindowInfo(uint32 option, uint32 relativeTo)");
    const ListCreate = cg.func("void *CGWindowListCreate(uint32 option, uint32 relativeTo)");
    const RectFromDictionary = cg.func("bool CGRectMakeWithDictionaryRepresentation(void *dict, _Out_ EuterpeCGRect *rect)");
    const ArrayCount = cf.func("long CFArrayGetCount(void *array)");
    const ArrayValue = cf.func("void *CFArrayGetValueAtIndex(void *array, long index)");
    const DictValue = cf.func("void *CFDictionaryGetValue(void *dict, void *key)");
    const NumberValue = cf.func("bool CFNumberGetValue(void *number, long type, _Out_ double *value)");
    const BooleanValue = cf.func("bool CFBooleanGetValue(void *boolean)");
    const StringCreate = cf.func("void *CFStringCreateWithCString(void *alloc, const char *s, uint32 encoding)");
    const Release = cf.func("void CFRelease(void *ref)");
    const ALL = 0, ON_SCREEN = 1, ABOVE = 2, INCLUDING = 8, NO_DESKTOP = 16;
    const kCFNumberDoubleType = 13, UTF8 = 0x08000100;
    // The window list's keys are CFStrings named as their constants.
    const key = {};
    for (const k of ["Number", "OwnerPID", "Layer", "Bounds", "IsOnscreen", "Alpha"]) key[k] = StringCreate(null, `kCGWindow${k}`, UTF8);
    const num = (dict, k) => { const v = DictValue(dict, key[k]), out = [0]; return v && NumberValue(v, kCFNumberDoubleType, out) ? out[0] : null; };
    const list = (option, id, each) => {
        const arr = CopyWindowInfo(option, id);
        if (!arr) return null;
        try {
            for (let i = 0, n = Number(ArrayCount(arr)); i < n; i++) {
                const r = each(ArrayValue(arr, i));
                if (r !== undefined) return r;
            }
            return null;
        } finally { Release(arr); }
    };
    const rect = (d) => {
        const r = {}, bounds = DictValue(d, key.Bounds);
        return bounds && RectFromDictionary(bounds, r) ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    };
    // A window off screen (minimized) isn't in the list of the one window; it's in the list of all
    // of them, which is long: looked through at most every quarter second.
    let offScreen = { id: 0, at: 0, state: null };
    return {
        active() {
            // The frontmost ordinary window (front to back), not counting this process's own.
            return list(ON_SCREEN | NO_DESKTOP, 0, (d) => {
                if (num(d, "Layer") !== 0 || num(d, "OwnerPID") === process.pid || num(d, "Alpha") === 0) return undefined;
                return num(d, "OwnerPID") === pid ? num(d, "Number") : null;
            });
        },
        state(id) {
            const s = list(INCLUDING, id, (d) => {
                if (num(d, "Number") !== id) return undefined;
                const r = rect(d), on = DictValue(d, key.IsOnscreen);
                return r ? { ...r, shown: !!on && BooleanValue(on) } : null;
            });
            if (s) return s;
            if (offScreen.id === id && Date.now() - offScreen.at < 250) return offScreen.state;
            const any = list(ALL, 0, (d) => (num(d, "Number") === id ? { ...(rect(d) || { x: 0, y: 0, width: 0, height: 0 }), shown: false } : undefined));
            offScreen = { id, at: Date.now(), state: any };
            return any;
        },
        above(id, own) {
            // The windows on screen above it, front to back: the last is the one right above.
            const arr = ListCreate(ON_SCREEN | ABOVE, id);
            if (!arr) return false;
            try {
                const n = Number(ArrayCount(arr));
                return n > 0 && Number(ArrayValue(arr, n - 1)) === own;
            } finally { Release(arr); }
        },
        putAbove(win, id) { win.moveAbove(`window:${id}:0`); },
        ownHidden: () => false,
    };
}

// ---------- Linux (X11, through XCB) ----------
function linux(koffi, pid, screen) {
    if (!process.env.DISPLAY) return null;
    // free() as libxcb's malloc() resolves it, from the process: Electron's allocator replaces
    // glibc's, and glibc's own free() aborts on what that allocator handed out.
    const xcb = koffi.load("libxcb.so.1"), self = koffi.load(null);
    const Cookie = koffi.struct("EuterpeXcbCookie", { sequence: "uint32" });
    const Iter = koffi.struct("EuterpeXcbScreenIterator", { data: "void *", rem: "int", index: "int" });
    const AtomReply = koffi.struct("EuterpeXcbAtomReply", { response_type: "uint8", pad0: "uint8", sequence: "uint16", length: "uint32", atom: "uint32" });
    const GeometryReply = koffi.struct("EuterpeXcbGeometryReply", {
        response_type: "uint8", depth: "uint8", sequence: "uint16", length: "uint32", root: "uint32",
        x: "int16", y: "int16", width: "uint16", height: "uint16", border_width: "uint16",
    });
    const TranslateReply = koffi.struct("EuterpeXcbTranslateReply", {
        response_type: "uint8", same_screen: "uint8", sequence: "uint16", length: "uint32", child: "uint32", dst_x: "int16", dst_y: "int16",
    });
    const AttributesReply = koffi.struct("EuterpeXcbAttributesReply", {
        response_type: "uint8", backing_store: "uint8", sequence: "uint16", length: "uint32", visual: "uint32", class: "uint16",
        bit_gravity: "uint8", win_gravity: "uint8", backing_planes: "uint32", backing_pixel: "uint32",
        save_under: "uint8", map_is_installed: "uint8", map_state: "uint8", override_redirect: "uint8",
    });
    const connect = xcb.func("void *xcb_connect(const char *display, _Out_ int *screen)");
    const hasError = xcb.func("int xcb_connection_has_error(void *c)");
    const getSetup = xcb.func("void *xcb_get_setup(void *c)");
    const rootsIterator = xcb.func("EuterpeXcbScreenIterator xcb_setup_roots_iterator(void *setup)");
    const internAtom = xcb.func("EuterpeXcbCookie xcb_intern_atom(void *c, uint8 onlyIfExists, uint16 length, const char *name)");
    const internAtomReply = xcb.func("void *xcb_intern_atom_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const getProperty = xcb.func("EuterpeXcbCookie xcb_get_property(void *c, uint8 del, uint32 window, uint32 property, uint32 type, uint32 offset, uint32 length)");
    const getPropertyReply = xcb.func("void *xcb_get_property_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const propertyValue = xcb.func("void *xcb_get_property_value(void *reply)");
    const propertyLength = xcb.func("int xcb_get_property_value_length(void *reply)");
    const getGeometry = xcb.func("EuterpeXcbCookie xcb_get_geometry(void *c, uint32 drawable)");
    const getGeometryReply = xcb.func("void *xcb_get_geometry_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const translate = xcb.func("EuterpeXcbCookie xcb_translate_coordinates(void *c, uint32 src, uint32 dst, int16 x, int16 y)");
    const translateReply = xcb.func("void *xcb_translate_coordinates_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const getAttributes = xcb.func("EuterpeXcbCookie xcb_get_window_attributes(void *c, uint32 window)");
    const getAttributesReply = xcb.func("void *xcb_get_window_attributes_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const queryTree = xcb.func("EuterpeXcbCookie xcb_query_tree(void *c, uint32 window)");
    const queryTreeReply = xcb.func("void *xcb_query_tree_reply(void *c, EuterpeXcbCookie cookie, _Out_ void **error)");
    const treeParent = (r) => koffi.decode(r, 12, "uint32");   // xcb_query_tree_reply_t: response_type, pad, sequence, length, root, parent
    const treeChildren = xcb.func("void *xcb_query_tree_children(void *reply)");
    const treeChildrenLength = xcb.func("int xcb_query_tree_children_length(void *reply)");
    const configureChecked = xcb.func("EuterpeXcbCookie xcb_configure_window_checked(void *c, uint32 window, uint16 mask, const uint32 *values)");
    const requestCheck = xcb.func("void *xcb_request_check(void *c, EuterpeXcbCookie cookie)");
    const free = self.func("void free(void *p)");

    const c = connect(null, [0]);
    if (!c || hasError(c)) return null;
    const root = koffi.decode(rootsIterator(getSetup(c)).data, "uint32");
    // A reply, decoded and freed; null for an error (a window that's gone), freed too.
    const reply = (fn, cookie, type) => {
        const err = [null];
        const r = fn(c, cookie, err);
        if (err[0]) free(err[0]);
        if (!r) return null;
        try { return type ? koffi.decode(r, type) : r; } finally { if (type) free(r); }
    };
    const atom = (name) => reply(internAtomReply, internAtom(c, 0, Buffer.byteLength(name), name), AtomReply)?.atom ?? 0;
    const A = {};
    for (const n of ["_NET_ACTIVE_WINDOW", "_NET_WM_PID", "_NET_CLIENT_LIST_STACKING", "_NET_WM_STATE", "_NET_WM_STATE_HIDDEN"]) A[n] = atom(n);
    // A property's 32-bit values (CARDINAL, WINDOW, ATOM lists), or [].
    const prop = (window, name) => {
        const r = reply(getPropertyReply, getProperty(c, 0, window, A[name], 0, 0, 4096));
        if (!r) return [];
        try {
            const n = propertyLength(r) / 4;
            return n > 0 ? koffi.decode(propertyValue(r), "uint32", n) : [];
        } finally { free(r); }
    };
    // X11 coordinates are device pixels; Electron's, on X11, those divided by one scale factor.
    const toDip = (v) => v / (screen.getPrimaryDisplay().scaleFactor || 1);
    // A window's parent and, for the root, its children (bottom to top); null if it's gone.
    const tree = (w) => {
        const r = reply(queryTreeReply, queryTree(c, w));
        if (!r) return null;
        try {
            const n = treeChildrenLength(r);
            return { parent: treeParent(r), children: n > 0 ? Array.from(koffi.decode(treeChildren(r), "uint32", n)) : [] };   // (not a Uint32Array: mapped to cookies below)
        } finally { free(r); }
    };
    // The window among the root's children that holds `w`: the window manager's frame around a
    // window it manages, the window itself for one it doesn't (this one: Electron leaves a window
    // that takes no focus to itself, override-redirect). Known for a second.
    const tops = new Map();
    const topOf = (w) => {
        const known = tops.get(w);
        if (known && Date.now() - known.at < 1000) return known.top;
        let top = w;
        for (let i = 0; i < 16; i++) {
            const t = tree(top);
            if (!t) return 0;
            if (t.parent === root || !t.parent) break;
            top = t.parent;
        }
        tops.set(w, { top, at: Date.now() });
        return top;
    };
    const XCB_CONFIG_WINDOW_SIBLING = 32, XCB_CONFIG_WINDOW_STACK_MODE = 64, XCB_STACK_MODE_ABOVE = 0, XCB_MAP_STATE_VIEWABLE = 2;
    return {
        active() {
            const [w] = prop(root, "_NET_ACTIVE_WINDOW");
            return w && prop(w, "_NET_WM_PID")[0] === pid ? w : null;
        },
        state(w) {
            const g = reply(getGeometryReply, getGeometry(c, w), GeometryReply);
            const t = g && reply(translateReply, translate(c, w, root, 0, 0), TranslateReply);
            const a = t && reply(getAttributesReply, getAttributes(c, w), AttributesReply);
            if (!a) return null;
            const viewable = a.map_state === 2 && !prop(w, "_NET_WM_STATE").includes(A._NET_WM_STATE_HIDDEN);
            return { x: toDip(t.dst_x), y: toDip(t.dst_y), width: toDip(g.width), height: toDip(g.height), shown: viewable };
        },
        above(w, own) {
            // The X server's stacking (the window manager's list leaves this window out), bottom
            // to top: nothing shown between VS Code's frame and this window.
            const frame = topOf(w), mine = topOf(own), stack = frame && mine ? tree(root)?.children : null;
            if (!stack) return false;
            const i = stack.indexOf(frame), j = stack.indexOf(mine);
            if (i < 0 || j <= i) return false;
            const between = stack.slice(i + 1, j);
            if (between.length > 64) return false;
            // (every reply taken, or XCB keeps it)
            const states = between.map((b) => getAttributes(c, b)).map((cookie) => reply(getAttributesReply, cookie, AttributesReply)?.map_state);
            return states.every((s) => s !== XCB_MAP_STATE_VIEWABLE);
        },
        putAbove(win, w) {
            const frame = topOf(w), mine = topOf(ownId(win));
            // a window the window manager manages is restacked through it; this one, by the X server
            if (!frame || !mine || mine !== ownId(win)) { win.moveAbove(`window:${w}:0`); return; }
            const err = requestCheck(c, configureChecked(c, mine, XCB_CONFIG_WINDOW_SIBLING | XCB_CONFIG_WINDOW_STACK_MODE, [frame, XCB_STACK_MODE_ABOVE]));
            if (err) { free(err); tops.clear(); }
        },
        ownHidden: () => false,
    };
}

module.exports = { open, ownId };
