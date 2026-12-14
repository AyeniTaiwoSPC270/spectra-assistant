/**
 * The old Spectra-server-bound script runs only when it is asked for on the command line. A leftover
 * SPECTRA_CODE_SERVER setting from earlier use used to hijack every run silently (and ignore --ui), so the
 * environment no longer decides; it is still read by that script once --legacy or --server picks it.
 */
export const wantsLegacy = (argv) => argv.includes("--server") || argv.includes("--legacy");
