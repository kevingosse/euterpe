import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";
import { test } from "node:test";

// The avatar's engine is browser script (overlay/renderer/clawd); everything up to the director
// is plain JavaScript, so it runs here as the overlay loads it.
const ENGINE = ["core.js", "glyphs.js", "rig.js", "body.js", "pack.js", "emotes.js", "acting.js", "director.js"];
const dir = path.join(__dirname, "..", "..", "overlay", "renderer", "clawd");
const bundled = path.join(__dirname, "..", "..", "mascots");

function engine(): any {
    const window: any = {};
    const context = vm.createContext({ window });
    for (const file of ENGINE) vm.runInContext(fs.readFileSync(path.join(dir, file), "utf8"), context, { filename: file });
    return window.Clawd;
}

const C = engine();
const R: number = C.RELAX;
// a director that has been on stage for a while, feeling `name` since t = 0
function feeling(name: string, opts?: object) {
    const d = new C.Director({ seed: 1 });
    d.enter(-30);
    d.setExpression(name, 0, opts);
    return d;
}

test("a mood relaxes into neutral when nothing renews it", () => {
    const d = feeling("smug");
    assert.equal(d.expressionAt(R - 1), "smug");
    assert.equal(d.expressionAt(R + 1), "neutral");
    assert.equal(d.expressionAt(600), "neutral");
});

test("big feelings pass through their settle first", () => {
    const d = feeling("laugh");
    assert.equal(d.expressionAt(1), "laugh");
    assert.equal(d.expressionAt(10), "happy");
    assert.equal(d.expressionAt(10 + R), "neutral");
});

test("a doze and a calm face stay", () => {
    assert.equal(feeling("sleepy").expressionAt(600), "sleepy");
    assert.equal(feeling("neutral").expressionAt(600), "neutral");
});

test("a mood repeated in silence doesn't come back once it has passed", () => {
    const d = feeling("love");
    d.setExpression("happy", 20, { fresh: false });   // where love settles anyway
    assert.equal(d.expressionAt(20 + R), "neutral");
    d.setExpression("happy", 20 + R + 5, { fresh: false });
    d.setExpression("love", 20 + R + 10, { fresh: false });
    assert.equal(d.expressionAt(20 + R + 11), "neutral");
    // a change is a change, silent or not
    d.setExpression("curious", 20 + R + 12, { fresh: false });
    assert.equal(d.expressionAt(20 + R + 13), "curious");
});

test("with words or a gesture, the same mood lasts longer, or comes back", () => {
    const d = feeling("happy");
    d.setExpression("happy", R - 5, { fresh: true });
    assert.equal(d.expressionAt(R + 5), "happy");
    assert.equal(d.expressionAt(2 * R), "neutral");
    d.setExpression("happy", 3 * R, { fresh: true });
    assert.equal(d.expressionAt(3 * R + 1), "happy");
});

test("thinking lasts as long as the turn, then goes the answer's way", () => {
    const d = feeling("happy");
    d.setThinking(true, 5);
    assert.equal(d.expressionAt(300), "thinking");
    d.setExpression("thinking", 300, { fresh: false });   // the answer, in the same mood
    assert.equal(d.expressionAt(300 + R - 1), "thinking");
    assert.equal(d.expressionAt(300 + R + 1), "neutral");
});

// ---------- mascot packs ----------

const readPack = (file: string) => JSON.parse(fs.readFileSync(path.join(bundled, file), "utf8"));

test("every bundled pack compiles", () => {
    for (const file of fs.readdirSync(bundled).filter((f) => f.endsWith(".json"))) {
        assert.doesNotThrow(() => C.compileMascot(readPack(file), file), file);
    }
});

test("brows that don't hold up are reported, each with where it is", () => {
    const pack = { name: "Owl", colors: { B: "#aabbcc" }, views: { front: { rows: ["BBBB"], eyes: [[2, 0]] } } };
    assert.doesNotThrow(() => C.compileMascot({ ...pack, brows: true }));
    assert.throws(() => C.compileMascot({ ...pack, brows: { above: 40, width: 2.5, color: "black" } }), (err: any) => {
        assert.equal(err.problems.length, 3);
        assert.match(err.problems.join("\n"), /brows\."above"[\s\S]*brows\."width"[\s\S]*brows\."color"/);
        return true;
    });
    assert.throws(() => C.compileMascot({ ...pack, brows: [1, 2] }), /"brows" should be true, or an object/);
});

