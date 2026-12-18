export type Environment = "development" | "staging" | "production" | "test";

export function currentEnvironment(): Environment {
    return (process.env.NODE_ENV || "development") as Environment;
}

export function isEnvironment(...environments: Environment[]): boolean {
    return environments.includes(currentEnvironment());
}
