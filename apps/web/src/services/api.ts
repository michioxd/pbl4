import { createTRPCClient, createWSClient, httpBatchLink, wsLink } from "@trpc/client";
import { QueryClient } from "@tanstack/react-query";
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
export const realtimeApi = createTRPCClient<AppRouter>({
    links: [wsLink({ client: createWSClient({ url: wsUrl }) })],
});
export const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: 30_000, staleTime: 10_000 } },
});
export const refresh = () => queryClient.invalidateQueries();
