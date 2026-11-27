"use client";

import { Tag } from "@carbon/react";
import { Building, Enterprise, UserMultiple, Store } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";

export type Workspace = "finance" | "executive" | "admin" | "branch";

export function useWorkspace(): Workspace {
  const { user } = useAuth();
  if (!user) return "branch";
  if (user.role === "management") return "executive";
  if (user.role === "admin") return "admin";
  if (user.role === "reviewer") return "finance";
  return "branch";
}

const COPY: Record<Workspace, { icon: React.ComponentType<{ size?: number }>; label: string; blurb: string; tag: "blue" | "purple" | "teal" | "cool-gray" }> = {
  finance: { icon: Enterprise, label: "Head Office · Finance review", blurb: "Consolidated view across all branches with review, approval and reconciliation controls.", tag: "blue" },
  executive: { icon: UserMultiple, label: "Executive overview", blurb: "Read-only consolidated view for management: performance, projections and risks. No submission or review actions.", tag: "purple" },
  admin: { icon: Building, label: "Head Office · Administration", blurb: "Full consolidated view plus configuration, users, rates, integrations and imports.", tag: "cool-gray" },
  branch: { icon: Store, label: "Branch workspace", blurb: "Your branch only: today's position, what needs doing before the deadline, your trend and your returns.", tag: "teal" },
};

/** Thin strip under the page header that tells the user which workspace they are in. Colour and copy differ by role. */
export function RoleBanner({ title }: { title?: string }) {
  const { user } = useAuth();
  const ws = useWorkspace();
  const c = COPY[ws];
  const Icon = c.icon;
  return (
    <div className={`brms-rolebar brms-rolebar--${ws}`} role="note">
      <Icon size={20} />
      <div>
        <strong>{title ?? (ws === "branch" && user?.branch ? `${user.branch.name} branch workspace` : c.label)}</strong>
        <span>{c.blurb}</span>
      </div>
      <Tag type={c.tag} size="sm">{user?.role === "branch_user" ? user.branch?.code ?? "Branch" : user?.role === "management" ? "Read-only" : user?.role === "admin" ? "Administrator" : "Reviewer"}</Tag>
    </div>
  );
}
