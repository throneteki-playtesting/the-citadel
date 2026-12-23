import BaseJoi from "joi";
import * as Cards from "./cards";
import * as Projects from "./projects";
import * as Slots from "./slots";
import * as SlotConditions from "./slotConditions";
import { keywordNames } from "../designGuidelines/deriveFields";
import * as Artwork from "./artwork";
import * as Refinement from "./refinement";
import { statementAnswers } from "./reviews";
import { Regex } from "../utils";
import PermissionEnum from "./permissions";
import { logCategories, logSeverities } from "./logs";
import { sanitiseHtml } from "../richText/sanitise";
import { PIVOT_POINT_MAX_LENGTH } from "../designGuidelines/pivotPoints";
import { DEFAULT_NEUTRAL_WEIGHT, DEFAULT_TREND_RANGE, trendRanges } from "./settings";
import { findTagKindClash, tagKindLabels } from "../designGuidelines/suggestionTags";

// Collect all validation errors instead of stopping at the first - callers rely on seeing the full set.
// `errors.label: false` deliberately isn't baked in here too; see server/src/celebrate.ts for why.
const Joi = BaseJoi.defaults((schema) => schema.options({ abortEarly: false }));

// Prose from the rich text editor. Sanitising here is what makes it unskippable: celebrate replaces the
// body with the validated value, so nothing outside the format survives whichever route it arrived through

// Blank is a value of its own - a field cleared rather than never filled - so most fields take it
const NonEmptyRichText = Joi.string().custom((value: string) => sanitiseHtml(value));
const RichText = NonEmptyRichText.allow("");

const DiscordMetadata = Joi.object({
    messageUrl: Joi.string().uri(),
    lastSynced: Joi.date()
});

const CardDiscordMetadata = DiscordMetadata.keys({ previewUrl: Joi.string().uri() });

const GithubIssueMetadata = Joi.object({
    status: Joi.string().valid(...Cards.githubStatuses),
    issueUrl: Joi.string().uri(),
    closedAt: Joi.date(),
    lastSynced: Joi.date()
});

const GithubPRMetadata = Joi.object({
    status: Joi.string().valid(...Projects.githubStatuses),
    mergedAt: Joi.date(),
    pullRequestUrl: Joi.string().uri(),
    lastSynced: Joi.date()
});

const JoiXNumber = Joi.alternatives()
    .try(Joi.number(), Joi.string().valid("X"))
    .messages({ "alternatives.match": '{{#label}} must be a number or "X"' });
const JoiXDashNumber = Joi.alternatives()
    .try(Joi.number(), Joi.string().valid("X", "-"))
    .messages({ "alternatives.match": '{{#label}} must be a number, "X" or "-"' });

const Permission = Joi.string().valid(...Object.values(PermissionEnum));

export type SchemaType = BaseJoi.ObjectSchema<unknown>;

export const SingleOrArray = (object: BaseJoi.ObjectSchema) =>
    Joi.alternatives().try(object, Joi.array().items(object));

export const Card = {
    Full: Joi.object({
        code: Joi.string().regex(Regex.Card.code),
        faction: Joi.string()
            .required()
            .valid(...Cards.factions),
        name: Joi.string().required(),
        type: Joi.string()
            .required()
            .valid(...Cards.types),
        loyal: Joi.when("type", {
            is: "agenda",
            then: Joi.forbidden(),
            otherwise: Joi.when("faction", {
                is: Joi.not("neutral"),
                then: Joi.boolean().required()
            })
        }),
        traits: Joi.array().items(Joi.string()),
        text: Joi.string(),
        illustrator: Joi.string(),
        flavor: Joi.string(),
        designer: Joi.string(),
        deckLimit: Joi.number(),
        quantity: Joi.number(),
        cost: Joi.when("type", {
            is: Joi.valid("character", "location", "attachment", "event"),
            then: JoiXDashNumber.required()
        }),
        unique: Joi.when("type", {
            is: Joi.valid("character", "location", "attachment"),
            then: Joi.boolean().required()
        }),
        strength: Joi.when("type", {
            is: Joi.valid("character"),
            then: JoiXNumber.required()
        }),
        icons: Joi.when("type", {
            is: Joi.valid("character"),
            then: Joi.object({
                military: Joi.boolean().required(),
                intrigue: Joi.boolean().required(),
                power: Joi.boolean().required()
            }).required()
        }),
        plotStats: Joi.when("type", {
            is: Joi.valid("plot"),
            then: Joi.object({
                income: JoiXNumber.required(),
                initiative: JoiXNumber.required(),
                claim: JoiXNumber.required(),
                reserve: JoiXNumber.required()
            }).required()
        })
    }),
    Partial: Joi.object({
        code: Joi.string().regex(Regex.Card.code),
        faction: Joi.string().valid(...Cards.factions),
        name: Joi.string(),
        type: Joi.string().valid(...Cards.types),
        loyal: Joi.boolean(),
        traits: Joi.array().items(Joi.string()),
        text: Joi.string(),
        illustrator: Joi.string(),
        flavor: Joi.string(),
        designer: Joi.string(),
        deckLimit: Joi.number(),
        quantity: Joi.number(),
        cost: JoiXDashNumber,
        unique: Joi.boolean(),
        strength: JoiXNumber,
        icons: Joi.object({
            military: Joi.boolean(),
            intrigue: Joi.boolean(),
            power: Joi.boolean()
        }),
        plotStats: Joi.object({
            income: JoiXNumber,
            initiative: JoiXNumber,
            claim: JoiXNumber,
            reserve: JoiXNumber
        })
    })
};

