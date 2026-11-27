"use client";

import { Tag } from "@carbon/react";
import { STATUS_LABEL } from "@/lib/format";
import type { RowStatus } from "@/lib/types";

const TYPE: Record<RowStatus, "blue" | "green" | "magenta" | "red" | "gray" | "warm-gray" | "high-contrast" | "teal" | "cool-gray"> = {
  draft: "cool-gray",
  submitted: "blue",
  approved: "green",
  queried: "magenta",
  returned: "red",
  pending: "gray",
  overdue: "red",
};

export function StatusTag({ status, size = "md" }: { status: RowStatus; size?: "sm" | "md" }) {
  return (
    <Tag type={TYPE[status] ?? "gray"} size={size}>
      {STATUS_LABEL[status] ?? status}
    </Tag>
  );
}
