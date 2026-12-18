import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let lookup: TestUser;
let someone: TestUser;

beforeAll(async () => {
    app = await startApp();
    lookup = await asUser([Permission.READ_USER]);
    someone = await asUser([Permission.READ_PROJECTS]);
});

describe("reading users", () => {
    it("answers who is signed in", async () => {
        const response = await request(app).get("/api/v1/users/me").set("Cookie", someone.cookie);

        expect(response.body).toMatchObject({
            discordId: someone.user.discordId,
            permissions: [Permission.READ_PROJECTS]
        });
    });

    it("lets READ_USER look up named people, but not list everybody", async () => {
        const named = await request(app)
            .get("/api/v1/users")
            .query({ filter: JSON.stringify({ discordId: someone.user.discordId }) })
            .set("Cookie", lookup.cookie);
        const several = await request(app)
            .get("/api/v1/users")
            .query({ filter: JSON.stringify({ discordId: { $in: [someone.user.discordId, lookup.user.discordId] } }) })
            .set("Cookie", lookup.cookie);
        const everybody = await request(app).get("/api/v1/users").set("Cookie", lookup.cookie);
        const searched = await request(app)
            .get("/api/v1/users")
            .query({ filter: JSON.stringify({ displayname: "Test User" }) })
            .set("Cookie", lookup.cookie);

        expect(named.status, JSON.stringify(named.body)).toBe(StatusCodes.OK);
        expect(named.body.items.map((user: { discordId: string }) => user.discordId)).toEqual([someone.user.discordId]);
        expect(several.status, JSON.stringify(several.body)).toBe(StatusCodes.OK);
        expect(several.body.items).toHaveLength(2);
        expect(everybody.status).toBe(StatusCodes.FORBIDDEN);
        expect(searched.status).toBe(StatusCodes.FORBIDDEN);
    });
});

describe("editing a user", () => {
    it("keeps the user the address names, whatever the body says", async () => {
        const editor = await asUser([Permission.EDIT_USERS]);

        const response = await request(app)
            .put(`/api/v1/users/${someone.user.discordId}`)
            .set("Cookie", editor.cookie)
            .send({
                ...someone.user,
                discordId: "somebody-else",
                avatarUrl: "https://example.com/avatar.png",
                permissions: [Permission.READ_PROJECTS]
            });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.discordId).toBe(someone.user.discordId);
    });
});
