import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { posServer } from './server/plugin'

// https://vite.dev/config/
export default defineConfig({
  // posServer adds the /api routes: shared salon data and receipt printing.
  plugins: [react(), posServer()],
  // `npm run preview` / start.sh serve the built app to the salon's network.
  // allowedHosts: true lets devices reach it by hostname, not only by IP.
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
    allowedHosts: true,
  },
})
