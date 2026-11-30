"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Button, Theme } from "@carbon/react";
import { ArrowRight, ArrowDown, Box, ChartLineData, Checkmark, Delivery, Locked, MachineLearningModel, Receipt, RequestQuote, Security, ShoppingCart, Store, Enterprise, UserMultiple, Building, Currency, Time, Document } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import type { Branding, SetupStatus } from "@/lib/types";

const STATS = [
  { value: "6", label: "branches on one live picture" },
  { value: "< 1 s", label: "from a till sale to Head Office" },
  { value: "3", label: "currencies, one bank rate per line" },
  { value: "10", label: "formal PDF report kinds" },
];

const STEPS = [
  { n: "01", title: "Sell at the till", body: "The cashier taps the products, records the customer and completes the sale. Stock can never go negative; out-of-stock requests are recorded, not lost.", icon: ShoppingCart },
  { n: "02", title: "Head Office sees it live", body: "The sale reaches the dashboard, the day's revenue return and the stock position within a second. At close of business the return is one click, and the deadline monitor closes it if nobody does.", icon: Enterprise },
  { n: "03", title: "Supply what sells", body: "Demand per branch and product, including what customers asked for and could not get, drives dispatch suggestions and the plant's production plan.", icon: Delivery },
];

const FEATURES = [
  { icon: Receipt, title: "Point of sale and receipts", body: "A browser till for every branch with pictures, live stock badges, multi-currency prices, customer capture, voids with reasons and printable 80 mm receipts." },
  { icon: RequestQuote, title: "Quotations that teach you", body: "Quote in one tap, convert to a sale at the quoted prices, or record why the customer declined. See what is asked for but not bought, and what was lost to empty shelves." },
  { icon: Box, title: "Stock from plant to shelf", body: "Production runs and purchases into the warehouse, delivery notes to branches, receipts with short-delivery handling, counts and write-offs, all on one immutable ledger." },
  { icon: Checkmark, title: "Review, approve, reconcile", body: "One return per branch per day, generated from the till. Query, return, approve and reconcile with versions, segregation of duties and a complete audit trail." },
  { icon: ChartLineData, title: "Forecasts you can check", body: "A validated 30-day forecast with its own backtest, month-end projection, scenarios, branch-by-product affinity, customer segments and replenishment at a chosen service level." },
  { icon: MachineLearningModel, title: "Revi, the scoped assistant", body: "Ask anything about the numbers. Revi answers from live data with charts, tables and PDF reports, and sees only what your role sees." },
];

const ROLES = [
  { icon: Store, name: "Branch staff", blurb: "Sell, quote, receive deliveries, record unmet demand, close the day, answer queries.", tag: "teal" },
  { icon: Enterprise, name: "Finance", blurb: "Capture rates, review and approve returns, reconcile deposits, book production, dispatch stock.", tag: "blue" },
  { icon: UserMultiple, name: "Management", blurb: "Read dashboards, league tables, projections, supply position, quotations and the board pack.", tag: "purple" },
  { icon: Building, name: "Administrators", blurb: "Set up branches and accounts, retire branches cleanly, run the security and audit controls.", tag: "gray" },
];

