import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    ContainerBuilder,
    DiscordAPIError,
    ForumChannel,
    Guild,
    GuildForumTag,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    RESTJSONErrorCodes,
    Role,
    SeparatorBuilder,
    TextDisplayBuilder,
    ThreadChannel
} from "discord.js";
import { Mutex } from "async-mutex";
import { groupBy } from "lodash-es";
import { IPlaytestCard } from "common/models/cards";
import { IProject } from "common/models/projects";
import { ISlot } from "common/models/slots";
import {
    inquiryDecision,
    InquiryLinkAction,
    inquiryLinkPath,
    InquirySeverity,
    inquirySeverityLabels,
    IRefinementInquiry,
    isInquiryDiscussing,
    isInquiryOpen
} from "common/models/refinement";
import { getFinalCardNumber, parseCardCode, renderPlaytestingCard } from "common/utils";
import { toDiscord } from "common/richText/toDiscord";
import { truncateHtml } from "common/richText/truncate";
import { dataService, discordService, logger } from "@/services";
import { asPNG } from "@/rendering";
import { getTimeLockedImageUrl } from "@/rendering/hosting";
import { extractFromURL, fitThreadName, syncThreadName } from "../utils";
import { keyedMutex } from "@/concurrency";

const FORUM_NAME = "refinement-forum";
const REFINEMENT_ROLE_NAME = "Release Refinement Team";
const DETAIL_MAX = 1200;

// Opening a discussion is the one operation two people can race - the button is on a page both of them
// are looking at, and the loser of that race would open a second thread for the same inquiry
const discussionMutex = new Mutex();
// Two syncs at once would otherwise both see the old name, and spend both of Discord's renames on one change
const renameMutex = keyedMutex<string>((messageUrl) => messageUrl);

const SEVERITY_COLORS: Record<InquirySeverity, number> = {
    unchecked: 0x8a8a8a,
    needsConfirmation: 0x7a5cc4,
    recommendation: 0x3a7ad4,
    minorProblem: 0xd4913a,
    majorProblem: 0xd44a3a
};
const RESOLVED_COLOR = 0x43b581;
const ADDRESSED_COLOR = RESOLVED_COLOR;
const NO_CHANGE_COLOR = 0x8a8a8a;
const WITHDRAWN_COLOR = 0xd4913a;
const DELETED_COLOR = 0x6a6a6a;

/**
 * Opens a thread for one inquiry, or hands back the one it already has - a second press, or a second
 * person pressing at the same moment, must find the first thread rather than open its twin.
 */
export async function startInquiryDiscussion(
    project: IProject,
    slot: ISlot,
    inquiry: IRefinementInquiry,
    card: IPlaytestCard,
    startedBy: string
): Promise<InquiryDiscord> {
    const release = await discussionMutex.acquire();
    try {
        // Re-read rather than trusting the caller's copy: the slot it holds was loaded before the lock
        const existing = await storedDiscord(slot, inquiry.inquiry);
        if (existing?.messageUrl) {
            return existing;
        }

        const context = await getRefinementForumContext();
        const [emojis, image] = await Promise.all([
            discordService.getEmojiMap(),
            cardImage(card, "card.png", label(slot, inquiry))
        ]);
        const thread = await context.channel.threads.create({
            name: threadName(slot, inquiry, card),
            reason: `Refinement discussion for ${label(slot, inquiry)}`,
            message: openingMessage(project, slot, inquiry, card, startedBy, context, emojis, image),
            appliedTags: tagsFor(context, project, inquiry).map((tag) => tag.id),
            autoArchiveDuration: context.channel.defaultAutoArchiveDuration
        });

        logger.info(`[Discord] Opened refinement discussion for ${label(slot, inquiry)}`);
        // A forum thread's opening message carries the thread's own id, which is what lets the one url
        // stand for both - the same way a card's thread is found from the message stored against it
        const messageUrl = `https://discord.com/channels/${thread.guildId}/${thread.id}/${thread.id}`;
        return { messageUrl, startedBy, lastSynced: new Date() };
    } finally {
        release();
    }
}

