import { BulkWriteOptions, DeleteOptions, Document, Filter as MongoFilter, MongoClient, UpdateFilter } from "mongodb";
import { asArray, parseCardCode, SemanticVersion } from "common/utils";
import MongoDataSource from "./dataSources/mongoDataSource";
import { IPlaytestCard } from "common/models/cards";
import { Filter, SingleOrArray } from "common/types";
import { gt, lt, rcompare } from "semver";
import { deleteImage, syncImage } from "@/rendering/hosting";
import { BasicAuditableRepository } from "./shared";
import { renumberDocuments } from "./renumber";
import { deleteDraft, syncCardForum } from "@/discord/forums/cardForum";
import { syncCardInquiryThreadNames } from "@/discord/forums/refinementForum";
import { clearIssues, syncIssues } from "@/github/issues";
import { IPlaytestingUpdate } from "common/models/projects";
import { syncCodePullRequests } from "@/github/pullRequests";
import { syncPlaytestingUpdateAnnouncements } from "@/discord/announcements/playtestingUpdates";
import { withoutDraftProjectCards } from "@/utils";
import { resourceIdFuncs } from "common/resources";

// Filter/sort-only fields, computed by the virtualFields stages below - never part of the stored document
export type IPlaytestCardFilterable = IPlaytestCard & {
    reviews?: { current: number; total: number };
    release?: { position: number };
};

// current counts reviews of this row's own version - "latest" only if the request itself is scoped to latest:true
const REVIEW_STAGES: Document[] = [
    {
        $lookup: {
            from: "reviews",
            let: { project: "$project", number: "$number" },
            pipeline: [
                {
                    $match: {
                        $expr: { $and: [{ $eq: ["$project", "$$project"] }, { $eq: ["$number", "$$number"] }] }
                    }
                }
            ],
            as: "_reviews"
        }
    },
    {
        $addFields: {
            "reviews.total": { $size: "$_reviews" },
            "reviews.current": {
                $size: { $filter: { input: "$_reviews", cond: { $eq: ["$$this.version", "$version"] } } }
            }
        }
    },
    { $project: { _reviews: 0 } }
];

const RELEASE_STAGES: Document[] = [
    {
        $lookup: {
            from: "slots",
            let: { project: "$project", number: "$number" },
            pipeline: [
                {
                    $match: {
                        $expr: { $and: [{ $eq: ["$project", "$$project"] }, { $eq: ["$number", "$$number"] }] }
                    }
                },
                { $project: { _id: 0, position: "$release.position" } }
            ],
            as: "_slot"
        }
    },
    { $addFields: { "release.position": { $arrayElemAt: ["$_slot.position", 0] } } },
    { $project: { _slot: 0 } }
];

export default class CardsRepository extends BasicAuditableRepository<"card", IPlaytestCard, IPlaytestCardFilterable> {
    declare protected database: CardMongoDataSource;
    protected override virtualFields = { reviews: REVIEW_STAGES, release: RELEASE_STAGES };

    constructor(mongoClient: MongoClient) {
        super(new CardMongoDataSource(mongoClient), "card");
    }

    public override async create(creating: IPlaytestCard, sync?: boolean, broadcast?: boolean): Promise<IPlaytestCard>;
    public override async create(
        creating: IPlaytestCard[],
        sync?: boolean,
        broadcast?: boolean
    ): Promise<IPlaytestCard[]>;
    public override async create(creating: SingleOrArray<IPlaytestCard>, sync = true, broadcast = true) {
        let data = asArray(creating);
        data = await super.create(data, broadcast);
        if (sync) {
            data = await this.sync(data);
        }
        return Array.isArray(creating) ? data : data[0];
    }

    public override async update(
        updating: IPlaytestCard,
        upsert?: boolean,
        sync?: boolean,
        broadcast?: boolean
    ): Promise<IPlaytestCard>;
    public override async update(
        updating: IPlaytestCard[],
        upsert?: boolean,
        sync?: boolean,
        broadcast?: boolean
    ): Promise<IPlaytestCard[]>;
    public override async update(updating: SingleOrArray<IPlaytestCard>, upsert = true, sync = true, broadcast = true) {
        let data = asArray(updating);
        data = await super.update(data, upsert, broadcast);
        if (sync) {
            data = await this.sync(data);
        }
        return Array.isArray(updating) ? data : data[0];
    }

    // Moves a project's cards to new numbers, and so new codes - touched, so whatever shows them as they were sees a change
    public async renumber(project: number, numbers: Map<number, number>) {
        const updated = new Date();
        await renumberDocuments(this.database.collection as never, project, numbers, (to) => ({
            code: parseCardCode(false, project, to),
            updated
        }));
        this.broadcastUpdates(await this.read({ project }));
    }

