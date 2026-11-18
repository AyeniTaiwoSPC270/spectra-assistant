import { useAuthStore } from "../store/useAppStore.js";

export const UNAUTHORIZED_EVENT = "spectra:unauthorized";

let csrfToken = null;

function notifyUnauthorized() {
  csrfToken = null;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

function requestError(payload, status) {
  const error = new Error(payload?.error?.message || "The request could not be completed.");
  error.status = status;
  error.code = payload?.error?.code || "REQUEST_FAILED";
  return error;
}

async function request(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const token = csrfToken || useAuthStore.getState().csrfToken;
    if (token) headers.set("X-Spectra-CSRF", token);
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "include",
  });
  if (response.status === 401 && path !== "/api/login") notifyUnauthorized();
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw requestError(payload, response.status);
  return payload;
}

export async function getSession() {
  const result = await request("/api/me");
  csrfToken = result.csrfToken;
  return result;
}

export async function login(passphrase) {
  const result = await request("/api/login", {
    method: "POST",
    body: JSON.stringify({ passphrase }),
  });
  csrfToken = result.csrfToken;
  return result;
}

export async function logout() {
  const result = await request("/api/logout", { method: "POST" });
  csrfToken = null;
  return result;
}

export async function apiRequest(path, options) {
  return request(path, options);
}

/** Downloads an authenticated file without losing the shared 401 handling. */
export async function requestBlob(path) {
  const response = await fetch(path, { credentials: "include" });
  if (response.status === 401) notifyUnauthorized();
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw requestError(payload, response.status);
  }
  return response.blob();
}

export function clearCsrfToken() {
  csrfToken = null;
}
