import { describe, expect, it } from "vitest";
import { toDiscord } from "./toDiscord";

describe("toDiscord", () => {
    describe("escaping", () => {
        it("keeps asterisks a user typed as text", () => {
            expect(toDiscord("<p>2*3*4</p>")).toBe("2\\*3\\*4");
        });

        it("does not italicise snake_case", () => {
            expect(toDiscord("<p>snake_case_name</p>")).toBe("snake\\_case\\_name");
        });

        it("leaves text inside code unescaped", () => {
            expect(toDiscord("<p><code>a*b_c</code></p>")).toBe("`a*b_c`");
        });

        it("leaves a hash mid-line alone", () => {
            expect(toDiscord("<p>see issue #42</p>")).toBe("see issue #42");
        });
    });

    describe("marks", () => {
        it("writes italics with underscores so they combine with underline", () => {
            expect(toDiscord("<p><em>x</em></p>")).toBe("_x_");
            expect(toDiscord("<p><em><u>x</u></em></p>")).toBe("___x___");
        });

        it("writes bold, strike and underline as Discord reads them", () => {
            expect(toDiscord("<p><b>b</b> <s>s</s> <u>u</u></p>")).toBe("**b** ~~s~~ __u__");
        });
    });

    describe("icons", () => {
        it("uses the guild's emoji where it has one", () => {
            expect(toDiscord("<p>[martell]</p>", { emojis: { martell: "<:martell:123>" } })).toBe("<:martell:123>");
        });

        it("falls back to the readable name without an emoji", () => {
            expect(toDiscord("<p>[martell]</p>")).toBe("House Martell");
        });

        it("uses the readable name where custom emoji cannot render", () => {
            expect(toDiscord("<p>[martell]</p>", { emojis: { martell: "<:martell:123>" }, customEmoji: false })).toBe(
                "House Martell"
            );
        });

        it("leaves a bracketed word which is not an icon as escaped text", () => {
            expect(toDiscord("<p>[notanicon]</p>")).toBe("\\[notanicon]");
        });
    });
});
