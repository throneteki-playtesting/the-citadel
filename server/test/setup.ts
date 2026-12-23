import { randomUUID } from "crypto";
import { createClient } from "redis";
import { inject, vi } from "vitest";

// Tests never read .env, so nothing a developer has configured locally can reach a real service
vi.mock("@/config", () => ({}));
vi.mock("@/discord", () => import("./fakes/discord"));
vi.mock("@/github", () => import("./fakes/github"));
vi.mock("@/services/thronesDbCardPoolService", () => import("./fakes/thronesDbCardPool"));
// Nor the open internet - a test needing an answer gives one with vi.mocked(fetch)
vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
        throw new Error(`Tests make no network requests: ${input}`);
    })
);

// A fresh database for every file; files in one worker run one after another, so they share its Redis db once flushed
process.env.DATABASE_URL = `${inject("mongoUrl")}/citadel_test_${randomUUID().slice(0, 8)}`;
const poolId = Number(process.env.VITEST_POOL_ID);
const maxWorkers = inject("maxWorkers");
if (!Number.isInteger(poolId) || poolId < 1 || poolId > maxWorkers) {
    throw new Error(`No Redis db for worker "${process.env.VITEST_POOL_ID}" - expected 1 to ${maxWorkers}`);
}
process.env.REDIS_HOST = `${inject("redisUrl")}/${poolId}`;

const redis = createClient({ url: process.env.REDIS_HOST });
await redis.connect();
await redis.flushDb();
await redis.quit();
