// The pictures the writer pastes into the chat. The page (overlay/renderer/pictures.js) makes each a
// PNG or a JPEG of a size any model takes, and a small one for the chat. vscode-free, for the tests.

import { PastedPicture, Picture } from "./protocol";

const TYPES = ["image/png", "image/jpeg"];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** In characters of base64: far more than the page makes. */
const MAX_DATA = 7_000_000;
const MAX_THUMB = 1_000_000;
const MAX_PICTURES = 20;

/** The pictures of a chat message, if that's what they are. */
export function validPictures(v: unknown): PastedPicture[] {
    if (!Array.isArray(v)) { return []; }
    const out: PastedPicture[] = [];
    for (const p of v.slice(0, MAX_PICTURES)) {
        if (!p || typeof p !== "object" || !TYPES.includes(p.mimeType)) { continue; }
        if (typeof p.data !== "string" || p.data.length > MAX_DATA || !BASE64.test(p.data)) { continue; }
        const [head, data] = typeof p.thumb === "string" && p.thumb.length <= MAX_THUMB ? p.thumb.split(",") : [];
        const thumb = TYPES.some((t) => head === `data:${t};base64`) && BASE64.test(data ?? "") ? p.thumb : "";
        out.push({ mimeType: p.mimeType, data: p.data, thumb });
    }
    return out;
}

export const dataUrl = (p: Picture): string => `data:${p.mimeType};base64,${p.data}`;

/** What stands in a conversation for a picture the model wouldn't take. */
export const PICTURE_REFUSED = "[There was a picture here, but the model you run on couldn't take it: you haven't seen it. If the writer asks about it, say so; they can pick another model with Euterpe: Choose Model, and paste it again.]";

/** An API's error that's about a picture in the request (a model that only reads text, most often). */
export function aboutPictures(message: string): boolean {
    return /\bimages?\b|image_url|input_image|\bvision\b|multi-?modal|\bmodalit/i.test(message);
}