/**
 * Settles an inquiry's thread: says so, tags it, and archives it. Never deletes - what was discussed is
 * the record of how the inquiry was answered.
 */
export async function closeInquiryDiscussion(project: IProject, slot: ISlot, inquiry: IRefinementInquiry) {
    await withThread(slot, inquiry, async (thread, context) => {
        await thread.send(
            notice(
                RESOLVED_COLOR,
                ":white_check_mark: Inquiry Resolved",
                `<@${inquiry.resolution?.by}> has marked this inquiry as resolved.` +
                    (inquiry.addressedIn ? `\nAddressed in **${inquiry.addressedIn}**.` : "") +
                    (inquiry.noChange ? "\nSettled with no change to the card." : ""),
                slot,
                inquiry
            )
        );
        await refreshOpening(thread, slot, inquiry);
        await thread.setAppliedTags(tagsFor(context, project, inquiry, true).map((tag) => tag.id));
        await thread.setArchived(true);
        logger.info(`[Discord] Archived resolved refinement discussion for ${label(slot, inquiry)}`);
    });
}

/** Puts a settled thread back into the conversation, since reopening is undoing rather than re-raising */
export async function reopenInquiryDiscussion(project: IProject, slot: ISlot, inquiry: IRefinementInquiry) {
    await withThread(slot, inquiry, async (thread, context) => {
        await thread.setAppliedTags(tagsFor(context, project, inquiry).map((tag) => tag.id));
        await thread.send(
            notice(
                SEVERITY_COLORS[inquiry.severity],
                ":arrows_counterclockwise: Inquiry Reopened",
                "This inquiry has been reopened, and stands against the card again.",
                slot,
                inquiry
            )
        );
        await refreshOpening(thread, slot, inquiry);
        logger.info(`[Discord] Reopened refinement discussion for ${label(slot, inquiry)}`);
    });
}

/**
 * Says outright that the inquiry is gone, then locks and archives. Locked as well as archived, since an
 * archived thread reopens itself the moment somebody posts and there is nothing left here to discuss.
 */
export async function endInquiryDiscussion(slot: ISlot, inquiry: IRefinementInquiry) {
    await withThread(slot, inquiry, async (thread) => {
        await thread.send(
            notice(
                DELETED_COLOR,
                ":wastebasket: Inquiry Deleted",
                "This inquiry has been deleted, and no longer stands against the card. " +
                    "Anything still worth asking should be raised afresh.",
                slot,
                inquiry
            )
        );
        await refreshOpening(thread, slot, inquiry, true);
        await thread.setLocked(true);
        await thread.setArchived(true);
        logger.info(`[Discord] Closed deleted refinement discussion for ${label(slot, inquiry)}`);
    });
}

// Says a no-change decision was made, or taken back - whichever the inquiry now holds
export async function noChangeInquiryDiscussion(slot: ISlot, inquiry: IRefinementInquiry) {
    const message = inquiry.noChange
        ? notice(
              NO_CHANGE_COLOR,
              ":heavy_minus_sign: No Change Planned",
              `<@${inquiry.noChange.by}> has decided the card stays as it is for this inquiry. ` +
                  "It stays open until somebody resolves it." +
                  `

${discordText(inquiry.noChange.note, await discordService.getEmojiMap())}`,
              slot,
              inquiry
          )
        : notice(
              SEVERITY_COLORS[inquiry.severity],
              ":arrows_counterclockwise: No Change Withdrawn",
              "The decision to leave the card as it is has been taken back. This inquiry is undecided again.",
              slot,
              inquiry
          );
    await announce(slot, inquiry, message, "no-change decision");
}

