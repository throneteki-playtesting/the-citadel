import { beforeAll, describe, expect, it } from "vitest";
import request, { Response } from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { IMPERSONATION_COOKIE } from "@/middleware/cookies";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let admin: TestUser;
let target: TestUser;

const ROLE_ID = "test-role";

// The session cookie together with the impersonation cookie the response set
function impersonating(as: TestUser, response: Response) {
    const cookies = [response.headers["set-cookie"]].flat() as string[];
    const impersonation = cookies.find((cookie) => cookie.startsWith(`${IMPERSONATION_COOKIE}=`))!;
    return [as.cookie, impersonation.split(";")[0]];
}

function me(cookies: string[]) {
    return request(app).get("/api/v1/users/me").set("Cookie", cookies);
}

beforeAll(async () => {
    app = await startApp();
    admin = await asUser([
        Permission.IMPERSONATE_USER,
        Permission.IMPERSONATE_ROLE,
        Permission.EDIT_ARTISTS,
        Permission.READ_LOGS
    ]);
    target = await asUser([Permission.READ_PROJECTS]);
    await internalContextMiddleware(() =>
        dataService.roles.create({
            discordId: ROLE_ID,
            active: true,
            name: "Test Role",
            color: 0,
            position: 1,
            hoist: false,
            icon: null,
            unicodeEmoji: null,
            permissions: [Permission.READ_ARTISTS]
        })
    );
});

describe("impersonating a user", () => {
    it("sees the Citadel as that user, without being able to change anything", async () => {
        const started = await request(app)
            .post(`/api/v1/impersonation/user/${target.user.discordId}`)
            .set("Cookie", admin.cookie);
        const cookies = impersonating(admin, started);

        const self = await me(cookies);
        const write = await request(app).post("/api/v1/artists").set("Cookie", cookies).send({ name: "Nope" });
        const again = await request(app).post(`/api/v1/impersonation/role/${ROLE_ID}`).set("Cookie", cookies);

        expect(started.status, JSON.stringify(started.body)).toBe(StatusCodes.OK);
        expect(self.body).toMatchObject({
            discordId: target.user.discordId,
            permissions: [Permission.READ_PROJECTS],
            impersonation: { type: "user", realUser: { id: admin.user.discordId } }
        });
        expect(write.status).toBe(StatusCodes.FORBIDDEN);
        expect(again.status).toBe(StatusCodes.CONFLICT);
    });

    it("ends with stop, and with the impersonator losing the permission to do it", async () => {
        const impersonator = await asUser([Permission.IMPERSONATE_USER]);
        const started = await request(app)
            .post(`/api/v1/impersonation/user/${target.user.discordId}`)
            .set("Cookie", impersonator.cookie);
        const cookies = impersonating(impersonator, started);

        await internalContextMiddleware(() =>
            dataService.users.update({ ...impersonator.user, permissions: [] }, false)
        );
        const afterLosing = await me(cookies);
        const stopped = await request(app).post("/api/v1/impersonation/stop").set("Cookie", cookies);

        expect(afterLosing.body.discordId).toBe(impersonator.user.discordId);
        expect(afterLosing.body.impersonation).toBeUndefined();
        expect(stopped.status).toBe(StatusCodes.OK);
        expect([stopped.headers["set-cookie"]].flat().join()).toContain(`${IMPERSONATION_COOKIE}=;`);
    });

    it("refuses impersonating yourself, somebody unknown, or anybody without the permission", async () => {
        const self = await request(app)
            .post(`/api/v1/impersonation/user/${admin.user.discordId}`)
            .set("Cookie", admin.cookie);
        const unknown = await request(app).post("/api/v1/impersonation/user/nobody").set("Cookie", admin.cookie);
        const unpermitted = await request(app)
            .post(`/api/v1/impersonation/user/${admin.user.discordId}`)
            .set("Cookie", target.cookie);

        expect(self.status).toBe(StatusCodes.UNPROCESSABLE_ENTITY);
        expect(unknown.status).toBe(StatusCodes.NOT_FOUND);
        expect(unpermitted.status).toBe(StatusCodes.FORBIDDEN);
    });
});

describe("impersonating a role", () => {
    it("keeps who you are, with only the role's permissions", async () => {
        const started = await request(app).post(`/api/v1/impersonation/role/${ROLE_ID}`).set("Cookie", admin.cookie);
        const cookies = impersonating(admin, started);

        const self = await me(cookies);
        const allowed = await request(app).get("/api/v1/artists").set("Cookie", cookies);
        const refused = await request(app).get("/api/v1/logs").set("Cookie", cookies);

        expect(self.body).toMatchObject({
            discordId: admin.user.discordId,
            permissions: [],
            impersonation: { type: "role", target: { id: ROLE_ID } }
        });
        expect(allowed.status).toBe(StatusCodes.OK);
        expect(refused.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("answers 404 for a role which does not exist", async () => {
        const response = await request(app).post("/api/v1/impersonation/role/missing").set("Cookie", admin.cookie);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});
