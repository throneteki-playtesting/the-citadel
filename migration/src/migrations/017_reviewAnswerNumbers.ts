import { AnyBulkWriteOperation, Document } from "mongodb";
import { Migration } from "../lib/types";
import { log } from "../lib/logger";
import { statementAnswers } from "../../../common/models/reviews";

const BATCH_SIZE = 500;

// How many offending reviews to name before the rest are only counted
const REPORT_LIMIT = 20;

const STATEMENT_KEYS = ["boring", "competitive", "creative", "balanced", "releasable"];

const LEGACY_ANSWERS: Record<string, number> = {
    "strongly disagree": 1,
    "somewhat disagree": 2,
    "neither agree nor disagree": 3,
    "somewhat agree": 4,
    "strongly agree": 5
};

type Conversion = { converted: number } | { unrecognised: unknown };

function convertAnswer(value: unknown): Conversion {
    if (typeof value === "number" && (statementAnswers as readonly number[]).includes(value)) {
        return { converted: value };
    }
    if (typeof value === "string") {
        const answer = LEGACY_ANSWERS[value.trim().toLowerCase()];
        if (answer !== undefined) {
            return { converted: answer };
        }
    }
    return { unrecognised: value };
}

export const migration: Migration = {
    name: "017_reviewAnswerNumbers",
    description:
        "Converts review statement answers from text ('strongly disagree' ... 'strongly agree') to the numbers 1-5. Operates on dest only, leaves already-numeric answers alone, and aborts without writing anything if any answer is unrecognised",

    async run({ destDb, dryRun }) {
        const reviews = destDb.collection("reviews");
        const docs = await reviews.find({}).toArray();

        // Every review is checked before the first write, so an abort leaves the data untouched
        const operations: AnyBulkWriteOperation<Document>[] = [];
        const unrecognised: string[] = [];
        let unrecognisedCount = 0;

        for (const doc of docs) {
            const statements = doc.statements;
            const update: Record<string, number> = {};
            const problems: string[] = [];

            for (const key of STATEMENT_KEYS) {
                const result = convertAnswer(statements?.[key]);
                if ("unrecognised" in result) {
                    problems.push(`${key}=${JSON.stringify(result.unrecognised)}`);
                } else if (statements[key] !== result.converted) {
                    update[`statements.${key}`] = result.converted;
                }
            }

            if (problems.length > 0) {
                unrecognisedCount += 1;
                if (unrecognised.length < REPORT_LIMIT) {
                    unrecognised.push(
                        `${doc._id} (${doc.project}/${doc.number} v${doc.version ?? "-"}): ${problems.join(", ")}`
                    );
                }
                continue;
            }
            if (Object.keys(update).length > 0) {
                operations.push({ updateOne: { filter: { _id: doc._id }, update: { $set: update } } });
            }
        }

        log.info(`${operations.length} of ${docs.length} review(s) need converting`);

        if (unrecognisedCount > 0) {
            log.error(`${unrecognisedCount} review(s) hold an unrecognised answer:`);
            unrecognised.forEach((entry) => log.info(`  ${entry}`));
            if (unrecognisedCount > unrecognised.length) {
                log.info(`  ...and ${unrecognisedCount - unrecognised.length} more`);
            }
            throw new Error("Unrecognised review answers - resolve these reviews before migrating");
        }

        if (operations.length === 0) {
            log.info("Nothing to migrate");
            return;
        }
        if (dryRun) {
            log.info(`[dry-run] Would convert ${operations.length} review(s)`);
            return;
        }

        for (let i = 0; i < operations.length; i += BATCH_SIZE) {
            await reviews.bulkWrite(operations.slice(i, i + BATCH_SIZE), { ordered: false });
        }
        log.success(`Converted answers on ${operations.length} review(s)`);
    }
};
