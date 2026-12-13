import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules\/(react|react-dom|scheduler)\//,
            },
          ],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    proxy: {
      '/v1/': {
        target: 'http://127.0.0.1:8080',
        ws: true,
        configure(proxy) {
          // Only translate our exact loopback origin. Never bless cross-site requests.
          function translate(
            request: import('node:http').ClientRequest,
            incoming: import('node:http').IncomingMessage,
          ) {
            if (
              incoming.headers.host === '127.0.0.1:3000' &&
              incoming.headers.origin === 'http://127.0.0.1:3000'
            ) {
              request.setHeader(
                'Origin',
                process.env.SPACEVOICE_API_ORIGIN || 'http://127.0.0.1:8080',
              )
            }
          }
          proxy.on('proxyReq', translate)
          proxy.on('proxyReqWs', translate)
        },
      },
    },
  },
})
