import { beforeAll, describe, expect, it } from "vitest";
import request, { Response } from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import Permission from "common/models/permissions";
import { asUser, seedProject, startApp } from "../helpers";
import { mountedRoutes } from "../routes";
import { MISSING_PROJECT, RouteAccess, routeAccess, SEEDED_PROJECT } from "./routeAccess";

const SAMPLE_ID = "00000000-0000-4000-8000-000000000000";

// Values which pass each route's parameter validation, so the permission check is what answers
const SAMPLE_PARAMS: Record<string, string | number> = {
    project: MISSING_PROJECT,
    number: 1,
    version: "1.0.0",
    slot: 1,
    inquiry: 1,
    code: "TST",
    id: SAMPLE_ID,
    suggestion: SAMPLE_ID,
    identifier: "1",
    threadId: "1",
    roleId: "1",
    discordId: "1",
    reviewer: "1"
};

function urlFor({ path, params }: RouteAccess) {
    return path.replace(/:(\w+)\??/g, (_match, name: string) => {
        const value = params?.[name] ?? SAMPLE_PARAMS[name];
        if (value === undefined) {
            throw new Error(`No sample value for :${name} in ${path}`);
        }
        return String(value);
    });
}

let app: Express;

beforeAll(async () => {
    app = await startApp();
    await seedProject(SEEDED_PROJECT);
});

function send(entry: RouteAccess, cookie?: string) {
    const pending = request(app)[entry.method.toLowerCase() as "get"](urlFor(entry));
    return cookie ? pending.set("Cookie", cookie) : pending;
}

async function sendAs(entry: RouteAccess, permissions: Permission[]) {
    const { cookie } = await asUser(permissions);
    return await send(entry, cookie);
}

function expectAdmitted(response: Response) {
    expect(response.status, JSON.stringify(response.body)).not.toBe(StatusCodes.UNAUTHORIZED);
    expect(response.status, JSON.stringify(response.body)).not.toBe(StatusCodes.FORBIDDEN);
}

it("has an entry for every /api route, and none for a route which is gone", async () => {
    const key = ({ method, path }: { method: string; path: string }) => `${method} ${path}`;
    const mounted = new Set(
        mountedRoutes(app)
            .filter(({ path }) => path.startsWith("/api/"))
            .map(key)
    );
    const listed = new Set(routeAccess.map(key));

    expect([...mounted].filter((route) => !listed.has(route))).toEqual([]);
    expect([...listed].filter((route) => !mounted.has(route))).toEqual([]);
});

describe.each(routeAccess.map((entry) => [`${entry.method} ${urlFor(entry)}`, entry] as const))(
    "%s",
    (_name, entry) => {
        const { access } = entry;

        it("refuses a request with no session", async () => {
            const response = await send(entry);

            expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
        });

        if (access.kind === "signedIn") {
            it("admits any signed-in user", async () => {
                expectAdmitted(await sendAs(entry, []));
            });
        }

        if (access.kind === "all") {
            it("refuses a user with no permissions", async () => {
                expect((await sendAs(entry, [])).status).toBe(StatusCodes.FORBIDDEN);
            });

            if (access.permissions.length > 1) {
                it.each(access.permissions)("refuses a user missing %s", async (missing) => {
                    const held = access.permissions.filter((permission) => permission !== missing);

                    expect((await sendAs(entry, held)).status).toBe(StatusCodes.FORBIDDEN);
                });
            }

            it(`admits a user holding ${access.permissions.join(" and ")}`, async () => {
                expectAdmitted(await sendAs(entry, access.permissions));
            });
        }

        if (access.kind === "any") {
            it("refuses a user with no permissions", async () => {
                expect((await sendAs(entry, [])).status).toBe(StatusCodes.FORBIDDEN);
            });

            it.each(access.permissions)("admits a user holding %s", async (permission) => {
                expectAdmitted(await sendAs(entry, [permission]));
            });
        }
    }
);