// Tells each thread that an update now claims to address its inquiry (with the card's image), or no longer does
export async function inquiryClaimsChanged(
    slot: ISlot,
    card: IPlaytestCard,
    claimed: IRefinementInquiry[],
    withdrawn: IRefinementInquiry[]
) {
    const discussed = (entries: IRefinementInquiry[]) =>
        entries.filter((entry) => entry._metadata?.discord?.messageUrl);
    const toClaim = discussed(claimed);
    const toWithdraw = discussed(withdrawn);
    if (toClaim.length === 0 && toWithdraw.length === 0) {
        return;
    }

    const [emojis, image] = await Promise.all([
        discordService.getEmojiMap(),
        toClaim.length > 0
            ? cardImage(card, "update.png", `${parseCardCode(false, slot.project, slot.number)}@${card.version}`)
            : undefined
    ]);
    const note = card.note?.text
        ? `

${discordText(card.note.text, emojis)}`
        : "";

    await Promise.all([
        ...toClaim.map((inquiry) =>
            announce(
                slot,
                inquiry,
                notice(
                    ADDRESSED_COLOR,
                    `:hammer_and_wrench: Addressed in ${card.version}`,
                    `An update to **${card.name}** claims to address this inquiry. ` +
                        "It stays open until somebody resolves it." +
                        note,
                    slot,
                    inquiry,
                    image
                ),
                "update"
            )
        ),
        ...toWithdraw.map((inquiry) =>
            announce(
                slot,
                inquiry,
                notice(
                    WITHDRAWN_COLOR,
                    ":warning: Fix Withdrawn",
                    `**${card.version}** no longer claims to address this inquiry - the draft was changed or ` +
                        "deleted. This inquiry is undecided again.",
                    slot,
                    inquiry
                ),
                "withdrawn fix"
            )
        )
    ]);
}

/** Redraws a reworded inquiry's opening post and tags; its thread's name follows on the slot's sync */
export async function editInquiryDiscussion(project: IProject, slot: ISlot, inquiry: IRefinementInquiry) {
    const startedBy = inquiry._metadata?.discord?.startedBy;
    if (!startedBy) {
        return;
    }
    await withThread(slot, inquiry, async (thread, context) => {
        const [card, starter] = await Promise.all([latestCardOf(slot), thread.fetchStarterMessage()]);
        if (!card || !starter?.flags.has(MessageFlags.IsComponentsV2)) {
            return;
        }
        const [emojis, image] = await Promise.all([
            discordService.getEmojiMap(),
            cardImage(card, "card.png", label(slot, inquiry))
        ]);
        await starter.edit({
            ...openingMessage(project, slot, inquiry, card, startedBy, context, emojis, image),
            attachments: []
        });
        await thread.setAppliedTags(tagsFor(context, project, inquiry).map((tag) => tag.id));
        logger.info(`[Discord] Redrew edited refinement discussion for ${label(slot, inquiry)}`);
    });
}

// Names are compared on every sync, so a rename Discord refused is simply tried again on the next
export async function syncInquiryThreadNames(slots: ISlot[]) {
    await Promise.all(slots.map(syncSlotInquiryThreadNames));
}

async function syncSlotInquiryThreadNames(slot: ISlot) {
    const discussed = slot.statuses.design.inquiries.filter(isInquiryDiscussing);
    if (discussed.length === 0) {
        return;
    }
    const card = await latestCardOf(slot);
    if (!card) {
        return;
    }
    await Promise.all(discussed.map((inquiry) => syncInquiryThreadName(slot, inquiry, card)));
}

async function syncInquiryThreadName(slot: ISlot, inquiry: IRefinementInquiry, card: IPlaytestCard) {
    const messageUrl = inquiry._metadata?.discord?.messageUrl;
    await renameMutex(messageUrl).runExclusive(async () => {
        try {
            const thread = await fetchThread(messageUrl);
            if (thread) {
                await syncThreadName(thread, threadName(slot, inquiry, card));
            }
        } catch (err) {
            logger.warn(new Error(`[Discord] Failed to rename discussion for ${label(slot, inquiry)}`, { cause: err }));
        }
    });
}

// A renamed card renames the threads of its slot's open inquiries
export async function syncCardInquiryThreadNames(cards: IPlaytestCard[]) {
    const latest = cards.filter((card) => card.latest && !card.draft);
    const byProject = groupBy(latest, (card) => card.project);
    const slots = await Promise.all(
        Object.values(byProject).map((projectCards) =>
            dataService.slots.read({
                project: projectCards[0].project,
                number: { $in: projectCards.map((card) => card.number) }
            })
        )
    );
    await syncInquiryThreadNames(slots.flat());
}

