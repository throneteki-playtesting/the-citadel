import { DeckLink, DecklistLink } from "common/types";
import { SemanticVersion } from "../utils";
import { IAuditable } from "./shared";
import { ISODate } from "common/models/isoDate";

export const statementAnswers = [1, 2, 3, 4, 5] as const;
export type StatementAnswer = (typeof statementAnswers)[number];

export const statementAnswerLabels: Record<StatementAnswer, string> = {
    1: "Strongly Disagree",
    2: "Somewhat Disagree",
    3: "Neither Agree/Disagree",
    4: "Somewhat Agree",
    5: "Strongly Agree"
};

const NEUTRAL_ANSWER = 3;

function roundToNearestAnswer(average: number) {
    if (Math.abs(average % 1) !== 0.5) {
        return Math.round(average);
    }
    // An even split shouldn't read as agreement either way, so ties fall toward neutral
    return average < NEUTRAL_ANSWER ? Math.ceil(average) : Math.floor(average);
}

export function averageStatementAnswer(answers: StatementAnswer[]): StatementAnswer | undefined {
    if (answers.length === 0) {
        return undefined;
    }

    const average = answers.reduce((total, answer) => total + answer, 0) / answers.length;
    return roundToNearestAnswer(average) as StatementAnswer;
}
export type Statements = {
    boring: StatementAnswer;
    competitive: StatementAnswer;
    creative: StatementAnswer;
    balanced: StatementAnswer;
    releasable: StatementAnswer;
};

export interface ReviewDeck {
    link: DeckLink | DecklistLink;
    shared: boolean;
}

export interface IPlaytestReview extends IAuditable {
    reviewer: string;
    project: number;
    number: number;
    version: SemanticVersion;
    decks: ReviewDeck[];
    played: number;
    statements: Statements;
    _metadata?: {
        discord?: {
            messageUrl?: string;
            lastSynced?: ISODate;
        };
    };
    additional?: string;
}

export enum StatementQuestions {
    boring = "It is boring",
    competitive = "It will see competitive play",
    creative = "It inspires creative, fun or jank ideas",
    balanced = "It is balanced",
    releasable = "It could be released as is"
}
