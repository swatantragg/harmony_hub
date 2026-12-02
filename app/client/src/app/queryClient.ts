import { QueryClient } from '@tanstack/react-query';

/**
 * The one query cache, shared with code that runs outside React — the Drive
 * sync store refreshes every screen when a sync brings something in.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 },
  },
});
