import { beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { parseCardCode } from "common/utils";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let builder: TestUser;

const PROJECT = 110;
const DECK_ID = 12345;
const link = `https://thronesdb.com/decklist/view/${DECK_ID}/test-deck`;

function decklist(slots: Record<string, number>) {
    return {
        id: DECK_ID,
        name: "Test Deck",
        date_creation: "2026-01-01T00:00:00+00:00",
        date_update: "2099-01-01T00:00:00+00:00",
        faction_code: "stark",
        slots,
        agendas: [],
        version: "1.0"
    };
}

function answerWith(status: number, body?: unknown) {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(body ? JSON.stringify(body) : null, { status }));
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    await seedLiveSlot(PROJECT, 1);
    builder = await asUser([Permission.CREATE_DECKS, Permission.EDIT_DECKS, Permission.READ_DECKS]);
});

describe("adding a deck", () => {
    it("reads it from ThronesDB and pins each playtesting card to the version the deck was built with", async () => {
        const code = parseCardCode(false, PROJECT, 1);
        answerWith(StatusCodes.OK, decklist({ [code]: 2 }));

        const response = await request(app).post("/api/v1/decks").set("Cookie", builder.cookie).send({ link });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.CREATED);
        expect(response.body).toMatchObject({ identifier: DECK_ID, name: "Test Deck", source: "manual" });
        expect(response.body.cards).toEqual({ [code]: "1.0.0" });
        expect(vi.mocked(fetch)).toHaveBeenLastCalledWith(expect.stringContaining(`/api/public/decklist/${DECK_ID}`));
    });

    it("finds the deck again by a card in it", async () => {
        const response = await request(app)
            .get("/api/v1/decks")
            .query({ filter: JSON.stringify({ project: PROJECT, number: 1 }) })
            .set("Cookie", builder.cookie);

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.items.map((deck: { identifier: number }) => deck.identifier)).toEqual([DECK_ID]);
    });

    it("answers 404 for a deck ThronesDB does not have, or a link which is not a ThronesDB deck", async () => {
        answerWith(StatusCodes.NOT_FOUND);

        const missing = await request(app)
            .post("/api/v1/decks")
            .set("Cookie", builder.cookie)
            .send({ link: "https://thronesdb.com/decklist/view/999/gone" });
        const elsewhere = await request(app)
            .post("/api/v1/decks")
            .set("Cookie", builder.cookie)
            .send({ link: "https://example.com/deck/1" });

        expect(missing.status).toBe(StatusCodes.NOT_FOUND);
        expect(elsewhere.status).toBe(StatusCodes.NOT_FOUND);
    });
});

describe("refreshing a deck", () => {
    it("takes the deck as ThronesDB now has it", async () => {
        answerWith(StatusCodes.OK, { ...decklist({}), name: "Renamed Deck" });

        const response = await request(app).post(`/api/v1/decks/${DECK_ID}/refresh`).set("Cookie", builder.cookie);

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.name).toBe("Renamed Deck");
    });

    it("answers 404 for a deck which was never added", async () => {
        const response = await request(app).post("/api/v1/decks/777/refresh").set("Cookie", builder.cookie);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});
