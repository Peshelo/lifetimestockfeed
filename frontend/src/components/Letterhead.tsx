"use client";

import useSWR from "swr";
import type { Branding, Config } from "@/lib/types";
import { useAuth } from "@/lib/auth";

/** Organisation letterhead, shown only when printing. */
export function Letterhead({ title, subtitle }: { title: string; subtitle?: string }) {
  const { user } = useAuth();
  const { data: brand } = useSWR<Branding>("/api/branding");
  const { data: cfg } = useSWR<Config>(user ? "/api/config" : null);
  return (
    <div className="brms-print-only brms-letterhead">
      <div className="brms-letterhead__row">
        {brand?.logo_url && <img src={brand.logo_url} alt="" />}
        <div>
          <div className="brms-letterhead__org">{brand?.organisation_name}</div>
          <div className="brms-letterhead__meta">
            {[cfg?.registration_number && `Reg ${cfg.registration_number}`, cfg?.tax_number && `Tax ${cfg.tax_number}`, cfg?.vat_number && `VAT ${cfg.vat_number}`].filter(Boolean).join(" · ")}
          </div>
          <div className="brms-letterhead__meta">{[cfg?.address, cfg?.city, cfg?.country].filter(Boolean).join(", ")}</div>
          <div className="brms-letterhead__meta">{[cfg?.phone, cfg?.email, cfg?.website].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      <h1>{title}</h1>
      {subtitle && <div className="brms-letterhead__meta">{subtitle}</div>}
      <div className="brms-letterhead__meta">Printed {new Date().toLocaleString("en-GB")} by {user?.full_name}</div>
    </div>
  );
}