/** Clears the stored thread of an inquiry whose thread was deleted from Discord, so it can be opened again */
export async function onRefinementForumMessageDeleted(messageUrl: string) {
    const affected = await dataService.slots.read({
        "statuses.design.inquiries._metadata.discord.messageUrl": messageUrl
    } as never);
    if (affected.length === 0) {
        return;
    }

    logger.info(`[Discord] Refinement discussion deleted: ${messageUrl}`);
    for (const slot of affected) {
        for (const entry of slot.statuses.design.inquiries) {
            if (entry._metadata?.discord?.messageUrl === messageUrl) {
                delete entry._metadata.discord;
            }
        }
    }
    await dataService.slots.update(affected, true, false);
}

export type InquiryDiscord = NonNullable<NonNullable<IRefinementInquiry["_metadata"]>["discord"]>;

interface RefinementForumContext {
    guild: Guild;
    channel: ForumChannel;
    /** Who a new thread is put in front of - the same pattern the card forum uses for the Design Team */
    refinementRole: Role;
    projectTags: Record<number, GuildForumTag>;
    severityTags: Record<string, GuildForumTag>;
    resolvedTag: GuildForumTag;
}

// Read once per operation and checked in full, so a forum missing a tag fails before anything is posted
// rather than halfway through - same shape as the card forum's own context
async function getRefinementForumContext(): Promise<RefinementForumContext> {
    const guild = await discordService.getGuild();
    const errors: string[] = [];

    const channel = guild.channels.cache.find(
        (c) => c instanceof ForumChannel && c.name.endsWith(FORUM_NAME)
    ) as ForumChannel;
    if (!channel) {
        errors.push(`"${FORUM_NAME}" channel does not exist or is not a forum`);
    }

    const refinementRole = await discordService.findRoleByName(guild, REFINEMENT_ROLE_NAME);
    if (!refinementRole) {
        errors.push(`"${REFINEMENT_ROLE_NAME}" role does not exist`);
    }

    const projects = await dataService.projects.read({ active: true });
    const projectTags: Record<number, GuildForumTag> = {};
    for (const project of projects) {
        const tag = channel?.availableTags.find((t) => t.name === project.code);
        if (!tag) {
            errors.push(`"${project.code}" tag is missing on forum "${FORUM_NAME}"`);
        } else {
            projectTags[project.number] = tag;
        }
    }

    const severityTags: Record<string, GuildForumTag> = {};
    for (const [severity, name] of Object.entries(inquirySeverityLabels)) {
        const tag = channel?.availableTags.find((t) => t.name === name);
        if (!tag) {
            errors.push(`"${name}" tag is missing on forum "${FORUM_NAME}"`);
        } else {
            severityTags[severity] = tag;
        }
    }

    const resolvedTag = channel?.availableTags.find((t) => t.name === "Resolved");
    if (!resolvedTag) {
        errors.push(`"Resolved" tag is missing on forum "${FORUM_NAME}"`);
    }

    if (errors.length > 0) {
        throw new Error(`Failed to build context: ${errors.join(", ")}`);
    }

    return { guild, channel, refinementRole, projectTags, severityTags, resolvedTag };
}

/**
 * Runs something against an inquiry's thread, if it has one. Every caller is following a decision already
 * saved, so a failure is logged and swallowed rather than refusing what it was recording.
 */
async function withThread(
    slot: ISlot,
    inquiry: IRefinementInquiry,
    action: (thread: ThreadChannel, context: RefinementForumContext) => Promise<void>
) {
    const messageUrl = inquiry._metadata?.discord?.messageUrl;
    if (!messageUrl) {
        return;
    }

    try {
        const thread = await fetchThread(messageUrl);
        if (!thread) {
            return;
        }
        // Archived threads take no edits until they are opened again, and every action here ends by
        // deciding whether it should be archived anyway
        if (thread.archived) {
            await thread.setArchived(false);
        }
        await action(thread, await getRefinementForumContext());
    } catch (err) {
        logger.warn(new Error(`[Discord] Failed to update discussion for ${label(slot, inquiry)}`, { cause: err }));
    }
}

