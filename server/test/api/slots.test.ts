import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { dataService } from "@/services";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let raiser: TestUser;
let otherRaiser: TestUser;
let refiner: TestUser;
let artworker: TestUser;

const PROJECT = 60;
const inquiry = { severity: "minorProblem", summary: "Cost looks low" };

function inquiriesOf(slot: number) {
    return `/api/v1/projects/${PROJECT}/slots/${slot}/inquiries`;
}

async function raise(as: TestUser, slot: number) {
    const response = await request(app).post(inquiriesOf(slot)).set("Cookie", as.cookie).send(inquiry);
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return response.body;
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    for (const slot of [1, 2, 3, 4, 5, 6]) {
        await seedLiveSlot(PROJECT, slot);
    }
    raiser = await asUser([Permission.RAISE_INQUIRIES, Permission.READ_REFINEMENT]);
    otherRaiser = await asUser([Permission.RAISE_INQUIRIES, Permission.READ_REFINEMENT]);
    refiner = await asUser([Permission.EDIT_INQUIRIES, Permission.RESOLVE_INQUIRIES, Permission.READ_REFINEMENT]);
    artworker = await asUser([Permission.EDIT_ARTWORKS, Permission.READ_ARTWORKS]);
});

describe("raising an inquiry", () => {
    it("opens it against the card as it stands, and counts as the raiser's check", async () => {
        const detail = await raise(raiser, 1);

        expect(detail.inquiries).toHaveLength(1);
        expect(detail.inquiries[0]).toMatchObject({
            inquiry: 1,
            status: "open",
            version: "1.0.0",
            summary: inquiry.summary
        });
    });

    it("answers 404 for a slot which does not exist", async () => {
        const response = await request(app).post(inquiriesOf(99)).set("Cookie", raiser.cookie).send(inquiry);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });

    it("rejects an inquiry without a summary", async () => {
        const response = await request(app)
            .post(inquiriesOf(1))
            .set("Cookie", raiser.cookie)
            .send({ severity: "minorProblem" });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("editing an inquiry", () => {
    it("lets its raiser and EDIT_INQUIRIES reword it, but nobody else", async () => {
        await raise(raiser, 2);
        const reworded = { severity: "majorProblem", summary: "Cost is far too low" };

        const asOther = await request(app)
            .put(`${inquiriesOf(2)}/1`)
            .set("Cookie", otherRaiser.cookie)
            .send(reworded);
        const asRaiser = await request(app)
            .put(`${inquiriesOf(2)}/1`)
            .set("Cookie", raiser.cookie)
            .send(reworded);
        const asRefiner = await request(app)
            .put(`${inquiriesOf(2)}/1`)
            .set("Cookie", refiner.cookie)
            .send({ ...reworded, summary: "Reworded again" });

        expect(asOther.status).toBe(StatusCodes.FORBIDDEN);
        expect(asRaiser.status, JSON.stringify(asRaiser.body)).toBe(StatusCodes.OK);
        expect(asRaiser.body.inquiries[0]).toMatchObject({ severity: "majorProblem", summary: "Cost is far too low" });
        expect(asRefiner.status).toBe(StatusCodes.OK);
    });

    it("refuses to reword a resolved inquiry until it is reopened", async () => {
        await raise(raiser, 3);
        await request(app)
            .patch(`${inquiriesOf(3)}/1/resolution`)
            .set("Cookie", refiner.cookie)
            .send({ status: "resolved", note: "Fine as it is" });

        const edited = await request(app)
            .put(`${inquiriesOf(3)}/1`)
            .set("Cookie", raiser.cookie)
            .send(inquiry);
        await request(app)
            .delete(`${inquiriesOf(3)}/1/resolution`)
            .set("Cookie", refiner.cookie);
        const reopened = await request(app)
            .put(`${inquiriesOf(3)}/1`)
            .set("Cookie", raiser.cookie)
            .send(inquiry);

        expect(edited.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(reopened.status, JSON.stringify(reopened.body)).toBe(StatusCodes.OK);
    });
});

describe("deciding and resolving", () => {
    it("records no change as a decision, and keeps the inquiry open awaiting resolution", async () => {
        await raise(raiser, 4);

        const response = await request(app)
            .put(`${inquiriesOf(4)}/1/no-change`)
            .set("Cookie", refiner.cookie)
            .send({ note: "Intended" });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.inquiries[0].status).toBe("open");
        expect(response.body.inquiries[0].noChange).toMatchObject({ by: refiner.user.id, note: "Intended" });
    });

    it("resolves an inquiry", async () => {
        await raise(raiser, 5);

        const response = await request(app)
            .patch(`${inquiriesOf(5)}/1/resolution`)
            .set("Cookie", refiner.cookie)
            .send({ status: "resolved", note: "Cost raised" });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.inquiries[0].status).toBe("resolved");
    });
});

describe("artwork status", () => {
    const artworkOf = (slot: number) => `/api/v1/projects/${PROJECT}/slots/${slot}/artwork`;

    it("moves to acquiring once a type is chosen, but not to confirming without the artwork", async () => {
        const acquiring = await request(app)
            .patch(artworkOf(6))
            .set("Cookie", artworker.cookie)
            .send({ type: "ai", status: "acquiring" });
        const confirming = await request(app)
            .patch(artworkOf(6))
            .set("Cookie", artworker.cookie)
            .send({ type: "ai", status: "confirming" });

        expect(acquiring.status, JSON.stringify(acquiring.body)).toBe(StatusCodes.OK);
        expect(confirming.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("refuses acquiring before a type is chosen", async () => {
        const response = await request(app)
            .patch(artworkOf(1))
            .set("Cookie", artworker.cookie)
            .send({ status: "acquiring" });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("reaches confirming for AI artwork once it has a link", async () => {
        const response = await request(app)
            .patch(artworkOf(2))
            .set("Cookie", artworker.cookie)
            .send({ type: "ai", status: "confirming", ai: { url: "https://example.com/art.png" } });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    });

    it("clears a type sent empty, keeping no type on the record", async () => {
        await request(app)
            .patch(artworkOf(3))
            .set("Cookie", artworker.cookie)
            .send({ type: "ai", status: "acquiring" });

        const response = await request(app)
            .patch(artworkOf(3))
            .set("Cookie", artworker.cookie)
            .send({ type: "", status: "pending" });
        const [slot] = await dataService.slots.read({ project: PROJECT, number: 3 });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(slot.statuses.artwork).not.toHaveProperty("type");
        expect(slot.statuses.artwork.status).toBe("pending");
    });

    it("refuses an empty type anywhere but the artwork lane's own route", async () => {
        const slotEditor = await asUser([Permission.EDIT_SLOTS, Permission.READ_SLOTS]);

        const response = await request(app)
            .patch(`/api/v1/projects/${PROJECT}/slots/4`)
            .set("Cookie", slotEditor.cookie)
            .send({ statuses: { artwork: { type: "" } } });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});
