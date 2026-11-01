import { useAuthStore } from "../store/useAppStore.js";

let csrfToken = null;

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
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || "The request could not be completed.");
    error.status = response.status;
    error.code = payload?.error?.code || "REQUEST_FAILED";
    throw error;
  }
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

export function clearCsrfToken() {
  csrfToken = null;
}
