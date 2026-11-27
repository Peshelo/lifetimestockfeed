"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Loading } from "@carbon/react";
import { useAuth } from "@/lib/auth";
import type { SetupStatus } from "@/lib/types";

export default function Index() {
  const { user, loading } = useAuth();
  const { data: setup } = useSWR<SetupStatus>("/api/setup/status");
  const router = useRouter();
  useEffect(() => {
    if (loading || !setup) return;
    if (!setup.setup_complete) router.replace("/setup");
    else router.replace(user ? "/dashboard" : "/login");
  }, [user, loading, setup, router]);
  return <Loading withOverlay description="Loading" />;
}
