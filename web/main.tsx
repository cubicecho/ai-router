import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { MS_PER_MINUTE } from '@/consts';
import { QUERY_CACHE_DEFAULTS } from '@/defaults';
import { router } from '@/router';
import './index.css';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: { quiet?: boolean };
  }
}

/** The query client, under the toast provider so a failed mutation can say so. */
function App() {
  const toast = useToast();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // A mutation that says its failure somewhere better sets `meta: { quiet: true }`.
        mutationCache: new MutationCache({
          onError: (error, _variables, _context, mutation) => {
            const isQuiet = mutation.meta?.quiet === true;
            if (!isQuiet) {
              toast(error.message);
            }
          },
        }),
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
            staleTime: 0,
            gcTime: QUERY_CACHE_DEFAULTS.unusedMinutes * MS_PER_MINUTE,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

const root = document.getElementById('root');
if (root === null) {
  throw new Error('#root is missing from index.html');
}

createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