export const PlaytestingCard = {
    Full: Card.Full.keys({
        project: Joi.number().required(),
        number: Joi.number().required(),
        version: Joi.string().required().regex(Regex.SemanticVersion),
        latest: Joi.boolean(),
        draft: Joi.boolean(),
        note: Joi.object({
            type: Joi.string()
                .required()
                .valid(...Cards.noteTypes),
            text: NonEmptyRichText.when("type", {
                is: Joi.not("implemented"),
                then: Joi.required()
            })
        }),
        playtesting: Joi.string().regex(Regex.SemanticVersion),
        implemented: Joi.boolean().required(),
        suggestionId: Joi.string(),
        released: Joi.object({
            code: Joi.string().required(),
            number: Joi.number().required()
        }),
        _metadata: Joi.object({
            github: GithubIssueMetadata,
            discord: CardDiscordMetadata,
            imageUrl: Joi.string().uri()
        }),
        updated: Joi.date(),
        updatedBy: Joi.string(),
        created: Joi.date(),
        createdBy: Joi.string()
    }),
    Partial: Card.Partial.keys({
        project: Joi.number(),
        number: Joi.number(),
        version: Joi.string().regex(Regex.SemanticVersion),
        latest: Joi.boolean(),
        draft: Joi.boolean(),
        note: Joi.object({
            type: Joi.string().valid(...Cards.noteTypes),
            text: RichText
        }),
        playtesting: Joi.string().regex(Regex.SemanticVersion),
        implemented: Joi.boolean(),
        suggestionId: Joi.string(),
        released: Joi.object({
            code: Joi.string().required(),
            number: Joi.number().required()
        }),
        _metadata: Joi.object({
            github: GithubIssueMetadata,
            discord: CardDiscordMetadata,
            imageUrl: Joi.string().uri()
        }),
        updated: Joi.date(),
        updatedBy: Joi.string(),
        created: Joi.date(),
        createdBy: Joi.string()
    }),
    Draft: Card.Full.keys({
        project: Joi.number().required(),
        number: Joi.number().required(),
        version: Joi.string().regex(Regex.SemanticVersion),
        latest: Joi.boolean(),
        draft: Joi.boolean(),
        note: Joi.object({
            type: Joi.string()
                .required()
                .valid(...Cards.noteTypes),
            text: NonEmptyRichText.when("type", {
                is: Joi.not("implemented"),
                then: Joi.required()
            })
        }).when("version", { not: Joi.string().pattern(/^0\.0\.\d+$/), then: Joi.required() }),
        playtesting: Joi.string().regex(Regex.SemanticVersion),
        implemented: Joi.boolean(),
        suggestionId: Joi.string(),
        // Refinement inquiries this update claims to fix. Read off the body and never stored on the card
        addressedInquiries: Joi.array().items(Joi.number()),
        released: Joi.forbidden(),
        _metadata: Joi.object({
            github: GithubIssueMetadata,
            discord: CardDiscordMetadata,
            imageUrl: Joi.string().uri()
        }),
        updated: Joi.date(),
        updatedBy: Joi.string(),
        created: Joi.date(),
        createdBy: Joi.string()
    })
};

export const RenderedCard = {
    Full: Card.Full.keys({
        code: Joi.forbidden(), // Code not required (from card schema)
        key: Joi.string().required(),
        watermark: Joi.object({
            top: Joi.string(),
            middle: Joi.string(),
            bottom: Joi.string()
        })
    }),
    Partial: Card.Partial.keys({
        code: Joi.forbidden(), // Code not required (from card schema)
        key: Joi.string(),
        watermark: Joi.object({
            top: Joi.string(),
            middle: Joi.string(),
            bottom: Joi.string()
        })
    })
};

// Snapshot of watched fields at last Discord sync, for the suggestion forum's "what changed" edit message
const DiscordMetadataWithSnapshot = DiscordMetadata.keys({
    lastSyncedSnapshot: Joi.object().unknown(true),
    legacyUrl: Joi.string().uri()
});

const ArchivedInfo = Joi.object({
    reason: Joi.string()
        .valid(...Cards.archiveReasons)
        .required(),
    details: Joi.when("reason", {
        is: Joi.valid("other", "rejected"),
        then: Joi.string().required(),
        otherwise: Joi.string()
    }),
    project: Joi.object({
        code: Joi.string().required(),
        number: Joi.number().required()
    }),
    archivedAt: Joi.date().required(),
    archivedBy: Joi.string()
});

// Shared field definitions between the strict (submit-time) and partial (draft-time) Questions schemas
const questionsFields = {
    // Most cards have neither - absent is "none", so these default rather than require an explicit
    // empty array. Ids are dynamic/DB-driven (see settings), so only shape is validated here.
    rewards: Joi.array().items(Joi.string()).default([]),
    downsides: Joi.array().items(Joi.string()).default([]),
    // Most cards have none - 0 is a real, complete answer, so this defaults rather than forcing a confirmation.
    triggeredAbilityCount: Joi.number().integer().min(0).default(0),
    naturalTrigger: Joi.boolean(),
    repeatabilityRestricted: Joi.boolean(),
    iconic: Joi.boolean(),
    // Which game modes the design is meant for - a draft may leave it empty, a submission may not
    intendedGameModes: Joi.array()
        .items(Joi.string().valid(...Cards.gameModeTypes))
        .unique()
        .default([])
};

const QuestionsPartial = Joi.object({
    ...questionsFields
});

// naturalTrigger/repeatabilityRestricted are required only once triggeredAbilityCount > 0 - the
// `.required()` on `is` is load-bearing, or a missing count would itself satisfy `is`.
const Questions = Joi.object({
    rewards: questionsFields.rewards,
    downsides: questionsFields.downsides,
    triggeredAbilityCount: questionsFields.triggeredAbilityCount,
    naturalTrigger: Joi.when("triggeredAbilityCount", {
        is: Joi.number().greater(0).required(),
        then: Joi.boolean().required()
    }),
    repeatabilityRestricted: Joi.when("triggeredAbilityCount", {
        is: Joi.number().greater(0).required(),
        then: Joi.boolean().required()
    }),
    iconic: Joi.boolean().required(),
    intendedGameModes: questionsFields.intendedGameModes.min(1).required().messages({
        "array.min": "Choose at least one game mode",
        "any.required": "Choose at least one game mode"
    })
});

// Always server-computed via deriveFields() before validation runs - a client-sent value is
// discarded. Defaulted, not required: the client's own local mirror isn't ready until after mount.
const Derived = Joi.object({
    triggerTypes: Joi.array().items(Joi.string()).default([]),
    keywords: Joi.array()
        .items(
            Joi.object({
                keyword: Joi.string().required(),
                value: Joi.alternatives().try(Joi.number(), Joi.string())
            })
        )
        .default([])
}).default({ triggerTypes: [], keywords: [] });

