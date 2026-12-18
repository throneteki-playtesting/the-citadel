import { GenericContainer, StartedTestContainer } from "testcontainers";
import type { TestProject } from "vitest/node";

declare module "vitest" {
    export interface ProvidedContext {
        mongoUrl: string;
        redisUrl: string;
    }
}

// Each worker takes its own Redis db index, so there must be at least as many as workers
const REDIS_DATABASES = 64;

let containers: StartedTestContainer[] = [];

export async function setup(project: TestProject) {
    const [mongo, redis] = await Promise.all([
        new GenericContainer("mongo:7").withExposedPorts(27017).start(),
        new GenericContainer("redis:7")
            .withExposedPorts(6379)
            .withCommand(["redis-server", "--databases", String(REDIS_DATABASES)])
            .start()
    ]);
    containers = [mongo, redis];

    project.provide("mongoUrl", `mongodb://${mongo.getHost()}:${mongo.getMappedPort(27017)}`);
    project.provide("redisUrl", `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
}

export async function teardown() {
    await Promise.all(containers.map((container) => container.stop()));
}
