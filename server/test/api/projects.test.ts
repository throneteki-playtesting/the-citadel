import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let manager: TestUser;

const MANAGER_PERMISSIONS = [
    Permission.CREATE_PROJECTS,
    Permission.EDIT_PROJECTS,
    Permission.DELETE_PROJECTS,
    Permission.ARCHIVE_PROJECTS,
    Permission.READ_PROJECTS,
    Permission.READ_ARCHIVED_PROJECTS,
    Permission.READ_SLOTS
];

function projectBody(number: number, overrides: Record<string, unknown> = {}) {
    return {
        number,
        name: `Project ${number}`,
        code: `P${number}`,
        active: true,
        draft: false,
        type: "cycle",
        version: 1,
        ...overrides
    };
}

async function createProject(number: number, overrides: Record<string, unknown> = {}, as = manager) {
    return await request(app).post("/api/v1/projects").set("Cookie", as.cookie).send(projectBody(number, overrides));
}

beforeAll(async () => {
    app = await startApp();
    manager = await asUser(MANAGER_PERMISSIONS);
});

describe("creating a project", () => {
    it("starts its card counts at zero and its releases empty, whatever the body says", async () => {
        const response = await createProject(10, { cardCount: { stark: 40 }, releases: [{ code: "X" }] });

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body.cardCount.stark).toBe(0);
        expect(response.body.releases).toEqual([]);
    });

    it("refuses a number, name or code already taken", async () => {
        await createProject(11);

        const sameNumber = await createProject(11, { name: "Other", code: "OTHER" });
        const sameCode = await createProject(12, { code: "P11" });

        expect(sameNumber.status).toBe(StatusCodes.CONFLICT);
        expect(sameCode.status).toBe(StatusCodes.CONFLICT);
    });

    it("opens the slots a draft asks for", async () => {
        const created = await createProject(13, { draft: true, active: false, slotCounts: { stark: 2, tyrell: 1 } });
        expect(created.status).toBe(StatusCodes.OK);

        const slots = await request(app).get("/api/v1/projects/13/slots").set("Cookie", manager.cookie);

        expect(slots.status).toBe(StatusCodes.OK);
        expect(slots.body.items.map((slot: { faction: string }) => slot.faction).sort()).toEqual([
            "stark",
            "stark",
            "tyrell"
        ]);
    });

    it("refuses owners from somebody who may create projects but not edit them", async () => {
        const creator = await asUser([Permission.CREATE_PROJECTS]);

        const response = await createProject(14, { owners: [creator.user.discordId] }, creator);

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });
});

describe("editing a project", () => {
    it("keeps the card counts and releases the server maintains", async () => {
        await createProject(20);

        const response = await request(app)
            .put("/api/v1/projects/20")
            .set("Cookie", manager.cookie)
            .send(projectBody(20, { name: "Renamed", cardCount: { stark: 99 } }));

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body.name).toBe("Renamed");
        expect(response.body.cardCount.stark).toBe(0);
    });

    it("refuses slot counts once a project is no longer a draft", async () => {
        await createProject(21);

        const response = await request(app)
            .put("/api/v1/projects/21")
            .set("Cookie", manager.cookie)
            .send(projectBody(21, { slotCounts: { stark: 1 } }));

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("refuses to edit an archived project", async () => {
        await createProject(22);
        await request(app).post("/api/v1/projects/22/archive").set("Cookie", manager.cookie);

        const response = await request(app)
            .put("/api/v1/projects/22")
            .set("Cookie", manager.cookie)
            .send(projectBody(22, { name: "Too late" }));

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("answers 404 for a project which does not exist", async () => {
        const response = await request(app)
            .put("/api/v1/projects/29")
            .set("Cookie", manager.cookie)
            .send(projectBody(29));

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});

describe("archiving and deleting", () => {
    it("archives an active project once", async () => {
        await createProject(30);

        const archived = await request(app).post("/api/v1/projects/30/archive").set("Cookie", manager.cookie);
        const again = await request(app).post("/api/v1/projects/30/archive").set("Cookie", manager.cookie);

        expect(archived.status).toBe(StatusCodes.OK);
        expect(archived.body.active).toBe(false);
        expect(again.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("refuses to archive a draft, which is deleted instead", async () => {
        await createProject(31, { draft: true, active: false });

        const response = await request(app).post("/api/v1/projects/31/archive").set("Cookie", manager.cookie);

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("refuses to delete an active project, which is archived instead", async () => {
        await createProject(32);

        const response = await request(app).delete("/api/v1/projects/32").set("Cookie", manager.cookie);

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("deletes a draft along with its slots", async () => {
        await createProject(33, { draft: true, active: false, slotCounts: { stark: 2 } });

        const deleted = await request(app).delete("/api/v1/projects/33").set("Cookie", manager.cookie);
        const read = await request(app).get("/api/v1/projects/33").set("Cookie", manager.cookie);
        const slots = await request(app).get("/api/v1/projects/33/slots").set("Cookie", manager.cookie);

        expect(deleted.status).toBe(StatusCodes.OK);
        expect(read.status).toBe(StatusCodes.NOT_FOUND);
        expect(slots.status).toBe(StatusCodes.NOT_FOUND);
    });
});

describe("reading projects", () => {
    beforeAll(async () => {
        await createProject(40);
        await createProject(41);
        await request(app).post("/api/v1/projects/41/archive").set("Cookie", manager.cookie);
    });

    it("shows an archived project only to those who may read archived projects", async () => {
        const reader = await asUser([Permission.READ_PROJECTS]);

        const asReader = await request(app).get("/api/v1/projects/41").set("Cookie", reader.cookie);
        const asManager = await request(app).get("/api/v1/projects/41").set("Cookie", manager.cookie);

        expect(asReader.status).toBe(StatusCodes.FORBIDDEN);
        expect(asManager.status).toBe(StatusCodes.OK);
    });

    it("lists only active projects to those who may not read archived ones", async () => {
        const reader = await asUser([Permission.READ_PROJECTS]);

        const response = await request(app).get("/api/v1/projects").set("Cookie", reader.cookie);
        const numbers = response.body.items.map((project: { number: number }) => project.number);

        expect(numbers).toContain(40);
        expect(numbers).not.toContain(41);
    });

    it("lists a draft to its owner, who need not read archived projects", async () => {
        const owner = await asUser([Permission.READ_PROJECTS]);
        await createProject(42, { draft: true, active: false, owners: [owner.user.discordId] });

        const response = await request(app).get("/api/v1/projects").set("Cookie", owner.cookie);
        const numbers = response.body.items.map((project: { number: number }) => project.number);

        expect(numbers).toContain(42);
    });

    it("answers a request for archived projects with only those the caller owns", async () => {
        const reader = await asUser([Permission.READ_PROJECTS]);
        const filter = encodeURIComponent(JSON.stringify({ active: false }));

        const response = await request(app).get(`/api/v1/projects?filter=${filter}`).set("Cookie", reader.cookie);

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body.items).toEqual([]);
    });
});