test("brows move with the mood, and talk for a body without a mouth", () => {
    const clippy = C.compileMascot(readPack("clippy.json"), "clippy");
    const ink = C.pack(clippy.brows.color);
    // the highest row of brow on each side of the face
    const tops = (pose: object) => {
        const f = new C.Frame(80, 64);
        C.useMascot(clippy);
        clippy.draw(f, 40, 57, pose, 0);
        C.useMascot(null);
        const top = [Infinity, Infinity];
        f.data.forEach((v: number, i: number) => { if (v === ink) { const side = i % 80 < 40 ? 0 : 1; top[side] = Math.min(top[side], Math.floor(i / 80)); } });
        return top;
    };
    const rest = tops(C.feel("neutral", 0));
    assert.ok(rest.every(Number.isFinite), "brows are drawn");
    assert.equal(rest[0], rest[1]);
    assert.ok(tops(C.feel("surprised", 0))[0] < rest[0], "raised in surprise");
    const curious = tops(C.feel("curious", 0));
    assert.ok(curious[1] < curious[0], "one raised in curiosity");
    assert.deepEqual(tops({ ...C.feel("neutral", 0), speaking: true }), rest.map((y) => y - 1));
    // a gesture that closes the eyes (a facepalm) takes the brows with it, whatever the mood
    assert.notDeepEqual(tops({ ...C.feel("surprised", 0), eyes: "closed" }), tops(C.feel("surprised", 0)));
});

test("a body of odd width is drawn pixel for pixel", () => {
    for (const row of ["BBB", "BBBBBBBBBBBBBBBBBBBBB"]) {
        // eyes at the top, and the bottom row counted: it stands on the ground point's row
        const m = C.compileMascot({ name: "Odd", colors: { B: "#aabbcc" }, views: { front: { rows: Array(9).fill(row), eyes: [[1.5, 1]] } } });
        const f = new C.Frame(80, 64);
        m.draw(f, 40, 57, { noShadow: true }, 0);
        const bottom = Array.from(f.data.subarray(56 * 80, 57 * 80));
        assert.equal(bottom.filter((v) => v === C.pack("#aabbcc")).length, row.length, `${row.length} wide`);
    }
});

test("eye shapes that don't hold up are reported, each with where it is", () => {
    const pack = { name: "Owl", colors: { B: "#aabbcc", 1: "#123456" }, views: { front: { rows: ["BBBB"], eyes: [[2, 0]] } } };
    assert.doesNotThrow(() => C.compileMascot({ ...pack, eyeShapes: { normal: ["i1", "c."], blink: ["iii"], shades: ["iii"] } }));
    assert.throws(() => C.compileMascot({ ...pack, eyeShapes: { pupil: ["i"], wide: "iii", sad: ["iB"], heart: ["i2"], dot: ["i".repeat(12)] } }), (err: any) => {
        assert.equal(err.problems.length, 5);
        assert.match(err.problems.join("\n"), /eyeShapes\."pupil"[\s\S]*eyeShapes\."wide"[\s\S]*eyeShapes\."sad" has "B"[\s\S]*eyeShapes\."heart" has "2"[\s\S]*eyeShapes\."dot" is 12 × 1/);
        return true;
    });
    assert.throws(() => C.compileMascot({ ...pack, eyeShapes: ["i"] }), /"eyeShapes" should be an object/);
});

test("a pack's own eyes take the engine's place, and its brows go over them", () => {
    const own = "#123456", green = "#00ff00";
    const owl = (extra: object) => C.compileMascot({
        name: "Owl", colors: { B: "#aabbcc", 1: own }, views: { front: { rows: Array(9).fill("BBBBBBBBB"), eyes: [[4.5, 4.5]] } }, ...extra,
    });
    const drawn = (m: any, pose: object, hex: string) => {
        const f = new C.Frame(80, 64);
        m.draw(f, 40, 57, { noShadow: true, ...pose }, 0);
        const at: number[] = [];
        f.data.forEach((v: number, i: number) => { if (v === C.pack(hex)) at.push(i % 80); });
        return at;
    };
    const m = owl({ eyeShapes: { normal: ["1"], blink: ["111"], squint: ["1111"], shades: ["11111"] } });
    const rest = drawn(m, {}, own);
    assert.equal(rest.length, 1, "the resting eye is the pack's");
    assert.deepEqual(drawn(m, { lookX: 1 }, own), [rest[0] + 2], "and it looks around");
    assert.equal(drawn(m, { blink: true }, own).length, 3, "the blink too");
    assert.equal(drawn(m, { squint: 1 }, own).length, 4, "the squint");
    assert.equal(drawn(m, { eyes: "shades" }, own).length, 5, "and the lens");
    assert.equal(drawn(m, { eyes: "heart" }, own).length, 0, "the eyes it leaves out are the engine's");
    // brows set low on the engine's own eye cover it: lids
    assert.equal(drawn(owl({ brows: { above: 3, width: 3, color: green } }), {}, green).length, 6);
});

test("lids that don't hold up are reported, each with where it is", () => {
    const pack = { name: "Owl", colors: { B: "#aabbcc", 1: "#123456" }, views: { front: { rows: ["BBBB"], eyes: [[2, 0]] } } };
    assert.doesNotThrow(() => C.compileMascot({ ...pack, lids: { rest: ["Bi", "1."], shut: ["LM"] } }));
    assert.throws(() => C.compileMascot({ ...pack, lids: { half: ["B"], low: "BBB", angry: ["Bz"], up: ["B2"], shut: ["B".repeat(12)] } }), (err: any) => {
        assert.equal(err.problems.length, 5);
        assert.match(err.problems.join("\n"), /lids\."half"[\s\S]*lids\."low"[\s\S]*lids\."angry" has "z"[\s\S]*lids\."up" has "2"[\s\S]*lids\."shut" is 12 × 1/);
        return true;
    });
    assert.throws(() => C.compileMascot({ ...pack, lids: ["B"] }), /"lids" should be an object/);
});

