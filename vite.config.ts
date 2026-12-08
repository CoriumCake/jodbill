import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// The Cloudflare plugin runs worker/index.ts (the /api/ocr endpoint) inside
// workerd during `npm run dev`, so the API works locally exactly as deployed.
export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
})
