import { createTRPCClient, createWSClient, httpBatchLink, wsLink } from "@trpc/client";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import type { AppRouter } from "../../../api/contracts/trpc/router";

function wsUrl(): string {
    if (typeof window === "undefined") {
        return "ws://localhost:3000/trpc";
    }
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/trpc`;
}

export const api = createTRPCClient<AppRouter>({
    links: [
        httpBatchLink({
            url: "/trpc",
            fetch: (url, options) => fetch(url, { ...options, credentials: "same-origin" }),
        }),
    ],
});
const wsClient = createWSClient({
    url: wsUrl,
    retryDelayMs: (attempt) => Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)),
});
export const realtimeApi = createTRPCClient<AppRouter>({
    links: [wsLink({ client: wsClient })],
});
// An expired session surfaces on whichever request runs next; rechecking "me" sends the app back to the login page.
const handleExpiredSession = (error: Error, queryKey?: readonly unknown[]) => {
    const unauthorized = (error as { data?: { code?: string } | null }).data?.code === "UNAUTHORIZED";
    if (unauthorized && queryKey?.[0] !== "me" && queryClient.getQueryData(["me"]))
        void queryClient.invalidateQueries({ queryKey: ["me"] });
};
export const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => handleExpiredSession(error, query.queryKey) }),
    mutationCache: new MutationCache({ onError: (error) => handleExpiredSession(error) }),
    defaultOptions: { queries: { retry: false, refetchInterval: 30_000, staleTime: 10_000 } },
});
export const refresh = () => queryClient.invalidateQueries();
