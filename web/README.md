# Spectra web shell

This is the Vite/React front end for the Mellow Spectra workspace. It includes responsive desktop/mobile navigation, a protected sign-in flow, and connected Companion, Life, Brain, Mood, Approvals, Docs, and Bot screens. The Brain and Approvals views refresh from authenticated server-sent events. `shadcn/ui`-style primitives are kept local so the UI does not depend on a component CDN.

## Local preview

```sh
cd web
npm install
npm run dev
```

The dev server binds to `0.0.0.0:5173` and proxies relative `/api` requests to `http://127.0.0.1:3000` server-side. Browser code uses only relative API paths. In development, the shell defaults to preview mode (`VITE_DEMO_MODE` can be set to `false` to test the real login flow); production builds always use API authentication.

## Build

```sh
npm run build
npm run preview
```

The API must be configured separately in `config.env` as described in `docs/OPERATIONS.md`. Documents can be previewed and downloaded as Markdown; DOCX/PDF downloads work only for versions that already have a stored export, because no PDF renderer has been selected. The `/specstar` path is intentionally reserved and renders no screen.
