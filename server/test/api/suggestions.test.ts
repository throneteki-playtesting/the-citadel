import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let designer: TestUser;
let otherDesigner: TestUser;
let editor: TestUser;
let approver: TestUser;
let reader: TestUser;

const MAKER = [Permission.MAKE_SUGGESTIONS, Permission.READ_SUGGESTIONS];

const card = {
    faction: "stark",
    name: "Test Ranger",
    type: "character",
    loyal: false,
    cost: 3,
    unique: false,
    strength: 3,
    icons: { military: true, intrigue: false, power: false },
    text: "<b>Reaction:</b> After you win a [military] challenge, draw 1 card."
};

const questions = { iconic: false, intendedGameModes: ["Joust"] };
// This card trips the pivot point balance rule, which a submission must answer for
const checklistJustifications = { pivotPointBalance: "Balanced by its cost" };

async function createDraft(as: TestUser, body: Record<string, unknown> = {}) {
    const response = await request(app)
        .post("/api/v1/suggestions")
        .set("Cookie", as.cookie)
        .send({ card, ...body });
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return response.body;
}

function save(as: TestUser, suggestion: { id: string }, cardChanges: Record<string, unknown> = {}) {
    return request(app)
        .put(`/api/v1/suggestions/${suggestion.id}`)
        .set("Cookie", as.cookie)
        .send({ card: { ...card, ...cardChanges }, questions, checklistJustifications });
}

async function submitted(as: TestUser) {
    const draft = await createDraft(as);
    const response = await save(as, draft);
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return response.body;
}

beforeAll(async () => {
    app = await startApp();
    designer = await asUser(MAKER);
    otherDesigner = await asUser(MAKER);
    editor = await asUser([Permission.EDIT_SUGGESTIONS, Permission.READ_SUGGESTIONS]);
    approver = await asUser([Permission.APPROVE_SUGGESTIONS, Permission.READ_SUGGESTIONS]);
    reader = await asUser([Permission.READ_SUGGESTIONS]);
});