// Posts a notice to an inquiry's thread, then redraws its opening post to match
async function announce(slot: ISlot, inquiry: IRefinementInquiry, message: ReturnType<typeof notice>, posted: string) {
    await withThread(slot, inquiry, async (thread) => {
        await thread.send(message);
        await refreshOpening(thread, slot, inquiry);
        logger.info(`[Discord] Posted ${posted} to refinement discussion for ${label(slot, inquiry)}`);
    });
}

/** The thread behind a stored url, or undefined where it has since been deleted */
async function fetchThread(messageUrl: string) {
    const { messageId: threadId } = extractFromURL(messageUrl);
    const guild = await discordService.getGuild();
    try {
        const channel = await guild.channels.fetch(threadId);
        if (!channel?.isThread()) {
            return undefined;
        }
        return channel;
    } catch (err) {
        if (err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownChannel) {
            return undefined;
        }
        throw err;
    }
}

async function latestCardOf(slot: ISlot) {
    const [card] = await dataService.cards.read({ project: slot.project, number: slot.number, latest: true });
    return card;
}

/** What the record says right now, rather than what the caller was holding when it asked */
async function storedDiscord(slot: ISlot, inquiry: number) {
    const [current] = await dataService.slots.read({ project: slot.project, number: slot.number });
    return current?.statuses.design.inquiries.find((entry) => entry.inquiry === inquiry)?._metadata?.discord;
}

// The card the inquiry is about leads, since the forum lists threads from many cards at once
function threadName(slot: ISlot, inquiry: IRefinementInquiry, card: IPlaytestCard) {
    return fitThreadName(`${slot.number}. ${card.name} - ${inquiry.summary}`);
}

function label(slot: ISlot, inquiry: IRefinementInquiry) {
    return `${parseCardCode(false, slot.project, slot.number)} inquiry #${inquiry.inquiry}`;
}

// A resolved thread answers to its outcome rather than its severity, which is how the list reads at a
// glance - the severity tag stays, since what was raised is still what was raised
function tagsFor(context: RefinementForumContext, project: IProject, inquiry: IRefinementInquiry, resolved = false) {
    const tags = [context.projectTags[project.number], context.severityTags[inquiry.severity]].filter(Boolean);
    if (resolved) {
        tags.push(context.resolvedTag);
    }
    return tags;
}

function linkButton(label: string, slot: ISlot, inquiry: IRefinementInquiry, action?: InquiryLinkAction) {
    return new ButtonBuilder()
        .setLabel(label)
        .setURL(`${process.env.CLIENT_HOST}${inquiryLinkPath(slot.project, slot.number, inquiry.inquiry, action)}`)
        .setStyle(ButtonStyle.Link);
}

function inquiryButton(slot: ISlot, inquiry: IRefinementInquiry) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(linkButton("View Inquiry", slot, inquiry));
}

// Links rather than handlers - the decision is made on the inquiry's own page, which has the note field
function openingActions(slot: ISlot, inquiry: IRefinementInquiry) {
    const buttons = [linkButton("View Inquiry", slot, inquiry)];
    if (isInquiryOpen(inquiry)) {
        buttons.push(linkButton("Resolve", slot, inquiry, "resolve").setEmoji("✅"));
        if (!inquiryDecision(inquiry)) {
            buttons.push(linkButton("No Change", slot, inquiry, "noChange").setEmoji("➖"));
        }
    }
    return new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
}

// Swaps the opening post's trailing action row for the inquiry's current one; a post without that row predates it
async function refreshOpening(thread: ThreadChannel, slot: ISlot, inquiry: IRefinementInquiry, isDeleted = false) {
    const starter = await thread.fetchStarterMessage();
    const last = starter?.components.at(-1);
    if (!starter || last?.type !== ComponentType.ActionRow) {
        return;
    }
    const kept = starter.components.slice(0, -1).map((component) => component.toJSON());
    await starter.edit({
        components: isDeleted ? kept : [...kept, openingActions(slot, inquiry).toJSON()],
        flags: MessageFlags.IsComponentsV2
    });
}

