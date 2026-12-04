import { FetchArgs } from "@reduxjs/toolkit/query/react";

// Long enough for any read the Citadel makes - past it a query has stopped answering, and fails to its error.
// Mutations are exempt: renders, syncs and publishes can rightly take longer.
export const QUERY_TIMEOUT_MS = 20_000;

export function withQueryTimeout(args: string | FetchArgs, type: "query" | "mutation"): string | FetchArgs {
    if (type !== "query") {
        return args;
    }
    return typeof args === "string" ? { url: args, timeout: QUERY_TIMEOUT_MS } : { timeout: QUERY_TIMEOUT_MS, ...args };
}
