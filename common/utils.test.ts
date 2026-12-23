import { describe, expect, it } from "vitest";
import Permission from "./models/permissions";
import { User } from "./models/auth";
import { ICard, ICardSuggestion } from "./models/cards";
import { hasSameContent } from "./models/shared";
import { hasPermission, isSameCard, isSameCardStats, suggestionBulkBlockReason } from "./utils";

function user(changes: Partial<User> = {}): User {
    return { id: "u", discordId: "u", permissions: [], roles: [], ...changes } as User;
}

const card = {
    faction: "stark",
    type: "location",
    name: "Winterfell",
    loyal: false,
    unique: true,
    cost: 3,
    traits: ["Stronghold"],
    text: "<b>Action:</b> Draw 1 card.",
    flavor: "<em>Winter is coming.</em>",
    illustrator: "Somebody",
    deckLimit: 3
} as ICard;

describe("hasPermission", () => {
    it("asks for every permission named, from the principal, its roles or its defaults", () => {
        const fromRole = user({
            roles: [{ permissions: [Permission.READ_PROJECTS] } as User["roles"][number]]
        });
        const fromDefaults = user({ defaultPermissions: [Permission.READ_PROJECTS] });

        expect(hasPermission(user({ permissions: [Permission.READ_PROJECTS] }), Permission.READ_PROJECTS)).toBe(true);
        expect(hasPermission(fromRole, Permission.READ_PROJECTS)).toBe(true);
        expect(hasPermission(fromDefaults, Permission.READ_PROJECTS)).toBe(true);
        expect(
            hasPermission(
                user({ permissions: [Permission.READ_PROJECTS] }),
                Permission.READ_PROJECTS,
                Permission.EDIT_PROJECTS
            )
        ).toBe(false);
    });

    it("needs nothing when nothing is named, and refuses no principal anything else", () => {
        expect(hasPermission(undefined)).toBe(true);
        expect(hasPermission(undefined, Permission.READ_PROJECTS)).toBe(false);
    });
});

describe("card comparison", () => {
    it("treats a field emptied as no change", () => {
        expect(isSameCard(card, { ...card, traits: [] })).toBe(false);
        expect(isSameCard({ ...card, flavor: undefined }, { ...card, flavor: "" })).toBe(true);
    });

    it("lets flavor and credits differ without the card playing differently", () => {
        const recredited = { ...card, flavor: "<em>Something else.</em>", illustrator: "Somebody Else" };

        expect(isSameCard(card, recredited)).toBe(false);
        expect(isSameCardStats(card, recredited)).toBe(true);
        expect(isSameCardStats(card, { ...card, cost: 4 })).toBe(false);
        expect(isSameCardStats(card, { ...card, text: "<b>Action:</b> Draw 2 cards." })).toBe(false);
    });

    it("compares records by content, ignoring their auditing and whatever else is named", () => {
        const a = { name: "x", version: "1.0.0", created: new Date(1), createdBy: "a", _metadata: { y: 1 } };
        const b = { name: "x", version: "1.0.1", created: new Date(2), createdBy: "b" };

        expect(hasSameContent(a, b)).toBe(false);
        expect(hasSameContent(a, b, ["version"])).toBe(true);
    });
});

describe("suggestionBulkBlockReason", () => {
    const designer = user({ discordId: "designer", permissions: [Permission.MAKE_SUGGESTIONS] });
    const approver = user({ discordId: "approver", permissions: [Permission.APPROVE_SUGGESTIONS] });
    const suggestion = { createdBy: "designer", draft: false, card } as ICardSuggestion;

    it("lets a designer delete only their own suggestions", () => {
        expect(suggestionBulkBlockReason(designer, suggestion, "delete")).toBeUndefined();
        expect(suggestionBulkBlockReason(approver, suggestion, "delete")).toBe(
            "You can only delete your own suggestions"
        );
    });

    it("approves only submitted, completed, unapproved suggestions, and only for an approver", () => {
        expect(suggestionBulkBlockReason(approver, suggestion, "approve")).toBeUndefined();
        expect(suggestionBulkBlockReason(designer, suggestion, "approve")).toBe("You can't approve suggestions");
        expect(suggestionBulkBlockReason(approver, { ...suggestion, draft: true }, "approve")).toBe(
            "Drafts can't be approved"
        );
        expect(suggestionBulkBlockReason(approver, { ...suggestion, legacy: true }, "approve")).toBeDefined();
        expect(
            suggestionBulkBlockReason(
                approver,
                { ...suggestion, _metadata: { engagement: { reactions: {}, approvedBy: "x" } } },
                "approve"
            )
        ).toBe("It's already approved");
    });

    it("refuses reacting to your own suggestion, twice the same way, or unreacting with no reaction", () => {
        const reacted = {
            ...suggestion,
            _metadata: {
                engagement: { reactions: { approver: { type: "like", reactedAt: new Date().toISOString() } } }
            }
        } as ICardSuggestion;

        expect(suggestionBulkBlockReason(designer, suggestion, "react", "like")).toBe(
            "You cannot react to your own suggestion"
        );
        expect(suggestionBulkBlockReason(approver, reacted, "react", "like")).toBe(
            "You've already given it that reaction"
        );
        expect(suggestionBulkBlockReason(approver, suggestion, "unreact")).toBe("You haven't reacted to it");
        expect(suggestionBulkBlockReason(approver, reacted, "unreact")).toBeUndefined();
    });
});
