import express from "express";
import { celebrate, Joi, Segments } from "@/celebrate";
import asyncHandler from "express-async-handler";
import { inc } from "semver";
import { dataService } from "@/services";
import { hasPermission, isPreview, parseCardCode, Regex, SemanticVersion } from "common/utils";
import { IPlaytestCard } from "common/models/cards";
import { IPlaytestCardFilterable } from "@/data/repositories/cardsRepository";
import {
    isReleaseBound,
    movedOptionVersion,
    NEW_OPTION_VERSION,
    nextAvailableOptionVersion
} from "common/models/slots";
import { IRefinementInquiry, isInquiryOpen, withAddressedIn } from "common/models/refinement";
import * as Schemas from "common/models/schemas";
import Permission from "common/models/permissions";
import { ApiErrorResponse } from "@/errors";
import { StatusCodes } from "http-status-codes";
import { scopeToProject, validateRequest, validateProjectAccess } from "@/middleware/permissions";
import {
    applyToFilter,
    assertSyncableProject,
    generateGetResponse,
    loadProject,
    NoteVersion,
    preferFirst,
    updateSlotPreferences,
    withoutPreference
} from "@/utils";
import { IGetRequest, IGetResponse } from "@/types";
import { getContext } from "@/middleware/context";
import { syncImage } from "@/rendering/hosting";
import { syncCardForum } from "@/discord/forums/cardForum";
import { slotDiscussionChanged } from "@/discord/forums/planningForum";
import { inquiryClaimsChanged } from "@/discord/forums/refinementForum";
import { syncIssues } from "@/github/issues";
import { getRequestSchema } from "@/schemas";
import { IProject } from "common/models/projects";
import { cardSnapshot, logActivity, projectSnapshot } from "@/services/activityLogService";
import { LogCategory } from "common/models/logs";

const router = express.Router();

router.use("/:project", scopeToProject);

// Shared param schemas
const ProjectParams = {
    project: Joi.number().required()
};

const CardParams = {
    ...ProjectParams,
    number: Joi.number().required()
};

const CardVersionParams = {
    ...CardParams,
    version: Joi.string().regex(Regex.SemanticVersion)
};

const CardVersionOrLatestParams = {
    ...CardParams,
    version: Joi.alternatives()
        .try(Joi.string().regex(Regex.SemanticVersion), Joi.string().valid("latest", "visible"))
        .required()
};

// Core data-fetching logic, shared across GET routes
async function getCards(
    filter: IGetRequest<IPlaytestCardFilterable>["filter"],
    orderBy: IGetRequest<IPlaytestCardFilterable>["orderBy"],
    page: IGetRequest<IPlaytestCardFilterable>["page"],
    perPage: IGetRequest<IPlaytestCardFilterable>["perPage"]
): Promise<IGetResponse<IPlaytestCardFilterable>> {
    const [result, count] = await Promise.all([
        dataService.cards.read(filter, orderBy, page, perPage),
        dataService.cards.count(filter)
    ]);
    return generateGetResponse(result, count);
}

// Filter/sort-only fields - computed server-side by CardsRepository's virtualFields, never stored on the card
const CardFilterExtensions = {
    reviews: Joi.object({ current: Joi.number(), total: Joi.number() }),
    release: Joi.object({ position: Joi.number() })
};

const getQuerySchema = getRequestSchema<IPlaytestCardFilterable>(
    Schemas.PlaytestingCard.Full.keys(CardFilterExtensions),
    { project: "asc", number: "asc", version: "asc" }
);

function everyFilterHasLatest(filter: IGetRequest<IPlaytestCardFilterable>["filter"]): boolean {
    const filters = Array.isArray(filter) ? filter : [filter];
    return filters.length > 0 && filters.every((f) => f?.latest === true);
}