interface CardImage {
    url: string;
    file?: AttachmentBuilder;
}

// A hosted image where the card has one, else rendered and attached. Never fails the post it belongs to
async function cardImage(card: IPlaytestCard, filename: string, describing: string): Promise<CardImage | undefined> {
    try {
        if (card._metadata?.imageUrl) {
            return { url: await getTimeLockedImageUrl(card) };
        }
        const { buffer } = await asPNG(renderPlaytestingCard(card));
        return { url: `attachment://${filename}`, file: new AttachmentBuilder(buffer, { name: filename }) };
    } catch (err) {
        logger.warn(new Error(`[Discord] Failed to render card image for ${describing}`, { cause: err }));
        return undefined;
    }
}

function imageGallery(image: CardImage, card?: IPlaytestCard) {
    const item = new MediaGalleryItemBuilder().setURL(image.url);
    if (card) {
        item.setDescription(`${card.name} ${card.version}`);
    }
    return new MediaGalleryBuilder().addItems(item);
}

// Measured as Discord will read it, so the markers the conversion adds are paid for by the cut
function discordText(html: string, emojis: Record<string, string>) {
    return toDiscord(
        truncateHtml(html, DETAIL_MAX, (fragment) => toDiscord(fragment, { emojis }).length),
        { emojis }
    );
}

// Read the way a card is named: where it lives, what it is called, its version, then the release number
// only some cards have. Severity trails the lot, since it classifies the inquiry rather than the card
function cardLine(project: IProject, slot: ISlot, inquiry: IRefinementInquiry, card: IPlaytestCard) {
    const finalNumber = getFinalCardNumber(project, slot);
    const parts = [
        `${project.emoji ? `:${project.emoji}: ` : ""}${project.code} #${slot.number}`,
        `**${card.name}**`,
        inquiry.version,
        ...(slot.release && finalNumber !== undefined ? [`${slot.release.code} #${finalNumber}`] : []),
        `**${inquirySeverityLabels[inquiry.severity]}**`
    ];
    return parts.join(" · ");
}

// One person doing both is the usual case, and saying their name twice to record it reads as two people
function attribution(inquiry: IRefinementInquiry, startedBy: string) {
    if (inquiry.createdBy === startedBy) {
        return `Raised & discussion opened by <@${startedBy}>`;
    }
    return `Raised by <@${inquiry.createdBy}>\nDiscussion opened by <@${startedBy}>`;
}

function openingMessage(
    project: IProject,
    slot: ISlot,
    inquiry: IRefinementInquiry,
    card: IPlaytestCard,
    startedBy: string,
    context: RefinementForumContext,
    emojis: Record<string, string>,
    image?: CardImage
) {
    const heading =
        `## ${inquiry.summary}` +
        `\n${cardLine(project, slot, inquiry, card)}` +
        `\n\n<@&${context.refinementRole.id}>` +
        `\n${attribution(inquiry, startedBy)}`;

    const container = new ContainerBuilder()
        .setAccentColor(SEVERITY_COLORS[inquiry.severity])
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));

    if (inquiry.detail) {
        container
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(discordText(inquiry.detail, emojis)));
    }

    if (image) {
        container.addMediaGalleryComponents(imageGallery(image, card));
    }

    // Outside the container, so it can be swapped as the inquiry moves on without re-sending the card
    return {
        components: [container, openingActions(slot, inquiry)],
        files: image?.file ? [image.file] : [],
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: ["roles"] as const }
    };
}

function notice(
    color: number,
    heading: string,
    body: string,
    slot: ISlot,
    inquiry: IRefinementInquiry,
    image?: CardImage
) {
    const container = new ContainerBuilder()
        .setAccentColor(color)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${heading}\n${body}`));
    if (image) {
        container.addMediaGalleryComponents(imageGallery(image));
    }
    container.addActionRowComponents(inquiryButton(slot, inquiry));

    return {
        components: [container],
        // A fresh attachment per post - the same builder sent twice would race over one upload
        files: image?.file
            ? [new AttachmentBuilder(image.file.attachment, { name: image.file.name ?? undefined })]
            : [],
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: ["roles"] as const }
    };
}
