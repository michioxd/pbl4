import { createTRPCClient, httpBatchLink } from "@trpc/client";
import { QueryClient } from "@tanstack/react-query";
import type { AppRouter } from "../../../api/contracts/trpc/router";

export const api = createTRPCClient<AppRouter>({
    links: [
        httpBatchLink({
            url: "/trpc",
            fetch: (url, options) => fetch(url, { ...options, credentials: "same-origin" }),
        }),
    ],
});
export const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: 30_000, staleTime: 10_000 } },
});
export const refresh = () => queryClient.invalidateQueries();