// Checks all filters to decide between READ_LATEST_CARDS and READ_CARDS being required
const validateCardQueryPermission = validateRequest<unknown, unknown, unknown, IGetRequest<IPlaytestCardFilterable>>(
    (principal, req) => {
        if (hasPermission(principal, Permission.READ_CARDS)) {
            return true;
        }
        if (everyFilterHasLatest(req.query.filter)) {
            return hasPermission(principal, Permission.READ_LATEST_CARDS);
        }
        return false;
    }
);

// Read all cards
router.get(
    "/",
    celebrate({ [Segments.QUERY]: getQuerySchema }),
    validateCardQueryPermission,
    asyncHandler<unknown, unknown, unknown, IGetRequest<IPlaytestCardFilterable>>(async (req, res) => {
        const { filter, orderBy, page, perPage } = req.query;
        const response = await getCards(filter, orderBy, page, perPage);
        res.status(StatusCodes.OK).json(response);
    })
);

// Read cards for project
router.get(
    "/:project",
    celebrate({ [Segments.PARAMS]: ProjectParams }),
    celebrate({ [Segments.QUERY]: getQuerySchema }),
    loadProject,
    validateProjectAccess,
    validateCardQueryPermission,
    asyncHandler<{ project: number }, unknown, unknown, IGetRequest<IPlaytestCardFilterable>>(async (req, res) => {
        const { project } = req.params;
        const { filter, orderBy, page, perPage } = req.query;

        const normalizedFilter = applyToFilter(filter, { project });
        const response = await getCards(normalizedFilter, orderBy, page, perPage);
        res.status(StatusCodes.OK).json(response);
    })
);

// Read all versions of a card in a project
router.get(
    "/:project/:number",
    celebrate({ [Segments.PARAMS]: CardParams }),
    celebrate({ [Segments.QUERY]: getQuerySchema }),
    loadProject,
    validateProjectAccess,
    validateCardQueryPermission,
    asyncHandler<{ project: number; number: number }, unknown, unknown, IGetRequest<IPlaytestCardFilterable>>(
        async (req, res) => {
            const { project, number } = req.params;
            const { filter, orderBy, page, perPage } = req.query;

            const normalizedFilter = applyToFilter(filter, { project, number });
            const response = await getCards(normalizedFilter, orderBy, page, perPage);
            res.status(StatusCodes.OK).json(response);
        }
    )
);

// Read specific version of a card, "latest", or "visible" - the newest version the caller is entitled to see
router.get(
    "/:project/:number/:version",
    celebrate({ [Segments.PARAMS]: CardVersionOrLatestParams }),
    loadProject,
    validateProjectAccess,
    validateRequest<{ version: SemanticVersion | "latest" | "visible" }, unknown, unknown, unknown>(
        (principal, req) => {
            if (hasPermission(principal, Permission.READ_CARDS)) {
                return true;
            }
            if (
                hasPermission(principal, Permission.READ_LATEST_CARDS) &&
                (req.params.version === "latest" || req.params.version === "visible")
            ) {
                return true;
            }
            return false;
        }
    ),
    asyncHandler<
        { project: number; number: number; version: SemanticVersion | "latest" | "visible" },
        unknown,
        unknown,
        IPlaytestCard
    >(async (req, res) => {
        const { project, number, version } = req.params;

        if (version === "visible") {
            const { principal } = getContext();
            const canReadDrafts = hasPermission(principal, Permission.READ_CARDS);
            // Released & current, then (if allowed) the in-progress draft, then plain latest - the same
            // rank CardVersions.rank() uses client-side, but stopping at whatever this caller may see
            const candidates: IGetRequest<IPlaytestCard>["filter"][] = [
                { project, number, latest: true, released: { $exists: true } },
                ...(canReadDrafts ? [{ project, number, draft: true }] : []),
                { project, number, latest: true }
            ];
            let response: IPlaytestCard | undefined;
            for (const filter of candidates) {
                [response] = await dataService.cards.read(filter);
                if (response) {
                    break;
                }
            }
            res.status(StatusCodes.OK).json(response);
            return;
        }

        const filter = version === "latest" ? { project, number, latest: true } : { project, number, version };
        const [response] = await dataService.cards.read(filter);
        res.status(StatusCodes.OK).json(response);
    })
);

