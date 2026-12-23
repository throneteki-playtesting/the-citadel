import { GenericContainer, StartedTestContainer } from "testcontainers";
import type { TestProject } from "vitest/node";

declare module "vitest" {
    export interface ProvidedContext {
        mongoUrl: string;
        redisUrl: string;
        maxWorkers: number;
    }
}

let containers: StartedTestContainer[] = [];

export async function setup(project: TestProject) {
    // Each worker takes the Redis db numbered by its pool id, which counts from 1 up to the worker limit
    const { maxWorkers } = project.globalConfig;
    const [mongo, redis] = await Promise.all([
        new GenericContainer("mongo:7").withExposedPorts(27017).start(),
        new GenericContainer("redis:7")
            .withExposedPorts(6379)
            .withCommand(["redis-server", "--databases", String(maxWorkers + 1)])
            .start()
    ]);
    containers = [mongo, redis];

    project.provide("mongoUrl", `mongodb://${mongo.getHost()}:${mongo.getMappedPort(27017)}`);
    project.provide("redisUrl", `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
    project.provide("maxWorkers", maxWorkers);
}

export async function teardown() {
    await Promise.all(containers.map((container) => container.stop()));
}
