import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const OMLX_URL = 'http://localhost:8000'

export default defineConfig({
  plugins: [react()],
  // Handle SPA routing - redirect all routes to index.html
  appType: 'spa',
  // Proxy oMLX API requests to avoid CORS issues in dev
  server: {
    proxy: {
      '/v1': {
        target: OMLX_URL,
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