// Read previous version of a specific card
router.get(
    "/:project/:number/:version/previous",
    celebrate({ [Segments.PARAMS]: CardVersionParams }),
    loadProject,
    validateProjectAccess,
    validateRequest(Permission.READ_CARDS),
    asyncHandler<{ project: number; number: number; version: SemanticVersion }, unknown, unknown, IPlaytestCard>(
        async (req, res) => {
            const { project, number, version } = req.params;

            const filter = { project, number, version };
            const response = await dataService.cards.previous(filter);
            res.status(StatusCodes.OK).json(response);
        }
    )
);

type DraftCardBody = IPlaytestCard & { addressedInquiries?: number[] };

/**
 * Reconciles which inquiries a version claims to fix. The list is the whole answer for this version, not
 * an addition to it, so a box unticked in the editor takes its claim back. A claim replaces a no-change decision.
 */
async function markInquiriesAddressed(card: IPlaytestCard, inquiries: number[]) {
    const { project, number, version } = card;
    const [slot] = await dataService.slots.read({ project, number });
    if (!slot) {
        return;
    }

    const targets = new Set(inquiries);
    const claimed: IRefinementInquiry[] = [];
    const withdrawn: IRefinementInquiry[] = [];
    const updated = slot.statuses.design.inquiries.map((entry) => {
        // A number naming something already closed is ignored rather than refused - the list came from a
        // form which may be a few seconds behind whoever else was closing them
        const claims = targets.has(entry.inquiry) && isInquiryOpen(entry);
        if (claims === (entry.addressedIn === version)) {
            return entry;
        }
        if (claims) {
            const addressed = withAddressedIn(entry, version);
            claimed.push(addressed);
            return addressed;
        }
        const cleared = { ...entry };
        delete cleared.addressedIn;
        withdrawn.push(cleared);
        return cleared;
    });

    if (claimed.length === 0 && withdrawn.length === 0) {
        return;
    }

    const saved = await dataService.slots.update({
        ...slot,
        statuses: { ...slot.statuses, design: { ...slot.statuses.design, inquiries: updated } }
    });
    void inquiryClaimsChanged(saved, card, claimed, withdrawn);
}

/**
 * Takes back every claim a version made. The claim is the version's, not the inquiry's, so once the
 * version is gone the inquiry goes back to being unanswered rather than pointing at a card nobody can read.
 */
async function unmarkInquiriesAddressed(card: IPlaytestCard) {
    const { project, number, version } = card;
    const [slot] = await dataService.slots.read({ project, number });
    if (!slot) {
        return;
    }

    const withdrawn: IRefinementInquiry[] = [];
    const updated = slot.statuses.design.inquiries.map((entry) => {
        // An open inquiry loses the claim outright - the fix went with the draft. A resolved one keeps
        // it as the record of how the inquiry was settled; the client marks it as withdrawn instead.
        if (entry.addressedIn !== version || !isInquiryOpen(entry)) {
            return entry;
        }
        const cleared = { ...entry };
        delete cleared.addressedIn;
        withdrawn.push(cleared);
        return cleared;
    });

    if (withdrawn.length === 0) {
        return;
    }

    const saved = await dataService.slots.update({
        ...slot,
        statuses: { ...slot.statuses, design: { ...slot.statuses.design, inquiries: updated } }
    });
    void inquiryClaimsChanged(saved, card, [], withdrawn);
}

