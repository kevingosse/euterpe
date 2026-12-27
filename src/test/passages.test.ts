import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import * as vm from "node:vm";
import { findPassage, linkPassages, Passage, shifted, whereNow } from "../passages";

const DOC = [
    "# Why my *benchmarks* lied",
    "",
    "The profiler said **it wasn't** slower — and the “finalizer” ran late.",
    "See [the docs](https://example.com/a_(b)) for how the art of",
    "warm-up starts (JIT, then tiering).",
    "",
    "The end. The end.",
].join("\r\n");

/** Links the words the document has, numbered; `asked`: every quote tried. */
function linker(doc = DOC) {
    const asked: string[] = [];
    let n = 0;
    return { asked, place: (words: string) => { asked.push(words); return findPassage(doc, words, 0) ? ++n : null; } };
}
const found = (words: string, near = 0, doc = DOC) => { const s = findPassage(doc, words, near); return s && doc.slice(s.start, s.end); };

test("a link to a passage is ready for the chat; one to words that aren't there leaves its label", () => {
    assert.equal(linkPassages("After [the profiler](text:The profiler said), I'd stop.", linker().place), "After [the profiler](passage:1), I'd stop.");
    assert.equal(linkPassages("See [here](text:no such words) and [there](text:The end).", linker().place), "See here and [there](passage:1).");
    assert.equal(linkPassages("Nothing to link, [a page](https://example.com).", linker().place), "Nothing to link, [a page](https://example.com).");
    assert.equal(linkPassages("[a](TEXT: The end ) [b](<text:The end>) [The profiler](text:)", linker().place), "[a](passage:1) [b](passage:2) [The profiler](passage:3)");
    assert.equal(linkPassages("[cut off](text:The end", linker().place), "[cut off](text:The end");
});

test("the quote may hold brackets, balanced or not, and the label a code span or brackets", () => {
    assert.equal(linkPassages("([warm-up](text:warm-up starts (JIT, then tiering).)) Yes.", linker().place), "([warm-up](passage:1)) Yes.");
    const lone = linker("a) one b) two (three, four) five");
    assert.equal(linkPassages("[it](text:b) two) (really)", lone.place), "[it](passage:1) (really)");
    assert.equal(linkPassages("(In [it](text:two (three), I mean.)", lone.place), "(In [it](passage:2), I mean.)");
    assert.equal(linkPassages("[it](text:two (three) is (really) good", lone.place), "[it](passage:3) is (really) good");
    assert.equal(linkPassages("[it](text:one)… (well)", lone.place), "[it](passage:4)… (well)");
    const lost: string[] = [];
    assert.equal(linkPassages("[it](text:six (seven) eight), [that](text:five).", lone.place, (w) => lost.push(w)), "it, [that](passage:5).");
    assert.deepEqual(lost, ["six (seven) eight"]);
    assert.equal(linkPassages("[`x[0]` [sic]](text:The end)", linker().place), "[`x[0]` [sic]](passage:1)");
    assert.equal(linkPassages("[the docs](text:See [the docs](https://example.com/a_(b)) for how)", linker().place), "[the docs](passage:1)");
});

test("a fenced block is text to copy: nothing in it is a link", () => {
    const say = "Try:\n```\n[x](text:The end)\n```\n[y](text:The end)";
    assert.equal(linkPassages(say, linker().place), "Try:\n```\n[x](text:The end)\n```\n[y](passage:1)");
    const open = "```\n[x](text:The end)";
    assert.equal(linkPassages(open, linker().place), open);
});

