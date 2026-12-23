import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let reader: TestUser;

const PROJECT = 130;
const ARCHIVED = 131;
const developmentPath = (project = PROJECT) => `/api/v1/packs/${project}/development`;

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    await seedLiveSlot(PROJECT, 1);
    await seedProject(ARCHIVED, { active: false });
    reader = await asUser([Permission.READ_PROJECTS, Permission.READ_CARDS]);
});

describe("exporting a pack", () => {
    it("exports the latest cards of a project", async () => {
        const response = await request(app).get(developmentPath()).set("Cookie", reader.cookie);

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body.cards).toHaveLength(1);
    });

    it("exports a project to its owner, who needs no permission of their own", async () => {
        const owner = await asUser();
        await seedProject(132, { owners: [owner.user.discordId] });

        const response = await request(app).get(developmentPath(132)).set("Cookie", owner.cookie);

        expect(response.status).toBe(StatusCodes.OK);
    });

    it("refuses an archived project to those who may not read archived projects", async () => {
        const response = await request(app).get(developmentPath(ARCHIVED)).set("Cookie", reader.cookie);

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("exports an archived project to those who may read archived projects", async () => {
        const archivist = await asUser([
            Permission.READ_PROJECTS,
            Permission.READ_ARCHIVED_PROJECTS,
            Permission.READ_CARDS
        ]);

        const response = await request(app).get(developmentPath(ARCHIVED)).set("Cookie", archivist.cookie);

        expect(response.status).toBe(StatusCodes.OK);
    });
});
