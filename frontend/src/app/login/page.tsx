"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Button, Form, InlineNotification, PasswordInput, TextInput, Theme } from "@carbon/react";
import { ArrowLeft, ArrowRight, Checkmark } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { routeAllowed } from "@/lib/routes";
import type { Branding, SetupStatus } from "@/lib/types";

function LoginInner() {
  const { login, user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  const { data: setup } = useSWR<SetupStatus>("/api/setup/status");
  const { data: brand } = useSWR<Branding>("/api/branding");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (setup && !setup.setup_complete) router.replace("/setup");
  }, [setup, router]);
  useEffect(() => {
    if (!loading && user) router.replace("/dashboard");
  }, [user, loading, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await login(username.trim().toLowerCase(), password);
      router.replace(next && next.startsWith("/") && routeAllowed(u.role, next) ? next : "/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };
  const org = brand?.organisation_name ?? "Lifetime Stock Feeds";

  return (
    <div className="brms-login">
      <Theme theme="g100">
        <section className="brms-login__brand">
          <div>
            <div className="brms-login__eyebrow">
              {brand?.logo_dark_url ? <img src={brand.logo_dark_url} alt={org} className="is-dark" /> : brand?.logo_url ? <img src={brand.logo_url} alt="" /> : null}
              {!brand?.logo_dark_url && <span>{org}</span>}
            </div>
            <h1>Branch Revenue Management</h1>
            <p>Sales, quotations, stock and revenue from every branch, consolidated at Head Office as they happen.</p>
            <ul>
              <li><Checkmark size={16} /> Branch till with receipts, quotations and live stock</li>
              <li><Checkmark size={16} /> USD, ZWG and ZAR converted at the day's bank rate</li>
              <li><Checkmark size={16} /> Review, approval and reconciliation with a full audit trail</li>
              <li><Checkmark size={16} /> Replenishment, forecasts and an assistant that knows your role</li>
            </ul>
          </div>
          <div className="brms-login__foot">
            <Link href="/"><ArrowLeft size={16} /> About the system</Link>
            <span>Reporting calendar Africa/Harare · figures are verified before approval</span>
          </div>
        </section>
      </Theme>
      <Theme theme="g10">
        <section className="brms-login__form">
          <Form onSubmit={submit}>
            <div>
              <h2>Sign in</h2>
              <p className="brms-muted" style={{ marginTop: 8 }}>Use the account issued by your administrator.{next ? " You will continue to the page you asked for." : ""}</p>
            </div>
            {error && <InlineNotification kind="error" title="Could not sign in" subtitle={error} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}
            <TextInput id="username" labelText="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required size="lg" />
            <PasswordInput id="password" labelText="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required size="lg" />
            <Button type="submit" renderIcon={ArrowRight} disabled={busy || !username || !password} size="lg">
              {busy ? "Signing in…" : "Sign in"}
            </Button>
            <p className="brms-muted" style={{ fontSize: 12, margin: 0 }}>Five failed attempts lock the account for 15 minutes. Forgotten your password? Ask your administrator for a temporary one.</p>
          </Form>
        </section>
      </Theme>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}
