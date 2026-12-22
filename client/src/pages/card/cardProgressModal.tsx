import { Fragment, ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, ModalBody, ModalContent, ModalFooter, ModalHeader, Skeleton } from "@heroui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import { IPlaytestCard } from "common/models/cards";
import { useGetCardProgressQuery } from "../../api";
import Modal from "../../components/modal";
import SlidingPages from "../../components/slidingPages";
import { CardLaneKey } from "../../constants";
import { LaneSteppers, PercentValue } from "./cardProgress";
import { DesignProgressPanel } from "./designProgressModal";
import { ArtworkStatusPanel } from "./artwork/artworkStatusModal";
import { ProductionProgressPanel } from "./productionProgressModal";

const OVERVIEW_PAGE = 1;
const LANE_PAGE = 2;

export default function CardProgressModal({ isOpen, onClose, card }: CardProgressModalProps) {
    return (
        <Modal isOpen={isOpen} size="lg" onOpenChange={(open) => !open && onClose()}>
            <ModalContent>
                <CardProgressPages card={card} onClose={onClose} />
            </ModalContent>
        </Modal>
    );
}

function CardProgressPages({ card, onClose }: CardProgressPagesProps) {
    const { project, number } = card;
    const navigate = useNavigate();
    const { data, isLoading } = useGetCardProgressQuery({ project, number });
    const [page, setPage] = useState(OVERVIEW_PAGE);
    // Kept while the lane slides away, so it leaves with its contents - and counted, so each edit starts afresh
    const [editing, setEditing] = useState<{ lane: CardLaneKey; opening: number }>();
    const cardPath = `/project/${project}/${number}`;

    const openLane = (lane: CardLaneKey) => {
        setEditing((previous) => ({ lane, opening: (previous?.opening ?? 0) + 1 }));
        setPage(LANE_PAGE);
    };
    const backToOverview = () => setPage(OVERVIEW_PAGE);

    const panelProps = { project, number, onDismiss: backToOverview, onSaved: onClose, isNested: true };
    const lanePanels: Record<CardLaneKey, ReactNode> = {
        design: <DesignProgressPanel {...panelProps} />,
        artwork: <ArtworkStatusPanel {...panelProps} onOpenArtwork={() => navigate(`${cardPath}?tab=artwork`)} />,
        production: <ProductionProgressPanel {...panelProps} />
    };

    return (
        <SlidingPages currentPage={page}>
            <div key="overview">
                <ModalHeader className="flex flex-col gap-0.5">
                    <span className="truncate">{card.name}</span>
                    <span className="flex items-center gap-1 text-xs sm:text-sm font-normal text-foreground/50">
                        {data ? <PercentValue value={data.overall} /> : <Skeleton className="h-3.5 w-8 rounded-sm" />}
                        overall progress
                    </span>
                </ModalHeader>
                <ModalBody className="pb-2">
                    <LaneSteppers
                        className="gap-3"
                        statuses={data?.statuses}
                        isLoading={isLoading || !data}
                        onOpen={openLane}
                    />
                </ModalBody>
                <ModalFooter>
                    <Button
                        variant="light"
                        className="mr-auto"
                        endContent={<FontAwesomeIcon icon={faArrowRight} />}
                        onPress={() => navigate(cardPath)}
                    >
                        Open card
                    </Button>
                    <Button onPress={onClose}>Close</Button>
                </ModalFooter>
            </div>
            <div key="lane">{editing && <Fragment key={editing.opening}>{lanePanels[editing.lane]}</Fragment>}</div>
        </SlidingPages>
    );
}

type CardProgressModalProps = {
    isOpen: boolean;
    onClose: () => void;
    card: IPlaytestCard;
};

type CardProgressPagesProps = {
    card: IPlaytestCard;
    onClose: () => void;
};
