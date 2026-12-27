import * as assert from "node:assert/strict";
import { test } from "node:test";
import { aboutPictures, validPictures } from "../pictures";

test("only pictures the page could have made get through", () => {
    const thumb = "data:image/jpeg;base64,AAAA";
    assert.deepEqual(validPictures([{ mimeType: "image/png", data: "AAAA", thumb, more: 1 }]), [{ mimeType: "image/png", data: "AAAA", thumb }]);
    assert.deepEqual(validPictures([{ mimeType: "image/png", data: "AAAA", thumb: "https://example.com/x.png" }]), [{ mimeType: "image/png", data: "AAAA", thumb: "" }]);
    assert.deepEqual(validPictures([{ mimeType: "image/svg+xml", data: "AAAA", thumb }, { mimeType: "image/png", data: "<svg>" }, { mimeType: "image/png" }, null, "x"]), []);
    assert.deepEqual(validPictures(undefined), []);
});

test("an API's words for a model that takes no pictures", () => {
    for (const m of [
        "404 No endpoints found that support image input",
        "Invalid content type. image_url is only supported by certain models.",
        "This model does not support image inputs",
        "vision is not enabled for this organization",
        "unknown variant `image_url`, expected `text`",
        "multimodal input is not available",
    ]) { assert.ok(aboutPictures(m), m); }
    for (const m of ["Rate limit reached", "The model gpt-x does not exist", "revision not found"]) { assert.ok(!aboutPictures(m), m); }
});
