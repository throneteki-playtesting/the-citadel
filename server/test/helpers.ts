import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import Permission from "common/models/permissions";
import { Role, User } from "common/models/auth";
import { IProject } from "common/models/projects";
import { IPlaytestCard } from "common/models/cards";
import { DefaultSlotStatuses, ISlot } from "common/models/slots";
import { parseCardCode } from "common/utils";
import { IAuditable } from "common/models/shared";
import { dataService } from "@/services";
import { createApp } from "@/createApp";
import { internalContextMiddleware } from "@/middleware/auth";
import { ACCESS_TOKEN_COOKIE } from "@/middleware/cookies";
import { AccessTokenPayload } from "@/types";
import { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { StatusCodes } from "http-status-codes";
import { card, checklistJustifications, questions } from "./fixtures";

export async function startApp() {
    const [database, redis] = await dataService.ready;
    if (!database || !redis) {
        throw new Error("Test databases did not connect - is Docker running?");
    }
    return createApp();
}

// An active project, for the routes which load their project before checking what the caller may do
export async function seedProject(number: number, changes: Partial<IProject> = {}) {
    return await internalContextMiddleware(() =>
        dataService.projects.create({
            number,
            name: `Test Project ${number}`,
            code: `T${number}`,
            active: true,
            draft: false,
            type: "cycle",
            cardCount: {
                baratheon: 0,
                greyjoy: 0,
                lannister: 0,
                martell: 0,
                thenightswatch: 0,
                stark: 0,
                targaryen: 0,
                tyrell: 0,
                neutral: 0
            },
            version: 1,
            releases: [],
            ...changes
        } as IProject)
    );
}

// A live project's slot holding a released 1.0.0 location, as initialising leaves it - initialising itself needs
// every slot revealed through Discord, so the outcome is seeded rather than reached
export async function seedLiveSlot(project: number, number: number) {
    await internalContextMiddleware(async () => {
        await dataService.slots.create({
            project,
            number,
            faction: "stark",
            statuses: structuredClone(DefaultSlotStatuses)
        } as ISlot);
        const card: Omit<IPlaytestCard, keyof IAuditable> = {
            project,
            number,
            version: "1.0.0",
            code: parseCardCode(false, project, number),
            latest: true,
            draft: false,
            implemented: false,
            faction: "stark",
            name: `Seeded Location ${number}`,
            type: "location",
            loyal: false,
            cost: 1,
            unique: false,
            traits: [],
            text: "",
            illustrator: "",
            deckLimit: 3,
            quantity: 3
        };
        await dataService.cards.create(card as IPlaytestCard, false);
    });
}

export type TestUser = { user: User; cookie: string };

// A stored user holding exactly these permissions, and the session cookie which signs in as them
export async function asUser(permissions: Permission[] = []): Promise<TestUser> {
    const discordId = randomUUID();
    const user = await internalContextMiddleware(() =>
        dataService.users.create(
            {
                id: discordId,
                discordId,
                username: `user-${discordId.slice(0, 8)}`,
                displayname: "Test User",
                avatarUrl: "https://example.com/avatar.png",
                permissions,
                roles: []
            },
            false
        )
    );

    const payload: AccessTokenPayload = { discordId, expiresAt: new Date(Date.now() + 60 * 60 * 1000) };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: 60 * 60 });

    return { user, cookie: `${ACCESS_TOKEN_COOKIE}=${token}` };
}

export async function seedRole(changes: Partial<Role> = {}): Promise<Role> {
    const role: Role = {
        discordId: randomUUID(),
        active: true,
        name: "Test Role",
        color: 0,
        position: 1,
        hoist: false,
        icon: null,
        unicodeEmoji: null,
        permissions: [],
        ...changes
    };
    await internalContextMiddleware(() => dataService.roles.create(role));
    return role;
}

// A suggestion as its designer submits it, from the shared fixture
export async function submitSuggestion(app: Express, as: TestUser, questionChanges: object = {}) {
    const created = await request(app).post("/api/v1/suggestions").set("Cookie", as.cookie).send({ card });
    const submitted = await request(app)
        .put(`/api/v1/suggestions/${created.body.id}`)
        .set("Cookie", as.cookie)
        .send({ card, questions: { ...questions, ...questionChanges }, checklistJustifications });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(StatusCodes.OK);
    return submitted.body.id as string;
}
