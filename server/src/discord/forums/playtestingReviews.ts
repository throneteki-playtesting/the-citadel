import { IPlaytestCard } from "common/models/cards";
import { IPlaytestReview, statementAnswerLabels, StatementQuestions } from "common/models/reviews";
import {
    Guild,
    ForumChannel,
    GuildForumTag,
    BaseMessageOptions,
    EmbedBuilder,
    AttachmentBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ButtonBuilder
} from "discord.js";
import {
    colors,
    statementAnswerEmojis,
    extractFromURL,
    EMBED_DESCRIPTION_MAX,
    EMBED_FIELD_MAX,
    finishSync,
    fitThreadName,
    Synced,
    SyncProblem,
    syncThreadName
} from "../utils";
import { toDiscord } from "common/richText/toDiscord";
import { chunkHtml } from "common/richText/truncate";
import { merge } from "lodash-es";
import { dataService, discordService, logger } from "@/services";
import { factionNames, isPreview, parseCardCode } from "common/utils";
import { createSyncEmitter } from "@/services/sseService";
import { syncImage } from "@/rendering/hosting";
import { User } from "common/models/auth";
import { byCard, cardLock, orderedStep, syncBatch } from "@/concurrency";

// A review's place among reviews: its card's, then its reviewer
const byReview = (a: IPlaytestReview, b: IPlaytestReview) => byCard(a, b) || a.reviewer.localeCompare(b.reviewer);
const reviewLock = (review: IPlaytestReview) => `${cardLock(review)}|${review.reviewer}`;

export async function syncReviewForum(reviews: IPlaytestReview[], forced?: boolean): Promise<IPlaytestReview[]> {
    return await syncBatch(reviews, {
        emitterFor: (review) => createSyncEmitter("review", "discord", review),
        context: getPlaytestingReviewContext,
        key: reviewLock,
        order: byReview,
        work: (review, context, emitter) => syncReviewThread(review, context, emitter, forced)
    });
}

async function syncReviewThread(
    review: IPlaytestReview,
    context: PlaytestingReviewContext | undefined,
    emitter: ReturnType<typeof createSyncEmitter<"review">>,
    forced: boolean = false
): Promise<IPlaytestReview> {
    try {
        let problem: SyncProblem | undefined;
        context = context ?? (await getPlaytestingReviewContext());
        if (isMessageOutdated(review)) {
            emitter.progress("Syncing");
            logger.info(
                `[Discord] Syncing ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`
            );
            const [card] = await dataService.cards.read({
                project: review.project,
                number: review.number,
                version: review.version
            });
            const user = await discordService.getUserFromId(context.guild, review.reviewer);

            let initialExists = !!review._metadata?.discord?.messageUrl;
            if (!initialExists) {
                emitter.progress("Searching");
                const existingThread = await discordService.findForumThread(
                    context.channel,
                    (thread) => thread.name === threadNameFor(card, user)
                );
                if (existingThread) {
                    // For legacy reasons; if a thread exists before review.discord was created, we need to map it
                    const starter = await existingThread.fetchStarterMessage();
                    merge(review, {
                        _metadata: {
                            discord: { messageUrl: starter.url, lastSynced: new Date(starter.createdTimestamp) }
                        }
                    });
                    initialExists = true;
                    logger.info(
                        `[Discord] Found & attaching thread for ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`
                    );
                }
            }
            // Check outdated again, in case it was mapped from above code
            if (forced || isMessageOutdated(review)) {
                emitter.progress("Syncing");
                if (initialExists) {
                    ({ synced: review, problem } = await updateInitial(review, card, user, context));
                } else {
                    review = await createInitial(review, card, user, context);
                }
            }
            logger.verbose(
                `[Discord] Synced ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}: ${review._metadata?.discord?.messageUrl}`
            );
            [review] = await dataService.reviews.update([review], false, false, false);
        }
        finishSync(emitter, review, [problem]);
    } catch (err) {
        emitter.error("Failure");
        logger.warn(
            new Error(
                `[Discord] Failed to sync ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`,
                { cause: err }
            )
        );
    }
    return review;
}

function isMessageOutdated(review: IPlaytestReview) {
    return !review._metadata?.discord?.lastSynced || review.updated > review._metadata.discord.lastSynced;
}
interface PlaytestingReviewContext {
    guild: Guild;
    channel: ForumChannel;
    projectTags: Record<number, GuildForumTag>;
    factionTags: Record<string, GuildForumTag>;
}

export async function createInitial(
    review: IPlaytestReview,
    card: IPlaytestCard,
    user: User,
    context?: PlaytestingReviewContext
) {
    try {
        context = context ?? (await getPlaytestingReviewContext());

        card = await syncImage(card);

        const initialMessage = await messages.initial(review, user, card);
        const thread = await createThreadFor(review, card, user, initialMessage, context);

        // Pin the first message of the newly-created thread
        const starter = await thread.fetchStarterMessage();
        await starter.pin();

        merge(review, { _metadata: { discord: { messageUrl: starter.url, lastSynced: new Date() } } });
        return review;
    } catch (err) {
        throw new Error(
            `Error creating initial thread for ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`,
            { cause: err }
        );
    }
}

