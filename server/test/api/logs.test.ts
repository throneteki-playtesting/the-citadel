import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let auditor: TestUser;

beforeAll(async () => {
    app = await startApp();
    auditor = await asUser([Permission.READ_LOGS]);
});

describe("the activity log", () => {
    it("records what somebody did, and who did it", async () => {
        const editor = await asUser([Permission.EDIT_ARTISTS]);
        await request(app).post("/api/v1/artists").set("Cookie", editor.cookie).send({ name: "Logged Artist" });

        const response = await request(app)
            .get("/api/v1/logs")
            .query({ filter: JSON.stringify({ action: "artist.created" }) })
            .set("Cookie", auditor.cookie);

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.items).toHaveLength(1);
        expect(response.body.items[0]).toMatchObject({
            action: "artist.created",
            principal: { id: editor.user.discordId }
        });
    });
});