// A card as it is held while a draft - unpublished, and carrying nothing from wherever it was copied
// A draft project's image is kept, as it is what a revealed card's preview shows until it is updated
function asDraft<T extends IPlaytestCard>(card: T, code: T["code"], isDraftProject: boolean) {
    card.code = code;
    card.draft = true;
    card.latest = false;
    card.implemented = false;
    if (card._metadata) {
        delete card._metadata.github;
        if (!isDraftProject) {
            delete card._metadata.imageUrl;
        }
    }
    return card;
}

// A suggestion is put forward once per project - its card is moved between slots, not added to a second
async function assertSuggestionsUnused(project: number, cards: Pick<IPlaytestCard, "suggestionId">[]) {
    const ids = cards.flatMap((card) => (card.suggestionId ? [card.suggestionId] : []));
    if (ids.length === 0) {
        return;
    }
    const [taken] = await dataService.cards.read({ project, suggestionId: { $in: ids } });
    if (taken || new Set(ids).size < ids.length) {
        throw new ApiErrorResponse(
            StatusCodes.NOT_ACCEPTABLE,
            "Invalid Data",
            taken
                ? `"${taken.name}" is already an option in slot #${taken.number} from the same suggestion`
                : "The same suggestion cannot be added twice"
        );
    }
}

