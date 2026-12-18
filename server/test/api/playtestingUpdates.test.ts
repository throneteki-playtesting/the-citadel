import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { IPlaytestCard } from "common/models/cards";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let updater: TestUser;

const PROJECT = 100;
const updatesPath = (project = PROJECT) => `/api/v1/playtesting-updates/${project}`;

// A 1.0.1 draft of the slot's card, waiting to go out in the next update
async function seedDraft(number: number, project = PROJECT) {
    await internalContextMiddleware(async () => {
        const [card] = await dataService.cards.read({ project, number, version: "1.0.0" });
        await dataService.cards.create(
            { ...card, version: "1.0.1", draft: true, latest: false, name: `Redrafted ${number}` } as IPlaytestCard,
            false
        );
    });
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    for (const number of [1, 2]) {
        await seedLiveSlot(PROJECT, number);
    }
    updater = await asUser([
        Permission.CREATE_PLAYTESTING_UPDATES,
        Permission.READ_PLAYTESTING_UPDATES,
        Permission.READ_PROJECTS
    ]);
});

describe("creating a playtesting update", () => {
    it("refuses a change which names no draft", async () => {
        const response = await request(app)
            .post(updatesPath())
            .set("Cookie", updater.cookie)
            .send({ project: PROJECT, cardChanges: { 2: "1.0.1" } });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(response.body.message).toContain("2 (v1.0.1)");
    });

    it("releases its drafts as the cards in play and moves the project to the next version", async () => {
        await seedDraft(1);

        const response = await request(app)
            .post(updatesPath())
            .set("Cookie", updater.cookie)
            .send({ project: PROJECT, description: "<p>First round of changes</p>", cardChanges: { 1: "1.0.1" } });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.playtestingUpdate).toMatchObject({ project: PROJECT, version: 2 });
        expect(response.body.project.version).toBe(2);

        const [released] = await dataService.cards.read({ project: PROJECT, number: 1, version: "1.0.1" });
        const [previous] = await dataService.cards.read({ project: PROJECT, number: 1, version: "1.0.0" });
        expect(released).toMatchObject({ draft: false, latest: true });
        expect(previous.latest).toBe(false);
    });

    it("can be read back with the cards it changed", async () => {
        const update = await request(app).get(`${updatesPath()}/2`).set("Cookie", updater.cookie);
        const cards = await request(app).get(`${updatesPath()}/2/cards`).set("Cookie", updater.cookie);

        expect(update.status, JSON.stringify(update.body)).toBe(StatusCodes.OK);
        expect(update.body.cardChanges).toEqual({ 1: "1.0.1" });
        expect(cards.status, JSON.stringify(cards.body)).toBe(StatusCodes.OK);
        expect(cards.body.map((card: IPlaytestCard) => [card.number, card.version])).toContainEqual([1, "1.0.1"]);
    });

    it("answers 404 for an update the project never had", async () => {
        const response = await request(app).get(`${updatesPath()}/9/cards`).set("Cookie", updater.cookie);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });

    it("refuses an update for an inactive project", async () => {
        const inactive = 101;
        await seedProject(inactive);
        await internalContextMiddleware(async () => {
            const [project] = await dataService.projects.read({ number: inactive });
            await dataService.projects.update({ ...project, active: false });
        });

        const response = await request(app)
            .post(updatesPath(inactive))
            .set("Cookie", updater.cookie)
            .send({ project: inactive, cardChanges: {} });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });
});
