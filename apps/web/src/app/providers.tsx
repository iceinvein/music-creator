import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function createAppQueryClient(testing = false): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        staleTime: testing ? 0 : 15_000,
        ...(testing ? { retry: false } : {}),
      },
      mutations: {
        ...(testing ? { retry: false } : {}),
      },
    },
  });
}

export function AppProviders({
  children,
  queryClient,
}: {
  children: ReactNode;
  queryClient?: QueryClient;
}) {
  const [ownedQueryClient] = useState(
    () => queryClient ?? createAppQueryClient(),
  );
  const client = queryClient ?? ownedQueryClient;

  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delay={500}>
        {children}
        <Toaster position="top-right" />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
