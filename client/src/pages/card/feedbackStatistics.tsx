import {
    Accordion,
    AccordionItem,
    Alert,
    Avatar,
    Button,
    Card,
    Link,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    ScrollShadow,
    Select,
    SelectItem,
    SharedSelection,
    Skeleton,
    Tooltip
} from "@heroui/react";
import Modal from "../../components/modal";
import RichText from "../../components/richText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Faction, ILabeledCard } from "common/models/cards";
import { extractDeckIdentifier, hasPermission, SemanticVersion } from "common/utils";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faCircleCheck,
    faCircleExclamation,
    faClockRotateLeft,
    faExternalLink,
    faFlask,
    faLightbulb,
    faMeh,
    faPencil,
    faScaleBalanced,
    faScroll,
    faShieldHalved,
    faTrophy
} from "@fortawesome/free-solid-svg-icons";
import StatementAnswerIcon from "../../components/statementAnswerIcon";
import { DeckLink, DecklistLink } from "common/types";
import { IPlaytestReview, statementAnswers, StatementQuestions, Statements } from "common/models/reviews";
import { useLazyGetTDBCardQuery, useLazyGetTDBDeckQuery } from "../../api/thronesdb";
import { BaseTickContentProps, PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer } from "recharts";
import ThronesIcon from "../../components/thronesIcon";
import { IconDefinition } from "@fortawesome/free-brands-svg-icons";
import PermissionGate from "../../components/permissionGate";
import Permission from "common/models/permissions";
import { Link as RouterLink } from "react-router-dom";
import { useGetReviewsQuery, useGetCardsQuery, useGetCardQuery } from "../../api";
import useUser from "../../hooks/useUser";
import { useAuth } from "../../hooks/useAuth";
import { TouchTooltip } from "../../components/touchTooltip";
import { BaseElementProps } from "../../types";
import classNames from "classnames";
import Timestamp from "../../components/timestamp";
import { highlightTarget } from "../../constants";
import { HighlightTarget } from "../../components/highlightTarget";
import SectionTitle from "../../components/sectionTitle";
import SummaryChip from "../../components/summaryChip";
import DiscordReviewStatus from "../../components/status/discordReviewStatus";

const battleTestedGames = 5;

const iconMap: Record<keyof Statements, IconDefinition> = {
    boring: faMeh,
    releasable: faCircleCheck,
    competitive: faTrophy,
    balanced: faScaleBalanced,
    creative: faLightbulb
};

