"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";

/** What the assistant knows about the page the user is looking at. Pages register this. */
export interface PageContext {
  route: string;
  title: string;
  description?: string;
  /** Small JSON summary of the data on screen (keep under ~4 KB). */
  summary?: Record<string, unknown>;
  /** Suggested questions shown as chips in the assistant. */
  suggestions?: string[];
}

export type Mood = "idle" | "thinking" | "happy" | "concerned" | "talking";

/*
 * Page context lives in a tiny external store rather than React state so that a page registering
 * itself does not re-render the whole application (which previously tripped React's nested-update
 * limit while Carbon tooltips were being torn down). Only subscribers (the mascot and the panel) update.
 */
const store: { page: PageContext | null; listeners: Set<() => void> } = { page: null, listeners: new Set() };

function setStorePage(p: PageContext | null) {
  store.page = p;
  store.listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  store.listeners.add(l);
  return () => store.listeners.delete(l);
}
const getSnapshot = () => store.page;
const getServerSnapshot = () => null;

/** Read the current page context (subscribes to changes). */
export function usePage(): PageContext | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Register the current page's context. Re-sent only when its JSON changes. */
export function usePageContext(ctx: PageContext | null) {
  const json = JSON.stringify(ctx);
  useEffect(() => {
    setStorePage(json && json !== "null" ? (JSON.parse(json) as PageContext) : null);
    return () => setStorePage(null);
  }, [json]);
}

interface Ctx {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** Ask the assistant something programmatically (opens the panel). */
  ask: (question: string) => void;
  pendingQuestion: string | null;
  consumePending: () => string | null;
  mood: Mood;
  setMood: (m: Mood) => void;
}

const AssistantCtx = createContext<Ctx | null>(null);

export function PageContextProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pendingQuestion, setPending] = useState<string | null>(null);
  const [mood, setMood] = useState<Mood>("idle");
  const ask = useCallback((q: string) => {
    setPending(q);
    setOpen(true);
  }, []);
  const consumePending = useCallback(() => {
    const q = pendingQuestion;
    setPending(null);
    return q;
  }, [pendingQuestion]);
  const value = useMemo(() => ({ open, setOpen, ask, pendingQuestion, consumePending, mood, setMood }), [open, ask, pendingQuestion, consumePending, mood]);
  return <AssistantCtx.Provider value={value}>{children}</AssistantCtx.Provider>;
}

export function useAssistant(): Ctx {
  const ctx = useContext(AssistantCtx);
  if (!ctx) throw new Error("useAssistant must be used inside PageContextProvider");
  return ctx;
}
