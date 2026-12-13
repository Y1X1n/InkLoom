import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 13721,
    strictPort: true,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.work/**',
        '**/.master.key',
        '**/*.inkloom.json',
        '**/*.db*',
        '**/data/**',
        '**/*.sqlite*',
      ],
    },
  },
  preview: { host: '127.0.0.1', port: 13721, strictPort: true },
  build: {
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules/')) return
          if (
            id.includes('@tiptap/') ||
            id.includes('/prosemirror-') ||
            id.includes('/rope-sequence/')
          )
            return 'prose'
          if (id.includes('@xyflow/') || id.includes('@dagrejs/') || id.includes('/d3-'))
            return 'canvas'
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/'))
            return 'react'
        },
      },
    },
  },
})