test("a pack's lids go over an open eye in the mood's shape, and under a closed one", () => {
    const skin = "#aabbcc", white = "#ffffff", edge = "#123456", pupil = "#654321";
    // a white 3 wide and 5 tall in the body's rows, a pupil for an eye, and lids with an edge of their own to count
    const owl = C.compileMascot({
        name: "Owl", colors: { B: skin, 1: white, 2: edge, 3: pupil },
        eyeShapes: { normal: ["3"], wide: ["3"], closed: ["3"], blink: ["333"] },
        lids: {
            rest: [".BBB.", "22222", ".....", ".....", "....."],
            low: ["BBB", "BBB", "222", "...", "..."],
            shut: ["BBB", "BBB", "BBB", "BBB", "BBB"],
        },
        views: { front: { rows: [...Array(2).fill("BBBBBBBBB"), ...Array(5).fill("BBB111BBB"), ...Array(2).fill("BBBBBBBBB")], eyes: [[4.5, 4]] } },
    });
    const count = (pose: object, hex: string) => {
        const f = new C.Frame(80, 64);
        owl.draw(f, 40, 57, { noShadow: true, ...pose }, 0);
        return f.data.filter((v: number) => v === C.pack(hex)).length;
    };
    assert.equal(count({}, white), 8, "at rest, the lid covers the top of the white");
    assert.equal(count({}, edge), 3, "and stays inside the eye's shape, the shut lid's");
    assert.equal(count({ eyes: "narrow" }, white), 6, "lower with narrowed eyes");
    assert.equal(count({ eyes: "wide" }, white), 14, "and none where the pack draws none");
    assert.equal(count({ speaking: true }, white), 11, "without a mouth, it talks: up a row");
    assert.equal(count({ tint: "rosy" }, skin), 0, "its skin takes the mood's tint");
    // closed, the eye is drawn over the lid
    for (const pose of [{ eyes: "closed" }, { blink: true }, { squint: 1 }, { eyes: "shades" }]) assert.equal(count(pose, white), 0, JSON.stringify(pose));
    assert.equal(count({ eyes: "closed" }, pupil), 1);
    assert.equal(count({ blink: true }, pupil), 3);
    // it squashes and leans with the white it covers
    for (const pose of [{ sq: 0.25 }, { sq: -0.2 }, { lean: 0.12 }, { lean: -0.12, sq: 0.1 }, { flip: true, lean: 0.1 }]) {
        assert.equal(count({ eyes: "closed", ...pose }, white), 0, JSON.stringify(pose));
    }
});

// ---------- carried out of the panel ----------

test("picked up again before she was put down, she's put down once", () => {
    const d = new C.Director({ seed: 1 });
    d.enter(-30);
    d.dragStart(0);
    d.squeeze({ x: -1, y: 0, edge: 20 }, 0.5);
    d.dragStart(2);
    assert.ok(!d.pose(2.5).wall, "no longer against the edge");
    d.dragEnd(3);
    assert.equal(d.dragAt(3.1), null);
});

test("carried past the panel's edge, she hits it and strains against it, none of her past it", () => {
    for (const [name, mascot] of [["Clawd", null], ["Piper", C.compileMascot(readPack("piper.json"), "piper")]] as const) {
        C.useMascot(mascot);
        const m = C.mascot;
        // where the panel keeps her: a few pixels in from each edge
        for (const [x, y, edge] of [[-1, 0, m.halfWidth + 5], [1, 0, m.halfWidth + 5], [0, 1, 5], [0, -1, 6 - m.top]]) {
            const d = new C.Director({ seed: 1 });
            d.enter(-30);
            d.dragStart(0);
            d.squeeze({ x, y, edge }, 0.5);
            const wall = x ? 40 + x * edge : 57 + y * edge, side = x < 0 ? "left" : x > 0 ? "right" : y > 0 ? "bottom" : "top";
            // how far the body is from the edge (negative: past it), from a box
            const off = (b: any) => (x < 0 ? b.x - wall : x > 0 ? wall - (b.x + b.w) : y > 0 ? wall - (b.y + b.h) : b.y - wall);
            let frames = 0, touching = 0;
            for (let t = 0.5; t < 3.5; t += 1 / 12) {
                const f = new C.Frame(80, 64);
                const info = d.render(f, 40, 57, t);
                const where = `${name}, ${side} edge, at ${t.toFixed(2)} s`;
                assert.ok(off(info.box) >= 0, `${where}: the body is past the edge`);
                assert.ok(off(f.bbox()) >= 0, `${where}: the sweat is past the edge`);
                if (t < 0.7) continue;
                frames++;
                if (off(info.box) === 0) touching++;
            }
            assert.ok(touching >= frames * 0.6, `${name}, ${side} edge: against it ${touching} times of ${frames}`);
        }
        C.useMascot(null);
    }
});