export default function LandingPage() {
  const { user, loading } = useAuth();
  const { data: setup } = useSWR<SetupStatus>("/api/setup/status");
  const { data: brand } = useSWR<Branding>("/api/branding");
  const router = useRouter();
  useEffect(() => {
    if (setup && !setup.setup_complete) router.replace("/setup");
    else if (!loading && user) router.replace("/dashboard");
  }, [user, loading, setup, router]);
  const org = brand?.organisation_name ?? "Lifetime Stock Feeds";

  return (
    <div className="lsf">
      <Theme theme="white">
        <header className="lsf-nav">
          <div className="lsf-wrap lsf-nav__inner">
            <Link href="/" className="lsf-nav__brand">
              {brand?.logo_url ? <img src={brand.logo_url} alt={org} /> : <strong>{org}</strong>}
              <span>Branch Revenue Management</span>
            </Link>
            <nav aria-label="Sections">
              <a href="#how">How it works</a><a href="#features">Features</a><a href="#roles">Who uses it</a><a href="#security">Security</a>
            </nav>
            <Button as={Link} href="/login" renderIcon={ArrowRight} size="md">Sign in</Button>
          </div>
        </header>
      </Theme>

      <Theme theme="g100">
        <section className="lsf-hero">
          <div className="lsf-wrap lsf-hero__inner">
            <div className="lsf-hero__copy">
              <div className="lsf-eyebrow">{org} · Ruwa Industrial Area</div>
              <h1>Every branch sale, every bag of feed, one live picture.</h1>
              <p>From the till at Glendale to the board pack at Head Office: sales, quotations, stock, multi-currency revenue, review and analytics in a single system that updates as it happens.</p>
              <div className="lsf-hero__cta">
                <Button as={Link} href="/login" renderIcon={ArrowRight}>Sign in to your workspace</Button>
                <Button kind="tertiary" as="a" href="#how" renderIcon={ArrowDown}>See how it works</Button>
              </div>
              <ul className="lsf-hero__points">
                <li><Checkmark size={16} /> Real-time consolidation across branches</li>
                <li><Checkmark size={16} /> USD, ZWG and ZAR at the day's bank rate</li>
                <li><Checkmark size={16} /> Replenishment driven by demand, not guesswork</li>
              </ul>
            </div>
            <figure className="lsf-hero__shot">
              <img src="/landing/dashboard.jpg" alt="The Head Office revenue control dashboard" />
              <figcaption>Head Office dashboard: live totals, branches reporting, feed flow, rates in force.</figcaption>
            </figure>
          </div>
        </section>
      </Theme>

      <Theme theme="white">
        <section className="lsf-stats">
          <div className="lsf-wrap lsf-stats__inner">
            {STATS.map((s) => (<div key={s.label}><strong>{s.value}</strong><span>{s.label}</span></div>))}
          </div>
        </section>

        <section id="how" className="lsf-section">
          <div className="lsf-wrap">
            <div className="lsf-section__head">
              <div className="lsf-eyebrow">How it works</div>
              <h2>Three steps, one record of each sale.</h2>
              <p>Nothing is retyped and nothing waits for the end of the day. The record a cashier creates at the till is the same record the reviewer approves, the planner dispatches against and the board reads.</p>
            </div>
            <ol className="lsf-steps">
              {STEPS.map((s) => { const Icon = s.icon; return (<li key={s.n}><div className="lsf-steps__n">{s.n}</div><Icon size={28} /><h3>{s.title}</h3><p>{s.body}</p></li>); })}
            </ol>
          </div>
        </section>
      </Theme>

      <Theme theme="g10">
        <section id="features" className="lsf-section lsf-section--grey">
          <div className="lsf-wrap">
            <div className="lsf-section__head">
              <div className="lsf-eyebrow">What you get</div>
              <h2>Built for a feed business with branches, not adapted to one.</h2>
            </div>
            <div className="lsf-features">
              {FEATURES.map((f) => { const Icon = f.icon; return (<article key={f.title}><Icon size={24} /><h3>{f.title}</h3><p>{f.body}</p></article>); })}
            </div>
          </div>
        </section>
      </Theme>

      <Theme theme="white">
        <section className="lsf-section">
          <div className="lsf-wrap lsf-show">
            <div className="lsf-show__row">
              <figure><img src="/landing/pos.jpg" alt="The branch point of sale" /></figure>
              <div>
                <div className="lsf-eyebrow">At the branch</div>
                <h3>A till that knows the shelf.</h3>
                <p>Products with pictures and live stock counts, prices converted at today's rate, customers found by phone or registered in seconds. Out-of-stock items open a request record instead of a sale, so demand you could not meet is counted, not forgotten.</p>
                <ul><li><Receipt size={16} /> Printable 80 mm receipts, customer and merchant copies</li><li><RequestQuote size={16} /> Quotation PDF in one tap, converted later at quoted prices</li><li><Time size={16} /> Close the day in one click; the deadline monitor covers the rest</li></ul>
              </div>
            </div>
            <div className="lsf-show__row lsf-show__row--flip">
              <figure><img src="/landing/replenishment.jpg" alt="The replenishment plan" /></figure>
              <div>
                <div className="lsf-eyebrow">At Head Office</div>
                <h3>Send what each branch needs, before it runs out.</h3>
                <p>Every branch and product is scored on days of cover against its own demand, including requests it could not supply. Out of stock, shortage, optimal and oversupplied lines are colour-coded; tick the urgent ones and dispatch in one action. The warehouse table turns the plan into this week's production run.</p>
                <ul><li><Delivery size={16} /> Delivery notes, receipts and short deliveries</li><li><Box size={16} /> Produced versus bought-in intake, by product type</li><li><ChartLineData size={16} /> Lost revenue from empty shelves, quantified per branch</li></ul>
              </div>
            </div>
            <div className="lsf-show__row">
              <figure><img src="/landing/quotations.jpg" alt="Quotation analysis" /></figure>
              <div>
                <div className="lsf-eyebrow">Commercial insight</div>
                <h3>Know what customers want, not only what they bought.</h3>
                <p>Quotations are kept whether or not they convert. See the products most requested and least bought, the value lost for lack of stock, the reasons customers gave for declining, and how companies, individuals and walk-ins differ. Revi reads it all and tells you what to stock or re-price.</p>
                <ul><li><UserMultiple size={16} /> Customer register with purchase history and quiet regulars</li><li><Currency size={16} /> Native and converted totals side by side</li><li><Document size={16} /> Board pack, supply, customer and audit reports as PDFs</li></ul>
              </div>
            </div>
          </div>
        </section>

        <section id="roles" className="lsf-section lsf-section--tight">
          <div className="lsf-wrap">
            <div className="lsf-section__head">
              <div className="lsf-eyebrow">Who uses it</div>
              <h2>One system, four workspaces.</h2>
              <p>Each role signs in to the screens and the data that belong to it. The menu, the pages and the API all enforce the same policy.</p>
            </div>
            <div className="lsf-roles">
              {ROLES.map((r) => { const Icon = r.icon; return (<div key={r.name} className={`lsf-roles__card is-${r.tag}`}><Icon size={24} /><h3>{r.name}</h3><p>{r.blurb}</p></div>); })}
            </div>
          </div>
        </section>
      </Theme>

      <Theme theme="g100">
        <section id="security" className="lsf-security">
          <div className="lsf-wrap lsf-security__inner">
            <div>
              <div className="lsf-eyebrow">Security and assurance</div>
              <h2>Controls a finance team can show an auditor.</h2>
              <p>Six layers of access control, from the menu to the database query. Five failed sign-ins lock an account. Every action is attributed in the audit trail, and eleven rules surface violations in a report administrators can generate on demand.</p>
            </div>
            <ul>
              <li><Security size={20} /><span><strong>Role policy enforced three times</strong>in the browser, at the edge and in the API, with refusals recorded</span></li>
              <li><Locked size={20} /><span><strong>Account lockout and forced sign-out</strong>with temporary passwords that must be changed</span></li>
              <li><Document size={20} /><span><strong>Versioned returns, segregation of duties</strong>no reviewer approves their own capture; approvals are locked</span></li>
              <li><Checkmark size={20} /><span><strong>HTTPS, daily backups, owned data</strong>hosted on the company's own server at lifetimestockfeed.com</span></li>
            </ul>
          </div>
        </section>
      </Theme>

      <Theme theme="white">
        <section className="lsf-cta">
          <div className="lsf-wrap lsf-cta__inner">
            <div><h2>Ready to open your workspace?</h2><p>Use the account issued by your administrator. First sign-in asks you to choose a new password.</p></div>
            <Button as={Link} href="/login" renderIcon={ArrowRight} size="lg">Sign in</Button>
          </div>
        </section>
        <footer className="lsf-footer">
          <div className="lsf-wrap lsf-footer__inner">
            <div>
              <strong>{org}</strong>
              <span>Stand 118 Ruwa Industrial Area, Ruwa, Zimbabwe · Branches at Hatcliffe, Makoni, Domboshava, Bindura, Glendale and Dema</span>
            </div>
            <div>
              <span>Branch Revenue Management System · version 2.1</span>
              <span>Reporting calendar Africa/Harare · reporting currency {brand?.reporting_currency ?? "USD"}</span>
            </div>
          </div>
        </footer>
      </Theme>
    </div>
  );
}
