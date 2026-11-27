"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Button, Form, InlineNotification, PasswordInput, TextInput, Theme } from "@carbon/react";
import { ArrowRight, Checkmark } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import type { Branding, SetupStatus } from "@/lib/types";

export default function LoginPage() {
  const { login, user, loading } = useAuth();
  const router = useRouter();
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
      await login(username.trim().toLowerCase(), password);
      router.replace("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="brms-login">
      <Theme theme="g100">
        <section className="brms-login__brand">
          <div>
            <div className="brms-login__eyebrow">
              {brand?.logo_dark_url ? <img src={brand.logo_dark_url} alt={brand.organisation_name} className="is-dark" /> : brand?.logo_url ? <img src={brand.logo_url} alt="" /> : null}
              {!brand?.logo_dark_url && <span>{brand?.organisation_name ?? "Head Office"} · Finance</span>}
            </div>
            <h1>Centralised Branch Revenue Management</h1>
            <p>One secure place for every branch to submit daily revenue in any currency, and for Head Office to monitor, verify, consolidate, reconcile and analyse it as it arrives.</p>
            <ul>
              <li><Checkmark size={16} /> Branch accounts, API keys for POS and accounting systems</li>
              <li><Checkmark size={16} /> Multi-currency lines converted at the day's bank rate</li>
              <li><Checkmark size={16} /> Review, query, approve and reconcile workflow with full audit trail</li>
              <li><Checkmark size={16} /> Live dashboard, Excel imports and an AI financial analyst</li>
            </ul>
          </div>
          <p style={{ fontSize: 12, opacity: 0.6 }}>Reporting calendar: Africa/Harare (CAT). Figures are verified against source records before approval.</p>
        </section>
      </Theme>
      <Theme theme="g10">
        <section className="brms-login__form">
          <Form onSubmit={submit}>
            <div>
              <h2>Sign in</h2>
              <p className="brms-muted" style={{ marginTop: 8 }}>Use the account issued by your system administrator.</p>
            </div>
            {error && <InlineNotification kind="error" title="Could not sign in" subtitle={error} lowContrast hideCloseButton />}
            <TextInput id="username" labelText="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
            <PasswordInput id="password" labelText="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            <Button type="submit" renderIcon={ArrowRight} disabled={busy || !username || !password}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </Form>
        </section>
      </Theme>
    </div>
  );
}