export async function updateInitial(
    review: IPlaytestReview,
    card: IPlaytestCard,
    user: User,
    context?: PlaytestingReviewContext
): Promise<Synced<IPlaytestReview>> {
    try {
        context = context ?? (await getPlaytestingReviewContext());

        card = await syncImage(card);

        if (!review._metadata?.discord?.messageUrl) {
            throw new Error("Cannot edit message of review as message url is missing");
        }

        const { channelId, messageId } = extractFromURL(review._metadata.discord.messageUrl);
        const channel = await context.guild.channels.fetch(channelId);
        if (!channel.isThread()) {
            throw new Error(`Found channel is not a thread with id: ${channelId}`);
        }

        const problem = await syncThreadName(channel, threadNameFor(card, user));

        // Update original message on thread
        const thread = await getThreadFor(review);
        let message = await channel.messages.fetch(messageId);
        const initialMessage = await messages.initial(review, user, card);
        message = await message.edit(initialMessage);

        merge(review, {
            _metadata: { discord: { messageUrl: message.url, ...(!problem && { lastSynced: new Date() }) } }
        });

        // Then, send update message to thread, ensuring the correct user is listed as the updater
        let updatedBy = user;
        if (user.discordId !== review.updatedBy) {
            updatedBy = await discordService.getUserFromId(context.guild, review.updatedBy);
        }
        const updateMessage = messages.update(review, updatedBy);
        await thread.send(updateMessage);

        return { synced: review, problem };
    } catch (err) {
        throw new Error(
            `Error updating review thread for ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`,
            { cause: err }
        );
    }
}

export async function onReviewForumMessageDeleted(messageUrl: string) {
    logger.info(`[Discord] Forum thread message deleted: ${messageUrl}`);

    let reviews = await dataService.reviews.read({ _metadata: { discord: { messageUrl } } });
    if (reviews.length === 0) return;

    for (const review of reviews) {
        const emitter = createSyncEmitter("review", "discord", review);
        emitter.start();
        if (review._metadata) {
            delete review._metadata.discord;
        }
        emitter.complete(review);
    }
    reviews = await dataService.reviews.update(reviews, false, false, false);

    logger.info(`[Discord] Removed discord metadata for ${reviews.length} review(s)`);
}

export async function deleteInitial(review: IPlaytestReview, context?: PlaytestingReviewContext) {
    try {
        context = context ?? (await getPlaytestingReviewContext());

        if (!review._metadata?.discord?.messageUrl) {
            throw new Error("Cannot delete review as message url is missing");
        }

        const { channelId, messageId } = extractFromURL(review._metadata.discord.messageUrl);
        const channel = await context.guild.channels.fetch(channelId);
        if (!channel.isThread()) {
            throw new Error(`Found channel is not a thread with id: ${channelId}`);
        }

        const message = await channel.messages.fetch(messageId);
        await message.delete();

        if (review._metadata) {
            delete review._metadata.discord;
        }

        return review;
    } catch (err) {
        throw new Error(
            `Error deleting review thread for ${parseCardCode(false, review.project, review.number)} (${review.version}) review by ${review.reviewer}`,
            { cause: err }
        );
    }
}

// Thread helper functions
function threadNameFor(card: IPlaytestCard, user: User) {
    const cardLabel = `${card.name} (${isPreview(card) ? "Preview" : card.version})`;
    return fitThreadName(`${card.number} | ${cardLabel} - ${user.displayname}`);
}
async function createThreadFor(
    review: IPlaytestReview,
    card: IPlaytestCard,
    user: User,
    message: BaseMessageOptions,
    context: PlaytestingReviewContext
) {
    logger.info(`[Discord] Creating thread for ${card.name} (${card.version}) - ${user.displayname}`);
    const name = threadNameFor(card, user);
    const reason = `Playtesting Review by ${user.displayname} for ${card.code}, ${card.name} (${card.version})`;
    const tags = [context.projectTags[card.project], context.factionTags[card.faction]];
    const autoArchiveDuration = context.channel.defaultAutoArchiveDuration;

    return await orderedStep(() =>
        context.channel.threads.create({
            name,
            reason,
            message,
            appliedTags: tags.map((tag) => tag.id),
            autoArchiveDuration
        })
    );
}
async function getThreadFor(review: IPlaytestReview) {
    const { messageId: threadId } = extractFromURL(review._metadata.discord.messageUrl);
    const guild = await discordService.getGuild();
    const thread = await guild.channels.fetch(threadId);
    if (!thread) {
        throw new Error(`Failed to find thread with id: ${threadId}`);
    }
    if (!thread.isThread()) {
        throw new Error(`Found channel is not a thread with id: ${threadId}`);
    }
    return thread;
}

