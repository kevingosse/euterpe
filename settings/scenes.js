// scenes.js: where Euterpe goes out of its panel, acted out in the settings window (settings.js,
// windowSection). A little desktop each, with the mascot the writer picked: in VS Code's window,
// which moves and gets minimized with it; or anywhere, dragged over another window, where it stays
// while VS Code is gone. Drawn in art pixels like the mascots, in the theme's colours.

window.Scenes = (function (C) {
    "use strict";
    const { ease, seg, lerp, clamp, PAL } = C;

    const H = 76, BAR = 9, SCALE = 2;        // art rows, the taskbar's; CSS pixels per art pixel
    const TALL = 50, TITLE = 6;              // a window's height, its title bar's
    const SHRINK = 0.34;                     // how long a window takes to go to the taskbar, or back
    const POINTER = ["#", "##", "#o#", "#oo#", "#ooo#", "#oooo#", "#ooooo#", "#oooo##", "#oo#", "##o#", "  ##"];

    /** A value that goes from one [time, value] to the next, easing. */
    function along(keys, t) {
        for (let i = keys.length - 1; i >= 0; i--) {
            if (t < keys[i][0]) continue;
            const next = keys[i + 1];
            return next ? lerp(keys[i][1], next[1], ease(seg(t, keys[i][0], next[0]))) : keys[i][1];
        }
        return keys[0][1];
    }
    /** The same for a point; a point may be a function of time (what it holds on to moves). */
    function path(keys, t) {
        const at = (p) => (typeof p === "function" ? p(t) : p);
        const of = (i) => along(keys.map(([kt, p]) => [kt, at(p)[i]]), t);
        return [of(0), of(1)];
    }

    // What happens, and when (seconds, then it starts over). still: the moment to show when nothing may move.
    const STAY = {
        length: 8.6, still: 0,
        moments: { 5.25: (d, t) => d.setExpression("happy", t) },
        layout(W) {
            const w = clamp(Math.round(W * 0.66), 72, 104), a = [5, 4], b = [W - w - 5, 12];
            const pos = (t) => path([[1, a], [2.4, b], [6.2, b], [7.6, a]], t);
            const title = (t) => { const [x, y] = pos(t); return [x + w * 0.4, y + 2]; };
            const button = (t) => { const [x, y] = pos(t); return [x + w - 11, y + 2]; };
            return {
                w, pos, hidden: [3.4, 4.9], clicks: [3.4, 4.9], held: [],
                mascot: (t) => { const [x, y] = pos(t); return [x + w - 26, y + TALL - 4]; },
                pointer: (t, icon) => path([[0, title], [2.7, title], [3.2, button], [3.8, button], [4.5, icon], [5.3, icon], [6, title], [9, title]], t),
            };
        },
    };
    const ANYWHERE = {
        length: 10.4, still: 3,
        moments: { 4.1: (d, t) => { d.setExpression("happy", t); d.play("wave", t); } },
        layout(W) {
            const w = clamp(Math.round(W * 0.6), 66, 96), ow = clamp(Math.round(W * 0.5), 54, 80), other = [W - ow - 4, 15];
            const home = [30, 4 + TALL - 4], away = [W - 4 - Math.round(ow * 0.46), 59];
            const mascot = (t) => {
                const k = along([[0.6, 0], [2.2, 1], [7.6, 1], [9.2, 0]], t);
                return [lerp(home[0], away[0], k), lerp(home[1], away[1], k) - 9 * Math.sin(Math.PI * k)];
            };
            const grip = (t) => { const [x, y] = mascot(t); return [x, y - 14]; };
            return {
                w, other, ow, pos: () => [4, 4], hidden: [3.6, 6.2], clicks: [3.6, 6.2], held: [[0.6, 2.35], [7.6, 9.35]],
                mascot,
                pointer: (t, icon) => path([[0, grip], [2.7, grip], [3.4, [4 + w - 11, 6]], [4.2, [4 + w - 11, 6]], [5, icon], [6.6, icon], [7.4, grip], [11, grip]], t),
            };
        },
    };

    function sheet(w, h) {
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        return ctx;
    }

    /** The theme's colours, as they are now. */
    function colours() {
        const css = getComputedStyle(document.body), v = (name, or) => css.getPropertyValue(name).trim() || or;
        const bg = v("--vscode-editor-background", "#1e1e1e"), fg = v("--vscode-editor-foreground", "#cccccc"), accent = v("--accent", "#D1B06E");
        const mix = (a, b, k) => `color-mix(in srgb, ${a}, ${b} ${k}%)`;
        return {
            desk: mix(bg, accent, 26), bar: mix(bg, fg, 10), edge: mix(bg, fg, 42), page: bg, title: mix(bg, fg, 15), side: mix(bg, fg, 8),
            text: mix(bg, fg, 34), head: accent, other: mix(bg, fg, 24), otherTitle: mix(bg, fg, 36), otherText: mix(bg, fg, 52), otherEdge: mix(bg, fg, 58),
        };
    }

    class Scene {
        constructor(stay, seed) {
            this.script = stay ? STAY : ANYWHERE;
            this.stay = stay;
            this.canvas = document.createElement("canvas");
            this.canvas.className = "scene";
            this.canvas.setAttribute("aria-hidden", "true");
            this.director = new C.Director({ seed });
            this.director.enter(-30);
            this.visible = true;
            this.from = null;      // when the first round started
            this.last = 0;         // where in the round it was drawn last
            this.was = null;       // where the mascot was then
        }

        /** As wide as its card, in whole art pixels. */
        fit() {
            const room = this.canvas.parentNode ? this.canvas.parentNode.clientWidth : 0;
            if (!room) return false;
            const dpr = window.devicePixelRatio || 1, px = Math.max(1, Math.round(SCALE * dpr)), W = Math.ceil((room * dpr) / px);
            if (W === this.W && px === this.px) return true;
            this.W = W; this.px = px;
            this.canvas.width = W * px; this.canvas.height = H * px;
            this.canvas.style.width = `${(W * px) / dpr}px`;
            this.canvas.style.height = `${(H * px) / dpr}px`;
            this.out = this.canvas.getContext("2d");
            this.out.imageSmoothingEnabled = false;
            this.desk = sheet(W, H); this.win = sheet(W, H); this.cast = sheet(W, H);
            this.frame = new C.Frame(W, H);
            this.image = this.cast.createImageData(W, H);
            this.image32 = new Uint32Array(this.image.data.buffer);
            this.plan = this.script.layout(W);
            return true;
        }

        draw(t, body, still) {
            if (!this.fit()) return;
            const { length, moments } = this.script, plan = this.plan, W = this.W, d = this.director;
            if (this.from === null) this.from = t;
            const at = still ? this.script.still : (t - this.from) % length;
            const icon = [Math.round(W / 2) - 6, H - 5], onIcon = [icon[0], icon[1] - 2];
            const [mx, my] = plan.mascot(at);

            // what the mascot goes through
            const held = !still && plan.held.some(([a, b]) => at >= a && at < b);
            if (held && !d.drag) d.dragStart(t);
            else if (!held && d.drag) d.dragEnd(t);
            if (held && this.was && t > this.was.t) d.dragMove(t, ((mx - this.was.x) / (t - this.was.t)) * 6, ((my - this.was.y) / (t - this.was.t)) * 6);
            this.was = { x: mx, y: my, t };
            if (!still) for (const [m, go] of Object.entries(moments)) if (this.last < +m && at >= +m) go(d, t);
            this.last = at;
            const pointer = plan.pointer(at, onIcon);
            if (still) d.lookClear();
            else d.lookAt(pointer[0] - mx, pointer[1] - (my + body.eyeY), t);

            const c = colours(), desk = this.desk, win = this.win;
            desk.globalAlpha = 1;
            desk.fillStyle = c.desk; desk.fillRect(0, 0, W, H);
            if (plan.other) this.otherWindow(desk, c, plan.other[0], plan.other[1], plan.ow);

            // VS Code's window, and the mascot with it if it stays there
            const [wx, wy] = plan.pos(at).map(Math.round);
            win.clearRect(0, 0, W, H);
            this.codeWindow(win, c, wx, wy, plan.w);
            C.useMascot(body);
            this.frame.clear();
            d.render(this.frame, Math.round(mx), Math.round(my), t);
            this.image32.set(this.frame.data);
            this.cast.putImageData(this.image, 0, 0);
            if (this.stay) win.drawImage(this.cast.canvas, 0, 0);

            // down to the taskbar, and back up
            const [gone, back] = plan.hidden, k = still ? 0 : seg(at, gone, gone + SHRINK) * (1 - seg(at, back, back + SHRINK));
            this.taskbar(desk, c, W, icon, k);
            if (k < 1) {
                const s = lerp(1, 0.07, k), cx = wx + plan.w / 2, cy = wy + TALL / 2;
                desk.globalAlpha = 1 - 0.5 * k;
                desk.drawImage(win.canvas, Math.round(lerp(cx, icon[0], k) - cx * s), Math.round(lerp(cy, icon[1], k) - cy * s), Math.round(W * s), Math.round(H * s));
                desk.globalAlpha = 1;
            }
            if (!this.stay) desk.drawImage(this.cast.canvas, 0, 0);
            if (!still) this.pointer(desk, pointer, plan.clicks.some((x) => at >= x - 0.1 && at < x + 0.1));

            this.out.drawImage(desk.canvas, 0, 0, this.canvas.width, this.canvas.height);
        }

        box(g, x, y, w, h, edge, title, page) {
            g.fillStyle = edge; g.fillRect(x + 1, y, w - 2, h); g.fillRect(x, y + 1, w, h - 2);
            g.fillStyle = title; g.fillRect(x + 1, y + 1, w - 2, TITLE - 1);
            g.fillStyle = page; g.fillRect(x + 1, y + TITLE, w - 2, h - TITLE - 1);
            g.fillStyle = edge;   // minimize, and close
            g.fillRect(x + w - 12, y + 3, 3, 1); g.fillRect(x + w - 6, y + 2, 3, 3);
        }
        lines(g, color, x, y, room, widths) {
            g.fillStyle = color;
            widths.forEach((k, i) => { if (k) g.fillRect(x, y + i * 4, Math.round(room * k), 1); });
        }
        codeWindow(g, c, x, y, w) {
            this.box(g, x, y, w, TALL, c.edge, c.title, c.page);
            g.fillStyle = c.side; g.fillRect(x + 1, y + TITLE, 6, TALL - TITLE - 1);
            g.fillStyle = c.edge;
            for (let i = 0; i < 3; i++) g.fillRect(x + 3, y + TITLE + 3 + i * 5, 2, 2);
            g.fillStyle = c.head; g.fillRect(x + 11, y + TITLE + 4, Math.round((w - 16) * 0.45), 2);
            this.lines(g, c.text, x + 11, y + TITLE + 10, w - 16, [0.95, 0.82, 0.9, 0.4, 0, 0.88, 0.7, 0.8]);
        }
        otherWindow(g, c, x, y, w) {
            this.box(g, x, y, w, TALL - 2, c.otherEdge, c.otherTitle, c.other);
            g.fillStyle = PAL.skyDk; g.fillRect(x + 5, y + TITLE + 4, w - 10, 14);
            g.fillStyle = PAL.sap; g.fillRect(x + 5, y + TITLE + 14, w - 10, 4); g.fillRect(x + w - 24, y + TITLE + 11, 13, 3);
            g.fillStyle = PAL.yellow; g.fillRect(x + w - 13, y + TITLE + 6, 3, 3);
            this.lines(g, c.otherText, x + 5, y + TITLE + 22, w - 10, [0.9, 1, 0.75, 0.95, 0.5]);
        }
        taskbar(g, c, W, icon, k) {
            g.fillStyle = c.edge; g.fillRect(0, H - BAR - 1, W, 1);
            g.fillStyle = c.bar; g.fillRect(0, H - BAR, W, BAR);
            g.fillStyle = c.head; g.fillRect(icon[0] - 2, icon[1] - 1, 4, 4);
            g.fillStyle = PAL.skyDk; g.fillRect(icon[0] + 7, icon[1] - 1, 4, 4);
            g.fillStyle = c.text; g.fillRect(icon[0] + 16, icon[1] - 1, 4, 4);
            g.fillStyle = k > 0.5 ? c.text : c.head; g.fillRect(icon[0] - 2, H - 1, 4, 1);   // (running)
        }
        pointer(g, [x, y], pressed) {
            x = Math.round(x); y = Math.round(y) + (pressed ? 1 : 0);
            POINTER.forEach((row, j) => {
                for (let i = 0; i < row.length; i++) {
                    if (row[i] === " ") continue;
                    g.fillStyle = row[i] === "#" ? PAL.ink : "#ffffff";
                    g.fillRect(x + i, y + j, 1, 1);
                }
            });
        }
    }

    return { Scene };
})(window.Clawd);
