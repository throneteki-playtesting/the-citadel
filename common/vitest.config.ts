import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        alias: { common: import.meta.dirname }
    },
    test: {
        include: ["**/*.test.ts"],
        exclude: ["node_modules/**"]
    }
});