// Upsert draft card
router.put(
    "/:project/:number/draft",
    celebrate({
        [Segments.PARAMS]: CardParams,
        [Segments.BODY]: Schemas.PlaytestingCard.Draft
    }),
    // Load and validate entities, separate from permission check
    asyncHandler<{ project: number; number: number }, unknown, IPlaytestCard, unknown>(async (req, res, next) => {
        const { project: projectNumber, number } = req.params;
        const { version } = req.body;

        const [project] = await dataService.projects.read({ number: projectNumber });
        if (!project) {
            throw new ApiErrorResponse(
                StatusCodes.BAD_REQUEST,
                "Invalid Data",
                `Project #${projectNumber} does not exist`
            );
        }

        // Note: Can only have multiple drafts per number when project is in draft
        const [[latest], draft, [slot]] = await Promise.all([
            dataService.cards.read({ project: projectNumber, number, latest: true }),
            dataService.cards.read({ project: projectNumber, number, draft: true }),
            dataService.slots.read({ project: projectNumber, number })
        ]);

        if (!project.draft && !(latest || draft)) {
            throw new ApiErrorResponse(
                StatusCodes.BAD_REQUEST,
                "Invalid Data",
                `Card #${number} does not exist for project #${projectNumber}`
            );
        }
        if (project.draft && !/^0\.0\.\d+$/.test(version)) {
            throw new ApiErrorResponse(
                StatusCodes.BAD_REQUEST,
                "Invalid Data",
                `Project #${projectNumber} is in draft and cannot accept cards with non-0.0.x version`
            );
        }
        if (slot?.release?.released) {
            throw new ApiErrorResponse(
                StatusCodes.NOT_ACCEPTABLE,
                "Invalid Data",
                `Card #${number} has already been released and cannot start a new draft`
            );
        }

        if (req.body.note?.type === "refinement") {
            const release = slot?.release && project.releases.find((entry) => entry.code === slot.release!.code);
            if (!slot || !isReleaseBound(slot.statuses.design.status, release?.status)) {
                throw new ApiErrorResponse(
                    StatusCodes.BAD_REQUEST,
                    "Invalid Data",
                    "Refinement notes are only valid while the draft is release-bound"
                );
            }
        }

        res.locals.project = project;
        res.locals.latest = latest as IPlaytestCard | undefined;
        res.locals.draft = draft as IPlaytestCard[] | undefined;
        next();
    }),
    // Creating a card needs CREATE_CARDS, changing an existing draft EDIT_CARDS: a draft project creates a new option
    // with version 0.0.0, and any other project creates whenever the card has no draft yet
    validateRequest<{ project: number; number: number }, unknown, IPlaytestCard, unknown>((principal, req, res) => {
        const project = res.locals.project as IProject;
        const drafts = res.locals.draft as IPlaytestCard[];
        const creates = project.draft ? req.body.version === NEW_OPTION_VERSION : drafts.length === 0;
        return hasPermission(principal, creates ? Permission.CREATE_CARDS : Permission.EDIT_CARDS);
    }),
    asyncHandler<{ project: number; number: number }, IPlaytestCard, DraftCardBody, unknown>(async (req, res) => {
        const { number } = req.params;
        const project = res.locals.project as IProject;
        const latest = res.locals.latest as IPlaytestCard | undefined;
        const drafts = res.locals.draft as IPlaytestCard[] | undefined;

        // Taken off the body before anything else touches it - it says something about the card's
        // inquiries, not about the card, and the card is stored exactly as it arrives
        const { addressedInquiries, ...card } = req.body;
        const code = parseCardCode(false, project.number, number);

        if (latest) {
            card.version = isPreview(latest)
                ? latest.version
                : (inc(latest.version, NoteVersion[card.note.type]) as SemanticVersion);
        }

        asDraft(card, code, project.draft);

        const process = async (action: "create" | "update") => {
            switch (action) {
                case "create":
                    await dataService.cards.create(card, !project.draft);
                    break;
                case "update":
                    await dataService.cards.update(card, !project.draft);
                    break;
            }

            await logActivity(
                LogCategory.CARD,
                action === "create" ? "card.draft.created" : "card.draft.updated",
                `<principal> ${action === "create" ? "created" : "updated"} draft <card>`,
                { context: { card: cardSnapshot(`${project.number}|${number}|${card.version}`, card) } }
            );
        };

        if (project.draft) {
            // If version is 0.0.0, then it is being added as an option for that slot/number.
            // We distinct card options by incrementing the patch to the next available number
            if (card.version === NEW_OPTION_VERSION) {
                await assertSuggestionsUnused(project.number, [card]);
                const usedVersions = new Set(drafts.map((d) => d.version));
                card.version = nextAvailableOptionVersion(usedVersions);
                await process("create");
                await updateSlotPreferences(project.number, number, preferFirst(card.version));
                void slotDiscussionChanged(project.number, number, true);
            } else {
                await process("update");
                void slotDiscussionChanged(project.number, number, true);
            }
        } else {
            // When project is not in draft, can only be one (or none) existing drafts
            const existing = drafts[0];
            if (existing) {
                if (existing.version !== card.version) {
                    await dataService.cards.destroy({ project: project.number, number, version: existing.version });
                    await process("create");
                } else {
                    await process("update");
                }
            } else {
                await process("create");
            }
        }

        // Absent means the caller is not speaking for the inquiries at all - only an editor which showed
        // the boxes may reconcile them, or a save from anywhere else would silently drop every claim
        if (addressedInquiries) {
            await markInquiriesAddressed({ ...card, project: project.number, number }, addressedInquiries);
        }

        res.status(StatusCodes.OK).json(card);
    })
);

