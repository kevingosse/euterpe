// pictures.js: a picture the writer pastes into the chat, made ready for Euterpe: at most 2000
// pixels a side (what every model takes), a PNG, or a JPEG when that's too heavy (the whole
// conversation goes to some models again at each turn), and a small one for the chat to show.
(function () {
    "use strict";
    const EDGE = 2000, HEAVY = 1_300_000;             // (characters of base64: about 1 MB)
    const THUMB_EDGE = 440, THUMB_HEAVY = 80_000;

    /** { mimeType, data (base64), thumb (a data URL) }; throws if the file isn't a picture the page can read. */
    async function read(file) {
        const bitmap = await createImageBitmap(file);
        const draw = (edge, type) => {
            const k = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
            const c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(bitmap.width * k));
            c.height = Math.max(1, Math.round(bitmap.height * k));
            const g = c.getContext("2d");
            if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }   // (a JPEG has no transparency)
            g.imageSmoothingQuality = "high";
            g.drawImage(bitmap, 0, 0, c.width, c.height);
            return c.toDataURL(type, 0.85);
        };
        const light = (edge, heavy) => {
            const png = draw(edge, "image/png");
            return png.length <= heavy ? png : draw(edge, "image/jpeg");
        };
        try {
            const url = light(EDGE, HEAVY), comma = url.indexOf(",");
            return { mimeType: url.slice(5, url.indexOf(";")), data: url.slice(comma + 1), thumb: light(THUMB_EDGE, THUMB_HEAVY) };
        } finally {
            bitmap.close();
        }
    }

    /** The pictures on a clipboard; none when it has words too (Word and Excel copy a picture of them along). */
    function onClipboard(data) {
        if (!data || data.getData("text/plain")) return [];
        return [...data.files].filter((f) => f.type.startsWith("image/"));
    }

    window.Pictures = { read, onClipboard };
})();