async function getPlaytestingReviewContext(): Promise<PlaytestingReviewContext> {
    const forumName = "playtesting-reviews";
    const guild = await discordService.getGuild();
    const errors = [];
    // Check forum channel exists
    const channel = guild.channels.cache.find(
        (c) => c instanceof ForumChannel && c.name.endsWith(forumName)
    ) as ForumChannel;
    if (!channel) {
        errors.push(`"${forumName}" channel does not exist or is not a forum`);
    }

    const projects = await dataService.projects.read({ active: true });
    const projectTags: Record<number, GuildForumTag> = {};
    for (const project of projects) {
        // Check project tag exists
        const projectTag = channel?.availableTags.find((t) => t.name === project.code);
        if (!projectTag) {
            errors.push(`"${project.code}" tag is missing on forum "${forumName}"`);
        } else {
            projectTags[project.number] = projectTag;
        }
    }

    const factionTags: Record<string, GuildForumTag> = {};
    for (const [faction, name] of Object.entries(factionNames)) {
        const factionTag = channel?.availableTags.find((t) => t.name === name);
        if (!factionTag) {
            errors.push(`"${name}" tag is missing on Forum channel "${forumName}"`);
        } else {
            factionTags[faction] = factionTag;
        }
    }

    if (errors.length > 0) {
        throw Error(`Failed to build context: ${errors.join(", ")}`);
    }

    return { guild, channel, projectTags, factionTags };
}

async function createReviewEmbeds(review: IPlaytestReview, user: User) {
    const emojis = await discordService.getEmojiMap();
    const embed = new EmbedBuilder()
        .setAuthor({
            name: user.displayname,
            iconURL: user.avatarUrl
        })
        .addFields(
            ...(review.played === 0
                ? [
                      {
                          name: "✦ Untested Review",
                          value: "This reviewer has not yet played any games with this card, so treat their feedback as an early impression rather than a battle-tested verdict.",
                          inline: false
                      }
                  ]
                : [
                      {
                          name: "✦ Decks Submitted",
                          value: `${review.decks.length}`,
                          inline: true
                      },
                      {
                          name: "✦ Games Played",
                          value: `${review.played}`,
                          inline: true
                      }
                  ]),
            {
                name: "✦ Statements (agree/disagree)",
                value: Object.entries(review.statements)
                    .map(
                        ([statement, answer]) =>
                            `- **${StatementQuestions[statement]}:** _${statementAnswerLabels[answer]}_ ${statementAnswerEmojis[answer]}`
                    )
                    .join("\n"),
                inline: false
            }
        );
    const embeds = [embed];
    if (review.additional) {
        // Measured as what Discord will receive, markers and emoji included, rather than as readable text
        const asDiscord = (html: string) => toDiscord(html, { emojis });
        const measure = (html: string) => asDiscord(html).length;

        if (measure(review.additional) <= EMBED_FIELD_MAX) {
            embed.addFields([{ name: "✦ Additional Comments", value: asDiscord(review.additional) }]);
        } else {
            // Cut between blocks rather than at a character count, or a marker is split in half and
            // everything after it renders as the text of a style nothing ever closes
            chunkHtml(review.additional, EMBED_DESCRIPTION_MAX, measure).forEach((chunk, index) => {
                embeds.push(
                    new EmbedBuilder()
                        .setAuthor({ name: `✦ Additional Comments${index > 0 ? " (extended)" : ""}` })
                        .setColor(colors.review)
                        .setDescription(asDiscord(chunk))
                );
            });
        }
    }
    // Put timestamp on last embed
    embeds[embeds.length - 1].setTimestamp(review.created);

    return embeds;
}

const messages = {
    async initial(review: IPlaytestReview, user: User, card: IPlaytestCard): Promise<BaseMessageOptions> {
        const content = `<@${user.discordId}> has submitted a new review for **${card.name} (${card.version})**`;

        const embeds = await createReviewEmbeds(review, user);

        const file = new AttachmentBuilder(card._metadata?.imageUrl as string, {
            name: `${card.code}_${card.version}.png`,
            description: `${card.name} v${card.version}`
        });

        const buttons = [
            new ButtonBuilder()
                .setLabel("View Reviews & Decks")
                .setURL(`${process.env.CLIENT_HOST}/project/${card.project}/${card.number}`)
                .setStyle(ButtonStyle.Link),
            new ButtonBuilder()
                .setLabel("Submit your own")
                .setURL(`${process.env.CLIENT_HOST}/review/submit`)
                .setStyle(ButtonStyle.Link)
        ];
        const buttonRow = new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
        return {
            content,
            allowedMentions: { parse: ["users"] },
            files: [file],
            embeds,
            components: [buttonRow]
        };
    },
    update(review: IPlaytestReview, user: User): BaseMessageOptions {
        const content =
            "### Review Updated" +
            `\n<@${user.discordId}> has updated this review.` +
            "\nContact the reviewer if you wish to know what exactly was updated.";

        const starterButton = new ButtonBuilder()
            .setLabel("View Current Review")
            .setURL(review._metadata.discord.messageUrl)
            .setStyle(ButtonStyle.Link);

        const buttonRow = new ActionRowBuilder<ButtonBuilder>().addComponents([starterButton]);
        return {
            content,
            components: [buttonRow]
        };
    }
};
