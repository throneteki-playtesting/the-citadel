import { describe, expect, it } from "vitest";
import { ICard } from "./cards";
import {
    conditionsBlocker,
    fitsSlot,
    SlotCondition,
    slotConditionIssues,
    withoutBlockedConditions
} from "./slotConditions";

const character = {
    faction: "stark",
    type: "character",
    name: "Test Character",
    loyal: false,
    unique: true,
    cost: 4,
    strength: 3,
    icons: { military: true, intrigue: false, power: true },
    traits: ["Knight", "Lord"],
    text: "Renown.",
    deckLimit: 3
} as ICard;

describe("fitsSlot", () => {
    it("asks for the slot's faction", () => {
        expect(fitsSlot({ faction: "stark" }, character)).toBe(true);
        expect(fitsSlot({ faction: "lannister" }, character)).toBe(false);
    });

    it("asks for every condition to hold", () => {
        const conditions: SlotCondition[] = [
            { stat: "type", types: ["character"] },
            { stat: "cost", min: 3, max: 5 }
        ];

        expect(fitsSlot({ faction: "stark", conditions }, character)).toBe(true);
        expect(fitsSlot({ faction: "stark", conditions }, { ...character, cost: 6 })).toBe(false);
    });

    it("lets X and - through any range", () => {
        const conditions: SlotCondition[] = [{ stat: "cost", min: 1, max: 2 }];

        expect(fitsSlot({ faction: "stark", conditions }, { ...character, cost: "X" })).toBe(true);
        expect(fitsSlot({ faction: "stark", conditions }, { ...character, cost: "-" })).toBe(true);
    });
});

describe("slotConditionIssues", () => {
    it("says how the card strays from each condition it misses", () => {
        const issues = slotConditionIssues(
            [
                { stat: "type", types: ["attachment", "event"] },
                { stat: "unique", value: false },
                { stat: "strength", max: 2 },
                { stat: "icons", icons: { intrigue: true } }
            ],
            character
        );

        expect(issues).toEqual([
            "Slot asks for an attachment or an event",
            "Slot asks for a non-unique card",
            "Strength 3 is outside Slot's ≤2",
            "Challenge icons should be: Intrigue required"
        ]);
    });

    it("matches traits regardless of case, and keywords from the card's text", () => {
        expect(slotConditionIssues([{ stat: "traits", traits: ["knight"] }], character)).toEqual([]);
        expect(slotConditionIssues([{ stat: "traits", traits: ["Maester"] }], character)).toEqual([
            "Slot asks for Maester"
        ]);
        expect(slotConditionIssues([{ stat: "keywords", keywords: ["Renown"] }], character)).toEqual([]);
        expect(slotConditionIssues([{ stat: "keywords", keywords: ["Stealth"] }], character)).toHaveLength(1);
    });

    it("when lenient, counts nothing the card has yet to be given a value for", () => {
        const blank = { ...character, traits: [], text: "" };
        const conditions: SlotCondition[] = [
            { stat: "traits", traits: ["Knight"] },
            { stat: "keywords", keywords: ["Renown"] }
        ];

        expect(slotConditionIssues(conditions, blank)).toHaveLength(2);
        expect(slotConditionIssues(conditions, blank, true)).toEqual([]);
    });
});

describe("conditionsBlocker", () => {
    it("refuses a stat no allowed type carries, or that needs a type first", () => {
        expect(conditionsBlocker([{ stat: "strength", min: 1 }])).toBe("Strength: Needs a Character type first");
        expect(
            conditionsBlocker([
                { stat: "type", types: ["character", "event"] },
                { stat: "strength", min: 1 }
            ])
        ).toBe("Strength: Event cards have no strength");
        expect(
            conditionsBlocker([
                { stat: "type", types: ["character"] },
                { stat: "strength", min: 1 }
            ])
        ).toBeUndefined();
    });

    it("refuses loyalty on a neutral slot", () => {
        expect(conditionsBlocker([{ stat: "loyal", value: true }], "neutral")).toBe(
            "Loyalty: Neutral cards can't be loyal"
        );
    });

    it("drops the conditions a type change has left impossible", () => {
        const conditions: SlotCondition[] = [
            { stat: "type", types: ["plot"] },
            { stat: "strength", min: 1 },
            { stat: "income", min: 4 },
            { stat: "traits", traits: ["Kingdom"] }
        ];

        expect(withoutBlockedConditions(conditions).map(({ stat }) => stat)).toEqual(["type", "income", "traits"]);
    });
});
