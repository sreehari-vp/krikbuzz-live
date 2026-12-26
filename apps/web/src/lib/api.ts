import type { ApiErrorResponse, HealthResponse } from "@krikbuzz/shared";

const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  bearerToken?: string;
}

export async function requestJson<T>(
  path: string,
  { timeoutMs = 5000, bearerToken, ...options }: ApiRequestOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(options.headers);
    headers.set("Accept", "application/json");
    if (bearerToken) headers.set("Authorization", `Bearer ${bearerToken}`);
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal;
    const response = await fetch(`${baseUrl}${path}`, {
      ...options,
      signal,
      headers,
    });
    if (!response.ok) {
      const body = (await response
        .json()
        .catch(() => null)) as ApiErrorResponse | null;
      throw new ApiError(
        body?.error.message ?? "The request failed.",
        response.status,
        body?.error.code ?? "HTTP_ERROR",
      );
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError")
      throw options.signal?.aborted
        ? new ApiError("The request was cancelled.", 0, "ABORTED")
        : new ApiError("The request timed out.", 0, "TIMEOUT");
    throw new ApiError("Could not connect to the API.", 0, "NETWORK_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

export const getHealth = () => requestJson<HealthResponse>("/api/health");
