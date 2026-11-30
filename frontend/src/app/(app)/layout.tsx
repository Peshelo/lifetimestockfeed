"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loading } from "@carbon/react";
import { useAuth } from "@/lib/auth";
import { Shell } from "@/components/Shell";
import { RouteGuard } from "@/components/RouteGuard";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [user, loading, router]);

  if (loading || !user) return <Loading withOverlay description="Loading" />;
  return (
    <Shell>
      <RouteGuard>{children}</RouteGuard>
    </Shell>
  );
}