export default function FeedbackStatistics({ className, style, project, number }: ReviewsSectionProps) {
    const { data: reviewsData, isLoading: isLoadingReviews } = useGetReviewsQuery({
        filter: { project, number },
        orderBy: { version: "desc", updated: "desc" }
    });
    const { data: cardsData, isLoading: isLoadingCards } = useGetCardsQuery({ filter: { project, number } });
    const [dataSets, setDataSets] = useState<SharedSelection>("all");
    const dataSetOptions = useMemo(
        () => cardsData?.items.map((card) => ({ key: card.version, value: `Version ${card.version}` })) ?? [],
        [cardsData?.items]
    );
    const dataSetReviews = useMemo(
        () =>
            (dataSets === "all"
                ? reviewsData?.items
                : reviewsData?.items.filter((review) => dataSets.has(review.version))) ?? [],
        [dataSets, reviewsData?.items]
    );

    const isLoading = isLoadingReviews || isLoadingCards;

    if (isLoading) {
        return (
            <div className={classNames("flex flex-col md:flex-row gap-2", className)} style={style}>
                <div className="flex flex-col items-center gap-2">
                    <Skeleton className="w-full h-10 rounded-xl" />
                    <Skeleton className="w-full h-72 rounded-xl" />
                </div>
                <div className="grow space-y-2">
                    <Skeleton className="w-full h-32 rounded-xl" />
                    <Skeleton className="w-full h-32 rounded-xl" />
                </div>
            </div>
        );
    }
    return (
        <div className="space-y-2">
            <SectionTitle>Feedback & Statistics</SectionTitle>
            {reviewsData && reviewsData.total === 0 ? (
                <div className="p-4 bg-content1 border border-content3 flex-shrink-0">
                    <div className="text-2xl font-cinzel">
                        <FontAwesomeIcon icon={faScroll} /> No maester has rendered a verdict...
                    </div>
                    <PermissionGate requires={Permission.MAKE_REVIEWS}>
                        <div className="text-sm font-sans">
                            The Citadel awaits the first review for this card — submit your verdict to begin the chain.
                        </div>
                        <div className="pt-2 flex justify-center w-full">
                            <Button
                                as={RouterLink}
                                to={`/review/submit?project=${project}&number=${number}`}
                                color="primary"
                            >
                                Render your verdict!
                            </Button>
                        </div>
                    </PermissionGate>
                </div>
            ) : (
                <>
                    <div className="flex flex-col md:flex-row gap-1">
                        <div className="min-w-64">
                            <Select
                                label="Filter records for..."
                                selectionMode="multiple"
                                selectedKeys={dataSets}
                                onSelectionChange={(keys) => setDataSets(new Set([...keys] as SemanticVersion[]))}
                                renderValue={(items) => {
                                    if (items.length === dataSetOptions.length) {
                                        return "All Versions";
                                    }
                                    return items.map((item) => item.textValue).join(", ");
                                }}
                                classNames={{ mainWrapper: "w-auto", value: "text-base font-cinzel" }}
                                disallowEmptySelection
                            >
                                {dataSetOptions.map(({ key, value }) => (
                                    <SelectItem key={key} className="font-cinzel">
                                        {value}
                                    </SelectItem>
                                ))}
                            </Select>
                        </div>
                        <div className="flex-1 flex flex-wrap gap-2 px-6 py-2 items-center justify-between text-lg font-cinzel">
                            <div>{dataSetReviews.length} Playtesting Reviews</div>
                            <div>{dataSetReviews.reduce((total, review) => review.played + total, 0)} Games Played</div>
                            <div>
                                {
                                    new Set(
                                        dataSetReviews.reduce<string[]>(
                                            (total, review) => [...total, review.reviewer],
                                            []
                                        )
                                    ).size
                                }{" "}
                                Playtesters Involved
                            </div>
                        </div>
                    </div>
                    <div className={classNames("flex flex-col md:flex-row gap-2", className)} style={style}>
                        <ReviewGraph dataSet={dataSetReviews} />
                        <ReviewSummaries
                            project={project}
                            number={number}
                            dataSet={dataSetReviews}
                            className="flex-1"
                        />
                    </div>
                </>
            )}
        </div>
    );
}

type ReviewsSectionProps = Omit<BaseElementProps, "children"> & {
    project: number;
    number: number;
};

function ReviewGraph({ className, style, dataSet }: ReviewGraphProps) {
    const radarData = useMemo(() => {
        const all = dataSet.reduce<{ [s in keyof Statements]: number[] }>(
            (avg, review) => {
                avg.boring.push(statementAnswers.indexOf(review.statements.boring.toLowerCase()));
                avg.competitive.push(statementAnswers.indexOf(review.statements.competitive.toLowerCase()));
                avg.creative.push(statementAnswers.indexOf(review.statements.creative.toLowerCase()));
                avg.balanced.push(statementAnswers.indexOf(review.statements.balanced.toLowerCase()));
                avg.releasable.push(statementAnswers.indexOf(review.statements.releasable.toLowerCase()));
                return avg;
            },
            {
                boring: [],
                competitive: [],
                creative: [],
                balanced: [],
                releasable: []
            }
        );

        const data: { key: keyof Statements; question: string; average: number }[] = [];
        for (const [questionKey, answers] of Object.entries(all)) {
            const key = questionKey as keyof Statements;
            data.push({
                key,
                question: StatementQuestions[key],
                average: answers.length > 0 ? answers.reduce((a, b) => a + b) / answers.length : 0
            });
        }
        return data;
    }, [dataSet]);

    const iconOffset = 10;
    const RenderCustomAxisTick: React.FC<BaseTickContentProps & { cx?: number; cy?: number; offset: number }> = ({
        x,
        y,
        payload,
        cx,
        cy,
        offset
    }) => {
        const icon = iconMap[payload.value as keyof Statements];

        const dx = (x as number) - (cx ?? 0);
        const dy = (y as number) - (cy ?? 0);
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;

        const finalX = (x as number) + (dx / dist) * offset - 16;
        const finalY = (y as number) + (dy / dist) * offset - 16;

        return (
            <g transform={`translate(${finalX},${finalY})`}>
                <foreignObject width="32" height="32">
                    <div className="flex justify-center items-center w-full h-full">
                        <TouchTooltip content={<span className="capitalize">{payload.value}</span>}>
                            <FontAwesomeIcon icon={icon} className="text-white text-2xl" />
                        </TouchTooltip>
                    </div>
                </foreignObject>
            </g>
        );
    };
    const marginValue = iconOffset + 12;

    return (
        <div className={classNames("size-72 mx-auto", className)} style={style}>
            <ResponsiveContainer>
                <RadarChart
                    data={radarData}
                    margin={{ top: marginValue, right: marginValue, bottom: marginValue, left: marginValue }}
                >
                    <PolarGrid />
                    <PolarAngleAxis
                        className="capitalize"
                        dataKey="key"
                        tick={(props) => <RenderCustomAxisTick offset={iconOffset} {...props} />}
                    />
                    <Radar name="Review Averages" dataKey="average" stroke="#8884d8" fill="#8884d8" fillOpacity={0.6} />
                </RadarChart>
            </ResponsiveContainer>
        </div>
    );
}

