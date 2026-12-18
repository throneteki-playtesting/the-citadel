import { describe, expect, it } from "vitest";
import { toThronetekiText } from "./toThroneteki";
import { fromLegacy } from "./fromLegacy";

describe("toThronetekiText", () => {
    it("leaves icon tokens as the pack spells them", () => {
        expect(toThronetekiText("[martell] [military]")).toBe("[martell] [military]");
    });

    it("turns bold-italic into a single <i>, whichever way the marks nest", () => {
        expect(toThronetekiText("<b><em>Lord</em></b>")).toBe("<i>Lord</i>");
        expect(toThronetekiText("<em><b>Lord</b></em>")).toBe("<i>Lord</i>");
    });

    it("turns line breaks into newlines", () => {
        expect(toThronetekiText("<b>Action:</b> Kneel.<br>Limit once per phase.")).toBe(
            "<b>Action:</b> Kneel.\nLimit once per phase."
        );
    });
});

describe("card text round trip", () => {
    const stored = [
        "<b>Reaction:</b> After you win a [military] challenge, gain 1 power.",
        "<i>Lord</i>. <i>Lady</i>.\n<b>Action:</b> Kneel your faction card to stand a <i>Knight</i> character.",
        "No attachments except <i>Weapon</i>."
    ];

    it.each(stored)("converts %s back exactly", (text) => {
        expect(toThronetekiText(fromLegacy(text, "cardText"))).toBe(text);
    });
});
