import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let admin: TestUser;
let owner: TestUser;
let stranger: TestUser;

async function createIntegration(body: object) {
    const response = await request(app).post("/api/v1/integrations").set("Cookie", admin.cookie).send(body);
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.CREATED);
    return response.body as { token: string; integration: { id: string } & Record<string, unknown> };
}

beforeAll(async () => {
    app = await startApp();
    admin = await asUser([
        Permission.CREATE_INTEGRATIONS,
        Permission.EDIT_INTEGRATIONS,
        Permission.READ_INTEGRATIONS,
        Permission.DELETE_INTEGRATIONS,
        Permission.REFRESH_INTEGRATION_TOKENS,
        Permission.READ_PROJECTS
    ]);
    owner = await asUser([]);
    stranger = await asUser([]);
});

describe("integration tokens", () => {
    it("never hands back the token's hash, and the token signs requests in with the integration's permissions", async () => {
        const { token, integration } = await createIntegration({
            name: "Reader",
            permissions: [Permission.READ_PROJECTS]
        });

        expect(integration).not.toHaveProperty("tokenHash");

        const admitted = await request(app).get("/api/v1/projects").set("Authorization", `Bearer ${token}`);
        const refused = await request(app).get("/api/v1/artists").set("Authorization", `Bearer ${token}`);

        expect(admitted.status).toBe(StatusCodes.OK);
        expect(refused.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("refuses a token which does not belong to any integration", async () => {
        const response = await request(app).get("/api/v1/projects").set("Authorization", "Bearer not-a-token");

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("refuses the token of a disabled integration", async () => {
        const { token } = await createIntegration({
            name: "Disabled",
            enabled: false,
            permissions: [Permission.READ_PROJECTS]
        });

        const response = await request(app).get("/api/v1/projects").set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("stops accepting the old token once it is recycled", async () => {
        const { token, integration } = await createIntegration({
            name: "Recycled",
            permissions: [Permission.READ_PROJECTS]
        });

        const recycled = await request(app)
            .post(`/api/v1/integrations/${integration.id}/token`)
            .set("Cookie", admin.cookie);
        const withOld = await request(app).get("/api/v1/projects").set("Authorization", `Bearer ${token}`);
        const withNew = await request(app)
            .get("/api/v1/projects")
            .set("Authorization", `Bearer ${recycled.body.token}`);

        expect(recycled.status, JSON.stringify(recycled.body)).toBe(StatusCodes.OK);
        expect(withOld.status).toBe(StatusCodes.UNAUTHORIZED);
        expect(withNew.status).toBe(StatusCodes.OK);
    });
});

describe("owned integrations", () => {
    it("shows an owner only the integrations they own", async () => {
        const { integration } = await createIntegration({ name: "Owned", ownerIds: [owner.user.discordId] });

        const asOwner = await request(app).get("/api/v1/integrations").set("Cookie", owner.cookie);
        const asStranger = await request(app).get("/api/v1/integrations").set("Cookie", stranger.cookie);

        expect(asOwner.body.items.map((item: { id: string }) => item.id)).toEqual([integration.id]);
        expect(asStranger.body.items).toEqual([]);
    });

    it("lets an owner rename their integration, but not change its permissions", async () => {
        const { integration } = await createIntegration({
            name: "Limited",
            ownerIds: [owner.user.discordId],
            permissions: [Permission.READ_PROJECTS]
        });

        const response = await request(app)
            .put(`/api/v1/integrations/${integration.id}`)
            .set("Cookie", owner.cookie)
            .send({ name: "Renamed", ownerIds: [owner.user.discordId], permissions: [] });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body).toMatchObject({ name: "Renamed", permissions: [Permission.READ_PROJECTS] });
    });

    it("refuses somebody who neither owns an integration nor may edit any", async () => {
        const { integration } = await createIntegration({ name: "Not Theirs", ownerIds: [owner.user.discordId] });

        const edit = await request(app)
            .put(`/api/v1/integrations/${integration.id}`)
            .set("Cookie", stranger.cookie)
            .send({ name: "Taken" });
        const recycle = await request(app)
            .post(`/api/v1/integrations/${integration.id}/token`)
            .set("Cookie", stranger.cookie);

        expect(edit.status).toBe(StatusCodes.FORBIDDEN);
        expect(recycle.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("lets an owner recycle their own token", async () => {
        const { integration } = await createIntegration({ name: "Self Service", ownerIds: [owner.user.discordId] });

        const response = await request(app)
            .post(`/api/v1/integrations/${integration.id}/token`)
            .set("Cookie", owner.cookie);

        expect(response.status).toBe(StatusCodes.OK);
        expect(response.body.token).toEqual(expect.any(String));
    });
});
