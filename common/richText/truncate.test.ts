import { describe, expect, it } from "vitest";
import { chunkHtml, truncateHtml } from "./truncate";
import { plainLength } from "./toPlain";

const paragraphs = "<p>First paragraph here.</p><p>Second paragraph here.</p><p>Third paragraph here.</p>";

describe("truncateHtml", () => {
    it("returns html already within the limit untouched", () => {
        expect(truncateHtml(paragraphs, 1000)).toBe(paragraphs);
    });

    it("cuts on a block boundary", () => {
        expect(truncateHtml(paragraphs, 45)).toBe("<p>First paragraph here.</p><p>Second paragraph here.</p>");
    });

    it("closes a mark the cut interrupted", () => {
        const result = truncateHtml("<p><b>bold words that run on and on and on</b></p>", 15);

        expect(result.match(/<b>/g)?.length).toBe(result.match(/<\/b>/g)?.length);
    });
});

describe("chunkHtml", () => {
    it("keeps html within the limit as one piece", () => {
        expect(chunkHtml(paragraphs, 1000)).toEqual([paragraphs]);
    });

    it("splits between blocks, each piece within the limit", () => {
        const chunks = chunkHtml(paragraphs, 25);

        expect(chunks).toEqual([
            "<p>First paragraph here.</p>",
            "<p>Second paragraph here.</p>",
            "<p>Third paragraph here.</p>"
        ]);
        chunks.forEach((chunk) => expect(plainLength(chunk)).toBeLessThanOrEqual(25));
    });
});
