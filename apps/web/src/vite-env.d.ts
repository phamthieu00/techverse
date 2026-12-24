/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin for progress sync, e.g. `http://localhost:8088`; empty for same origin. Unset: progress stays in this browser. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
