import { ColorResolvable, RateLimitError, ThreadChannel } from "discord.js";
import * as discordEmojis from "discord-emoji";
import { dataService, logger } from "@/services";
import { ReactionType } from "common/models/cards";
import { StatementAnswer } from "common/models/reviews";
import { compact } from "lodash-es";
import { SyncEmitter } from "@/services/sseService";
import { SyncDataMap, SyncType } from "@/types";

/** Discord's own caps on how much text a single embed part will carry */
export const EMBED_DESCRIPTION_MAX = 4096;
export const EMBED_FIELD_MAX = 1024;
/** Discord's cap on a single Components V2 Text Display's content */
export const TEXT_DISPLAY_MAX = 4000;
const THREAD_NAME_MAX = 100;

/** The emoji for a suggestion's like and dislike, on its buttons and as a reaction to its post */
export const suggestionReactionEmojis = {
    like: "👍",
    dislike: "👎"
} as const satisfies Partial<Record<ReactionType, string>>;

/** The suggestion reaction a Discord reaction stands for - any skin tone, which Discord names as the emoji plus a modifier */
export function suggestionReactionOf(emojiName: string | null) {
    const entry = Object.entries(suggestionReactionEmojis).find(([, emoji]) => emojiName?.startsWith(emoji));
    return entry?.[0] as keyof typeof suggestionReactionEmojis | undefined;
}

// Emoji standing for a concept rather than an icon - a note's type, a review answer. Discord's own
// shortcodes, so nothing on the guild to look up; custom emoji are read live via getEmojiMap() instead
export const labelEmojis = {
    playtesting: ":dart:",
    physicalPlaytesting: ":flower_playing_cards:",
    digitalPlaytesting: ":computer:",
    changeLog: ":memo:",
    changeNotes: ":card_file_box:",
    implemented: ":white_check_mark:",
    notImplemented: ":no_entry_sign:",
    replaced: ":twisted_rightwards_arrows:",
    reworked: ":arrows_clockwise:",
    updated: ":arrow_double_up:",
    refinement: ":gem:",
    bugfixed: ":wrench:",
    other: ":eight_spoked_asterisk:",
    white_check_mark: "\u2705"
} as { [emoji: string]: string };

export const statementAnswerEmojis: Record<StatementAnswer, string> = {
    5: ":thumbsup::thumbsup:",
    4: ":thumbsup:",
    3: ":fist:",
    2: ":thumbsdown:",
    1: ":thumbsdown::thumbsdown:"
};

// Emoji by name, for what has no room for a shortcode - eg. a channel's name
export const unicodeEmojis: { [name: string]: string } = Object.assign(
    {},
    ...Object.values(discordEmojis).filter((category) => typeof category === "object")
);

export const colors = {
    review: "#660087",
    // The site's own primary - for messages about the Citadel itself rather than a faction's card
    citadel: "#C5A059",
    baratheon: "#e3d852",
    greyjoy: "#1d7a99",
    lannister: "#c00106",
    martell: "#e89521",
    stark: "#cfcfcf",
    thenightswatch: "#7a7a7a",
    targaryen: "#1c1c1c",
    tyrell: "#509f16",
    neutral: "#a99560"
} as { [color: string]: ColorResolvable };

export const icons = {
    reviewer: "https://cdn-icons-png.flaticon.com/128/6138/6138221.png"
} as { [icon: string]: string };

// Read from our synced roles rather than the guild; 0 is Discord's own "no colour", so it doubles as the fallback
export async function getRoleColor(name: string) {
    const [role] = await dataService.roles.read({ name });
    return role?.color ?? 0;
}

// Discord messages read as prose, so counts are written out rather than hedged with "(s)"
export function plural(count: number, singular: string, plural = `${singular}s`) {
    return count === 1 ? singular : plural;
}

// Splits the trailing guild/channel/message ids out of a message url. A thread's starter message carries
// the thread's own id in both the channel and message positions
export function extractFromURL(url: string) {
    const [, guildId, channelId, messageId] = url.match(/(\d+)\/(\d+)\/(\d+)$/) || [];
    return { guildId, channelId, messageId };
}

export function fitThreadName(name: string) {
    return name.length > THREAD_NAME_MAX ? `${name.slice(0, THREAD_NAME_MAX - 1)}…` : name;
}

// A sync which went through but couldn't do all it meant to, and when it can be tried again if that is known
export type SyncProblem = { message: string; retryAt?: Date };
export type Synced<T> = { synced: T; problem?: SyncProblem };

// Runs a call Discord may tell to wait, handing back the problem rather than throwing when it does
export async function untilRateLimited(action: () => Promise<unknown>, what: string): Promise<SyncProblem | undefined> {
    try {
        await action();
    } catch (err) {
        if (!(err instanceof RateLimitError)) {
            throw err;
        }
        const minutes = Math.ceil(err.retryAfter / 60000);
        logger.warn(`[Discord] Can't ${what} for another ${minutes} minutes - it will be tried again on the next sync`);
        return { message: "Rate limited", retryAt: new Date(Date.now() + err.retryAfter) };
    }
}

// Discord allows two renames in ten minutes; a refused one is handed back for the caller to leave unsynced
export async function syncThreadName(thread: ThreadChannel, name: string): Promise<SyncProblem | undefined> {
    if (thread.name === name) {
        return undefined;
    }
    return untilRateLimited(async () => {
        const wasArchived = thread.archived;
        logger.info(`[Discord] Renaming thread ${thread.name} to ${name}`);
        await thread.edit({ name, ...(wasArchived && { archived: false }) });
        if (wasArchived) {
            await thread.setArchived(true);
        }
    }, `rename ${thread.name} to ${name}`);
}

export function finishSync<K extends SyncType>(
    emitter: SyncEmitter<K>,
    synced: SyncDataMap[K],
    problems: (SyncProblem | undefined)[]
) {
    const [problem] = compact(problems);
    if (problem) {
        emitter.error(problem.message, problem.retryAt);
    } else {
        emitter.complete(synced);
    }
}
