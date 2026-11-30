"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getToken, setToken } from "./api";
import { ROLE_COOKIE } from "./routes";
import type { User } from "./types";
import { HQ_ROLES, REVIEW_ROLES } from "./types";

export interface Permissions {
  dashboard: boolean; submissions: boolean; analytics: boolean; reports: boolean; audit: boolean;
  review: boolean; reopen: boolean; capture_revenue: boolean;
  pos: boolean; customers: boolean; inventory: boolean; dispatch: boolean; production: boolean; receive_stock: boolean;
  rates: boolean; imports: boolean; admin: boolean; security: boolean; board_pack: boolean; pos_integration: boolean;
  head_office: boolean; read_only: boolean;
}

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<User>;
  logout: () => void;
  isHQ: boolean;
  canReview: boolean;
  isAdmin: boolean;
  canSubmit: boolean;
  perms: Permissions | null;
  can: (flag: keyof Permissions) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

function setRoleCookie(role: string | null) {
  if (typeof document === "undefined") return;
  if (role) document.cookie = `${ROLE_COOKIE}=${role}; path=/; max-age=${60 * 60 * 12}; SameSite=Lax`;
  else document.cookie = `${ROLE_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const loadPerms = useCallback(async () => {
    try {
      const p = await api<{ permissions: Permissions }>("/api/auth/permissions");
      setPerms(p.permissions);
    } catch {
      setPerms(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getToken()) {
        setRoleCookie(null);
        setLoading(false);
        return;
      }
      try {
        const me = await api<User>("/api/auth/me");
        if (!cancelled) {
          setUser(me);
          setRoleCookie(me.role);
          void loadPerms();
        }
      } catch {
        setToken(null);
        setRoleCookie(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const onUnauthorised = () => {
      setUser(null);
      setPerms(null);
      setRoleCookie(null);
      router.replace("/login");
    };
    window.addEventListener("brms:unauthorised", onUnauthorised);
    return () => {
      cancelled = true;
      window.removeEventListener("brms:unauthorised", onUnauthorised);
    };
  }, [router, loadPerms]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await api<{ access_token: string; user: User }>("/api/auth/login", { method: "POST", body: { username, password } });
    setToken(res.access_token);
    setRoleCookie(res.user.role);
    setUser(res.user);
    void loadPerms();
    return res.user;
  }, [loadPerms]);

  const logout = useCallback(() => {
    void api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setToken(null);
    setRoleCookie(null);
    setUser(null);
    setPerms(null);
    router.replace("/login");
  }, [router]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      login,
      logout,
      perms,
      can: (flag) => (perms ? !!perms[flag] : false),
      isHQ: !!user && HQ_ROLES.includes(user.role),
      canReview: !!user && REVIEW_ROLES.includes(user.role),
      isAdmin: user?.role === "admin",
      canSubmit: !!user && user.role !== "management",
    }),
    [user, loading, login, logout, perms],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
