import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, seedLiveSlot, seedProject, startApp } from "../helpers";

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

        expect(created.status).toBe(StatusCodes.CREATED);
        expect(created.body).toMatchObject({ name: "Test Artist" });

        const read = await request(app).get(`/api/v1/artists/${created.body.id}`).set("Cookie", cookie);

        expect(read.status).toBe(StatusCodes.OK);
        expect(read.body).toMatchObject({ id: created.body.id, name: "Test Artist" });
    });
});

describe("DELETE /api/v1/artists/:id", () => {
    const PROJECT = 90;

    async function credit(number: number, artist: string) {
        await internalContextMiddleware(async () => {
            const [slot] = await dataService.slots.read({ project: PROJECT, number });
            slot.statuses.artwork = { ...slot.statuses.artwork, type: "commissioned", commissioned: { artist } };
            await dataService.slots.update(slot);
        });
    }

    async function createArtist(cookie: string, name: string) {
        const response = await request(app).post("/api/v1/artists").set("Cookie", cookie).send({ name });
        return response.body.id as string;
    }

    beforeAll(async () => {
        await seedProject(PROJECT);
        await seedLiveSlot(PROJECT, 1);
        await seedLiveSlot(PROJECT, 2);
    });

    it("refuses removing an artist still credited on an artwork", async () => {
        const { cookie } = await asUser([Permission.EDIT_ARTISTS]);
        const id = await createArtist(cookie, "Credited Artist");
        await credit(1, id);

        const response = await request(app).delete(`/api/v1/artists/${id}`).set("Cookie", cookie);

        expect(response.status).toBe(StatusCodes.CONFLICT);
        expect(response.body.message).toContain("still credited");
    });

    it("ignores the credit on the card the caller is clearing, but no other", async () => {
        const { cookie } = await asUser([Permission.EDIT_ARTISTS]);
        const id = await createArtist(cookie, "Twice Credited Artist");
        await credit(1, id);
        await credit(2, id);

        const refused = await request(app)
            .delete(`/api/v1/artists/${id}`)
            .query({ project: PROJECT, number: 1 })
            .set("Cookie", cookie);

        expect(refused.status).toBe(StatusCodes.CONFLICT);

        await credit(2, "someone-else");
        const removed = await request(app)
            .delete(`/api/v1/artists/${id}`)
            .query({ project: PROJECT, number: 1 })
            .set("Cookie", cookie);

        expect(removed.status).toBe(StatusCodes.NO_CONTENT);
        expect(await dataService.artists.read({ id })).toEqual([]);
    });

    it("answers 404 for an artist which does not exist", async () => {
        const { cookie } = await asUser([Permission.EDIT_ARTISTS]);

        const response = await request(app).delete("/api/v1/artists/missing").set("Cookie", cookie);

        expect(response.status).toBe(StatusCodes.NOT_FOUND);
    });
});
