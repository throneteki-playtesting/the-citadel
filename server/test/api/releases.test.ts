import { beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { IProjectRelease } from "common/models/projects";
import { dataService } from "@/services";
import { internalContextMiddleware } from "@/middleware/auth";
import { asUser, seedLiveSlot, seedProject, startApp, TestUser } from "../helpers";

let app: Express;
let manager: TestUser;

const PROJECT = 80;

function releasesPath(project = PROJECT) {
    return `/api/v1/projects/${project}/releases`;
}

async function createRelease(code: string, count = 2, project = PROJECT) {
    const response = await request(app)
        .post(releasesPath(project))
        .set("Cookie", manager.cookie)
        .send({ code, name: `Pack ${code}`, slots: [{ faction: "stark", count }] });
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
    return response.body.releases.find((release: IProjectRelease) => release.code === code) as IProjectRelease;
}

async function place(slot: number, code: string, position: number, project = PROJECT) {
    const response = await request(app)
        .patch(`/api/v1/projects/${project}/slots/${slot}/release`)
        .set("Cookie", manager.cookie)
        .send({ code, position });
    expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
}

async function slotRelease(slot: number, project = PROJECT) {
    const [stored] = await dataService.slots.read({ project, number: slot });
    return stored.release;
}

async function markReleased(code: string, project = PROJECT) {
    await internalContextMiddleware(async () => {
        const [stored] = await dataService.projects.read({ number: project });
        stored.releases = stored.releases.map((release) =>
            release.code === code ? { ...release, status: "released", releasedDate: "2026-01-01" } : release
        );
        await dataService.projects.update(stored);
    });
}

beforeAll(async () => {
    app = await startApp();
    await seedProject(PROJECT);
    for (const number of [1, 2, 3, 4]) {
        await seedLiveSlot(PROJECT, number);
    }
    manager = await asUser([
        Permission.READ_PROJECTS,
        Permission.CREATE_RELEASES,
        Permission.EDIT_RELEASES,
        Permission.DELETE_RELEASES,
        Permission.EDIT_SLOTS
    ]);
});

describe("creating releases", () => {
    it("numbers each new release after the last, and works out its capacity from its slots", async () => {
        const first = await createRelease("R1", 2);
        const second = await createRelease("R2", 3);

        expect(first).toMatchObject({ number: 1, capacity: 2, status: "planning" });
        expect(second).toMatchObject({ number: 2, capacity: 3 });
    });

    it("refuses a code the project already has", async () => {
        const response = await request(app)
            .post(releasesPath())
            .set("Cookie", manager.cookie)
            .send({ code: "R1", name: "Again", slots: [{ faction: "stark", count: 1 }] });

        expect(response.status).toBe(StatusCodes.CONFLICT);
    });

    it("refuses a release with no room for a card", async () => {
        const response = await request(app)
            .post(releasesPath())
            .set("Cookie", manager.cookie)
            .send({ code: "EMPTY", name: "Empty", slots: [{ faction: "stark", count: 0 }] });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("reordering releases", () => {
    it("renumbers the releases in the order given", async () => {
        const response = await request(app)
            .patch(`${releasesPath()}/reorder`)
            .set("Cookie", manager.cookie)
            .send({ codes: ["R2", "R1"] });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        const numbers = Object.fromEntries(
            response.body.releases.map((release: IProjectRelease) => [release.code, release.number])
        );
        expect(numbers).toEqual({ R2: 1, R1: 2 });
    });

    it("refuses a list which leaves a release out", async () => {
        const response = await request(app)
            .patch(`${releasesPath()}/reorder`)
            .set("Cookie", manager.cookie)
            .send({ codes: ["R1"] });

        expect(response.status).toBe(StatusCodes.BAD_REQUEST);
    });
});

describe("editing a release", () => {
    it("evicts the cards which no longer fit when a release shrinks", async () => {
        await createRelease("SHRINK", 2);
        await place(1, "SHRINK", 1);
        await place(2, "SHRINK", 2);

        const response = await request(app)
            .put(`${releasesPath()}/SHRINK`)
            .set("Cookie", manager.cookie)
            .send({ code: "SHRINK", name: "Pack SHRINK", slots: [{ faction: "stark", count: 1 }] });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.evictedSlots.map((slot: { number: number }) => slot.number)).toEqual([2]);
        expect(await slotRelease(1)).toMatchObject({ code: "SHRINK", position: 1 });
        expect(await slotRelease(2)).toBeUndefined();
    });

    it("carries a new code onto every card placed in the release", async () => {
        const response = await request(app)
            .put(`${releasesPath()}/SHRINK`)
            .set("Cookie", manager.cookie)
            .send({ code: "RENAMED", name: "Pack SHRINK", slots: [{ faction: "stark", count: 1 }] });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(await slotRelease(1)).toMatchObject({ code: "RENAMED", position: 1 });
    });
});

describe("deleting a release", () => {
    it("returns the release's cards to the development pool", async () => {
        await createRelease("GONE", 1);
        await place(3, "GONE", 1);

        const response = await request(app).delete(`${releasesPath()}/GONE`).set("Cookie", manager.cookie);

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        expect(response.body.project.releases.map((release: IProjectRelease) => release.code)).not.toContain("GONE");
        expect(await slotRelease(3)).toBeUndefined();
    });
});

describe("published releases", () => {
    const LOCKED_PROJECT = 81;

    beforeAll(async () => {
        await seedProject(LOCKED_PROJECT);
        await seedLiveSlot(LOCKED_PROJECT, 1);
        await createRelease("P1", 1, LOCKED_PROJECT);
        await createRelease("P2", 2, LOCKED_PROJECT);
        await place(1, "P2", 1, LOCKED_PROJECT);
    });

    it("refuses publishing a release while an earlier one is unpublished", async () => {
        const response = await request(app)
            .post(`${releasesPath(LOCKED_PROJECT)}/P2/publish`)
            .set("Cookie", manager.cookie)
            .send({ releasedDate: "2026-02-01" });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(response.body.message).toContain('"P1" must be published first');
    });

    it("refuses publishing a release with positions still empty", async () => {
        await markReleased("P1", LOCKED_PROJECT);

        const response = await request(app)
            .post(`${releasesPath(LOCKED_PROJECT)}/P2/publish`)
            .set("Cookie", manager.cookie)
            .send({ releasedDate: "2026-02-01" });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(response.body.message).toContain("missing cards for position(s): 2");
    });

    it("refuses editing or deleting a release once it is released", async () => {
        const edit = await request(app)
            .put(`${releasesPath(LOCKED_PROJECT)}/P1`)
            .set("Cookie", manager.cookie)
            .send({ code: "P1", name: "Changed", slots: [{ faction: "stark", count: 1 }] });
        const remove = await request(app)
            .delete(`${releasesPath(LOCKED_PROJECT)}/P1`)
            .set("Cookie", manager.cookie);

        expect(edit.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(remove.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });

    it("refuses changing a release's capacity when a later release is already out", async () => {
        await createRelease("P3", 1, LOCKED_PROJECT);
        await markReleased("P2", LOCKED_PROJECT);
        await markReleased("P3", LOCKED_PROJECT);
        await internalContextMiddleware(async () => {
            const [stored] = await dataService.projects.read({ number: LOCKED_PROJECT });
            stored.releases = stored.releases.map((release) =>
                release.code === "P2" ? { ...release, status: "planning", releasedDate: undefined } : release
            );
            await dataService.projects.update(stored);
        });

        const response = await request(app)
            .put(`${releasesPath(LOCKED_PROJECT)}/P2`)
            .set("Cookie", manager.cookie)
            .send({ code: "P2", name: "Pack P2", slots: [{ faction: "stark", count: 3 }] });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(response.body.message).toContain('"P3" is already released');
    });
});

describe("publishing a release", () => {
    const PUBLISH_PROJECT = 82;

    // The image check is a HEAD request to the release image host
    function imagesFound(found: boolean) {
        vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: found ? 200 : 404 }));
    }

    beforeAll(async () => {
        await seedProject(PUBLISH_PROJECT);
        await seedLiveSlot(PUBLISH_PROJECT, 1);
        await internalContextMiddleware(async () => {
            const [slot] = await dataService.slots.read({ project: PUBLISH_PROJECT, number: 1 });
            slot.statuses.artwork = { status: "confirming", type: "ai", ai: { url: "https://example.com/art.png" } };
            await dataService.slots.update(slot);
        });
        await createRelease("FIRST", 1, PUBLISH_PROJECT);
        await place(1, "FIRST", 1, PUBLISH_PROJECT);
    });

    it("refuses while a card's release image cannot be found", async () => {
        imagesFound(false);

        const response = await request(app)
            .post(`${releasesPath(PUBLISH_PROJECT)}/FIRST/publish`)
            .set("Cookie", manager.cookie)
            .send({ releasedDate: "2026-03-01" });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
        expect(response.body.message).toContain("Release image(s) could not be found");
    });

    it("locks the release, completes its slots and stamps each card with its printed number", async () => {
        imagesFound(true);

        const response = await request(app)
            .post(`${releasesPath(PUBLISH_PROJECT)}/FIRST/publish`)
            .set("Cookie", manager.cookie)
            .send({ releasedDate: "2026-03-01" });

        expect(response.status, JSON.stringify(response.body)).toBe(StatusCodes.OK);
        const release = response.body.project.releases.find((entry: IProjectRelease) => entry.code === "FIRST");
        expect(release).toMatchObject({ status: "released", releasedDate: "2026-03-01" });

        const [slot] = await dataService.slots.read({ project: PUBLISH_PROJECT, number: 1 });
        expect(slot.release).toMatchObject({ code: "FIRST", position: 1, released: true });
        expect(slot.statuses).toMatchObject({
            design: { status: "complete" },
            artwork: { status: "complete" },
            production: "complete"
        });

        const [card] = await dataService.cards.read({ project: PUBLISH_PROJECT, number: 1, latest: true });
        expect(card.released).toEqual({ code: "FIRST", number: 1 });
    });

    it("refuses publishing the same release twice", async () => {
        const response = await request(app)
            .post(`${releasesPath(PUBLISH_PROJECT)}/FIRST/publish`)
            .set("Cookie", manager.cookie)
            .send({ releasedDate: "2026-03-02" });

        expect(response.status).toBe(StatusCodes.NOT_ACCEPTABLE);
    });
});
