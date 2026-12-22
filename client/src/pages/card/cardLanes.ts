import Permission from "common/models/permissions";
import { CardLaneKey } from "../../constants";
import { usePermission } from "../../hooks/usePermission";

export function useOpenableLanes(): Record<CardLaneKey, boolean> {
    const canEdit = usePermission(Permission.EDIT_SLOTS);
    const canEditArtworks = usePermission(Permission.EDIT_ARTWORKS);
    const canApprove = usePermission(Permission.APPROVE_CARD_DESIGN);
    return {
        design: canEdit || canApprove,
        artwork: canEditArtworks,
        production: canEdit
    };
}

export function dismissLabel(isNested: boolean, canEdit: boolean) {
    return isNested ? "Back" : canEdit ? "Cancel" : "Close";
}

export type LanePanelProps = {
    project: number;
    number: number;
    onDismiss: () => void;
    onSaved: () => void;
    /** Hosted as a page of another modal, so leaving goes back to it rather than closing */
    isNested?: boolean;
};
