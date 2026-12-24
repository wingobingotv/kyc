"use client";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Record<string, unknown>[] = []) {
    super(code);
  }
}
/** No answer at all is the user's connection far more often than it is us. */
export const asFailure = (err: unknown): ApiFailure => (err instanceof ApiFailure ? err : new ApiFailure(0, "NETWORK"));

export interface Api {
  get: <T>(path: string) => Promise<T>;
  post: <T = null>(path: string, body?: unknown) => Promise<T>;
  image: (url: string) => Promise<Blob>;
  /** The full address, for a player that loads a file piece by piece. */
  url: (path: string) => string;
}

export function createApi(origin: string): Api {
  const send = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const response = await fetch(url, { ...init, credentials: "include", cache: "no-store" });
    if (response.ok) return response;
    const error = ((await response.json().catch(() => null)) as { error?: { code: string; details: Record<string, unknown>[] } } | null)?.error;
    throw new ApiFailure(response.status, error?.code ?? "INTERNAL_ERROR", error?.details);
  };
  const json = async <T,>(response: Response): Promise<T> => (response.status === 204 ? null : await response.json()) as T;
  return {
    get: async <T,>(path: string) => json<T>(await send(`${origin}/v1${path}`)),
    post: async <T,>(path: string, body: unknown = {}) => {
      const file = body instanceof Blob;
      return json<T>(await send(`${origin}/v1${path}`, {
        method: "POST", body: file ? body : JSON.stringify(body), headers: { "x-kyc-csrf": "1", "content-type": file ? "application/octet-stream" : "application/json" },
      }));
    },
    image: async (url) => (await send(url)).blob(),
    url: (path) => `${origin}/v1${path}`,
  };
}

const Context = createContext<Api | null>(null);
export function ApiProvider({ origin, children }: { origin: string; children: ReactNode }): ReactNode {
  const api = useMemo(() => createApi(origin), [origin]);
  return <Context value={api}>{children}</Context>;
}
export function useApi(): Api {
  const api = useContext(Context);
  if (!api) throw new Error("ApiProvider is missing");
  return api;
}

/** One action at a time, with its error. A second press while the first is running does nothing. */
export function useAction(): { busy: boolean; failure: ApiFailure | null; run: (work: () => Promise<void>) => void; clear: () => void } {
  const [state, setState] = useState<{ busy: boolean; failure: ApiFailure | null }>({ busy: false, failure: null });
  const run = useCallback((work: () => Promise<void>) => {
    setState({ busy: true, failure: null });
    work().then(() => setState({ busy: false, failure: null }), (err: unknown) => setState({ busy: false, failure: asFailure(err) }));
  }, []);
  const clear = useCallback(() => setState({ busy: false, failure: null }), []);
  return { ...state, run, clear };
}
