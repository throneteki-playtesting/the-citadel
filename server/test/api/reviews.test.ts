import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let reviewer: TestUser;
let otherReviewer: TestUser;
let moderator: TestUser;

const PROJECT = 70;
const REVIEWER = [Permission.MAKE_REVIEWS, Permission.READ_REVIEWS];

const statements = {
    boring: "somewhat disagree",
    competitive: "somewhat agree",
    creative: "strongly agree",
    balanced: "neither agree nor disagree",
    releasable: "somewhat agree"
};

function reviewBody(number: number, reviewerId: string) {
    return { reviewer: reviewerId, project: PROJECT, number, version: "1.0.0", played: 0, statements };
}

function reviewPath(number: number, reviewerId: string) {
    return `/api/v1/reviews/${PROJECT}/${number}/1.0.0/${reviewerId}`;
}

async function submit(as: TestUser, number: number) {
    const response = await request(app)
        .post("/api/v1/reviews")
        .set("Cookie", as.cookie)
        .send(reviewBody(number, as.user.discordId));
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return response.body;
}

// A newer version takes over as latest, so 1.0.0 is no longer the card in play
async function supersede(number: number) {
    await internalContextMiddleware(async () => {
        const [card] = await dataService.cards.read({ project: PROJECT, number, version: "1.0.0" });
        await dataService.cards.create({ ...card, version: "1.0.1" }, false);
    });
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    for (const number of [1, 2, 3, 4, 5]) {
        await seedLiveSlot(PROJECT, number);
    }
    reviewer = await asUser(REVIEWER);
    otherReviewer = await asUser(REVIEWER);
    moderator = await asUser([
        Permission.MAKE_REVIEWS,
        Permission.EDIT_REVIEWS,
        Permission.DELETE_REVIEWS,
        Permission.READ_REVIEWS
    ]);
});

describe("submitting a review", () => {
    it("accepts a reviewer's own review of the card in play", async () => {
        const review = await submit(reviewer, 1);

        expect(review).toMatchObject({ reviewer: reviewer.user.discordId, project: PROJECT, number: 1 });
    });

    it("refuses a review submitted in somebody else's name", async () => {
        const response = await request(app)
            .post("/api/v1/reviews")
            .set("Cookie", reviewer.cookie)
            .send(reviewBody(1, otherReviewer.user.discordId));

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("refuses a review of a version no longer in play, unless the reviewer holds EDIT_REVIEWS", async () => {
        await supersede(2);

        const asReviewer = await request(app)
            .post("/api/v1/reviews")
            .set("Cookie", reviewer.cookie)
            .send(reviewBody(2, reviewer.user.discordId));
        const asModerator = await request(app)
            .post("/api/v1/reviews")
            .set("Cookie", moderator.cookie)
            .send(reviewBody(2, reviewer.user.discordId));

        expect(asReviewer.status).toBe(StatusCodes.FORBIDDEN);
        expect(asModerator.status, JSON.stringify(asModerator.body)).toBe(StatusCodes.OK);
    });
});

describe("amending a review", () => {
    it("lets a reviewer amend their own, and EDIT_REVIEWS anybody's, but not another reviewer", async () => {
        await submit(reviewer, 3);
        const amended = { ...reviewBody(3, reviewer.user.discordId), played: 0, additional: "<p>Changed my mind</p>" };

        const asOther = await request(app)
            .put(reviewPath(3, reviewer.user.discordId))
            .set("Cookie", otherReviewer.cookie)
            .send(amended);
        const asReviewer = await request(app)
            .put(reviewPath(3, reviewer.user.discordId))
            .set("Cookie", reviewer.cookie)
            .send(amended);
        const asModerator = await request(app)
            .put(reviewPath(3, reviewer.user.discordId))
            .set("Cookie", moderator.cookie)
            .send(amended);

        expect(asOther.status).toBe(StatusCodes.FORBIDDEN);
        expect(asReviewer.status, JSON.stringify(asReviewer.body)).toBe(StatusCodes.OK);
        expect(asReviewer.body.additional).toBe("<p>Changed my mind</p>");
        expect(asModerator.status).toBe(StatusCodes.OK);
    });

    it("keeps the review under the reviewer the address names, whatever the body says", async () => {
        await submit(reviewer, 4);

        const response = await request(app)
            .put(reviewPath(4, reviewer.user.discordId))
            .set("Cookie", reviewer.cookie)
            .send(reviewBody(4, otherReviewer.user.discordId));

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.reviewer).toBe(reviewer.user.discordId);
    });

    it("refuses a reviewer amending their review once the card has moved on", async () => {
        await submit(reviewer, 5);
        await supersede(5);

        const response = await request(app)
            .put(reviewPath(5, reviewer.user.discordId))
            .set("Cookie", reviewer.cookie)
            .send(reviewBody(5, reviewer.user.discordId));

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });
});

describe("deleting a review", () => {
    it("lets a reviewer delete their own, and DELETE_REVIEWS anybody's, but not another reviewer", async () => {
        await submit(otherReviewer, 1);

        const asReviewer = await request(app)
            .delete(reviewPath(1, otherReviewer.user.discordId))
            .set("Cookie", reviewer.cookie);
        const asModerator = await request(app)
            .delete(reviewPath(1, otherReviewer.user.discordId))
            .set("Cookie", moderator.cookie);
        const own = await request(app).delete(reviewPath(1, reviewer.user.discordId)).set("Cookie", reviewer.cookie);

        expect(asReviewer.status).toBe(StatusCodes.FORBIDDEN);
        expect(asModerator.status).toBe(StatusCodes.OK);
        expect(own.status).toBe(StatusCodes.OK);
    });

    it("answers 404 for a review which does not exist", async () => {
        const response = await request(app)
            .delete(reviewPath(3, moderator.user.discordId))
            .set("Cookie", moderator.cookie);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});
