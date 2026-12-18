import type { AuthUser, LoginPayload, LoginResponse } from "../types/contracts";

export const AUTH_TOKEN_KEY = "sponsurf_auth_token";
export const AUTH_UNAUTHORIZED_EVENT = "sponsurf:unauthorized";

let interceptorInstalled = false;

export function getAuthToken(): string | null {
  try {
    const token = window.localStorage.getItem(AUTH_TOKEN_KEY);
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

export function openEventSocket(path: "/ws/live" | "/ws/events") {
  const token = getAuthToken();
  return new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + path,
    token ? ["sponsurf", "bearer." + token] : []);
}

export function setAuthToken(token: string): void {
  try {
    window.localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearAuthToken(): void {
  try {
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function isSameOriginApiRequest(url: string): boolean {
  if (url.startsWith("/api/") || url === "/api") return true;
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      parsed.origin === window.location.origin &&
      (parsed.pathname.startsWith("/api/") || parsed.pathname === "/api")
    );
  } catch {
    return false;
  }
}

export function withAuthHeaders(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

/**
 * Installs a single idempotent fetch wrapper so every `/api/*` request
 * automatically carries `Authorization: Bearer <jwt>` when a token is stored
 * in localStorage, and notifies the AuthContext on 401 responses.
 */
export function installAuthFetchInterceptor(): void {
  if (interceptorInstalled || typeof window === "undefined") return;
  interceptorInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = resolveRequestUrl(input);
    if (!isSameOriginApiRequest(url)) {
      return nativeFetch(input, init);
    }

    const token = getAuthToken();
    let res: Response;
    if (token) {
      if (input instanceof Request) {
        const headers = new Headers(input.headers);
        if (init?.headers) {
          new Headers(init.headers).forEach((v, k) => headers.set(k, v));
        }
        if (!headers.has("Authorization")) {
          headers.set("Authorization", `Bearer ${token}`);
        }
        res = await nativeFetch(new Request(input, { ...init, headers }));
      } else {
        const headers = withAuthHeaders(init?.headers);
        res = await nativeFetch(input, { ...init, headers });
      }
    } else {
      res = await nativeFetch(input, init);
    }

    if (
      res.status === 401 &&
      !url.includes("/api/auth/login") &&
      !url.includes("/api/auth/me")
    ) {
      clearAuthToken();
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
    }

    return res;
  };
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = withAuthHeaders(init?.headers);
  return window.fetch(input, { ...init, headers });
}

export type AuthMeResult =
  | { status: "authenticated"; user: AuthUser }
  | { status: "unauthenticated" }
  | { status: "disabled" };

function parseAuthUser(raw: unknown): AuthUser | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const candidate =
    obj.user && typeof obj.user === "object"
      ? (obj.user as Record<string, unknown>)
      : obj;

  if (
    typeof candidate.id === "string" &&
    typeof candidate.email === "string" &&
    typeof candidate.role === "string"
  ) {
    return {
      id: candidate.id,
      email: candidate.email,
      role: candidate.role as AuthUser["role"],
      tenant_id:
        typeof candidate.tenant_id === "string" ? candidate.tenant_id : null,
      brand_id:
        typeof candidate.brand_id === "string" ? candidate.brand_id : null,
    };
  }
  return null;
}

export async function fetchCurrentUser(): Promise<AuthMeResult> {
  try {
    const res = await apiFetch("/api/auth/me");
    if (res.status === 401) {
      clearAuthToken();
      return { status: "unauthenticated" };
    }
    if (res.status === 404) {
      return { status: "disabled" };
    }
    if (!res.ok) {
      return { status: "unauthenticated" };
    }
    const data: unknown = await res.json();
    const user = parseAuthUser(data);
    if (user) {
      return { status: "authenticated", user };
    }
    return { status: "unauthenticated" };
  } catch {
    return { status: "unauthenticated" };
  }
}

export async function loginWithPassword(
  payload: LoginPayload,
): Promise<LoginResponse> {
  const res = await window.fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<LoginResponse> & {
    detail?: string;
    error?: string;
  };
  if (!res.ok || !data.access_token || !data.user) {
    throw new Error(
      data.detail || data.error || "Invalid email or password.",
    );
  }
  setAuthToken(data.access_token);
  return {
    access_token: data.access_token,
    token_type: data.token_type,
    user: data.user,
  };
}

export async function downloadWithAuth(
  url: string,
  fallbackFilename: string,
): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) throw new Error("Report download failed (" + res.status + ")");
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
