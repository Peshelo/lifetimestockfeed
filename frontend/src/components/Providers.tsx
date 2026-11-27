"use client";

import { SWRConfig } from "swr";
import { AuthProvider } from "@/lib/auth";
import { RealtimeProvider } from "@/lib/realtime";
import { PageContextProvider } from "@/lib/pagecontext";
import { fetcher } from "@/lib/api";
import { Toasts } from "./Toasts";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: true, dedupingInterval: 1000, keepPreviousData: true }}>
      <AuthProvider>
        <RealtimeProvider>
          <PageContextProvider>
            {children}
            <Toasts />
          </PageContextProvider>
        </RealtimeProvider>
      </AuthProvider>
    </SWRConfig>
  );
}
