import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { Role } from "common/models/auth";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, startApp, TestUser } from "../helpers";

let app: Express;
let admin: TestUser;
let member: TestUser;

const role: Role = {
    discordId: "readers",
    active: true,
    name: "Readers",
    color: 0,
    position: 1,
    hoist: false,
    icon: null,
    unicodeEmoji: null,
    permissions: [Permission.READ_PROJECTS]
};

function saveRole(permissions: Permission[]) {
    return request(app)
        .put(`/api/v1/roles/${role.discordId}`)
        .set("Cookie", admin.cookie)
        .send({ ...role, permissions });
}

beforeAll(async () => {
    app = await startApp();
    admin = await asUser([Permission.EDIT_ROLES]);
    // Holds EDIT_PROJECTS directly, and the READ_PROJECTS it depends on only through the role
    member = await asUser([Permission.EDIT_PROJECTS]);
    await internalContextMiddleware(async () => {
        await dataService.roles.create(role);
        await dataService.users.update({ ...member.user, roles: [role] }, false);
    });
});

describe("editing a role", () => {
    it("reaches everybody holding it", async () => {
        const saved = await saveRole([Permission.READ_PROJECTS, Permission.READ_ARTISTS]);
        const asMember = await request(app).get("/api/v1/artists").set("Cookie", member.cookie);

        expect(saved.status, JSON.stringify(saved.body)).toBe(StatusCodes.OK);
        expect(asMember.status).toBe(StatusCodes.OK);
    });

    it("refuses taking away a permission somebody still depends on through it", async () => {
        const response = await saveRole([Permission.READ_ARTISTS]);

        expect(response.status).toBe(StatusCodes.UNPROCESSABLE_ENTITY);
        expect(response.body.message).toContain(
            `Cannot remove ${Permission.READ_PROJECTS} from role while Test User still requires it for ${Permission.EDIT_PROJECTS}`
        );
    });
});
