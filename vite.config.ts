import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const LM_STUDIO_URL = 'http://localhost:1234'

export default defineConfig({
  plugins: [react()],
  // Handle SPA routing - redirect all routes to index.html
  appType: 'spa',
  // Proxy LM Studio API requests to avoid CORS issues in dev
  server: {
    proxy: {
      '/v1': {
        target: LM_STUDIO_URL,
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
