import { describe, expect, it } from "vitest";
import {
    artworkBlocker,
    artworkRequirements,
    IArtist,
    IArtworkProgress,
    inferredStatus,
    ISourcedOption,
    remainingTasks,
    selectableStatuses
} from "./artwork";

const blanketArtist = { id: "blanket", name: "Blanket", blanketPermission: true } as IArtist;

function sourced(option: Partial<ISourcedOption>, selected = true): IArtworkProgress {
    return {
        status: "acquiring",
        type: "sourced",
        sourced: {
            options: [{ id: "a", url: "https://example.com/a.png", contact: "none", ...option }],
            selectedId: selected ? "a" : undefined
        }
    };
}

describe("artworkBlocker", () => {
    it("never holds back pending", () => {
        expect(artworkBlocker({ status: "complete" }, "pending")).toBeUndefined();
    });

    it("asks only for a type before acquiring", () => {
        expect(artworkBlocker({ status: "pending" }, "acquiring")).toBe("Choose how this artwork is being obtained");
        expect(artworkBlocker({ status: "pending", type: "ai" }, "acquiring")).toBeUndefined();
    });

    it("names the first unmet requirement of the type before confirming", () => {
        expect(artworkBlocker(sourced({}, false), "confirming")).toBe(
            "Select one of the sourced options as the final artwork"
        );
        expect(artworkBlocker(sourced({}), "confirming")).toBe("Get permission for the selected artwork");
        expect(artworkBlocker({ status: "acquiring", type: "commissioned" }, "complete")).toBe(
            "Set the artist commissioned for this artwork"
        );
        expect(
            artworkBlocker({ status: "acquiring", type: "commissioned", commissioned: { artist: "x" } }, "complete")
        ).toBe("Add a link to the finished commission");
        expect(artworkBlocker({ status: "acquiring", type: "ai" }, "confirming")).toBe(
            "Add a link to the generated artwork"
        );
    });

    it("takes a granted or implied reply, or an artist's blanket permission, as permission", () => {
        expect(artworkBlocker(sourced({ contact: "granted" }), "confirming")).toBeUndefined();
        expect(artworkBlocker(sourced({ contact: "implied" }), "confirming")).toBeUndefined();
        expect(artworkBlocker(sourced({ artist: "blanket" }), "confirming", [blanketArtist])).toBeUndefined();
    });

    it("never takes FFG art alone, or a reply short of granted, as permission", () => {
        expect(artworkBlocker(sourced({ ffg: true }), "confirming")).toBeDefined();
        expect(artworkBlocker(sourced({ contact: "responded" }), "confirming")).toBeDefined();
        expect(artworkBlocker(sourced({ contact: "denied" }), "confirming")).toBeDefined();
    });

    it("cannot judge blanket permission without the artist list", () => {
        expect(artworkBlocker(sourced({ artist: "blanket" }), "confirming")).toBeDefined();
    });
});

describe("inferredStatus", () => {
    it("is pending with no type, acquiring until the piece is in hand, and confirming once it is", () => {
        expect(inferredStatus({ status: "confirming" })).toBe("pending");
        expect(inferredStatus({ status: "pending", type: "ai" })).toBe("acquiring");
        expect(inferredStatus({ status: "pending", type: "ai", ai: { url: "https://x.png" } })).toBe("confirming");
    });

    it("never awards complete", () => {
        expect(inferredStatus({ status: "confirming", type: "ai", ai: { url: "https://x.png" } })).toBe("confirming");
    });

    it("keeps complete while it is supported, and gives it up once it is not", () => {
        expect(inferredStatus({ status: "complete", type: "ai", ai: { url: "https://x.png" } })).toBe("complete");
        expect(inferredStatus({ status: "complete", type: "ai", ai: {} })).toBe("acquiring");
    });

    it("only advances to statuses the gate allows", () => {
        const artworks: IArtworkProgress[] = [
            { status: "pending" },
            sourced({}, false),
            sourced({}),
            sourced({ contact: "granted" }),
            { status: "acquiring", type: "commissioned", commissioned: { artist: "x", url: "https://x.png" } }
        ];
        for (const artwork of artworks) {
            expect(artworkBlocker(artwork, inferredStatus(artwork))).toBeUndefined();
        }
    });
});

describe("selectableStatuses", () => {
    it("offers every status, with a reason beside each one out of reach", () => {
        const statuses = selectableStatuses({ status: "pending", type: "ai" });

        expect(statuses.map(({ status, blocker }) => [status, !!blocker])).toEqual([
            ["pending", false],
            ["acquiring", false],
            ["confirming", true],
            ["complete", true]
        ]);
    });
});

describe("remainingTasks", () => {
    it("counts the unmet requirements, and all of prep as one more while any of it is left", () => {
        const requirements = artworkRequirements(sourced({}));

        expect(remainingTasks(requirements)).toBe(1);
        expect(
            remainingTasks(requirements, [
                { flag: "cropping", done: false },
                { flag: "colour", done: false }
            ])
        ).toBe(2);
        expect(remainingTasks(requirements, [{ flag: "cropping", done: true }])).toBe(1);
    });
});
