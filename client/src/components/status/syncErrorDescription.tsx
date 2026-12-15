import { SyncState } from "../../hooks/useSync";
import Timestamp from "../timestamp";

export function syncErrorDescription({ error, retryAt }: SyncState) {
    if (!retryAt) {
        return error ?? "Failed to Sync";
    }
    return (
        <>
            {error}, try again <Timestamp date={retryAt} variant="long" inline />
        </>
    );
}
