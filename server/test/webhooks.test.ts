import { createHmac } from "crypto";
import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Express } from "express";
import { StatusCodes } from "http-status-codes";
import { startApp } from "./helpers";

let app: Express;

const payload = { action: "opened", issue: { number: 1, title: "Test issue", labels: [] } };

function sign(body: unknown, secret = process.env.GITHUB_WEBHOOK_SECRET) {
    return `sha256=${createHmac("sha256", secret).update(JSON.stringify(body)).digest("hex")}`;
}

function deliver(signature?: string, body: unknown = payload) {
    const pending = request(app).post("/webhooks/github/issue").set("Content-Type", "application/json");
    return (signature ? pending.set("X-Hub-Signature-256", signature) : pending).send(JSON.stringify(body));
}

beforeAll(async () => {
    app = await startApp();
});

describe("GitHub webhooks", () => {
    it("accepts a delivery signed with the shared secret", async () => {
        const response = await deliver(sign(payload));

        expect(response.status).toBe(StatusCodes.OK);
    });

    it("refuses a delivery with no signature", async () => {
        const response = await deliver();

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("refuses a delivery signed with another secret", async () => {
        const response = await deliver(sign(payload, "not-the-secret"));

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("refuses a delivery whose body was changed after signing", async () => {
        const response = await deliver(sign(payload), { ...payload, action: "closed" });

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("refuses a signature of the wrong length rather than failing", async () => {
        const response = await deliver("sha256=short");

        expect(response.status).toBe(StatusCodes.UNAUTHORIZED);
    });
});
