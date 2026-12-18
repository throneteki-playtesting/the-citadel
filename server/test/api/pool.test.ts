import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, seedProject, startApp, TestUser } from "../helpers";
import { card, checklistJustifications, questions } from "../fixtures";

let app: Express;
let designer: TestUser;
let drafter: TestUser;
let otherDrafter: TestUser;
let approver: TestUser;

const DRAFT_PROJECT = 120;
const LIVE_PROJECT = 121;
const poolPath = (project = DRAFT_PROJECT) => `/api/v1/projects/${project}/pool`;

async function submitted() {
    const created = await request(app).post("/api/v1/suggestions").set("Cookie", designer.cookie).send({ card });
    const saved = await request(app)
        .put(`/api/v1/suggestions/${created.body.id}`)
        .set("Cookie", designer.cookie)
        .send({ card, questions, checklistJustifications });
    expect(saved.status, JSON.stringify(saved.body)).toBe(StatusCodes.OK);
    return saved.body.id as string;
}

async function approved() {
    const id = await submitted();
    const response = await request(app).post(`/api/v1/suggestions/${id}/approve`).set("Cookie", approver.cookie);
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return id;
}

function mark(as: TestUser, id: string, body: object = {}, project = DRAFT_PROJECT) {
    return request(app)
        .put(`${poolPath(project)}/${id}`)
        .set("Cookie", as.cookie)
        .send(body);
}

function unmark(as: TestUser, id: string) {
    return request(app).delete(`${poolPath()}/${id}`).set("Cookie", as.cookie);
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(DRAFT_PROJECT);
    await seedProject(LIVE_PROJECT);
    await internalContextMiddleware(async () => {
        const [project] = await dataService.projects.read({ number: DRAFT_PROJECT });
        await dataService.projects.update({ ...project, draft: true });
    });
    designer = await asUser([Permission.MAKE_SUGGESTIONS, Permission.READ_SUGGESTIONS]);
    drafter = await asUser([Permission.CREATE_CARDS]);
    otherDrafter = await asUser([Permission.CREATE_CARDS]);
    approver = await asUser([Permission.APPROVE_SUGGESTIONS, Permission.READ_SUGGESTIONS]);
});

describe("the draft pool", () => {
    it("asks for confirmation before pooling a suggestion nobody has approved", async () => {
        const id = await submitted();

        const unconfirmed = await mark(drafter, id);
        const confirmed = await mark(drafter, id, { isUnapprovedConfirmed: true });

        expect(unconfirmed.status).toBe(StatusCodes.CONFLICT);
        expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(StatusCodes.OK);
    });

    it("counts each person's mark once, however often they add it", async () => {
        const id = await approved();

        await mark(drafter, id);
        await mark(drafter, id);
        const response = await mark(otherDrafter, id);

        expect(response.body.adds.map((add: { user: string }) => add.user)).toEqual([
            drafter.user.discordId,
            otherDrafter.user.discordId
        ]);
    });

    it("takes back only the caller's own mark, and lets the suggestion go once nobody wants it", async () => {
        const id = await approved();
        await mark(drafter, id);
        await mark(otherDrafter, id);

        const first = await unmark(drafter, id);
        const again = await unmark(drafter, id);
        await unmark(otherDrafter, id);
        const pool = await request(app).get(poolPath()).set("Cookie", drafter.cookie);

        expect(first.body.adds.map((add: { user: string }) => add.user)).toEqual([otherDrafter.user.discordId]);
        expect(again.status).toBe(StatusCodes.NOT_FOUND);
        expect(pool.body.map((entry: { suggestion: string }) => entry.suggestion)).not.toContain(id);
    });

    it("refuses a draft suggestion, and any project which is not a draft", async () => {
        const draft = await request(app).post("/api/v1/suggestions").set("Cookie", designer.cookie).send({ card });
        const id = await approved();

        const unsubmitted = await mark(drafter, draft.body.id, { isUnapprovedConfirmed: true });
        const live = await mark(drafter, id, {}, LIVE_PROJECT);

        expect(unsubmitted.status).toBe(StatusCodes.NOT_FOUND);
        expect(live.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });
});
