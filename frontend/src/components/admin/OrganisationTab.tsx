"use client";

import { useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Button, FileUploaderButton, InlineNotification, Select, SelectItem, TextInput } from "@carbon/react";
import { TrashCan } from "@carbon/icons-react";
import { api, upload } from "@/lib/api";
import type { Config } from "@/lib/types";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function OrganisationTab() {
  const { data: cfg, mutate } = useSWR<Config>("/api/config");
  const { mutate: globalMutate } = useSWRConfig();
  const [form, setForm] = useState<Record<string, string | number>>({});
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cfg) setForm({ organisation_name: cfg.organisation_name, trading_name: cfg.trading_name, registration_number: cfg.registration_number, tax_number: cfg.tax_number, vat_number: cfg.vat_number, address: cfg.address, city: cfg.city, country: cfg.country, phone: cfg.phone, email: cfg.email, website: cfg.website, fiscal_year_start_month: cfg.fiscal_year_start_month, reporting_currency: cfg.reporting_currency });
  }, [cfg]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/organisation", { method: "PATCH", body: { ...form, trading_name: form.trading_name || null, registration_number: form.registration_number || null, tax_number: form.tax_number || null, vat_number: form.vat_number || null, address: form.address || null, city: form.city || null, phone: form.phone || null, email: form.email || null, website: form.website || null } });
      setMsg({ kind: "success", text: "Organisation profile saved. It appears on the header, login page, printed reports and exports." });
      mutate();
      globalMutate("/api/branding");
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };

  const onLogo = async (files: FileList | null, variant: "light" | "dark" = "light") => {
    const f = files?.[0];
    if (!f) return;
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      await upload(`/api/organisation/logo?variant=${variant}`, fd);
      setMsg({ kind: "success", text: variant === "dark" ? "Dark-surface logo uploaded; it now shows in the header and on the sign-in page." : "Logo uploaded; it is used on reports, PDFs and light surfaces." });
      mutate();
      globalMutate("/api/branding");
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Upload failed" });
    } finally {
      setBusy(false);
    }
  };

  const removeLogo = async (variant: "light" | "dark" = "light") => {
    await api(`/api/organisation/logo?variant=${variant}`, { method: "DELETE" });
    mutate();
    globalMutate("/api/branding");
  };

  const f = (k: string) => String(form[k] ?? "");
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="brms-form" style={{ maxWidth: "none" }}>
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none" }} />}
      <div className="brms-form__row">
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ width: 200, height: 72, border: "1px dashed #8d8d8d", display: "flex", alignItems: "center", justifyContent: "center", background: "#fff", padding: 6 }}>
            {cfg?.logo_url ? <img src={`${cfg.logo_url}?v=${Date.now()}`} alt="Logo" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : <span className="brms-muted" style={{ fontSize: 12 }}>No logo</span>}
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>Logo for light surfaces</strong>
            <FileUploaderButton labelText="Upload (PNG, JPEG, WebP or SVG, max 2 MB)" accept={["image/png", "image/jpeg", "image/webp", "image/svg+xml"]} onChange={(e) => onLogo((e.target as HTMLInputElement).files, "light")} disabled={busy} disableLabelChanges size="sm" />
            {cfg?.logo_url && <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} onClick={() => removeLogo("light")}>Remove</Button>}
            <span className="brms-muted" style={{ fontSize: 12 }}>Reports, PDF and Excel letterheads, printed pages. Transparent PNG with dark text works best.</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ width: 200, height: 72, border: "1px dashed #8d8d8d", display: "flex", alignItems: "center", justifyContent: "center", background: "#161616", padding: 6 }}>
            {cfg?.logo_dark_url ? <img src={`${cfg.logo_dark_url}?v=${Date.now()}`} alt="Dark logo" style={{ maxWidth: "100%", maxHeight: "100%" }} /> : <span style={{ fontSize: 12, color: "#c6c6c6" }}>No dark-surface logo</span>}
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <strong style={{ fontSize: 13 }}>Logo for the dark header and sign-in panel</strong>
            <FileUploaderButton labelText="Upload (transparent PNG or SVG, light text)" accept={["image/png", "image/webp", "image/svg+xml"]} onChange={(e) => onLogo((e.target as HTMLInputElement).files, "dark")} disabled={busy} disableLabelChanges size="sm" />
            {cfg?.logo_dark_url && <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} onClick={() => removeLogo("dark")}>Remove</Button>}
            <span className="brms-muted" style={{ fontSize: 12 }}>Optional. Without it the light logo is shown on a small white chip in the header.</span>
          </div>
        </div>
      </div>
      <div className="brms-form__row">
        <TextInput id="o-name" labelText="Registered organisation name" value={f("organisation_name")} onChange={set("organisation_name")} />
        <TextInput id="o-trading" labelText="Trading name" value={f("trading_name")} onChange={set("trading_name")} />
      </div>
      <div className="brms-form__row brms-form__row--4">
        <TextInput id="o-reg" labelText="Company registration number" value={f("registration_number")} onChange={set("registration_number")} />
        <TextInput id="o-tax" labelText="Tax number (TIN / BP)" value={f("tax_number")} onChange={set("tax_number")} />
        <TextInput id="o-vat" labelText="VAT number" value={f("vat_number")} onChange={set("vat_number")} />
        <Select id="o-fy" labelText="Fiscal year starts" value={String(form.fiscal_year_start_month ?? 1)} onChange={(e) => setForm({ ...form, fiscal_year_start_month: Number(e.target.value) })}>
          {MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)} text={m} />)}
        </Select>
      </div>
      <div className="brms-form__row brms-form__row--4">
        <div style={{ gridColumn: "span 2" }}><TextInput id="o-address" labelText="Head Office address" value={f("address")} onChange={set("address")} /></div>
        <TextInput id="o-city" labelText="City" value={f("city")} onChange={set("city")} />
        <TextInput id="o-country" labelText="Country" value={f("country")} onChange={set("country")} />
      </div>
      <div className="brms-form__row brms-form__row--4">
        <TextInput id="o-phone" labelText="Phone" value={f("phone")} onChange={set("phone")} />
        <TextInput id="o-email" labelText="Finance email" value={f("email")} onChange={set("email")} />
        <TextInput id="o-web" labelText="Website" value={f("website")} onChange={set("website")} />
        <TextInput id="o-cur" labelText="Reporting currency" helperText="Changing this does not restate historic figures" value={f("reporting_currency")} onChange={(e) => setForm({ ...form, reporting_currency: e.target.value.toUpperCase().slice(0, 3) })} />
      </div>
      <div><Button onClick={save} disabled={busy || String(form.organisation_name ?? "").trim().length < 2}>Save organisation profile</Button></div>
    </div>
  );
}
