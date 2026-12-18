import { vi } from "vitest";

const unavailable = () => Promise.reject(new Error("Discord is not available in tests"));

// Stands in for the Discord client: nothing logs in, and a test asserts against (or overrides) these mocks
export default class FakeDiscordService {
    static syncUser = vi.fn(async (member: unknown) => member);

    getGuild = vi.fn(unavailable);
    getEmojiMap = vi.fn(async (): Promise<Record<string, string>> => ({}));
    syncEmojis = vi.fn(async () => undefined);
    findForumThread = vi.fn(unavailable);
    findMemberByName = vi.fn(unavailable);
    findMemberOrUserById = vi.fn(unavailable);
    findRoleByName = vi.fn(unavailable);
    findRoleById = vi.fn(unavailable);
    getUserFromId = vi.fn(unavailable);
    sendDirectMessage = vi.fn(unavailable);
    assignPlaytestingTeamRole = vi.fn(unavailable);
}
