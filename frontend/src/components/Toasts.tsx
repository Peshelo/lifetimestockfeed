"use client";

import { ToastNotification } from "@carbon/react";
import { useRouter } from "next/navigation";
import { useRealtime } from "@/lib/realtime";

export function Toasts() {
  const { toasts, dismissToast } = useRealtime();
  const router = useRouter();
  if (toasts.length === 0) return null;
  return (
    <div className="brms-toasts" aria-live="polite">
      {toasts.map((t) => (
        <ToastNotification
          key={t.id}
          kind={t.kind}
          title={t.title}
          subtitle={t.subtitle}
          caption={t.href ? "Click to open" : undefined}
          lowContrast
          timeout={0}
          onClose={() => {
            dismissToast(t.id);
            return false;
          }}
          onClick={() => {
            if (t.href) {
              router.push(t.href);
              dismissToast(t.id);
            }
          }}
          style={{ cursor: t.href ? "pointer" : "default", minWidth: "20rem" }}
        />
      ))}
    </div>
  );
}
