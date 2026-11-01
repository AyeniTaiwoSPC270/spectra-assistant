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
  error: "",
  setSession: (csrfToken) => set({ state: "authenticated", csrfToken, demo: false, error: "" }),
  setDemo: () => set({ state: "authenticated", csrfToken: null, demo: true, error: "" }),
  setUnauthenticated: () => set({ state: "unauthenticated", csrfToken: null, demo: false, error: "" }),
  setAuthError: (error) => set({ state: "unavailable", csrfToken: null, demo: false, error }),
  clearSession: () => set({ state: "unauthenticated", csrfToken: null, demo: false, error: "" }),
}));
