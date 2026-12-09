import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { startTheme } from '@/app/use-theme';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MS_PER_MINUTE } from '@/consts';
import { QUERY_CACHE_DEFAULTS } from '@/defaults';
import { router } from '@/router';
import './index.css';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Leaves a failure to be said where the mutation is: a dialog that shows it. */
      quiet?: boolean;
      /** What a success is told as, in a positive toast: "Saved", "Deleted". Left out, a success says nothing. */
      success?: string;
    };
  }
}

/** The query client, under the toast provider so every mutation can say how it went. */
function App() {
  const toast = useToast();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // Every mutation's outcome: its failure, unless it says it somewhere better (`meta: { quiet: true }`), and its
        // success when it names one (`meta: { success: 'Saved' }`).
        mutationCache: new MutationCache({
          onSuccess: (_data, _variables, _context, mutation) => {
            const success = mutation.meta?.success;
            if (success !== undefined) {
              toast(success, 'positive');
            }
          },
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

startTheme();
createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </TooltipProvider>
  </StrictMode>,
);