    // Records which suggestion a card came from, on every version or just `version` (a draft project's slot) -
    // not an edit, so it neither bumps `updated` nor syncs. Initialising the project archives that suggestion.
    public async setSuggestionId(
        project: number,
        number: number,
        suggestionId: string,
        version?: SemanticVersion
    ): Promise<IPlaytestCard[]> {
        const filter = { project, number, ...(version && { version }) };
        await this.database.collection.updateMany(
            filter as MongoFilter<IPlaytestCard>,
            { $set: { suggestionId } } as UpdateFilter<IPlaytestCard>
        );
        const cards = await this.read(filter);
        this.broadcastUpdates(cards, { silent: true });
        return cards;
    }

    public override async destroy(destroying: SingleOrArray<Filter<IPlaytestCard>>, sync: boolean = true) {
        let data = await super.destroy(destroying);
        if (sync) {
            data = await this.desync(data);
        }
        return data;
    }

    public async sync(syncing: IPlaytestCard): Promise<IPlaytestCard>;
    public async sync(syncing: IPlaytestCard[]): Promise<IPlaytestCard[]>;
    public async sync(syncing: SingleOrArray<IPlaytestCard>) {
        const all = asArray(syncing);
        let data = await withoutDraftProjectCards(all);
        if (data.length === 0) {
            return syncing;
        }
        const syncs = [
            {
                priority: 0,
                func: () =>
                    syncImage(data).then((result) => {
                        data = result;
                    })
            },
            {
                priority: 1,
                func: () =>
                    syncCardForum(data).then((result) => {
                        data = result;
                    })
            },
            {
                priority: 1,
                func: () =>
                    syncIssues(data).then((result) => {
                        data = result;
                    })
            },
            { priority: 1, func: () => syncCardInquiryThreadNames(data) },
            { priority: 1, func: () => syncCodePullRequests() },
            { priority: 2, func: () => syncPlaytestingUpdateAnnouncements() }
        ];

        await this.internalSync(syncs);

        const synced = all.map(
            (card) => data.find((item) => resourceIdFuncs.card(item) === resourceIdFuncs.card(card)) ?? card
        );
        return Array.isArray(syncing) ? synced : synced[0];
    }

    public async desync(desyncing: IPlaytestCard): Promise<IPlaytestCard>;
    public async desync(desyncing: IPlaytestCard[]): Promise<IPlaytestCard[]>;
    public async desync(desyncing: SingleOrArray<IPlaytestCard>) {
        const data = asArray(desyncing);
        const syncs = [
            () => deleteImage(data),
            () => Promise.all(data.filter((card) => card.draft).map((draft) => deleteDraft(draft))),
            () => clearIssues(data),
            () => syncCodePullRequests()
        ];

        await this.internalSync(syncs);

        return Array.isArray(desyncing) ? data : data[0];
    }

    public async previous(card: { project: number; number: number; version: SemanticVersion }) {
        const all = await this.read({ project: card.project, number: card.number });
        const lower = all.filter((item) => lt(item.version, card.version));
        const sorted = lower.sort((x, y) => rcompare(x.version, y.version));
        return sorted.at(0);
    }

    public async forUpdate(playtestingUpdate: IPlaytestingUpdate) {
        const filters = Object.entries(playtestingUpdate.cardChanges).map(([number, version]) => ({
            project: playtestingUpdate.project,
            number: parseInt(number),
            version
        }));
        if (filters.length === 0) {
            return [];
        }
        const cards = await this.read(filters);
        return cards;
    }
}

class CardMongoDataSource extends MongoDataSource<IPlaytestCard> {
    constructor(client: MongoClient) {
        super(client, "cards", { project: 1, number: 1, version: 1 });
    }

    public override async create(creating: SingleOrArray<IPlaytestCard>, options?: BulkWriteOptions) {
        const cards = asArray(creating);
        const result = await this.insertMany(cards, options);
        return await this.syncLatest(result);
    }

    public override async update(updating: SingleOrArray<IPlaytestCard>, options?: BulkWriteOptions) {
        const cards = asArray(updating);
        const result = await this.bulkWrite(cards, options);
        return await this.syncLatest(result);
    }

    public override async destroy(deleting: SingleOrArray<Filter<IPlaytestCard>>, options?: DeleteOptions) {
        const deleted = await super.destroy(deleting, options);
        // We must check if "latest" need to be reassigned.
        if (deleted.some((card) => card.latest)) {
            return await this.syncLatest(deleted);
        }
        return deleted;
    }