// Denormalized onto the document and kept in sync server-side (see forceTags in suggestions.ts and
// settingsRepository.ts's resyncSuggestionTags) - same server-computed convention as `derived`.
const SuggestionTags = Joi.array().items(Joi.string()).default([]);

// Whether a rule currently NEEDS a justification isn't checked here (beyond Joi's `.when()`) -
// POST /:id/submit recomputes checklistRules() itself and reports any gap as a field error.
const ChecklistJustifications = Joi.object()
    .pattern(Joi.string().valid(...Cards.checklistRuleIds), Joi.string())
    .default({});

// Never client-writable in practice - PUT /:id(/draft) force this server-side (same convention as
// `derived`); only /:id/reaction and /:id/approve may actually change it.
const SuggestionEngagement = Joi.object({
    reactions: Joi.object()
        .pattern(
            Joi.string(),
            Joi.object({
                type: Joi.string()
                    .valid(...Cards.reactionTypes)
                    .required(),
                reactedAt: Joi.date().required()
            })
        )
        .default({}),
    approvedBy: Joi.string(),
    approvedAt: Joi.date()
});

const suggestionSharedFields = {
    id: Joi.string(),
    created: Joi.date(),
    createdBy: Joi.string(),
    updated: Joi.date(),
    updatedBy: Joi.string(),
    archived: ArchivedInfo,
    // Server-owned, like engagement - every route carries the stored value over whatever a body claims
    legacy: Joi.boolean(),
    _metadata: Joi.object({
        discord: DiscordMetadataWithSnapshot,
        engagement: SuggestionEngagement
    }),
    card: Card.Full.required(),
    // Deliberately NOT `.required()` here too - `.default()` doesn't make the key optional, and
    // chaining `.required()` after it re-imposes the exact check the default exists to avoid.
    derived: Derived,
    tags: SuggestionTags,
    checklistJustifications: ChecklistJustifications,
    pivotPoints: Joi.array().items(Joi.string().max(PIVOT_POINT_MAX_LENGTH)),
    comparableCards: Joi.array().items(Joi.string()),
    combosWith: Joi.array().items(Joi.string()),
    // Now edited as rich text (RichTextArea), same sanitise-at-the-boundary rule every other rich
    // text field uses - was a plain string when it was a plain Textarea.
    notes: RichText
};

export const CardSuggestion = {
    /** The general stored-object shape, and the submit-time schema - whether checklistJustifications
     *  actually covers every failing rule is checked server-side at submit time, not here. */
    Full: Joi.object({
        ...suggestionSharedFields,
        draft: Joi.boolean().required(),
        questions: Questions.required(),
        pivotPoints: suggestionSharedFields.pivotPoints.default([]),
        comparableCards: suggestionSharedFields.comparableCards.default([]),
        combosWith: suggestionSharedFields.combosWith.default([])
    }),
    Partial: Joi.object({
        ...suggestionSharedFields,
        card: Card.Partial,
        derived: Derived,
        draft: Joi.boolean(),
        questions: QuestionsPartial
    }),
    /** the permissive, in-progress-save schema - only a fully valid `card` is required */
    DraftSave: Joi.object({
        ...suggestionSharedFields,
        draft: Joi.boolean(),
        questions: QuestionsPartial
    })
};

const ReleaseSlots = Joi.array().items(
    Joi.object({
        faction: Joi.string()
            .required()
            .valid(...Cards.factions),
        count: Joi.number().integer().min(0).required()
    })
);

