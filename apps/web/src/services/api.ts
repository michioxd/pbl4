import { createTRPCClient, createWSClient, httpBatchLink, wsLink } from "@trpc/client";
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
const wsClient = createWSClient({
    url: `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/trpc`,
    retryDelayMs: (attempt) => Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)),
});
export const realtimeApi = createTRPCClient<AppRouter>({
    links: [wsLink({ client: wsClient })],
});
export const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: 30_000, staleTime: 10_000 } },
});
export const refresh = () => queryClient.invalidateQueries();
