declare global {
  interface Window {
    __SIGNALBRIDGE_CONFIG__?: {
      apiBaseUrl?: string;
    };
  }
}

export const API_BASE = window.__SIGNALBRIDGE_CONFIG__?.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {})
    }
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(json?.error?.message ?? response.statusText, json?.error?.code ?? "unknown", response.status);
  }
  return json as T;
}
