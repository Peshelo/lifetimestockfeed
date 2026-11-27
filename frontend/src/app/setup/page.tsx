"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
  Button,
  Checkbox,
  InlineNotification,
  PasswordInput,
  ProgressIndicator,
  ProgressStep,
  Select,
  SelectItem,
  TextInput,
  Theme,
  TimePicker,
  Tile,
  Toggle,
} from "@carbon/react";
import { Add, ArrowLeft, ArrowRight, Checkmark, DataBase, TrashCan } from "@carbon/icons-react";
import { api } from "@/lib/api";
import type { SetupStatus } from "@/lib/types";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CURRENCY_OPTIONS = ["USD", "ZWG", "ZAR", "BWP", "GBP", "EUR"];

interface BranchDraft {
  code: string;
  name: string;
  region: string;
  daily_target: string;
  pos_enabled: boolean;
}

export default function SetupPage() {
  const router = useRouter();
  const { data: status, mutate } = useSWR<SetupStatus>("/api/setup/status");
  const [step, setStep] = useState(0);
  const [org, setOrg] = useState({ organisation_name: "", trading_name: "", registration_number: "", tax_number: "", vat_number: "", address: "", city: "", country: "Zimbabwe", phone: "", email: "", website: "", fiscal_year_start_month: 1, reporting_currency: "USD" });
  const [admin, setAdmin] = useState({ admin_username: "admin", admin_full_name: "", admin_email: "", admin_password: "", confirm: "" });
  const [branches, setBranches] = useState<BranchDraft[]>([{ code: "", name: "", region: "", daily_target: "", pos_enabled: false }]);
  const [currencies, setCurrencies] = useState<string[]>(["USD", "ZWG"]);
  const [deadline, setDeadline] = useState("17:00");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status?.setup_complete) router.replace("/login");
  }, [status, router]);

  const orgOk = org.organisation_name.trim().length >= 2 && /^[A-Z]{3}$/.test(org.reporting_currency);
  const adminOk = /^[a-z0-9._-]{3,}$/.test(admin.admin_username) && admin.admin_full_name.trim().length >= 2 && admin.admin_password.length >= 8 && admin.admin_password === admin.confirm;
  const validBranches = branches.filter((b) => b.code.trim().length >= 2 && b.name.trim().length >= 2);
  const branchesOk = branches.every((b) => (b.code.trim() === "" && b.name.trim() === "") || (b.code.trim().length >= 2 && b.name.trim().length >= 2));

  const finish = async (loadDemo = false) => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/setup", {
        method: "POST",
        body: loadDemo
          ? { organisation: { organisation_name: "Demo" }, admin_username: "admin", admin_full_name: "Demo", admin_password: "Demo@Demo1", load_demo_data: true }
          : {
              organisation: org,
              admin_username: admin.admin_username,
              admin_full_name: admin.admin_full_name,
              admin_email: admin.admin_email || null,
              admin_password: admin.admin_password,
              branches: validBranches.map((b) => ({ code: b.code.toUpperCase(), name: b.name, region: b.region || null, daily_target: b.daily_target ? Number(b.daily_target).toFixed(2) : null, pos_enabled: b.pos_enabled })),
              currencies: Array.from(new Set([org.reporting_currency, ...currencies])),
              deadline_time: deadline,
            },
      });
      await mutate();
      router.replace("/login?setup=done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Theme theme="g10">
      <div className="brms-setup">
        <div className="brms-page-header__eyebrow">First-run setup</div>
        <h1 style={{ margin: "0 0 8px", fontWeight: 300, fontSize: "2rem" }}>Set up the Branch Revenue Management System</h1>
        <p className="brms-muted">Register the organisation, create the administrator account and define branches. Nothing is pre-loaded: this is how a fresh production database is prepared. Users, exchange rates and historic figures can be imported from Excel afterwards.</p>

        <ProgressIndicator currentIndex={step} spaceEqually style={{ marginTop: 24 }}>
          <ProgressStep label="Organisation" secondaryLabel="Company registration" />
          <ProgressStep label="Administrator" secondaryLabel="First account" />
          <ProgressStep label="Branches" secondaryLabel="Reporting units" />
          <ProgressStep label="Preferences" secondaryLabel="Currencies and deadline" />
          <ProgressStep label="Review" secondaryLabel="Confirm and finish" />
        </ProgressIndicator>

        {error && <InlineNotification kind="error" title="Setup failed" subtitle={error} lowContrast onCloseButtonClick={() => setError(null)} style={{ marginTop: 16, maxWidth: "none" }} />}

        <div className="brms-setup__card">
          {step === 0 && (
            <>
              <div className="brms-setup__row">
                <TextInput id="org-name" labelText="Registered organisation name" value={org.organisation_name} onChange={(e) => setOrg({ ...org, organisation_name: e.target.value })} required />
                <TextInput id="org-trading" labelText="Trading name (optional)" value={org.trading_name} onChange={(e) => setOrg({ ...org, trading_name: e.target.value })} />
              </div>
              <div className="brms-setup__row">
                <TextInput id="org-reg" labelText="Company registration number" value={org.registration_number} onChange={(e) => setOrg({ ...org, registration_number: e.target.value })} />
                <TextInput id="org-tax" labelText="Tax number (TIN / BP)" value={org.tax_number} onChange={(e) => setOrg({ ...org, tax_number: e.target.value })} />
                <TextInput id="org-vat" labelText="VAT number" value={org.vat_number} onChange={(e) => setOrg({ ...org, vat_number: e.target.value })} />
              </div>
              <div className="brms-setup__row">
                <TextInput id="org-address" labelText="Head Office address" value={org.address} onChange={(e) => setOrg({ ...org, address: e.target.value })} />
                <TextInput id="org-city" labelText="City" value={org.city} onChange={(e) => setOrg({ ...org, city: e.target.value })} />
                <TextInput id="org-country" labelText="Country" value={org.country} onChange={(e) => setOrg({ ...org, country: e.target.value })} />
              </div>
              <div className="brms-setup__row">
                <TextInput id="org-phone" labelText="Phone" value={org.phone} onChange={(e) => setOrg({ ...org, phone: e.target.value })} />
                <TextInput id="org-email" labelText="Finance email" value={org.email} onChange={(e) => setOrg({ ...org, email: e.target.value })} />
                <TextInput id="org-web" labelText="Website" value={org.website} onChange={(e) => setOrg({ ...org, website: e.target.value })} />
              </div>
              <div className="brms-setup__row">
                <Select id="org-fy" labelText="Fiscal year starts in" value={String(org.fiscal_year_start_month)} onChange={(e) => setOrg({ ...org, fiscal_year_start_month: Number(e.target.value) })}>
                  {MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)} text={m} />)}
                </Select>
                <TextInput id="org-cur" labelText="Reporting currency (ISO code)" helperText="All consolidated figures are expressed in this currency" value={org.reporting_currency} onChange={(e) => setOrg({ ...org, reporting_currency: e.target.value.toUpperCase().slice(0, 3) })} />
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="brms-setup__row">
                <TextInput id="adm-user" labelText="Administrator username" helperText="Lowercase letters, numbers, dots or dashes" value={admin.admin_username} onChange={(e) => setAdmin({ ...admin, admin_username: e.target.value.toLowerCase() })} />
                <TextInput id="adm-name" labelText="Full name" value={admin.admin_full_name} onChange={(e) => setAdmin({ ...admin, admin_full_name: e.target.value })} />
                <TextInput id="adm-email" labelText="Email (optional)" value={admin.admin_email} onChange={(e) => setAdmin({ ...admin, admin_email: e.target.value })} />
              </div>
              <div className="brms-setup__row">
                <PasswordInput id="adm-pw" labelText="Password" helperText="At least 8 characters" value={admin.admin_password} onChange={(e) => setAdmin({ ...admin, admin_password: e.target.value })} autoComplete="new-password" />
                <PasswordInput id="adm-pw2" labelText="Confirm password" value={admin.confirm} onChange={(e) => setAdmin({ ...admin, confirm: e.target.value })} invalid={admin.confirm !== "" && admin.confirm !== admin.admin_password} invalidText="Passwords do not match" autoComplete="new-password" />
              </div>
              <p className="brms-muted" style={{ fontSize: 13 }}>The administrator creates reviewer, management and branch accounts afterwards, individually or by importing the Users template.</p>
            </>
          )}

          {step === 2 && (
            <>
              {branches.map((b, i) => (
                <div key={i} className="brms-setup__row" style={{ alignItems: "end" }}>
                  <TextInput id={`b-code-${i}`} labelText="Code" helperText="e.g. HRE" value={b.code} onChange={(e) => setBranches(branches.map((x, j) => (j === i ? { ...x, code: e.target.value.toUpperCase() } : x)))} maxLength={16} />
                  <TextInput id={`b-name-${i}`} labelText="Branch name" value={b.name} onChange={(e) => setBranches(branches.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <TextInput id={`b-region-${i}`} labelText="Region" value={b.region} onChange={(e) => setBranches(branches.map((x, j) => (j === i ? { ...x, region: e.target.value } : x)))} />
                  <TextInput id={`b-target-${i}`} labelText={`Daily target (${org.reporting_currency})`} type="number" value={b.daily_target} onChange={(e) => setBranches(branches.map((x, j) => (j === i ? { ...x, daily_target: e.target.value } : x)))} />
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <Checkbox id={`b-pos-${i}`} labelText="POS feed" checked={b.pos_enabled} onChange={(_e, { checked }) => setBranches(branches.map((x, j) => (j === i ? { ...x, pos_enabled: checked } : x)))} />
                    <Button kind="ghost" hasIconOnly iconDescription="Remove" renderIcon={TrashCan} onClick={() => setBranches(branches.filter((_, j) => j !== i))} disabled={branches.length === 1} />
                  </div>
                </div>
              ))}
              <div><Button kind="tertiary" renderIcon={Add} onClick={() => setBranches([...branches, { code: "", name: "", region: "", daily_target: "", pos_enabled: false }])}>Add branch</Button></div>
              <p className="brms-muted" style={{ fontSize: 13 }}>Branches can also be added later, individually or from the Branches Excel template. Leave the row blank to skip.</p>
            </>
          )}

          {step === 3 && (
            <>
              <div>
                <div className="cds--label">Currencies accepted in revenue returns</div>
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 8 }}>
                  {Array.from(new Set([org.reporting_currency, ...CURRENCY_OPTIONS])).map((c) => (
                    <Checkbox key={c} id={`cur-${c}`} labelText={c === org.reporting_currency ? `${c} (reporting)` : c} checked={c === org.reporting_currency || currencies.includes(c)} disabled={c === org.reporting_currency}
                      onChange={(_e, { checked }) => setCurrencies(checked ? [...currencies, c] : currencies.filter((x) => x !== c))} />
                  ))}
                </div>
                <p className="brms-muted" style={{ fontSize: 13, marginTop: 8 }}>Non-reporting currencies need a daily bank rate captured (or imported) before branches can report in them.</p>
              </div>
              <div className="brms-setup__row">
                <TimePicker id="deadline" labelText="Daily submission deadline (24-hour, Africa/Harare)" value={deadline} onChange={(e) => setDeadline(e.target.value)} invalid={!/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline)} invalidText="Use HH:MM" />
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <div className="brms-steps">
                <div><strong>Organisation</strong>{org.organisation_name}<br /><span className="brms-muted">{[org.registration_number && `Reg ${org.registration_number}`, org.city, org.country].filter(Boolean).join(" · ")}</span></div>
                <div><strong>Administrator</strong>{admin.admin_full_name}<br /><span className="brms-muted brms-mono">{admin.admin_username}</span></div>
                <div><strong>Branches</strong>{validBranches.length ? validBranches.map((b) => `${b.name} (${b.code})`).join(", ") : "None yet"}</div>
                <div><strong>Currencies</strong>{Array.from(new Set([org.reporting_currency, ...currencies])).join(", ")}<br /><span className="brms-muted">Reporting in {org.reporting_currency} · deadline {deadline}</span></div>
              </div>
              <p className="brms-muted" style={{ fontSize: 13 }}>After finishing you will sign in as the administrator. Next steps: capture today&apos;s exchange rates, create users, and import historic figures from the Excel templates under Administration → Import centre.</p>
            </>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <Button kind="secondary" renderIcon={ArrowLeft} onClick={() => setStep(step - 1)} disabled={step === 0 || busy}>Back</Button>
            {step < 4 ? (
              <Button renderIcon={ArrowRight} onClick={() => setStep(step + 1)} disabled={(step === 0 && !orgOk) || (step === 1 && !adminOk) || (step === 2 && !branchesOk) || (step === 3 && !/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline))}>Continue</Button>
            ) : (
              <Button renderIcon={Checkmark} onClick={() => finish(false)} disabled={busy || !orgOk || !adminOk}>{busy ? "Setting up…" : "Finish setup"}</Button>
            )}
          </div>
        </div>

        <Tile style={{ marginTop: 24, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <div>
            <strong style={{ display: "flex", alignItems: "center", gap: 8 }}><DataBase size={16} /> Evaluating the system?</strong>
            <p className="brms-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>Load a demonstration organisation with five branches, six months of multi-currency history, exchange rates and a live POS feed. Demo passwords are in the README. Not for production databases.</p>
          </div>
          <Button kind="tertiary" onClick={() => finish(true)} disabled={busy}>Load demo data instead</Button>
        </Tile>
      </div>
    </Theme>
  );
}
