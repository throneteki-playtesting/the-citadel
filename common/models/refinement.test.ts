import { describe, expect, it } from "vitest";
import {
    inquiryDecision,
    IRefinementInquiry,
    isInquiryStale,
    isInquiryUnhandled,
    withAddressedIn,
    withNoChange
} from "./refinement";

const noChange = { by: "someone", at: "2026-01-01T00:00:00.000Z", note: "Plays fine as it is" };

function inquiry(changes: Partial<IRefinementInquiry> = {}): IRefinementInquiry {
    return {
        inquiry: 1,
        version: "1.0.0",
        severity: "minorProblem",
        status: "open",
        summary: "Too strong",
        ...changes
    } as IRefinementInquiry;
}

describe("inquiry decisions", () => {
    it("holds at most one decision, and the latest wins", () => {
        const addressed = withAddressedIn(inquiry(), "1.1.0");
        const thenNoChange = withNoChange(addressed, noChange);
        const thenAddressed = withAddressedIn(thenNoChange, "1.2.0");

        expect(inquiryDecision(addressed)).toBe("addressed");
        expect(thenNoChange).not.toHaveProperty("addressedIn");
        expect(inquiryDecision(thenNoChange)).toBe("noChange");
        expect(thenAddressed).not.toHaveProperty("noChange");
        expect(inquiryDecision(thenAddressed)).toBe("addressed");
    });

    it("is unhandled only while open with nothing decided", () => {
        expect(isInquiryUnhandled(inquiry())).toBe(true);
        expect(isInquiryUnhandled(withNoChange(inquiry(), noChange))).toBe(false);
        expect(isInquiryUnhandled(inquiry({ status: "resolved" }))).toBe(false);
    });

    it("reads no decision from a closed inquiry", () => {
        expect(inquiryDecision(inquiry({ status: "resolved", addressedIn: "1.1.0" }))).toBeUndefined();
    });
});

describe("isInquiryStale", () => {
    it("goes stale once the card moves on, unless something has been decided", () => {
        expect(isInquiryStale(inquiry(), "1.0.0")).toBe(false);
        expect(isInquiryStale(inquiry(), "1.1.0")).toBe(true);
        expect(isInquiryStale(withNoChange(inquiry(), noChange), "1.1.0")).toBe(false);
        expect(isInquiryStale(inquiry({ status: "resolved" }), "1.1.0")).toBe(false);
    });
});
