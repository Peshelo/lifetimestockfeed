"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Button, IconButton, InlineNotification, Tag, TextArea } from "@carbon/react";
import { Close, DocumentPdf, Erase, Send, Renew } from "@carbon/icons-react";
import { api, download } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAssistant, usePage, type Mood } from "@/lib/pagecontext";
import { Markdown } from "@/components/Markdown";
import { Mascot } from "./Mascot";
import { ChatChart, ChatTable, type ChartSpec, type TableSpec } from "./ChatChart";

interface Payload {
  reply: string;
  charts?: ChartSpec[];
  tables?: TableSpec[];
  actions?: { label: string; href: string }[];
  files?: { label: string; href: string; filename?: string; pages?: number }[];
  suggestions?: string[];
  mood?: "neutral" | "happy" | "concerned" | "thinking";
  tools?: { tool: string; ok: boolean }[];
  seconds?: number;
  model?: string;
}

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  payload?: Payload | null;
  created_at?: string;
}

const DEFAULT_SUGGESTIONS = ["How are we doing today?", "Show revenue by branch for the last 30 days", "Generate this month's board pack as a PDF", "What if ZWG devalues 15%?"];

export function AssistantPanel() {
  const { user } = useAuth();
  const { open, setOpen, pendingQuestion, consumePending, setMood } = useAssistant();
  const page = usePage();
  const { data: status } = useSWR<{ ai_enabled: boolean; model: string | null }>(user ? "/api/ai/status" : null);
  const { data: history, mutate } = useSWR<Msg[]>(user && open ? "/api/ai/chat/history" : null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (history) setMessages(history.map((m) => ({ ...m, id: String(m.id) })));
  }, [history]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy, open]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setErr(null);
    setInput("");
    setMessages((m) => [...m, { id: `u${Date.now()}`, role: "user", content: q }]);
    setBusy(true);
    setMood("thinking");
    try {
      const res = await api<Payload>("/api/ai/chat", { method: "POST", body: { message: q, page } });
      setMessages((m) => [...m, { id: `a${Date.now()}`, role: "assistant", content: res.reply, payload: res }]);
      const mood: Mood = res.mood === "happy" ? "happy" : res.mood === "concerned" ? "concerned" : "talking";
      setMood(mood);
      window.setTimeout(() => setMood("idle"), 4000);
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The assistant could not answer");
      setMood("concerned");
      window.setTimeout(() => setMood("idle"), 3000);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && pendingQuestion && !busy) {
      const q = consumePending();
      if (q) void send(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pendingQuestion]);

  const clear = async () => {
    await api("/api/ai/chat/history", { method: "DELETE" });
    setMessages([]);
    mutate();
  };

  if (!open) return null;
  const last = [...messages].reverse().find((m) => m.role === "assistant");
  const suggestions = last?.payload?.suggestions?.length ? last.payload.suggestions : page?.suggestions?.length ? page.suggestions : DEFAULT_SUGGESTIONS;

  return (
    <aside className="revi-panel" aria-label="Revi assistant">
      <header className="revi-panel__head">
        <Mascot mood={busy ? "thinking" : "idle"} size={40} />
        <div style={{ flex: 1 }}>
          <strong>Revi</strong>
          <div className="revi-panel__sub">{status?.ai_enabled ? `Revenue analyst · ${status.model}` : "AI not configured on the server"}{page ? ` · looking at ${page.title}` : ""}</div>
        </div>
        <IconButton label="Clear conversation" kind="ghost" size="sm" onClick={clear}><Erase /></IconButton>
        <IconButton label="Close" kind="ghost" size="sm" onClick={() => setOpen(false)}><Close /></IconButton>
      </header>

      <div className="revi-panel__list" ref={listRef}>
        {messages.length === 0 && (
          <div className="revi-msg revi-msg--assistant">
            <div className="revi-msg__bubble">
              <Markdown>{`Hello ${user?.full_name?.split(" ")[0] ?? ""}. I can read the live data in this system: ask about performance, pull up charts and tables, project month end or test what-if scenarios. I know what page you are on, so "this branch" or "today" work.`}</Markdown>
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`revi-msg revi-msg--${m.role}`}>
            <div className="revi-msg__bubble">
              {m.role === "user" ? <span>{m.content}</span> : <Markdown>{m.payload?.reply ?? m.content}</Markdown>}
              {m.payload?.charts?.map((c, i) => <div key={c.id ?? i} className="revi-msg__chart"><ChatChart spec={c} /></div>)}
              {m.payload?.tables?.map((t, i) => <ChatTable key={i} spec={t} />)}
              {!!m.payload?.files?.length && (
                <div className="revi-msg__actions">
                  {m.payload.files.map((f, i) => <Button key={i} kind="primary" size="sm" renderIcon={DocumentPdf} onClick={() => download(f.href, f.filename ?? "report.pdf")}>{f.label}{f.pages ? ` (${f.pages} pp)` : ""}</Button>)}
                </div>
              )}
              {!!m.payload?.actions?.length && (
                <div className="revi-msg__actions">
                  {m.payload.actions.map((a, i) => <Button key={i} as={Link} href={a.href} kind="tertiary" size="sm" onClick={() => setOpen(false)}>{a.label}</Button>)}
                </div>
              )}
              {m.role === "assistant" && m.payload?.tools && (
                <div className="revi-msg__meta">{m.payload.tools.length ? `Used ${m.payload.tools.map((t) => t.tool.replace(/_/g, " ")).join(", ")}` : "Answered from context"}{m.payload.seconds ? ` · ${m.payload.seconds}s` : ""}</div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="revi-msg revi-msg--assistant">
            <div className="revi-msg__bubble revi-msg__bubble--typing"><span /><span /><span /> <em>reading the data…</em></div>
          </div>
        )}
        {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
      </div>

      <div className="revi-panel__chips">
        {suggestions.slice(0, 4).map((s) => (
          <button key={s} type="button" className="revi-chip" onClick={() => send(s)} disabled={busy}>{s}</button>
        ))}
      </div>
      <form className="revi-panel__input" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <TextArea id="revi-input" labelText="" hideLabel rows={2} value={input} placeholder={status?.ai_enabled ? "Ask Revi… e.g. compare Harare and Bulawayo this month" : "AI is not configured"} disabled={!status?.ai_enabled || busy} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
        <Button type="submit" hasIconOnly iconDescription="Send" renderIcon={busy ? Renew : Send} disabled={!status?.ai_enabled || busy || !input.trim()} size="md" />
      </form>
      <div className="revi-panel__foot">Answers are generated from live system data by {status?.model ?? "the AI model"}; verify before acting. {user?.role === "branch_user" && <Tag size="sm" type="gray">Scoped to your branch</Tag>}</div>
    </aside>
  );
}

/** Floating mascot button that opens the panel. Moods come from the assistant context. */
export function MascotButton() {
  const { open, setOpen, mood } = useAssistant();
  const page = usePage();
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setHint(false), 9000);
    return () => window.clearTimeout(t);
  }, []);
  if (open) return null;
  return (
    <div className="revi-fab brms-no-print">
      {hint && <div className="revi-fab__hint">Hi, I&apos;m Revi. Ask me about {page?.title?.toLowerCase() ?? "your revenue"}.</div>}
      <button type="button" className="revi-fab__btn" onClick={() => setOpen(true)} aria-label="Open Revi, the revenue assistant" onMouseEnter={() => setHint(true)} onMouseLeave={() => setHint(false)}>
        <Mascot mood={mood} size={64} />
      </button>
    </div>
  );
}