// Add several options to a draft project's slot at once - the first given ends up on top
router.post(
    "/:project/:number/options",
    validateRequest(Permission.CREATE_CARDS),
    celebrate({
        [Segments.PARAMS]: CardParams,
        [Segments.BODY]: { cards: Joi.array().items(Schemas.PlaytestingCard.Draft).min(1).required() }
    }),
    loadProject,
    asyncHandler<{ project: number; number: number }, IPlaytestCard[], { cards: IPlaytestCard[] }, unknown>(
        async (req, res) => {
            const { number } = req.params;
            const project = res.locals.project as IProject;
            if (!project.draft) {
                throw new ApiErrorResponse(
                    StatusCodes.NOT_ACCEPTABLE,
                    "Invalid Project",
                    "Options can only be added to a slot while its project is in draft"
                );
            }
            const [[slot], drafts] = await Promise.all([
                dataService.slots.read({ project: project.number, number }),
                dataService.cards.read({ project: project.number, number, draft: true })
            ]);
            if (!slot) {
                throw new ApiErrorResponse(
                    StatusCodes.BAD_REQUEST,
                    "Invalid Data",
                    `Slot #${number} does not exist for project #${project.number}`
                );
            }
            await assertSuggestionsUnused(project.number, req.body.cards);

            const code = parseCardCode(false, project.number, number);
            const usedVersions = new Set(drafts.map((draft) => draft.version));
            const cards = req.body.cards.map((card) => {
                const version = nextAvailableOptionVersion(usedVersions);
                if (!version) {
                    throw new ApiErrorResponse(
                        StatusCodes.NOT_ACCEPTABLE,
                        "Invalid Slot",
                        `Slot #${number} cannot hold any more options`
                    );
                }
                usedVersions.add(version);
                return asDraft({ ...card, project: project.number, number, version }, code, project.draft);
            });
            await dataService.cards.create(cards, false);
            const added = cards.map((card) => card.version);
            await updateSlotPreferences(project.number, number, (preferences) => [
                ...added,
                ...preferences.filter((version) => !added.includes(version))
            ]);
            void slotDiscussionChanged(project.number, number, true);

            for (const card of cards) {
                await logActivity(LogCategory.CARD, "card.draft.created", "<principal> created draft <card>", {
                    context: { card: cardSnapshot(`${project.number}|${number}|${card.version}`, card) }
                });
            }
            res.status(StatusCodes.OK).json(cards);
        }
    )
);

// Delete draft card
router.delete(
    "/:project/:number/draft/:version?",
    validateRequest(Permission.DELETE_CARDS),
    celebrate({
        [Segments.PARAMS]: {
            ...CardParams,
            version: Joi.string().optional().regex(Regex.SemanticVersion)
        }
    }),
    loadProject,
    asyncHandler<{ project: number; number: number; version?: SemanticVersion }, unknown, unknown, unknown>(
        async (req, res) => {
            const { number, version } = req.params;
            const project = res.locals.project as IProject;
            const [deleted] = await dataService.cards.destroy(
                { project: project.number, number, version, draft: true },
                !project.draft
            );
            if (!deleted) {
                throw new ApiErrorResponse(
                    StatusCodes.BAD_REQUEST,
                    "Invalid Data",
                    `Draft card for #${number} in project #${project.number} does not exist`
                );
            }

            await unmarkInquiriesAddressed(deleted);
            if (project.draft) {
                await updateSlotPreferences(project.number, number, withoutPreference(deleted.version));
                void slotDiscussionChanged(project.number, number);
            }

            await logActivity(LogCategory.CARD, "card.draft.deleted", "<principal> deleted draft <card>", {
                context: { card: cardSnapshot(`${project.number}|${number}|${deleted.version}`, deleted) },
                severity: "warn"
            });

            res.status(StatusCodes.OK).json(deleted);
        }
    )
);

type CardSyncParams = {
    project: number;
    number: number;
    version: SemanticVersion;
    type: "image" | "discord" | "github";
};

router.post(
    "/:project/:number/:version/sync/:type",
    celebrate({
        [Segments.PARAMS]: {
            ...CardVersionParams,
            type: Joi.string().valid("image", "discord", "github").required()
        },
        [Segments.QUERY]: {
            forced: Joi.boolean()
        }
    }),
    validateRequest<CardSyncParams, unknown, unknown, unknown>((principal, req) => {
        const { type } = req.params;
        switch (type) {
            case "image":
                return hasPermission(principal, Permission.SYNC_CARD_IMAGES);
            case "discord":
                return hasPermission(principal, Permission.SYNC_CARD_DISCORD);
            case "github":
                return hasPermission(principal, Permission.SYNC_CARD_GITHUB);
            default:
                return false;
        }
    }),
    loadProject,
    asyncHandler<CardSyncParams, unknown, unknown, { forced: boolean }>(async (req, res) => {
        assertSyncableProject(res.locals.project as IProject);
        const { project, number, version, type } = req.params;
        const { forced } = req.query;
        let [card] = await dataService.cards.read({ project, number, version });

        switch (type) {
            case "image": {
                card = await syncImage(card, forced);
                break;
            }
            case "discord": {
                [card] = await syncCardForum([card], forced);
                break;
            }
            case "github": {
                [card] = await syncIssues([card], forced);
                break;
            }
        }

        if (forced) {
            await logActivity(LogCategory.CARD, "card.synced", `<principal> forced a ${type} sync for <card>`, {
                context: { card: cardSnapshot(`${project}|${number}|${version}`, card) }
            });
        }

        res.status(StatusCodes.OK).json(card);
    })
);

