import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: { tsconfigPaths: true },
    test: {
        include: ["test/**/*.test.ts"],
        globalSetup: ["./test/globalSetup.ts"],
        setupFiles: ["./test/setup.ts"],
        testTimeout: 20_000,
        hookTimeout: 120_000,
        env: {
            NODE_ENV: "test",
            CLIENT_HOST: "http://localhost:5173",
            GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
            JWT_SECRET: "test-jwt-secret",
            ACCESS_TOKEN_TTL: "3600",
            REFRESH_TOKEN_TTL: "86400",
            IMPERSONATION_TOKEN_TTL: "3600",
            DISCORD_GUILD_ID: "test-guild"
        }
    }
});
