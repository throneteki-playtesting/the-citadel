import { describe, expect, it } from "vitest";
import { toGithub } from "./toGithub";

describe("toGithub", () => {
    it("spells an icon as its readable name", () => {
        expect(toGithub("<p>[martell]</p>")).toBe("House Martell");
    });

    it("escapes angle brackets, since Github renders raw html", () => {
        expect(toGithub("<p>a &lt;b&gt; c</p>")).toBe("a \\<b\\> c");
    });

    it("writes underline as an html element", () => {
        expect(toGithub("<p><u>x</u></p>")).toBe("<ins>x</ins>");
    });
});
