import { vi } from "vitest";

// Behaves as the real service does with no credentials configured: disabled, and refusing to hand out a client
export default class FakeGithubService {
    readonly enabled = false;

    getContext = vi.fn(() => {
        throw new Error("Github is not available in tests");
    });
}
