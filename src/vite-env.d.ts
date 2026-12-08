/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OMLX_BASE_URL?: string
  readonly VITE_OMLX_API_KEY?: string
  readonly VITE_OMLX_MODEL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
