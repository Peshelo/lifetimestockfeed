"use client";

import useSWR from "swr";
import { useRouter } from "next/navigation";
import { Button, Tag } from "@carbon/react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { relative } from "@/lib/format";
import type { Notification } from "@/lib/types";

const KIND_TAG: Record<string, { type: "blue" | "green" | "magenta" | "red" | "purple" | "gray"; label: string }> = {
  submission: { type: "blue", label: "Submission" },
  approval: { type: "green", label: "Approved" },
  query: { type: "magenta", label: "Query" },
  returned: { type: "red", label: "Returned" },
  overdue: { type: "red", label: "Overdue" },
  system: { type: "gray", label: "System" },
};

export function useUnreadCount(): number {
  const { user } = useAuth();
  const { data } = useSWR<Notification[]>(user ? "/api/notifications" : null);
  return data?.filter((n) => !n.read).length ?? 0;
}

export function NotificationsPanel({ onNavigate }: { onNavigate: () => void }) {
  const { data, mutate } = useSWR<Notification[]>("/api/notifications");
  const router = useRouter();

  const open = async (n: Notification) => {
    if (!n.read) {
      await api(`/api/notifications/${n.id}/read`, { method: "POST" });
      mutate();
    }
    if (n.submission_id) {
      router.push(`/submissions/${n.submission_id}`);
      onNavigate();
    }
  };

  const readAll = async () => {
    await api("/api/notifications/read-all", { method: "POST" });
    mutate();
  };

  return (
    <div style={{ padding: "1rem", color: "#f4f4f4", height: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
        <strong>Notifications</strong>
        <Button kind="ghost" size="sm" onClick={readAll} style={{ color: "#78a9ff" }}>
          Mark all read
        </Button>
      </div>
      <div style={{ overflow: "auto", flex: 1 }}>
        {!data && <p style={{ opacity: 0.7 }}>Loading…</p>}
        {data?.length === 0 && <p style={{ opacity: 0.7 }}>Nothing yet. New submissions, approvals and overdue alerts appear here instantly.</p>}
        {data?.map((n) => {
          const tag = KIND_TAG[n.kind] ?? KIND_TAG.system;
          return (
            <button
              key={n.id}
              onClick={() => open(n)}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                background: n.read ? "transparent" : "#262626",
                border: 0,
                borderBottom: "1px solid #393939",
                padding: "0.75rem 0.5rem",
                color: "inherit",
                cursor: n.submission_id ? "pointer" : "default",
                fontFamily: "inherit",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                <Tag type={tag.type} size="sm">{tag.label}</Tag>
                <span style={{ fontSize: 12, opacity: 0.7 }}>{relative(n.created_at)}</span>
              </div>
              <div style={{ fontWeight: n.read ? 400 : 600, marginTop: 6, fontSize: 14 }}>{n.title}</div>
              <div style={{ fontSize: 13, opacity: 0.8, marginTop: 2 }}>{n.message}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
