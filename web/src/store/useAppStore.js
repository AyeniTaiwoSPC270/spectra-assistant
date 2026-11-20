import { create } from "zustand";

export const useAppStore = create((set) => ({
  sidebarOpen: false,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
}));

export const useAuthStore = create((set) => ({
  state: "checking",
  setChecking: () => set({ state: "checking", error: "" }),
  csrfToken: null,
  demo: false,
  authDisabled: false,
  error: "",
  setSession: (csrfToken, authDisabled = false) =>
    set({ state: "authenticated", csrfToken, demo: false, authDisabled, error: "" }),
  setDemo: () => set({ state: "authenticated", csrfToken: null, demo: true, authDisabled: false, error: "" }),
  setUnauthenticated: () =>
    set({ state: "unauthenticated", csrfToken: null, demo: false, authDisabled: false, error: "" }),
  setAuthError: (error) =>
    set({ state: "unavailable", csrfToken: null, demo: false, authDisabled: false, error }),
  clearSession: () =>
    set({ state: "unauthenticated", csrfToken: null, demo: false, authDisabled: false, error: "" }),
}));