type ReviewGraphProps = Omit<BaseElementProps, "children"> & {
    dataSet: IPlaytestReview[];
};

function ReviewSummaries({ className, style, project, number, dataSet }: ReviewSummariesProps) {
    const [isOutdatedModalOpen, setIsOutdatedModalOpen] = useState(false);
    const { user } = useAuth();

    // Pure - lets the edit button render as a real link wherever there's somewhere to send it,
    // falling back to the outdated-review modal only when there truly isn't one
    const getEditTarget = useCallback(
        (review: IPlaytestReview, isLatest: boolean) => {
            if (isLatest) {
                return `/review/submit?project=${project}&number=${number}&reviewer=${review.reviewer}`;
            }
            if (hasPermission(user, Permission.EDIT_REVIEWS)) {
                return `/review/submit?project=${project}&number=${number}&reviewer=${review.reviewer}&version=${review.version}`;
            }
            return undefined;
        },
        [number, project, user]
    );

    return (
        <>
            <div className={classNames("space-y-2 min-w-0", className)} style={style}>
                <PermissionGate requires={Permission.MAKE_REVIEWS}>
                    <div className="pt-2 flex justify-center md:justify-end">
                        <Button
                            as={RouterLink}
                            to={`/review/submit?project=${project}&number=${number}`}
                            className="text-lg"
                            color="primary"
                        >
                            Submit a review
                        </Button>
                    </div>
                </PermissionGate>
                <ScrollShadow className="max-h-[50rem] overflow-x-hidden">
                    <div className="flex flex-col border border-content3 divide-y divide-content3">
                        {dataSet?.map((review) => (
                            <ReviewSummary
                                key={`${review.reviewer}|${review.version}`}
                                review={review}
                                getEditTarget={getEditTarget}
                                onOutdated={() => setIsOutdatedModalOpen(true)}
                            />
                        ))}
                    </div>
                </ScrollShadow>
            </div>
            <Modal isOpen={isOutdatedModalOpen} onOpenChange={setIsOutdatedModalOpen}>
                <ModalContent>
                    {(onClose) => (
                        <>
                            <ModalHeader className="font-cinzel text-xl">
                                <span>
                                    <FontAwesomeIcon icon={faScroll} /> This scroll is sealed
                                </span>
                            </ModalHeader>
                            <ModalBody>
                                <p className="font-sans text-base">
                                    Your review was submitted for an older version of this card. To provide feedback on
                                    the current version, you must submit a new review.
                                </p>
                            </ModalBody>
                            <ModalFooter>
                                <Button variant="light" onPress={onClose}>
                                    Return
                                </Button>
                                <Button
                                    as={RouterLink}
                                    to={`/review/submit?project=${project}&number=${number}`}
                                    onPress={onClose}
                                    color="primary"
                                >
                                    Submit a new review
                                </Button>
                            </ModalFooter>
                        </>
                    )}
                </ModalContent>
            </Modal>
        </>
    );
}