test("a passage is found as quoted, or as it reads", () => {
    assert.equal(found("The profiler said **it wasn't**"), "The profiler said **it wasn't**");
    assert.equal(found("the profiler said it wasn’t slower - and the \"finalizer\""), "The profiler said **it wasn't** slower — and the “finalizer”");
    assert.equal(found("Why my benchmarks lied"), "Why my *benchmarks* lied");
    assert.equal(found("See the docs for how the art of warm-up"), "See [the docs](https://example.com/a_(b)) for how the art of\r\nwarm-up");
    assert.equal(found("“The profiler said”"), "The profiler said");
    assert.equal(found("The profiler said…"), "The profiler said");
    assert.equal(found("The profiler said ... ran late"), "The profiler said");
    assert.equal(found("The%20profiler%20said"), "The profiler said");
    assert.equal(found("The ⟨cursor⟩profiler"), "The profiler");
    assert.equal(found("the compiler"), null);
    assert.equal(found("*"), "*");
    assert.equal(found("—…—"), null);
    assert.equal(found("anything", 0, ""), null);
});

test("words that are there twice: whole ones first, then the nearest to the writer", () => {
    assert.equal(findPassage(DOC, "art", 0)?.start, DOC.indexOf("art of"));
    assert.equal(findPassage("start", "art", 0)?.start, 2, "part of a word is better than nothing");
    assert.equal(findPassage(DOC, "The end", 0)?.start, DOC.indexOf("The end"));
    assert.equal(findPassage(DOC, "The end", DOC.length)?.start, DOC.lastIndexOf("The end"));
});

test("a passage is followed as the writer writes on", () => {
    let text = "One two three. Four five.";
    const p: Passage = { ...findPassage(text, "two three", 0)!, words: "two three", lost: false };
    const edit = (at: number, removed: number, add: string) => {
        text = text.slice(0, at) + add + text.slice(at + removed);
        Object.assign(p, shifted(p, at, removed, add.length));
    };
    const now = () => { const s = whereNow(text, p); return [text.slice(s.start, s.end), s.start]; };
    edit(0, 0, "Well. ");
    assert.deepEqual(now(), ["two three", 10]);
    edit(text.length, 0, " Six.");
    assert.deepEqual(now(), ["two three", 10]);
    edit(14, 5, "3");   // reworded in place
    assert.deepEqual(now(), ["two 3", 10]);
    edit(6, 5, "A t");   // its beginning, with what comes before it ("One t")
    assert.deepEqual(now(), ["wo 3", 9]);
    edit(11, 3, "");     // its end, with what follows
    assert.deepEqual(now(), ["wo", 9]);
    edit(6, 8, "");      // all of it, with what's around: where it was
    assert.deepEqual(now(), ["", 6]);
    edit(text.length, 0, " And two three.");   // its words are somewhere again (undone, moved)
    assert.deepEqual(now(), ["two three", text.length - 10]);
});

test("a document closed since: the passage is looked for again, unless it's right where it was", () => {
    const p: Passage = { start: 4, end: 7, words: "two", lost: true };
    assert.deepEqual(whereNow("One two two", p), { start: 4, end: 7 });
    assert.deepEqual(whereNow("Zero. One two.", p), { start: 10, end: 13 });
    assert.deepEqual(whereNow("Zero", p), { start: 4, end: 4 });
    assert.deepEqual(whereNow("", p), { start: 0, end: 0 });
});

test("the chat draws the links, to the web and to the writer's text", () => {
    const window: { Markdown?: { render(text: string): string } } = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "overlay", "renderer", "markdown.js"), "utf8"), { window });
    const render = (s: string) => window.Markdown!.render(s);
    assert.equal(render("After [the *end*](passage:12), stop."), '<p>After <a data-passage="12">the <em>end</em></a>, stop.</p>');
    assert.equal(render("- [`x[0]` [sic]](passage:3)"), '<ul><li><a data-passage="3"><code>x[0]</code> [sic]</a></li></ul>');
    assert.equal(render("[`GC`](https://example.com) & **[b](passage:1)**"), '<p><a data-href="https://example.com"><code>GC</code></a> &amp; <strong><a data-passage="1">b</a></strong></p>');
    assert.equal(render("[<b>](passage:x) [<b>](passage:1)"), '<p>[&lt;b&gt;](passage:x) <a data-passage="1">&lt;b&gt;</a></p>');
});
