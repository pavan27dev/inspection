import axios, { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import { ERROR_CODES, type ApiErrorBody, type AuthTokenResponse } from '@hi/contracts';

const baseURL: string = import.meta.env.VITE_API_BASE_URL || '/api/v1';

/**
 * The access token lives only in this module's memory. It is never written to
 * localStorage or sessionStorage, so a script injected into the page cannot read it later.
 * The refresh token is an HttpOnly cookie the page cannot read at all.
 */
let accessToken: string | null = null;
let onSessionEnded: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called once by the auth provider. Runs when the server says the session is over. */
/** False right after the app was opened without a connection: the session has not been renewed yet. */
export function hasAccessToken(): boolean {
  return accessToken !== null;
}

export function setSessionEndedHandler(handler: (() => void) | null): void {
  onSessionEnded = handler;
}

/** An error from the API in the shape the server promises, plus the HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: NonNullable<ApiErrorBody['details']>;
  readonly requestId: string | undefined;

  constructor(status: number, body: Partial<ApiErrorBody>, fallbackMessage: string) {
    super(body.message || fallbackMessage);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code || 'UNKNOWN';
    this.details = body.details ?? [];
    this.requestId = body.requestId;
  }
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof AxiosError) {
    if (error.response) {
      const body = (error.response.data ?? {}) as Partial<ApiErrorBody>;
      return new ApiError(error.response.status, body, 'The request could not be completed.');
    }
    if (error.code === AxiosError.ECONNABORTED) {
      return new ApiError(0, { code: 'TIMEOUT' }, 'The server took too long to respond. Try again.');
    }
    return new ApiError(0, { code: 'NETWORK' }, 'Cannot reach the server. Check your connection and try again.');
  }
  return new ApiError(0, { code: 'UNKNOWN' }, 'Something went wrong. Try again.');
}

const authHttp = axios.create({ baseURL, withCredentials: true, timeout: 20_000 });
export const http = axios.create({ baseURL, withCredentials: true, timeout: 20_000 });

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let refreshInFlight: Promise<AuthTokenResponse> | null = null;

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one request.
 * If another tab rotated the cookie a moment earlier, the server answers 409 and we try once more.
 */
export function refreshSession(): Promise<AuthTokenResponse> {
  refreshInFlight ??= (async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const { data } = await authHttp.post<AuthTokenResponse>('/auth/refresh');
          setAccessToken(data.accessToken);
          return data;
        } catch (error) {
          const apiError = toApiError(error);
          if (apiError.code === ERROR_CODES.REFRESH_SUPERSEDED && attempt < 2) {
            await wait(300);
            continue;
          }
          throw apiError;
        }
      }
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function loginRequest(identifier: string, password: string): Promise<AuthTokenResponse> {
  try {
    const { data } = await authHttp.post<AuthTokenResponse>('/auth/login', { identifier, password });
    setAccessToken(data.accessToken);
    return data;
  } catch (error) {
    throw toApiError(error);
  }
}

export async function changePasswordRequest(currentPassword: string, newPassword: string): Promise<void> {
  await http.post('/auth/change-password', { currentPassword, newPassword });
}

export async function logoutRequest(): Promise<void> {
  try {
    await authHttp.post('/auth/logout');
  } finally {
    setAccessToken(null);
  }
}

http.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  return config;
});

type RetriableConfig = AxiosRequestConfig & { _retried?: boolean };

http.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    const original = error instanceof AxiosError ? (error.config as RetriableConfig | undefined) : undefined;

    // An expired access token: refresh once, then repeat the original request.
    if (error instanceof AxiosError && error.response?.status === 401 && original && !original._retried) {
      original._retried = true;
      try {
        await refreshSession();
      } catch {
        setAccessToken(null);
        onSessionEnded?.();
        throw toApiError(error);
      }
      return http.request(original);
    }

    throw toApiError(error);
  },
);
