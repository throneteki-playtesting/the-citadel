import { faHandBackFist, faThumbsDown, faThumbsUp, IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { StatementAnswer, statementAnswerLabels } from "common/models/reviews";

// Shared so an answer reads identically wherever it appears - as icons, as a label, or as a hue on its own
export const statementAnswerDetails: Record<
    StatementAnswer,
    { label: string; icon: IconDefinition; repeat: number; color: string }
> = {
    1: { label: statementAnswerLabels[1], icon: faThumbsDown, repeat: 2, color: "text-statement-1" },
    2: { label: statementAnswerLabels[2], icon: faThumbsDown, repeat: 1, color: "text-statement-2" },
    3: { label: statementAnswerLabels[3], icon: faHandBackFist, repeat: 1, color: "text-statement-3" },
    4: { label: statementAnswerLabels[4], icon: faThumbsUp, repeat: 1, color: "text-statement-4" },
    5: { label: statementAnswerLabels[5], icon: faThumbsUp, repeat: 2, color: "text-statement-5" }
};
