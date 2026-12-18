import { describe, expect, it } from "vitest";
import { ICard, IPlaytestCard } from "./cards";
import { ISlot } from "./slots";
import { initialisationRequirements, unmetRequirement } from "./initialisation";

type Slot = Pick<ISlot, "number" | "conditions" | "_metadata">;
type Card = ICard & { number: number };

const ready = { emoji: ":wolf:", description: "<p>A cycle.</p>" };

function card(number: number, cost = 2): Card {
    return { number, faction: "stark", type: "location", name: `Card ${number}`, cost } as Card;
}

function revealed(number: number, conditions?: ISlot["conditions"]): Slot {
    return { number, conditions, _metadata: { preview: { name: `Card ${number}` } as IPlaytestCard } } as Slot;
}

describe("initialisationRequirements", () => {
    it("is met once the project is described and every slot holds one revealed card", () => {
        const requirements = initialisationRequirements(ready, [revealed(1), revealed(2)], [card(1), card(2)]);

        expect(unmetRequirement(requirements)).toBeUndefined();
    });

    it("holds back on a missing emoji or an empty description first", () => {
        expect(unmetRequirement(initialisationRequirements({ ...ready, emoji: undefined }, [], []))?.label).toBe(
            "Discord emoji chosen"
        );
        expect(unmetRequirement(initialisationRequirements({ ...ready, description: "<p></p>" }, [], []))?.label).toBe(
            "Description written"
        );
    });

    it("counts a slot with no card, or with several, as unsettled", () => {
        const requirements = initialisationRequirements(
            ready,
            [revealed(1), revealed(2), revealed(3)],
            [card(1), card(3), { ...card(3), name: "Rival" }]
        );

        expect(unmetRequirement(requirements)).toMatchObject({
            label: "Every slot has exactly one card",
            detail: "1/3"
        });
    });

    it("needs every slot revealed", () => {
        const requirements = initialisationRequirements(
            ready,
            [revealed(1), { number: 2 } as Slot],
            [card(1), card(2)]
        );

        expect(unmetRequirement(requirements)).toMatchObject({
            label: "Every slot revealed to the design team",
            detail: "1/2"
        });
    });

    it("warns of cards straying from their conditions, without holding initialising back", () => {
        const requirements = initialisationRequirements(
            ready,
            [revealed(1, [{ stat: "cost", max: 1 }]), revealed(2)],
            [card(1, 3), card(2)]
        );

        expect(requirements.at(-1)).toMatchObject({ detail: "1 straying", warning: true, advisory: true });
        expect(unmetRequirement(requirements)).toBeUndefined();
    });
});