// Move a draft card to another slot - draft projects only. Faction follows the target slot.
router.post(
    "/:project/:number/:version/move",
    validateRequest(Permission.EDIT_CARDS),
    celebrate({
        [Segments.PARAMS]: CardVersionParams,
        [Segments.BODY]: { to: Joi.number().required() }
    }),
    asyncHandler<{ project: number; number: number; version: SemanticVersion }, unknown, { to: number }, unknown>(
        async (req, res) => {
            const { project: projectNumber, number, version } = req.params;
            const { to } = req.body;

            const [project] = await dataService.projects.read({ number: projectNumber });
            if (!project) {
                throw new ApiErrorResponse(
                    StatusCodes.BAD_REQUEST,
                    "Invalid Data",
                    `Project #${projectNumber} does not exist`
                );
            }
            if (!project.draft) {
                throw new ApiErrorResponse(
                    StatusCodes.NOT_ACCEPTABLE,
                    "Invalid Project",
                    "Cards can only be moved between slots while a project is in draft"
                );
            }

            const [card] = await dataService.cards.read({ project: projectNumber, number, version });
            if (!card) {
                throw new ApiErrorResponse(
                    StatusCodes.NOT_FOUND,
                    "Invalid Data",
                    `Card #${number} (v${version}) does not exist for project #${projectNumber}`
                );
            }

            const [[targetSlot], targetDrafts] = await Promise.all([
                dataService.slots.read({ project: projectNumber, number: to }),
                dataService.cards.read({ project: projectNumber, number: to, draft: true })
            ]);
            if (!targetSlot) {
                throw new ApiErrorResponse(
                    StatusCodes.BAD_REQUEST,
                    "Invalid Data",
                    `Slot #${to} does not exist for project #${projectNumber}`
                );
            }

            const newVersion = movedOptionVersion(
                version,
                targetDrafts.map((draft) => draft.version)
            );

            const movedCard: IPlaytestCard = {
                ...card,
                number: to,
                version: newVersion,
                faction: targetSlot.faction,
                code: parseCardCode(false, projectNumber, to)
            };

            // number is part of the card's primary key, so a move requires destroy + create rather than an in-place update
            await dataService.cards.destroy({ project: projectNumber, number, version }, false);
            // Still the same card, so it keeps when and by whom it was made - what a slot's reveal knows it by
            const [created] = await dataService.cards.create([movedCard], false, true);
            await updateSlotPreferences(projectNumber, number, withoutPreference(version));
            await updateSlotPreferences(projectNumber, to, preferFirst(newVersion));
            void slotDiscussionChanged(projectNumber, to, true);
            void slotDiscussionChanged(projectNumber, number);

            await logActivity(
                LogCategory.CARD,
                "card.moved",
                `<principal> moved <card> from slot ${number} to slot ${to} in <project>`,
                {
                    context: {
                        card: cardSnapshot(`${projectNumber}|${to}|${newVersion}`, movedCard),
                        project: projectSnapshot(project)
                    }
                }
            );

            res.status(StatusCodes.OK).json(created);
        }
    )
);

export default router;
