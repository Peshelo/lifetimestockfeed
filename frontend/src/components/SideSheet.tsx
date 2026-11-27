"use client";

import { useEffect } from "react";
import { IconButton } from "@carbon/react";
import { Close } from "@carbon/icons-react";

/** Right-hand side sheet for reference content (documentation, help) that can stay open while the page is used. */
export function SideSheet({ open, onClose, title, subtitle, width = "44rem", children }: { open: boolean; onClose: () => void; title: string; subtitle?: string; width?: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="brms-sheet__scrim" onClick={onClose} aria-hidden="true" />
      <aside className="brms-sheet" style={{ width }} role="dialog" aria-modal="false" aria-label={title}>
        <header className="brms-sheet__head">
          <div>
            <strong>{title}</strong>
            {subtitle && <div className="brms-sheet__sub">{subtitle}</div>}
          </div>
          <IconButton label="Close" kind="ghost" size="sm" onClick={onClose}><Close /></IconButton>
        </header>
        <div className="brms-sheet__body">{children}</div>
      </aside>
    </>
  );
}
