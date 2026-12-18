import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, startApp } from "../helpers";

let app: Express;

beforeAll(async () => {
    app = await startApp();
});

describe("POST /api/v1/artists", () => {
    it("refuses a request with no session", async () => {
        const response = await request(app).post("/api/v1/artists").send({ name: "Nobody" });

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("refuses a user without EDIT_ARTISTS", async () => {
        const { cookie } = await asUser([Permission.READ_ARTISTS]);

        const response = await request(app).post("/api/v1/artists").set("Cookie", cookie).send({ name: "Nobody" });

        expect(response.status).toBe(StatusCodes.FORBIDDEN);
    });

    it("rejects an artist with no name", async () => {
        const { cookie } = await asUser([Permission.EDIT_ARTISTS]);

        const response = await request(app).post("/api/v1/artists").set("Cookie", cookie).send({});

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });

    it("creates an artist which can then be read back", async () => {
        const { cookie } = await asUser([Permission.EDIT_ARTISTS, Permission.READ_ARTISTS]);

        const created = await request(app).post("/api/v1/artists").set("Cookie", cookie).send({ name: "Test Artist" });

        expect(created.status).toBe(StatusCodes.OK);
        expect(created.body).toMatchObject({ name: "Test Artist" });

        const read = await request(app).get(`/api/v1/artists/${created.body.id}`).set("Cookie", cookie);

        expect(read.status).toBe(StatusCodes.OK);
        expect(read.body).toMatchObject({ id: created.body.id, name: "Test Artist" });
    });
});
