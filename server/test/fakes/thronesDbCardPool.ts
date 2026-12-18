import { vi } from "vitest";
import { ILabeledCard } from "common/models/cards";

// An empty pool which never reaches ThronesDB; a test needing cards in it overrides `search`
export default class FakeThronesDbCardPoolService {
    refresh = vi.fn(async () => undefined);
    search = vi.fn(async (): Promise<{ items: ILabeledCard[]; total: number }> => ({ items: [], total: 0 }));
    getPlotMedian = vi.fn(async (): Promise<number | undefined> => undefined);
    getPlotMedianForCardType = vi.fn(async (): Promise<number | undefined> => undefined);
}
