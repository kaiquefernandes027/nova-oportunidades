import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { env } from 'node:process';

const port = Number(env.NOVA_WEB_PORT ?? 4184);
const proxy = { '/api': { target: `http://127.0.0.1:${env.NOVA_API_PORT ?? 4310}` } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port, proxy },
  preview: { port, proxy },
});