type ReviewSummariesProps = Omit<BaseElementProps, "children"> & {
    project: number;
    number: number;
    dataSet?: IPlaytestReview[];
};

function ReviewSummary({ className, style, review, getEditTarget, onOutdated }: ReviewSummaryProps) {
    const { user, isLoading: isUserLoading } = useUser(review.reviewer);
    const { data: card, isLoading: isCardLoading } = useGetCardQuery({
        project: review.project,
        number: review.number,
        version: review.version
    });

    const additionalRef = useRef<HTMLDivElement>(null);
    const [isOverflowing, setIsOverflowing] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);

    const isLoading = isUserLoading || isCardLoading;

    useEffect(() => {
        if (additionalRef.current) {
            setIsOverflowing(additionalRef.current.scrollHeight > additionalRef.current.clientHeight);
        }
    }, [review.additional, isLoading]);

    if (isLoading) {
        return (
            <div className={classNames("p-2 flex flex-col", className)} style={style}>
                <Skeleton className="w-64 h-8 rounded-md" />
                <div className="flex gap-2">
                    <div className="flex gap-2 items-center">
                        <Skeleton className="size-12 rounded-full" />
                        <div className="flex flex-col py-2 gap-2">
                            <Skeleton className="w-42 h-6 rounded-md" />
                            <Skeleton className="w-24 h-6 rounded-md" />
                        </div>
                    </div>
                </div>
                <div className="flex divide-x divide-content3 py-2">
                    <div className="shrink-0 flex flex-col gap-1 text-sm px-2">
                        <Skeleton className="w-28 h-6 rounded-md" />
                        <Skeleton className="w-28 h-6 rounded-md" />
                        <Skeleton className="w-28 h-6 rounded-md" />
                        <Skeleton className="w-28 h-6 rounded-md" />
                        <Skeleton className="w-28 h-6 rounded-md" />
                    </div>
                    <div className="px-2 py-1 space-y-1">
                        <Skeleton className="w-38 h-6 rounded-md" />
                        <Skeleton className="w-32 h-6 rounded-md" />
                        <Skeleton className="w-42 h-6 rounded-md" />
                        <Skeleton className="w-12 h-6 rounded-md" />
                    </div>
                </div>
            </div>
        );
    }

    if (!card) {
        return (
            <Alert color="danger">
                <div className="hidden">{`Project: ${review.project}, Number: ${review.number}, Version: ${review.version}, Reviewer: ${review.reviewer}`}</div>
                <div className="text-sm">Failed to load review. Please alert an administrator.</div>
            </Alert>
        );
    }

    const isAmended = new Date(review.updated).getTime() > new Date(review.created).getTime();
    const editTarget = getEditTarget(review, card.latest);
    const chips = (
        <div className="flex flex-wrap gap-1">
            <SummaryChip
                icon={card.latest ? faCircleCheck : faCircleExclamation}
                color={card.latest ? "success" : "warning"}
                label={card.latest ? "Up to date" : "Out of date"}
                heading="Card version"
            >
                {card.latest
                    ? `Rendered on v${review.version}, still the current version in the Citadel's records — this verdict speaks to the card as it stands.`
                    : `Rendered on v${review.version}, but this card has been revised since. This verdict may no longer reflect the card as it stands.`}
            </SummaryChip>
            {review.played === 0 && (
                <SummaryChip icon={faFlask} color="secondary" label="Untested" heading="No games played">
                    This feedback should be treated as an early impression rather than a battle-tested verdict.
                </SummaryChip>
            )}
            {review.played >= battleTestedGames && (
                <SummaryChip icon={faShieldHalved} color="primary" label="Battle-tested" heading="Well played">
                    Rendered after {review.played} games at the table — this verdict rests on sustained play rather than
                    a handful of hands.
                </SummaryChip>
            )}
            {isAmended && (
                <SummaryChip icon={faClockRotateLeft} label="Amended" heading="Amended verdict">
                    This verdict was revised after it was first recorded — the date shown is when it was last amended.
                </SummaryChip>
            )}
        </div>
    );

    return (
        <HighlightTarget
            targetId={highlightTarget.review(review)}
            className={classNames("bg-content1 p-4 flex flex-col ", className)}
            style={style}
        >
            <div className="flex flex-col md:flex-row md:items-center gap-1 md:gap-2">
                <div className="flex-1 flex items-center gap-2 min-w-0">
                    <div className="text-lg font-cinzel text-foreground truncate">
                        {card.name} <span className="text-foreground/50">{card.version}</span>
                    </div>
                    <div className="max-md:hidden shrink-0">{chips}</div>
                </div>
                <div className="flex flex-col-reverse md:flex-row">
                    <Timestamp
                        className="self-end px-2 md:mb-auto text-xs italic text-foreground/40"
                        date={review.updated}
                    />
                    <div className="flex flex-wrap items-center gap-1">
                        <PermissionGate
                            requires={(user) =>
                                hasPermission(user, Permission.EDIT_REVIEWS) ||
                                (hasPermission(user, Permission.MAKE_REVIEWS) && user.discordId === review.reviewer)
                            }
                        >
                            <Tooltip
                                content={
                                    <div className="max-w-64">
                                        <div className="text-sm">Amend your verdict</div>
                                        <div className="text-xs">
                                            Reviews may only be amended for the current version of the card.
                                        </div>
                                    </div>
                                }
                            >
                                {editTarget ? (
                                    <Button isIconOnly as={RouterLink} to={editTarget} color="primary">
                                        <FontAwesomeIcon icon={faPencil} />
                                    </Button>
                                ) : (
                                    <Button isIconOnly onPress={onOutdated} color="primary">
                                        <FontAwesomeIcon icon={faPencil} />
                                    </Button>
                                )}
                            </Tooltip>
                        </PermissionGate>
                        <PermissionGate requires={Permission.READ_DISCORD_REVIEW_FORUM}>
                            <Tooltip
                                content={
                                    <div className="max-w-64">
                                        <div className="text-sm">Join the discussion</div>
                                        <div className="text-xs">You will be redirected to discord.</div>
                                    </div>
                                }
                            >
                                <DiscordReviewStatus
                                    project={review.project}
                                    number={review.number}
                                    version={review.version}
                                    reviewer={review.reviewer}
                                    isIconOnly
                                />
                            </Tooltip>
                        </PermissionGate>
                        <div className="md:hidden">{chips}</div>
                    </div>
                </div>
            </div>
            <div className="flex gap-2">
                <div className="flex gap-2 items-center">
                    <Avatar
                        src={user?.avatarUrl}
                        name={user?.displayname ?? "?"}
                        classNames={{ name: "text-2xl" }}
                        className="shrink-0 size-12"
                    />
                    <div className="flex flex-col min-w-0">
                        <div className="text-lg font-crimson italic">
                            Review by {user?.displayname ?? "Unknown Playtester"}
                        </div>
                        <div className="text-base font-crimson italic truncate text-foreground/40">
                            {review.played > 0
                                ? `${review.played} ${review.played !== 1 ? "games" : "game"} played`
                                : "No games played"}
                        </div>
                    </div>
                </div>
            </div>
            <div className="flex flex-col sm:flex-row max-sm:divide-y sm:divide-x divide-content3 py-2">
                <div className="shrink-0 flex flex-wrap sm:flex-col gap-2 text-sm px-2 pb-2">
                    <span>
                        Boring: <StatementAnswerIcon answer={review.statements.boring} />
                    </span>
                    <span>
                        Competitive: <StatementAnswerIcon answer={review.statements.competitive} />
                    </span>
                    <span>
                        Creative: <StatementAnswerIcon answer={review.statements.creative} />
                    </span>
                    <span>
                        Balanced: <StatementAnswerIcon answer={review.statements.balanced} />
                    </span>
                    <span>
                        Releasable: <StatementAnswerIcon answer={review.statements.releasable} />
                    </span>
                </div>
                <div className="px-2 py-1 min-w-0 flex-1">
                    <div className="font-crimson italic text-lg">Additional Comments</div>
                    <div className="relative">
                        <div
                            ref={additionalRef}
                            className="text-sm leading-tight break-words overflow-hidden transition-all duration-300"
                            style={{ maxHeight: isExpanded ? additionalRef.current?.scrollHeight : "8rem" }}
                        >
                            {review.additional ? <RichText html={review.additional} /> : "No comments provided."}
                        </div>
                        {!isExpanded && isOverflowing && (
                            <div className="absolute bottom-0 left-0 right-0 h-10 bg-gradient-to-t from-content1 to-transparent pointer-events-none" />
                        )}
                    </div>
                    {isOverflowing && (
                        <button
                            className="text-xs text-foreground/50 hover:text-default-600 mt-1"
                            onClick={() => setIsExpanded((prev) => !prev)}
                        >
                            {isExpanded ? "Show less" : "Read more..."}
                        </button>
                    )}
                </div>
            </div>
            {review.decks.length > 0 && (
                <Accordion>
                    <AccordionItem
                        title={<span className="font-crimson italic text-lg">Submitted Decks</span>}
                        classNames={{ trigger: "py-1" }}
                        textValue="Submitted Decks"
                        keepContentMounted
                    >
                        <div className="overflow-hidden min-w-0">
                            {review.decks.map((deck) => (
                                <ReviewSummaryDeck key={deck.link} url={deck.link} className="p-1" />
                            ))}
                        </div>
                    </AccordionItem>
                </Accordion>
            )}
        </HighlightTarget>
    );
}

