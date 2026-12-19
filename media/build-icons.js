// Builds media/euterpe-icons.ttf, the icon font behind Euterpe's panel in VS Code's side bar (package.json,
// contributes.icons): the mark drawn as 16×16 pixels, among the codicons.   npm run icons
// TrueType, not WOFF: VS Code serves an extension's fonts from outside its extensions folder (an
// extension installed from a folder, or under development) only if they're .ttf or .otf.
const fs = require("fs");
const path = require("path");
const svg2ttf = require("svg2ttf");

// The paragraph mark, alive: its bowl is a head, looking back at your page.
const MARK = {
    name: "euterpe-logo",
    code: 0xe001,
    rows: [
        "................",
        "....##########..",
        "..#######.#.##..",
        ".########.#.##..",
        ".##.#.###.#.##..",
        ".##.#.###.#.##..",
        ".########.#.##..",
        "..#######.#.##..",
        "....#####.#.##..",
        ".........##.##..",
        ".........##.##..",
        ".........##.##..",
        ".........##.##..",
        "........###.###.",
        "................",
        "................",
    ],
};

// A 1 em square sitting slightly below the baseline, as the codicons do.
const EM = 1024, PX = EM / 16, DESCENT = 128;

function outline(rows) {
    let d = "";
    rows.forEach((row, y) => [...row].forEach((c, x) => {
        if (c !== "#") return;
        d += `M${x * PX} ${EM - DESCENT - (y + 1) * PX}h${PX}v${PX}h${-PX}z`;   // fonts are y-up
    }));
    return d;
}

const svg = `<?xml version="1.0" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="euterpe-icons" horiz-adv-x="${EM}">
<font-face font-family="euterpe-icons" units-per-em="${EM}" ascent="${EM - DESCENT}" descent="${-DESCENT}"/>
<missing-glyph horiz-adv-x="${EM}"/>
<glyph glyph-name="${MARK.name}" unicode="&#x${MARK.code.toString(16)};" horiz-adv-x="${EM}" d="${outline(MARK.rows)}"/>
</font></defs></svg>`;

const ttf = svg2ttf(svg, { ts: 0, version: "1.0", description: "Euterpe's mark" });
const out = path.join(__dirname, "euterpe-icons.ttf");
fs.writeFileSync(out, Buffer.from(ttf.buffer));
console.log(`wrote ${out}: ${MARK.name} \\${MARK.code.toString(16).toUpperCase()}`);

// ---------- the extension's icon (media/icon.png, for the Marketplace): the same mark, 32 × 32 pixels at 4× ----------
// On a tile of aged papyrus, fibres in the sheet and browned at its edges. The settings window wears it in the colour of
// the mind's provider: media/icon-claude.png in Claude's clay, media/icon-openai.png in Codex's periwinkle,
// media/icon-copilot.png in GitHub's purple, media/icon-antigravity.png in Antigravity's blue (its logo's),
// media/icon-grok.png in graphite (xAI's black and white).

// t the tile, T its shade (bottom right); u, v, w the paper's fibres and browned edges (darker, lighter, a little
// darker); c the mark, i its eyes, b its blush.
const TILE = [
    ".....uuuuuuuuuuuuuuuuuuuuuu.....",
    "..uuuuuuutuuuuuuttttuuuututuut..",
    ".uwttttwuuwwwvvwwwwtwttwtwtuutt.",
    ".ttttttttwttttttwwttttvuuttuutt.",
    ".uwuutttttttttttttttttttutwtuTT.",
    "uutwtttttttttttttttttttttuwuuTTT",
    "uttttttttcccccccccccccccwwuuuTTT",
    "uutttttcccccccccccccccccwttuuTTT",
    "utttttcccccccccctccttccctwwuuTTT",
    "uuwwtccccccccccctccttccctvtuuTTT",
    "uutttccciccicccctccttcccvtwuuTTT",
    "uttwtccciccicccctccttccctttuuTTT",
    "uttttccciccicccctccttccctttuuTTT",
    "uttttcccccccccccuccttccctttuuTTT",
    "uutttcbbcccccbbctccutccctttuuTTT",
    "uttwttcccccccccctcctucccttwuuTTT",
    "uuwttttccccccccctccttcccttttuTTT",
    "uttutttttccccccctccttccctttuuTTT",
    "uuuwtttttuuuuuttcccttcccttwtuTTT",
    "uuttttututuuuuttcccttcccttttuTTT",
    "utttvututtttttttcccttcccttwuuTTT",
    "uuttuuuuutttttttcccttcccttwtuTTT",
    "uttuttvtttttttttcccttcccutwuuTTT",
    "uutttwwvttttttttcccttccctttuuTTT",
    "uutttwtttttttttvcccttccctttuuTTT",
    "ututttttttttttcccccttccccctuuTTT",
    "uuwwtwtwwwttwwcccccwwcccccwuuTTT",
    ".uutuuttuuwuuuttuuuutuuuuuttuTT.",
    ".uuuuuuuuuuuuuuuuuuuuuuuuuuuuTT.",
    ".TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT.",
    "..TTTTTTTTTTTTTTTTTTTTTTTTTTTT..",
    ".....TTTTTTTTTTTTTTTTTTTTTT.....",
];

const INK = [0x2b, 0x22, 0x33], CREAM = [0xff, 0xf5, 0xe2], BLUSH = [0xf4, 0x9a, 0xab], WHITE = [0xff, 0xff, 0xff];
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

/** A tile and its shade; the paper's texture drawn from them, at `texture` strength. */
function palette(tile, shade, texture = 1) {
    return {
        ".": null, t: tile, T: shade, c: CREAM, i: INK, b: BLUSH,
        u: mix(tile, shade, 0.42 * texture), v: mix(tile, WHITE, 0.13 * texture), w: mix(tile, shade, 0.14 * texture),
    };
}

const ICONS = {
    "icon.png": palette([0xd1, 0xb0, 0x6e], [0xa5, 0x86, 0x4a]),
    "icon-claude.png": palette([0xd9, 0x77, 0x57], [0xa8, 0x4d, 0x33]),
    "icon-openai.png": palette([0x7c, 0x7e, 0xe3], [0x45, 0x48, 0xd7]),
    "icon-copilot.png": palette([0x82, 0x50, 0xdf], [0x66, 0x39, 0xba]),
    "icon-antigravity.png": palette([0x31, 0x86, 0xff], [0x15, 0x57, 0xb0], 0.6),   // the brightest: at full strength its fibres speckle
    "icon-grok.png": palette([0x4b, 0x52, 0x5c], [0x2a, 0x2e, 0x35]),
};

function png(rows, scale, palette) {
    const zlib = require("zlib");
    const w = rows[0].length * scale, h = rows.length * scale;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (w * 4 + 1)] = 0;   // no filter
        for (let x = 0; x < w; x++) {
            const c = palette[rows[Math.floor(y / scale)][Math.floor(x / scale)]];
            const o = y * (w * 4 + 1) + 1 + x * 4;
            if (c) { raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255; }
        }
    }
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => {
        const t = Buffer.from(type, "ascii"), len = Buffer.alloc(4), sum = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        sum.writeUInt32BE(crc(Buffer.concat([t, data])));
        return Buffer.concat([len, t, data, sum]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;   // 8-bit RGBA
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

for (const [name, colours] of Object.entries(ICONS)) {
    const icon = path.join(__dirname, name);
    fs.writeFileSync(icon, png(TILE, 4, colours));
    console.log(`wrote ${icon}`);
}
