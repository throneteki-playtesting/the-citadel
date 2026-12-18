import { randomUUID } from "crypto";
import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";
import { card, checklistJustifications, questions } from "../fixtures";

let app: Express;
let admin: TestUser;
let reader: TestUser;
let designer: TestUser;

const used = { id: randomUUID(), label: "Card draw", description: "Draws cards" };
const unused = { id: randomUUID(), label: "Gold", description: "Gains gold" };

function save(body: object) {
    return request(app).patch("/api/v1/settings/suggestions").set("Cookie", admin.cookie).send(body);
}

beforeAll(async () => {
    app = await startApp();
    admin = await asUser([Permission.EDIT_SETTINGS_SUGGESTIONS, Permission.READ_SUGGESTIONS]);
    reader = await asUser([Permission.READ_SUGGESTIONS]);
    designer = await asUser([Permission.MAKE_SUGGESTIONS, Permission.READ_SUGGESTIONS]);

    const saved = await save({ rewardOptions: [used, unused] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(StatusCodes.OK);

    const created = await request(app).post("/api/v1/suggestions").set("Cookie", designer.cookie).send({ card });
    const submitted = await request(app)
        .put(`/api/v1/suggestions/${created.body.id}`)
        .set("Cookie", designer.cookie)
        .send({ card, questions: { ...questions, rewards: [used.id] }, checklistJustifications });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(StatusCodes.OK);
});

describe("suggestion settings", () => {
    it("are read by anybody who reads suggestions, with usage counts only for those who edit them", async () => {
        const plain = await request(app).get("/api/v1/settings/suggestions").set("Cookie", reader.cookie);
        const withUsage = await request(app)
            .get("/api/v1/settings/suggestions")
            .query({ includeUsage: true })
            .set("Cookie", reader.cookie);
        const asAdmin = await request(app)
            .get("/api/v1/settings/suggestions")
            .query({ includeUsage: true })
            .set("Cookie", admin.cookie);

        expect(plain.status, JSON.stringify(plain.body)).toBe(StatusCodes.OK);
        expect(plain.body.minimumLikesThreshold).toBe(3);
        expect(withUsage.status).toBe(StatusCodes.FORBIDDEN);
        expect(
            Object.fromEntries(
                asAdmin.body.rewardOptions.map((option: { id: string; usageCount: number }) => [
                    option.id,
                    option.usageCount
                ])
            )
        ).toEqual({ [used.id]: 1, [unused.id]: 0 });
    });

    it("refuses removing an option a suggestion still credits, but not one nobody does", async () => {
        const removingUsed = await save({ rewardOptions: [unused] });
        const removingUnused = await save({ rewardOptions: [used] });

        expect(removingUsed.status).toBe(StatusCodes.CONFLICT);
        expect(removingUsed.body.message).toContain("Card draw is still used by 1 suggestion(s)");
        expect(removingUnused.status, JSON.stringify(removingUnused.body)).toBe(StatusCodes.OK);
    });

    it("refuses a downside which requires loyalty", async () => {
        const response = await save({
            rewardOptions: [used],
            downsideOptions: [{ id: randomUUID(), label: "Loyal", description: "Loyal only", requiresLoyalty: true }]
        });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
        expect(response.body.message).toContain("Only rewards can require loyalty");
    });

    it("refuses a type of settings which does not exist", async () => {
        const response = await request(app).get("/api/v1/settings/unknown").set("Cookie", admin.cookie);

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });
});
