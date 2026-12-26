import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
})
