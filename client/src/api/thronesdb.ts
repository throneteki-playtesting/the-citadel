import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { Code, ILabeledCard } from "common/models/cards";
import { buildUrl } from "common/utils";
import { IDecklist } from "common/models/decks";
import { UUID } from "common/models/shared";
import { ISO8601String } from "common/types";
import { IGetRequest, IGetResponse } from "server/types";
import { QUERY_TIMEOUT_MS } from "./queryTimeout";

const thronesdbApi = createApi({
    reducerPath: "thronesdbApi",
    // Every endpoint here is a query
    baseQuery: fetchBaseQuery({ baseUrl: "/thronesdb", timeout: QUERY_TIMEOUT_MS }),
    endpoints: (builder) => ({
        // A playtesting code is answered with the version in play `at` that time (eg. a deck's last update), else its latest
        getTDBCard: builder.query<ILabeledCard, { code: Code; at?: ISO8601String }>({
            query: ({ code, at }) => {
                const url = buildUrl(`card/${code}`, { at });
                return { url, method: "GET" };
            }
        }),
        // Same filter/orderBy/page/perPage shape as every other list query - the pool cache/paging
        // live server-side in thronesDbCardPoolService, since ThronesDB's own API has neither.
        searchTDBCards: builder.query<IGetResponse<ILabeledCard>, IGetRequest<ILabeledCard> | void>({
            query: (options) => {
                const url = buildUrl("cards", options ?? undefined);
                return { url, method: "GET" };
            }
        }),
        getTDBDeck: builder.query<IDecklist | undefined, number | UUID>({
            query: (identifier) => {
                const url = buildUrl(`deck/${identifier}`);
                return { url, method: "GET" };
            }
        })
    })
});

export const {
    useGetTDBCardQuery,
    useLazyGetTDBCardQuery,
    useSearchTDBCardsQuery,
    useGetTDBDeckQuery,
    useLazyGetTDBDeckQuery
} = thronesdbApi;

export default thronesdbApi;
