import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let manager: TestUser;
let creator: TestUser;
let editor: TestUser;

const location = { faction: "stark", type: "location", loyal: false, cost: 1, unique: false };

async function createDraftProject(number: number, slotCounts: Record<string, number>) {
    const response = await request(app)
        .post("/api/v1/projects")
        .set("Cookie", manager.cookie)
        .send({
            number,
            name: `Draft ${number}`,
            code: `D${number}`,
            active: false,
            draft: true,
            type: "cycle",
            version: 1,
            slotCounts
        });
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.CREATED);
}

function saveDraft(as: TestUser, project: number, number: number, version: string, name: string) {
    return request(app)
        .put(`/api/v1/cards/${project}/${number}/draft`)
        .set("Cookie", as.cookie)
        .send({ project, number, version, name, ...location });
}

beforeAll(async () => {
    app = await startApp();
    manager = await asUser([
        Permission.CREATE_PROJECTS,
        Permission.READ_PROJECTS,
        Permission.READ_ARCHIVED_PROJECTS,
        Permission.READ_CARDS,
        Permission.READ_SLOTS,
        Permission.DELETE_CARDS
    ]);
    creator = await asUser([Permission.CREATE_CARDS]);
    editor = await asUser([Permission.EDIT_CARDS]);
});

describe("options in a draft project", () => {
    it("lets CREATE_CARDS add an option, numbered after those already there and preferred first", async () => {
        await createDraftProject(50, { stark: 1 });

        const first = await saveDraft(creator, 50, 1, "0.0.0", "First Option");
        const second = await saveDraft(creator, 50, 1, "0.0.0", "Second Option");
        const slot = await request(app).get("/api/v1/projects/50/slots/1").set("Cookie", manager.cookie);

        expect(first.status, JSON.stringify(first.body)).toBe(StatusCodes.OK);
        expect(first.body.version).toBe("0.0.1");
        expect(second.body.version).toBe("0.0.2");
        expect(slot.body.preferences).toEqual(["0.0.2", "0.0.1"]);
    });

    it("needs EDIT_CARDS to change an existing option, and CREATE_CARDS to add one", async () => {
        await createDraftProject(51, { stark: 1 });
        await saveDraft(creator, 51, 1, "0.0.0", "Original");

        const editByCreator = await saveDraft(creator, 51, 1, "0.0.1", "Changed");
        const editByEditor = await saveDraft(editor, 51, 1, "0.0.1", "Changed");
        const addByEditor = await saveDraft(editor, 51, 1, "0.0.0", "Another");

        expect(editByCreator.status).toBe(StatusCodes.FORBIDDEN);
        expect(editByEditor.status, JSON.stringify(editByEditor.body)).toBe(StatusCodes.OK);
        expect(editByEditor.body.name).toBe("Changed");
        expect(addByEditor.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("refuses a version outside 0.0.x while the project is a draft", async () => {
        await createDraftProject(52, { stark: 1 });

        const response = await saveDraft(creator, 52, 1, "1.0.0", "Too Soon");

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });

    it("deletes an option", async () => {
        await createDraftProject(53, { stark: 1 });
        await saveDraft(creator, 53, 1, "0.0.0", "Doomed");

        const deleted = await request(app).delete("/api/v1/cards/53/1/draft/0.0.1").set("Cookie", manager.cookie);
        const read = await request(app).get("/api/v1/cards/53/1/0.0.1").set("Cookie", manager.cookie);

        expect(deleted.status, JSON.stringify(deleted.body)).toBe(StatusCodes.NO_CONTENT);
        expect(read.body?.name).toBeUndefined();
    });
});

describe("drafts in other projects", () => {
    it("refuses a draft of a card the project does not have", async () => {
        await request(app)
            .post("/api/v1/projects")
            .set("Cookie", manager.cookie)
            .send({ number: 54, name: "Live", code: "L54", active: true, draft: false, type: "cycle", version: 1 });

        const response = await saveDraft(creator, 54, 1, "1.0.0", "Nowhere");

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("reading cards", () => {
    const latestOnly = encodeURIComponent(JSON.stringify({ latest: true }));

    it("lets READ_LATEST_CARDS read only latest cards", async () => {
        const reader = await asUser([Permission.READ_LATEST_CARDS]);

        const latest = await request(app).get(`/api/v1/cards?filter=${latestOnly}`).set("Cookie", reader.cookie);
        const everything = await request(app).get("/api/v1/cards").set("Cookie", reader.cookie);

        expect(latest.status).toBe(StatusCodes.OK);
        expect(everything.status).toBe(StatusCodes.FORBIDDEN);
    });
});
