// Preview mode is for designing without a running bot; it must be asked for, or a
// developer would see empty read-only pages while a perfectly good local API runs.
export const demoMode = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === "true";