    /**
     * Updates all cards with the provided project/number combination to ensure latest flag is accurate
     */
    private async syncLatest(syncing: IPlaytestCard): Promise<IPlaytestCard>;
    private async syncLatest(syncing: IPlaytestCard[]): Promise<IPlaytestCard[]>;
    private async syncLatest(syncing: SingleOrArray<IPlaytestCard>) {
        const syncingArray = asArray(syncing);
        const filter = syncingArray.map(({ project, number }) => ({ project, number, draft: false }));
        if (filter.length === 0) {
            return syncing;
        }
        // Do not consider draft cards in latest sync, as they cannot be latest
        const previous = await this.find({ $or: filter });

        const removeLatest: IPlaytestCard[] = [];
        const latest = new Map<string, IPlaytestCard>();

        for (const card of previous) {
            const key = `${card.project}|${card.number}`;
            const currentLatest = latest.get(key);

            if (!currentLatest || gt(card.version, currentLatest.version)) {
                if (currentLatest?.latest) {
                    removeLatest.push({ ...currentLatest, latest: false });
                }
                latest.set(key, card);
            } else if (card.latest) {
                removeLatest.push({ ...card, latest: false });
            }
        }
        const addLatest = Array.from(latest.values()).map((card) => ({ ...card, latest: true }));

        const allChanges = addLatest.concat(removeLatest);
        await this.bulkWrite(allChanges);

        // If the card was updated in the recent changes, then use that. Otherwise, use original card.
        const result = syncingArray.map(
            (card) =>
                allChanges.find(
                    ({ project, number, version }) =>
                        project === card.project && number === card.number && version === card.version
                ) ?? card
        );
        return Array.isArray(syncing) ? result : result[0];
    }
}
// class CardDataSource extends GASDataSource<IPlaytestCard> {
//     public async create(creating: SingleOrArray<IPlaytestCard>) {
//         const cards = asArray(creating);
//         const groups = groupBy(cards, (card) => card.project);

//         const created: IPlaytestCard[] = [];
//         for (const [pNumber, pCards] of groups.entries()) {
//             const [project] = await dataService.projects.read({ number: pNumber });

//             const url = `${project.script}/cards/create`;
//             const body = JSON.stringify(pCards);
//             const response = await this.client.post<CardsController.CreateResponse>(url, null, body);
//             created.push(...response.created);
//             logger.verbose(`${created.length} card(s) created in Google App Script (${project.name})`);
//         }
//         return created;
//     }

//     public async read(reading?: SingleOrArray<DeepPartial<IPlaytestCard>>) {
//         const cards = asArray(reading);
//         const groups = groupBy(cards, (card) => card.project);
//         // If no project is specified, read that from all active projects
//         if (groups.has(undefined)) {
//             const noProjectCards = groups.get(undefined);
//             const allActiveProjects = await dataService.projects.read({ active: true });
//             allActiveProjects.forEach((project) => groups.set(project.number, noProjectCards));
//             groups.delete(undefined);
//         }
//         const read: IPlaytestCard[] = [];
//         for (const [pNumber, pCards] of groups.entries()) {
//             const [project] = await dataService.projects.read({ number: pNumber });
//             // TODO: Error if project is missing
//             for (const pCard of pCards) {
//                 const url = `${project.script}/cards`;
//                 const query = { filter: pCard };
//                 const response = await this.client.get<CardsController.ReadResponse>(url, query);
//                 read.push(...response.cards);
//             }
//             logger.verbose(`${read.length} card(s) read from Google App Script (${project.name})`);
//         }
//         return read;
//     }

//     public async update(updating: SingleOrArray<IPlaytestCard>, { upsert = true, sheets }: { upsert?: boolean; sheets?: CardSheet[] } = {}) {
//         const cards = asArray(updating);
//         const groups = groupBy(cards, (card) => card.project);
//         const updated: IPlaytestCard[] = [];
//         for (const [pNumber, pCards] of groups.entries()) {
//             const [project] = await dataService.projects.read({ number: pNumber });
//             // TODO: Error if project is missing
//             const url = `${project.script}/cards/update`;
//             const query = { upsert, sheets };
//             const body = JSON.stringify(pCards);
//             const response = await this.client.post<CardsController.UpdateResponse>(url, query, body);
//             updated.push(...response.updated);
//             logger.verbose(`${updated.length} card(s) updated in Google App Script (${project.name})`);
//         }
//         return updated;
//     }

//     public async destroy(destroying: SingleOrArray<DeepPartial<IPlaytestCard>>) {
//         const cards = asArray(destroying);
//         const groups = groupBy(cards, (card) => card.project);
//         // If no project is specified, read that from all active projects
//         if (groups.has(undefined)) {
//             const noProjectCards = groups.get(undefined);
//             const allActiveProjects = await dataService.projects.read({ active: true });
//             allActiveProjects.forEach((project) => groups.set(project.number, noProjectCards));
//             groups.delete(undefined);
//         }
//         const destroyed: IPlaytestCard[] = [];
//         for (const [pNumber, pCards] of groups.entries()) {
//             const [project] = await dataService.projects.read({ number: pNumber });

//             for (const pCard of pCards) {
//                 const url = `${project.script}/cards/destroy`;
//                 const query = { filter: pCard };
//                 const response = await this.client.post<CardsController.DestroyResponse>(url, query);
//                 destroyed.push(...response.destroyed);
//             }
//             logger.verbose(`${destroyed.length} card(s) deleted in Google App Script (${project.name})`);
//         }
//         return destroyed.length;
//     }
// }