describe("creating a suggestion", () => {
    it("always starts as a draft with no engagement, whatever the body says", async () => {
        const created = await createDraft(designer, {
            draft: false,
            legacy: true,
            _metadata: { engagement: { reactions: { someone: { type: "like" } } } }
        });

        expect(created.draft).toBe(true);
        expect(created.legacy).toBeUndefined();
        expect(created._metadata.engagement.reactions).toEqual({});
        expect(created.createdBy).toBe(designer.user.discordId);
    });

    it("works out the card's triggers itself rather than trusting the body", async () => {
        const created = await createDraft(designer, { derived: { triggerTypes: ["Forced Interrupt"], keywords: [] } });

        expect(created.derived.triggerTypes).toEqual(["Reaction:"]);
    });

    it("rejects a card missing what its type requires", async () => {
        const response = await request(app)
            .post("/api/v1/suggestions")
            .set("Cookie", designer.cookie)
            .send({ card: { ...card, strength: undefined } });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("saving and submitting", () => {
    it("lets the designer save their own draft, but not another designer", async () => {
        const draft = await createDraft(designer);
        const body = { card: { ...card, name: "Renamed Ranger" } };

        const asOther = await request(app)
            .put(`/api/v1/suggestions/${draft.id}/draft`)
            .set("Cookie", otherDesigner.cookie)
            .send(body);
        const asDesigner = await request(app)
            .put(`/api/v1/suggestions/${draft.id}/draft`)
            .set("Cookie", designer.cookie)
            .send(body);

        expect(asOther.status).toBe(StatusCodes.FORBIDDEN);
        expect(asDesigner.status).toBe(StatusCodes.OK);
        expect(asDesigner.body.card.name).toBe("Renamed Ranger");
        expect(asDesigner.body.draft).toBe(true);
    });

    it("lets EDIT_SUGGESTIONS save anybody's draft", async () => {
        const draft = await createDraft(designer);

        const response = await request(app)
            .put(`/api/v1/suggestions/${draft.id}/draft`)
            .set("Cookie", editor.cookie)
            .send({ card });

        expect(response.status).toBe(StatusCodes.OK);
    });

    it("submits a draft, which can then no longer be saved as one", async () => {
        const draft = await createDraft(designer);

        const submit = await save(designer, draft);
        const backToDraft = await request(app)
            .put(`/api/v1/suggestions/${draft.id}/draft`)
            .set("Cookie", designer.cookie)
            .send({ card });

        expect(submit.status).toBe(StatusCodes.OK);
        expect(submit.body.draft).toBe(false);
        expect(backToDraft.status).toBe(StatusCodes.BAD_REQUEST);
    });

    it("refuses a submission without a game mode", async () => {
        const draft = await createDraft(designer);

        const response = await request(app)
            .put(`/api/v1/suggestions/${draft.id}`)
            .set("Cookie", designer.cookie)
            .send({ card, questions: { iconic: false }, checklistJustifications });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("drafts stay private", () => {
    it("hides a draft from everybody but its designer", async () => {
        const draft = await createDraft(designer);

        const asDesigner = await request(app).get(`/api/v1/suggestions/${draft.id}`).set("Cookie", designer.cookie);
        const asReader = await request(app).get(`/api/v1/suggestions/${draft.id}`).set("Cookie", reader.cookie);

        expect(asDesigner.body.id).toBe(draft.id);
        expect(asReader.status).toBe(StatusCodes.NOT_FOUND);
    });

    it("answers a reaction to somebody else's draft as though it did not exist", async () => {
        const draft = await createDraft(designer);

        const response = await request(app)
            .post(`/api/v1/suggestions/${draft.id}/reaction`)
            .set("Cookie", reader.cookie)
            .send({ reactType: "like" });

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});

describe("reactions", () => {
    it("records a reader's reaction, and takes it back", async () => {
        const suggestion = await submitted(designer);

        const liked = await request(app)
            .post(`/api/v1/suggestions/${suggestion.id}/reaction`)
            .set("Cookie", reader.cookie)
            .send({ reactType: "like" });
        const cleared = await request(app)
            .delete(`/api/v1/suggestions/${suggestion.id}/reaction`)
            .set("Cookie", reader.cookie);

        expect(liked.status).toBe(StatusCodes.OK);
        expect(liked.body._metadata.engagement.reactions[reader.user.discordId].type).toBe("like");
        expect(cleared.status).toBe(StatusCodes.OK);
        expect(cleared.body._metadata.engagement.reactions[reader.user.discordId]).toBeUndefined();
    });

    it("refuses a designer reacting to their own suggestion", async () => {
        const suggestion = await submitted(designer);

        const response = await request(app)
            .post(`/api/v1/suggestions/${suggestion.id}/reaction`)
            .set("Cookie", designer.cookie)
            .send({ reactType: "like" });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("approval", () => {
    it("is kept through a change which leaves the card playing the same", async () => {
        const suggestion = await submitted(designer);
        await request(app).post(`/api/v1/suggestions/${suggestion.id}/approve`).set("Cookie", approver.cookie);

        const response = await save(designer, suggestion, { flavor: "Winter is coming." });

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body._metadata.engagement.approvedBy).toBe(approver.user.discordId);
    });

    it("is removed by a stat change, while reactions stand", async () => {
        const suggestion = await submitted(designer);
        await request(app)
            .post(`/api/v1/suggestions/${suggestion.id}/reaction`)
            .set("Cookie", reader.cookie)
            .send({ reactType: "like" });
        await request(app).post(`/api/v1/suggestions/${suggestion.id}/approve`).set("Cookie", approver.cookie);

        const response = await save(designer, suggestion, { cost: 4 });

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body._metadata.engagement.approvedBy).toBeUndefined();
        expect(response.body._metadata.engagement.reactions[reader.user.discordId].type).toBe("like");
    });

    it("can be withdrawn by hand", async () => {
        const suggestion = await submitted(designer);
        await request(app).post(`/api/v1/suggestions/${suggestion.id}/approve`).set("Cookie", approver.cookie);

        const response = await request(app)
            .delete(`/api/v1/suggestions/${suggestion.id}/approve`)
            .set("Cookie", approver.cookie);

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body._metadata.engagement.approvedBy).toBeUndefined();
    });
});

describe("deleting", () => {
    it("lets a designer delete their own suggestion, but not somebody else's", async () => {
        const suggestion = await submitted(designer);

        const asOther = await request(app)
            .delete(`/api/v1/suggestions/${suggestion.id}`)
            .set("Cookie", otherDesigner.cookie);
        const asDesigner = await request(app)
            .delete(`/api/v1/suggestions/${suggestion.id}`)
            .set("Cookie", designer.cookie);
        const read = await request(app).get(`/api/v1/suggestions/${suggestion.id}`).set("Cookie", designer.cookie);

        expect(asOther.status).toBe(StatusCodes.FORBIDDEN);
        expect(asDesigner.status).toBe(StatusCodes.OK);
        expect(read.status).toBe(StatusCodes.NOT_FOUND);
    });
});
