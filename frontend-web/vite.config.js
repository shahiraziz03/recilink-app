import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The Google button needs this on http://localhost, or it says the site is not allowed
  server: { headers: { 'Referrer-Policy': 'no-referrer-when-downgrade' } },
  // npm run share: the built app and the API on one address, for a link that other
  // people can open (cloudflared tunnel --url http://127.0.0.1:4173)
  preview: {
    headers: { 'Referrer-Policy': 'no-referrer-when-downgrade' },
    allowedHosts: ['.trycloudflare.com'],
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
