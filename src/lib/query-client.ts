import { QueryClient, type DefaultOptions } from "@tanstack/react-query";

/**
 * Conservative free-tier React Query v5 defaults shared by the root
 * QueryClientProvider in `src/main.tsx`.
 */
export const QUERY_CLIENT_DEFAULT_OPTIONS: DefaultOptions = {
  queries: {
    staleTime: 60_000,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    retry: 1,
  },
};

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS,
  });
}

export const appQueryClient = createAppQueryClient();