type ReviewSummaryProps = Omit<BaseElementProps, "children"> & {
    review: IPlaytestReview;
    getEditTarget: (review: IPlaytestReview, isLatest: boolean) => string | undefined;
    onOutdated: () => void;
};

function ReviewSummaryDeck({ className, style, url }: ReviewSummaryDeckProps) {
    const [fetchDeck] = useLazyGetTDBDeckQuery();
    const [fetchCard, { isFetching: isCardLoading }] = useLazyGetTDBCardQuery();
    const [isLoading, setIsLoading] = useState(false);
    const [name, setName] = useState<string>();
    const [faction, setFaction] = useState<Faction>();
    const [agendas, setAgendas] = useState<ILabeledCard[]>();

    useEffect(() => {
        const loadDeck = async (url: DeckLink | DecklistLink) => {
            setIsLoading(true);
            try {
                const identifier = extractDeckIdentifier(url);
                if (!identifier) {
                    throw new Error("Deck Identifier could not be extracted");
                }
                const deck = await fetchDeck(identifier).unwrap();
                if (deck) {
                    setName(deck.name);
                    setFaction(deck.faction);
                    const agendas = await Promise.all(
                        deck.agendas.map((agenda) => fetchCard({ code: agenda, at: deck.updated }).unwrap())
                    );
                    setAgendas(agendas.reverse());
                }
            } catch {
                // Do nothing
            } finally {
                setIsLoading(false);
            }
        };

        loadDeck(url);
    }, [fetchCard, fetchDeck, url]);

    if (isLoading || isCardLoading) {
        return (
            <div className={classNames("w-full", className)} style={style}>
                <Card className="p-2 w-full">
                    <div className="flex flex-col flex-1 min-w-0">
                        <div className="w-full flex items-center gap-2 min-w-0">
                            <Skeleton className="h-6 w-40 rounded-md" />
                            <Skeleton className="size-4 rounded-full ml-auto shrink-0" />
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                            <Skeleton className="size-6 rounded-full shrink-0" />
                            <Skeleton className="h-5 w-48 rounded-md" />
                        </div>
                    </div>
                </Card>
            </div>
        );
    }

    if (!faction || !agendas) {
        return null;
    }

    return (
        <Link key={url} href={url} target="_blank" className={classNames("w-full", className)} style={style}>
            <Card className="p-2 w-full hover:ring-2 ring-content3 transition-shadow duration-200">
                <div className="flex flex-col flex-1 min-w-0">
                    <div className="w-full flex items-center gap-2 min-w-0">
                        <div className="font-cinzel text-lg truncate flex-1">{name}</div>
                        <FontAwesomeIcon icon={faExternalLink} className="shrink-0" />
                    </div>
                    <div className="text-xl">
                        <span>
                            <ThronesIcon name={faction} className="text-2xl" />{" "}
                            {agendas.map((agenda) => agenda.name).join(", ")}
                        </span>
                    </div>
                </div>
            </Card>
        </Link>
    );
}

type ReviewSummaryDeckProps = Omit<BaseElementProps, "children"> & {
    url: DeckLink | DecklistLink;
};
