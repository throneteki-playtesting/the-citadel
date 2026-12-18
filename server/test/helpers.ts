import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import Permission from "common/models/permissions";
import { User } from "common/models/auth";
import { IProject } from "common/models/projects";
import { dataService } from "@/services";
import { createApp } from "@/createApp";
import { internalContextMiddleware } from "@/middleware/auth";
import { ACCESS_TOKEN_COOKIE } from "@/middleware/cookies";
import { AccessTokenPayload } from "@/types";

export async function startApp() {
    const [database, redis] = await dataService.ready;
    if (!database || !redis) {
        throw new Error("Test databases did not connect - is Docker running?");
    }
    return createApp();
}

// An active project, for the routes which load their project before checking what the caller may do
export async function seedProject(number: number) {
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
            releases: []
        } as IProject)
    );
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
                avatarUrl: "",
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