export const Release = {
    Full: Joi.object({
        code: Joi.string().required(),
        name: Joi.string().required(),
        number: Joi.number().required(),
        capacity: Joi.number().required(),
        slots: ReleaseSlots.required(),
        plannedDate: Joi.string().regex(Regex.ReleaseDate),
        releasedDate: Joi.string().regex(Regex.ReleaseDate),
        status: Joi.string()
            .required()
            .valid(...Projects.releaseStatuses),
        article: Joi.object({
            url: Joi.string().uri(),
            status: Joi.string().valid(...Projects.articleStatuses)
        }),
        _metadata: Joi.object({
            discord: DiscordMetadata
        }),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    Partial: Joi.object({
        code: Joi.string(),
        name: Joi.string(),
        number: Joi.number(),
        capacity: Joi.number(),
        slots: ReleaseSlots,
        plannedDate: Joi.string().regex(Regex.ReleaseDate),
        releasedDate: Joi.string().regex(Regex.ReleaseDate),
        status: Joi.string().valid(...Projects.releaseStatuses),
        article: Joi.object({
            url: Joi.string().uri(),
            status: Joi.string().valid(...Projects.articleStatuses)
        }),
        _metadata: Joi.object({
            discord: DiscordMetadata
        }),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    }),
    // Used for create/edit bodies - number, capacity & releasedDate are server-managed (number via sequence assignment/reorder, capacity derived from slots, the rest via the publish action)
    Draft: Joi.object({
        code: Joi.string().required(),
        name: Joi.string().required(),
        number: Joi.forbidden(),
        capacity: Joi.forbidden(),
        slots: ReleaseSlots.min(1).required(),
        plannedDate: Joi.string().regex(Regex.ReleaseDate),
        releasedDate: Joi.forbidden(),
        status: Joi.string().valid(...Projects.releaseStatuses),
        article: Joi.object({
            url: Joi.string().uri(),
            status: Joi.string().valid(...Projects.articleStatuses)
        }),
        _metadata: Joi.forbidden(),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    })
};

// Artwork and artists are addressed by link rather than stored, so a half-typed one is the whole failure
const Link = Joi.string()
    .uri({ scheme: ["http", "https"] })
    .messages({
        "string.uri": "Enter a full link, starting with http:// or https://",
        "string.uriCustomScheme": "Enter a full link, starting with http:// or https://"
    });

// ISO 13616: 2-letter country code, 2 check digits, then up to 30 alphanumeric BBAN characters (15-34 total)
const IBAN_FORMAT = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

// ISO 9362: 4-letter bank code, 2-letter country code, 2-character location code, optional 3-character branch code
const SWIFT_BIC_FORMAT = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

// Digit-by-digit remainder, so the numeric string (which can run past 30 characters) never has to be
// parsed as a single number
function mod97(numeric: string): number {
    return numeric.split("").reduce((remainder, digit) => (remainder * 10 + Number(digit)) % 97, 0);
}

// ISO 7064 MOD 97-10 checksum: move the country code and check digits to the end, letters become A=10..Z=35,
// and the result must be 1 - catches typos a format check alone lets through
function isValidIbanChecksum(iban: string): boolean {
    const rearranged = iban.slice(4) + iban.slice(0, 4);
    const numeric = rearranged
        .split("")
        .map((char) => (/[A-Z]/.test(char) ? (char.charCodeAt(0) - 55).toString() : char))
        .join("");
    return mod97(numeric) === 1;
}

// Required with a friendly message while its type is selected, left optional otherwise - same reasoning
// as sourcedOption's isInUse split. `base` carries any extra rules a field needs beyond "required"
function requiredWhen(type: Artwork.PaymentType, message: string, base: BaseJoi.StringSchema = Joi.string().trim()) {
    return Joi.when("type", {
        is: type,
        then: base.required().messages({ "any.required": message, "string.empty": message }),
        otherwise: Joi.string().trim().allow("")
    });
}

const artistPayment = Joi.object({
    type: Joi.string()
        .required()
        .valid(...Artwork.paymentTypes),
    revtag: requiredWhen("revolut", "Provide their Revtag"),
    email: requiredWhen("paypal", "Provide their PayPal email"),
    accountName: requiredWhen("bankTransfer", "Provide the account name"),
    iban: requiredWhen(
        "bankTransfer",
        "Provide the IBAN",
        Joi.string()
            .trim()
            .uppercase()
            .replace(/\s+/g, "")
            .pattern(IBAN_FORMAT)
            .custom((value, helpers) => (isValidIbanChecksum(value) ? value : helpers.error("any.invalid")))
            .messages({ "string.pattern.base": "Enter a valid IBAN", "any.invalid": "Enter a valid IBAN" })
    ),
    swiftBic: requiredWhen(
        "bankTransfer",
        "Provide the SWIFT/BIC",
        Joi.string()
            .trim()
            .uppercase()
            .replace(/\s+/g, "")
            .pattern(SWIFT_BIC_FORMAT)
            .messages({ "string.pattern.base": "Enter a valid SWIFT/BIC code" })
    )
});

// Generic - not suggestions-specific, just currently only used there. No Full variant: exactly one
// document per type, so nothing ever reads it through a filterable GET query.
export const RewardDownsideOption = {
    // Body for create/edit within a settings PATCH - id is still supplied here (unlike Artist.Draft),
    // since the option lives inside an array the caller sends whole rather than one row at a time
    Draft: Joi.object({
        id: Joi.string().guid().required(),
        label: Joi.string().trim().required().messages({
            "any.required": "Provide a label",
            "string.empty": "Provide a label"
        }),
        description: Joi.string().trim().required().messages({
            "any.required": "Provide a description",
            "string.empty": "Provide a description"
        }),
        aspects: Joi.array().items(Joi.string().trim().lowercase()).unique().default([]),
        archetypes: Joi.array().items(Joi.string().trim().lowercase()).unique().default([]),
        keywords: Joi.array()
            .items(Joi.string().valid(...keywordNames))
            .unique()
            .default([]),
        requiresLoyalty: Joi.boolean(),
        enabled: Joi.boolean().default(true)
    })
};

// No Full variant here either, for the same reason as RewardDownsideOption above.
export const Settings = {
    Suggestions: {
        Draft: Joi.object({
            minimumLikesThreshold: Joi.number().integer().min(1).default(3),
            rewardOptions: Joi.array().items(RewardDownsideOption.Draft).unique("id").default([]),
            downsideOptions: Joi.array().items(RewardDownsideOption.Draft).unique("id").default([]),
            neutralWeight: Joi.number().min(1).max(10).precision(1).default(DEFAULT_NEUTRAL_WEIGHT),
            defaultTrendRange: Joi.string()
                .valid(...trendRanges)
                .default(DEFAULT_TREND_RANGE)
        }).custom((value, helpers) => {
            if (value.downsideOptions.some((option: { requiresLoyalty?: boolean }) => option.requiresLoyalty)) {
                return helpers.message({ custom: "Only rewards can require loyalty" });
            }
            // A tag's colour is looked up from its kind, so it can only be one - an archetype can't also be an
            // aspect, and an aspect given to a reward can't also be a drawback on a downside.
            const clash = findTagKindClash(value.rewardOptions, value.downsideOptions);
            if (clash) {
                const [first, second] = clash.kinds;
                return helpers.message({
                    custom: `"${clash.tag}" is used as both ${tagKindLabels[first].toLowerCase()} and ${tagKindLabels[second].toLowerCase()}`
                });
            }
            return value;
        })
    }
};

export const Artist = {
    Full: Joi.object({
        id: Joi.string().required(),
        name: Joi.string().required(),
        contact: Joi.string().allow(""),
        portfolio: Joi.string().uri().allow(""),
        blanketPermission: Joi.boolean(),
        payment: artistPayment,
        notes: Joi.string().allow(""),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    // Body for create/edit - id and the audit fields are server-managed
    Draft: Joi.object({
        id: Joi.forbidden(),
        name: Joi.string().trim().required().messages({
            "any.required": "Provide the artist's name",
            "string.empty": "Provide the artist's name"
        }),
        contact: Joi.string().trim().allow(""),
        portfolio: Link.allow(""),
        blanketPermission: Joi.boolean(),
        payment: artistPayment,
        notes: Joi.string().trim().allow(""),
        created: Joi.forbidden(),
        createdBy: Joi.forbidden(),
        updated: Joi.forbidden(),
        updatedBy: Joi.forbidden()
    })
};

// In use, an option is being put forward and must name both a piece and an artist; held, it answers for nothing
const sourcedOption = (isInUse: boolean) =>
    Joi.object({
        id: Joi.string().required(),
        url: isInUse
            ? Link.required().messages({
                  "any.required": "Add a link to this option's image",
                  "string.empty": "Add a link to this option's image"
              })
            : Link.allow("").required(),
        artist: isInUse
            ? Joi.string().required().messages({
                  "any.required": "Choose the artist behind this option",
                  "string.empty": "Choose the artist behind this option"
              })
            : Joi.string().allow(""),
        ffg: Joi.boolean(),
        // Unlike the rest of the option, not restated from Artwork.canImplyPermission: it also allows
        // "implied" via blanket permission, invisible here since only the artist's id is present
        contact: Joi.string()
            .required()
            .valid(...Artwork.artworkContactStates),
        notes: Joi.string().allow("")
    });

const sourcedArtwork = (isInUse: boolean) =>
    Joi.object({
        options: Joi.array().required().items(sourcedOption(isInUse)),
        selectedId: Joi.string()
    });

// The per-type blocks are the same whether a slot is being read whole or patched, so only status/type differ
const ArtworkDetails = {
    // Only the type actually in use is validated strictly, so an unused block never holds up an unrelated save
    sourced: Joi.when("type", { is: "sourced", then: sourcedArtwork(true), otherwise: sourcedArtwork(false) }),
    commissioned: Joi.object({
        artist: Joi.string(),
        estimatedCompletion: Joi.date(),
        paidBy: Joi.string().allow(""),
        cost: Joi.object({
            amount: Joi.number().min(0).required(),
            currency: Joi.string().required()
        }),
        url: Link.allow(""),
        paid: Joi.boolean(),
        notes: Joi.string().allow("")
    }),
    ai: Joi.object({
        generatedBy: Joi.string(),
        resource: Joi.string().allow(""),
        url: Link.allow(""),
        notes: Joi.string().allow("")
    }),
    prep: Joi.array().items(
        Joi.object({
            flag: Joi.string()
                .required()
                .valid(...Artwork.artworkPrepFlags),
            done: Joi.boolean().required()
        })
    )
};

// The whole artwork block. Exported as Slot.ArtworkProgress so the tab validates its draft against the
// same object PATCH does, rather than against a hand-written mirror of it
const ArtworkProgress = Joi.object({
    status: Joi.string().valid(...Slots.artworkStatuses),
    type: Joi.string().valid(...Slots.artworkTypes),
    assignee: Joi.string().allow(""),
    ...ArtworkDetails
});

// The PATCH merge only touches keys present in the body, and JSON drops undefined, so a cleared type is sent as ""
const ArtworkUpdate = ArtworkProgress.keys({
    type: Joi.string()
        .valid(...Slots.artworkTypes)
        .allow("")
});

const semanticVersion = Joi.string().regex(Regex.SemanticVersion);

// The refinement records appear both in Slot.Full (a whole stored document) and Slot.Partial (a PATCH
// body), which differ only in whether the server-managed fields have to be there
const auditKeys = (isFull: boolean) => ({
    created: isFull ? Joi.date().required() : Joi.date(),
    createdBy: isFull ? Joi.string().required() : Joi.string(),
    updated: isFull ? Joi.date().required() : Joi.date(),
    updatedBy: isFull ? Joi.string().required() : Joi.string()
});

const refinementCheck = (isFull: boolean) =>
    Joi.object({
        version: isFull ? semanticVersion.required() : semanticVersion,
        ...auditKeys(isFull)
    });

/** Body for PATCH .../inquiries/:inquiry/resolution. The note is required unless something has already
 *  been decided for the inquiry - a card update's own note, or the no-change note, stands as the record. */
export const inquiryResolution = (isDecided: boolean) =>
    Joi.object({
        // Closing is one route. `rejected` remains readable in stored data but is no longer produced -
        // "reject" read as the inquiry being wrong, where closing one is often accepting a known risk
        status: Joi.string().required().valid("resolved"),
        note: isDecided
            ? NonEmptyRichText
            : NonEmptyRichText.required().messages({
                  "any.required": "Say why this is being resolved",
                  "string.empty": "Say why this is being resolved"
              })
    });

const inquiry = (isFull: boolean) =>
    Joi.object({
        inquiry: isFull ? Joi.number().required() : Joi.number(),
        version: isFull ? semanticVersion.required() : semanticVersion,
        addressedIn: semanticVersion,
        noChange: Joi.object({
            by: Joi.string().required(),
            at: Joi.date().required(),
            note: NonEmptyRichText.required()
        }),
        severity: isFull
            ? Joi.string()
                  .required()
                  .valid(...Refinement.inquirySeverities)
            : Joi.string().valid(...Refinement.inquirySeverities),
        status: isFull
            ? Joi.string()
                  .required()
                  .valid(...Refinement.inquiryStatuses)
            : Joi.string().valid(...Refinement.inquiryStatuses),
        summary: isFull
            ? Joi.string().required().max(Refinement.INQUIRY_SUMMARY_MAX)
            : Joi.string().max(Refinement.INQUIRY_SUMMARY_MAX),
        detail: RichText,
        resolution: Joi.object({
            by: Joi.string().required(),
            at: Joi.date().required(),
            // Absent where something was already decided for the inquiry - see inquiryResolution
            note: NonEmptyRichText
        }),
        _metadata: Joi.object({
            discord: DiscordMetadata.keys({ startedBy: Joi.string() })
        }),
        ...auditKeys(isFull)
    });

const conditionStat = (stats: SlotConditions.ConditionStat | SlotConditions.ConditionStat[]) =>
    Joi.string()
        .valid(...[stats].flat())
        .required();

// Either bound may be left open, but never both - a range with neither says nothing
const rangeCondition = Joi.object({
    stat: conditionStat([...SlotConditions.rangeStats]),
    min: Joi.number().integer().min(0),
    max: Joi.number()
        .integer()
        .min(0)
        .when("min", {
            is: Joi.exist(),
            then: Joi.number().min(Joi.ref("min")).messages({ "number.min": "Can't be below the minimum" })
        })
})
    .or("min", "max")
    .messages({ "object.missing": "Give a minimum, a maximum, or both" });

const slotCondition = Joi.alternatives().conditional(".stat", {
    switch: [
        {
            is: "type",
            then: Joi.object({
                stat: conditionStat("type"),
                types: Joi.array()
                    .items(Joi.string().valid(...Cards.types))
                    .min(1)
                    .unique()
                    .required()
            })
        },
        {
            is: Joi.valid("unique", "loyal"),
            then: Joi.object({ stat: conditionStat(["unique", "loyal"]), value: Joi.boolean().required() })
        },
        { is: Joi.valid(...SlotConditions.rangeStats), then: rangeCondition },
        {
            is: "icons",
            then: Joi.object({
                stat: conditionStat("icons"),
                icons: Joi.object(Object.fromEntries(Cards.challengeIcons.map((icon) => [icon, Joi.boolean()])))
                    .min(1)
                    .required()
                    .messages({ "object.min": "Choose at least one icon to require or forbid" })
            })
        },
        {
            is: "traits",
            then: Joi.object({
                stat: conditionStat("traits"),
                traits: Joi.array().items(Joi.string()).min(1).unique().required()
            })
        },
        {
            is: "keywords",
            then: Joi.object({
                stat: conditionStat("keywords"),
                keywords: Joi.array()
                    .items(Joi.string().valid(...keywordNames))
                    .min(1)
                    .unique()
                    .required()
            })
        }
    ],
    otherwise: Joi.object({ stat: conditionStat([...SlotConditions.conditionStats]) })
});

// One per stat, and only what the slot's types can carry - the same rule the editor offers conditions by
const slotConditions = Joi.array()
    .items(slotCondition)
    .unique("stat")
    .messages({ "array.unique": "Each stat can only have one condition" })
    .custom((conditions: SlotConditions.SlotCondition[], helpers) => {
        const blocker = SlotConditions.conditionsBlocker(conditions);
        return blocker ? helpers.message({ custom: blocker }) : conditions;
    });

const slotPreferences = Joi.array().items(Joi.string().regex(Regex.SemanticVersion)).unique();

const slotOptionFields = {
    conditions: slotConditions,
    important: Joi.boolean(),
    notes: RichText
};

export const Slot = {
    // Shared with the client's artwork form, so the tab and PATCH refuse the same things
    ArtworkProgress,
    // Body for PATCH /:slot/artwork - ArtworkProgress, with "" clearing the type
    ArtworkUpdate,
    // Body for PUT /:slot/options - the whole set, since an option left out is one being cleared
    Options: Joi.object(slotOptionFields),
    // Body for PUT /:slot/preferences - every option in the slot, most preferred first
    Preferences: Joi.object({ preferences: slotPreferences.required() }),
    Full: Joi.object({
        project: Joi.number().required(),
        number: Joi.number().required(),
        faction: Joi.string()
            .required()
            .valid(...Cards.factions),
        ...slotOptionFields,
        preferences: slotPreferences,
        faq: RichText,
        statuses: Joi.object({
            design: Joi.object({
                status: Joi.string()
                    .required()
                    .valid(...Slots.designStatuses),
                checks: Joi.object({
                    release: Joi.array()
                        .required()
                        .items(
                            Joi.object({
                                ready: Joi.boolean().required(),
                                categories: Joi.array().items(Joi.string().valid(...Slots.releaseCheckCategories)),
                                note: Joi.string().max(Slots.RELEASE_CHECK_NOTE_MAX).allow(""),
                                version: Joi.string().required().regex(Regex.SemanticVersion),
                                _metadata: Joi.object({
                                    discord: DiscordMetadata
                                }),
                                created: Joi.date().required(),
                                createdBy: Joi.string().required(),
                                updated: Joi.date().required(),
                                updatedBy: Joi.string().required()
                            })
                        ),
                    refinement: Joi.array().required().items(refinementCheck(true))
                }).required(),
                inquiries: Joi.array().required().items(inquiry(true)),
                finalApproval: Joi.object({
                    by: Joi.string().required(),
                    at: Joi.date().required()
                })
            }).required(),
            artwork: ArtworkProgress.fork("status", (status) => status.required()).required(),
            production: Joi.string()
                .required()
                .valid(...Slots.productionStatuses)
        }).required(),
        release: Joi.object({
            code: Joi.string().required(),
            position: Joi.number().required(),
            released: Joi.boolean()
        }),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    Partial: Joi.object({
        project: Joi.number(),
        number: Joi.number(),
        faction: Joi.string().valid(...Cards.factions),
        faq: RichText,
        statuses: Joi.object({
            design: Joi.object({
                status: Joi.string().valid(...Slots.designStatuses),
                checks: Joi.object({
                    release: Joi.array().items(
                        Joi.object({
                            ready: Joi.boolean().required(),
                            categories: Joi.array().items(Joi.string().valid(...Slots.releaseCheckCategories)),
                            note: Joi.string().max(Slots.RELEASE_CHECK_NOTE_MAX).allow(""),
                            version: Joi.string().regex(Regex.SemanticVersion),
                            _metadata: Joi.object({
                                discord: DiscordMetadata
                            }),
                            created: Joi.date(),
                            createdBy: Joi.string(),
                            updated: Joi.date(),
                            updatedBy: Joi.string()
                        })
                    ),
                    refinement: Joi.array().items(refinementCheck(false))
                }),
                inquiries: Joi.array().items(inquiry(false)),
                finalApproval: Joi.object({
                    by: Joi.string().required(),
                    at: Joi.date().required()
                }).allow(null)
            }),
            artwork: ArtworkProgress,
            production: Joi.string().valid(...Slots.productionStatuses)
        }),
        release: Joi.object({
            code: Joi.string().required(),
            position: Joi.number().required(),
            released: Joi.boolean()
        }).allow(null),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    }),
    // Body for PATCH /:slot/design/checks - shared with the client's release-check form validation
    ReleaseCheck: Joi.object({
        ready: Joi.boolean().required(),
        categories: Joi.when("ready", {
            is: false,
            then: Joi.array()
                .required()
                .min(1)
                .items(Joi.string().valid(...Slots.releaseCheckCategories))
                .messages({
                    "any.required": "Select at least one category",
                    "array.min": "Select at least one category"
                }),
            otherwise: Joi.forbidden()
        }),
        note: Joi.when("ready", {
            is: false,
            then: Joi.string().trim().max(Slots.RELEASE_CHECK_NOTE_MAX).required().messages({
                "any.required": "Provide your reasoning",
                "string.empty": "Provide your reasoning"
            }),
            otherwise: Joi.forbidden()
        })
    }),
    // Body for POST/PUT .../inquiries - shared with the client's raise form, so both refuse the same things
    Inquiry: Joi.object({
        severity: Joi.string()
            .required()
            .valid(...Refinement.inquirySeverities)
            .messages({ "any.required": "Choose how serious this is", "any.only": "Choose how serious this is" }),
        summary: Joi.string()
            .trim()
            .max(Refinement.INQUIRY_SUMMARY_MAX)
            .required()
            .messages({
                "any.required": "Summarise this inquiry in a few words",
                "string.empty": "Summarise this inquiry in a few words",
                "string.max": `Keep the summary to ${Refinement.INQUIRY_SUMMARY_MAX} characters or fewer`
            }),
        detail: RichText
    }),
    InquiryResolution: inquiryResolution,
    // Body for PUT .../inquiries/:inquiry/no-change
    InquiryNoChange: Joi.object({
        note: NonEmptyRichText.required().messages({
            "any.required": "Say why nothing is changing",
            "string.empty": "Say why nothing is changing"
        })
    }),
    // Body for PATCH /:slot/faq
    Faq: Joi.object({ faq: RichText.required() })
};

const slotCount = Joi.number().integer().min(0);

export const Project = {
    Full: Joi.object({
        number: Joi.number().integer().max(99).required(),
        name: Joi.string().required(),
        code: Joi.string().required(),
        active: Joi.boolean().required(),
        draft: Joi.boolean().required(),
        description: RichText,
        script: Joi.string(),
        type: Joi.string()
            .required()
            .valid(...Projects.types),
        cardCount: Joi.object({
            baratheon: Joi.number().required(),
            greyjoy: Joi.number().required(),
            lannister: Joi.number().required(),
            martell: Joi.number().required(),
            thenightswatch: Joi.number().required(),
            stark: Joi.number().required(),
            targaryen: Joi.number().required(),
            tyrell: Joi.number().required(),
            neutral: Joi.number().required()
        }).required(),
        version: Joi.number().required(),
        milestone: Joi.number(),
        mandateUrl: Joi.string(),
        _metadata: Joi.object({ discord: Joi.object({ forumUrl: Joi.string().uri(), lastSynced: Joi.date() }) }),
        formUrl: Joi.string(),
        emoji: Joi.string(),
        owners: Joi.array().items(Joi.string()),
        template: Joi.string(),
        releases: Joi.array().items(Release.Full).required(),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    Partial: Joi.object({
        number: Joi.number().integer().max(99),
        name: Joi.string(),
        code: Joi.string(),
        active: Joi.boolean(),
        draft: Joi.boolean(),
        description: RichText,
        script: Joi.string(),
        type: Joi.string().valid(...Projects.types),
        cardCount: Joi.object({
            baratheon: Joi.number(),
            greyjoy: Joi.number(),
            lannister: Joi.number(),
            martell: Joi.number(),
            thenightswatch: Joi.number(),
            stark: Joi.number(),
            targaryen: Joi.number(),
            tyrell: Joi.number(),
            neutral: Joi.number()
        }),
        version: Joi.number(),
        milestone: Joi.number(),
        mandateUrl: Joi.string(),
        formUrl: Joi.string(),
        emoji: Joi.string(),
        owners: Joi.array().items(Joi.string()),
        template: Joi.string(),
        releases: Joi.array().items(Release.Partial),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    }),
    Draft: Joi.object({
        number: Joi.number().integer().max(99).required(),
        name: Joi.string().required(),
        code: Joi.string().required(),
        active: Joi.boolean().required(),
        draft: Joi.boolean().required(),
        description: RichText,
        script: Joi.string(),
        type: Joi.string()
            .required()
            .valid(...Projects.types),
        cardCount: Joi.object({
            baratheon: Joi.number(),
            greyjoy: Joi.number(),
            lannister: Joi.number(),
            martell: Joi.number(),
            thenightswatch: Joi.number(),
            stark: Joi.number(),
            targaryen: Joi.number(),
            tyrell: Joi.number(),
            neutral: Joi.number()
        }),
        releases: Joi.array().items(Release.Partial),
        version: Joi.number().required(),
        milestone: Joi.number(),
        mandateUrl: Joi.string(),
        formUrl: Joi.string(),
        emoji: Joi.string(),
        owners: Joi.array().items(Joi.string()),
        template: Joi.string(),
        // Not stored - how many slots each faction should have, which the server opens, creates or closes slots to meet
        slotCounts: Joi.object(Object.fromEntries(Cards.factions.map((faction) => [faction, slotCount]))),
        // Not stored - the order factions' slots are numbered in, which the server renumbers the slots to match
        slotOrder: Joi.array().items(Joi.string().valid(...Cards.factions)),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    })
};

export const PlaytestingUpdate = {
    Full: Joi.object({
        project: Joi.number().required(),
        version: Joi.number().required(),
        description: RichText,
        cardChanges: Joi.object().pattern(Joi.number(), Joi.string().regex(Regex.SemanticVersion)).required(),
        pullRequest: Joi.string(),
        _metadata: Joi.object({
            github: GithubPRMetadata,
            discord: DiscordMetadata
        }),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    Partial: Joi.object({
        project: Joi.number(),
        version: Joi.number(),
        description: RichText,
        cardChanges: Joi.object().pattern(Joi.number(), Joi.string().regex(Regex.SemanticVersion)),
        pullRequest: Joi.string(),
        _metadata: Joi.object({
            github: GithubPRMetadata,
            discord: DiscordMetadata
        }),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    }),
    Draft: Joi.object({
        project: Joi.number().required(),
        description: RichText,
        cardChanges: Joi.object().pattern(Joi.number(), Joi.string().regex(Regex.SemanticVersion)).required(),
        _metadata: Joi.object({
            github: GithubPRMetadata
        }),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    })
};

const ReviewDeckSchema = Joi.object({
    link: Joi.string().required(),
    shared: Joi.boolean().required()
});

export const PlaytestingReview = {
    Full: Joi.object({
        reviewer: Joi.string().required(),
        project: Joi.number().required(),
        number: Joi.number().required(),
        version: Joi.string().required().regex(Regex.SemanticVersion),
        played: Joi.number().required(),
        decks: Joi.array()
            .items(ReviewDeckSchema)
            .when("played", {
                is: Joi.number().greater(0),
                then: Joi.array().required().min(1),
                otherwise: Joi.array().optional()
            }),
        statements: Joi.object({
            boring: Joi.string()
                .required()
                .valid(...statementAnswers),
            competitive: Joi.string()
                .required()
                .valid(...statementAnswers),
            creative: Joi.string()
                .required()
                .valid(...statementAnswers),
            balanced: Joi.string()
                .required()
                .valid(...statementAnswers),
            releasable: Joi.string()
                .required()
                .valid(...statementAnswers)
        }).required(),
        additional: RichText,
        _metadata: Joi.object({
            discord: DiscordMetadata
        }),
        created: Joi.date().required(),
        createdBy: Joi.string().required(),
        updated: Joi.date().required(),
        updatedBy: Joi.string().required()
    }),
    Partial: Joi.object({
        reviewer: Joi.string(),
        project: Joi.number(),
        number: Joi.number(),
        version: Joi.string().regex(Regex.SemanticVersion),
        decks: Joi.array().items(ReviewDeckSchema).min(1),
        played: Joi.number(),
        statements: Joi.object({
            boring: Joi.string().valid(...statementAnswers),
            competitive: Joi.string().valid(...statementAnswers),
            creative: Joi.string().valid(...statementAnswers),
            balanced: Joi.string().valid(...statementAnswers),
            releasable: Joi.string().valid(...statementAnswers)
        }),
        additional: RichText,
        _metadata: Joi.object({
            discord: DiscordMetadata
        }),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    }),
    Draft: Joi.object({
        reviewer: Joi.string().required(),
        project: Joi.number().required(),
        number: Joi.number().required(),
        version: Joi.string().required().regex(Regex.SemanticVersion),
        played: Joi.number().required(),
        decks: Joi.array()
            .items(ReviewDeckSchema)
            .when("played", {
                is: Joi.number().greater(0),
                then: Joi.array().required().min(1),
                otherwise: Joi.array().optional()
            }),
        statements: Joi.object({
            boring: Joi.string()
                .required()
                .valid(...statementAnswers),
            competitive: Joi.string()
                .required()
                .valid(...statementAnswers),
            creative: Joi.string()
                .required()
                .valid(...statementAnswers),
            balanced: Joi.string()
                .required()
                .valid(...statementAnswers),
            releasable: Joi.string()
                .required()
                .valid(...statementAnswers)
        }).required(),
        additional: RichText,
        _metadata: Joi.object({
            discord: DiscordMetadata
        }),
        created: Joi.date(),
        createdBy: Joi.string(),
        updated: Joi.date(),
        updatedBy: Joi.string()
    })
};

export const Deck = {
    Add: Joi.object({
        link: Joi.string().required()
    })
};

export const Role = {
    Full: Joi.object({
        discordId: Joi.string().required(),
        active: Joi.boolean().required(),
        name: Joi.string().required(),
        color: Joi.number().required(),
        position: Joi.number().required(),
        hoist: Joi.boolean().required(),
        icon: Joi.string().allow(null).required(),
        unicodeEmoji: Joi.string().allow(null).required(),
        permissions: Joi.array().items(Permission).default([])
    }),
    Partial: Joi.object({
        discordId: Joi.string(),
        active: Joi.boolean(),
        name: Joi.string(),
        color: Joi.number(),
        position: Joi.number(),
        hoist: Joi.boolean(),
        icon: Joi.string().allow(null),
        unicodeEmoji: Joi.string().allow(null),
        permissions: Joi.array().items(Permission)
    })
};

export const User = {
    Full: Joi.object({
        username: Joi.string().required(),
        displayname: Joi.string().required(),
        discordId: Joi.string().required(),
        avatarUrl: Joi.string().required(),
        lastLogin: Joi.date(),
        // Principal Data
        id: Joi.string().required(),
        permissions: Joi.array().items(Permission).default([]),
        roles: Joi.array().items(Role.Full).default([])
    }),
    Partial: Joi.object({
        username: Joi.string(),
        displayname: Joi.string(),
        discordId: Joi.string(),
        avatarUrl: Joi.string(),
        lastLogin: Joi.date(),
        // Principal Data
        id: Joi.string(),
        permissions: Joi.array().items(Permission),
        roles: Joi.array().items(Role.Partial)
    })
};

export const Integration = {
    Full: Joi.object({
        id: Joi.string(),
        name: Joi.string().required(),
        enabled: Joi.boolean().default(true),
        lastUsedAt: Joi.date(),
        ownerIds: Joi.array().items(Joi.string()).default([]),
        permissions: Joi.array().items(Permission).default([])
    }),
    Partial: Joi.object({
        id: Joi.string(),
        name: Joi.string(),
        enabled: Joi.boolean(),
        lastUsedAt: Joi.date(),
        ownerIds: Joi.array().items(Joi.string()),
        permissions: Joi.array().items(Permission)
    })
};

export const Log = {
    Full: Joi.object({
        id: Joi.string().required(),
        category: Joi.string()
            .required()
            .valid(...logCategories),
        action: Joi.string().required(),
        principal: Joi.object({
            type: Joi.string().required().valid("user", "integration", "anonymous", "system"),
            id: Joi.string().required()
        }).required(),
        message: Joi.string().required(),
        context: Joi.object().pattern(Joi.string(), Joi.string()).default({}),
        details: Joi.object().unknown(true),
        severity: Joi.string()
            .required()
            .valid(...logSeverities),
        created: Joi.date().required()
    })
};
