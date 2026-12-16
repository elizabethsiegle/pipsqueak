import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const pages = ['index.html', 'privacy/index.html', 'terms/index.html'].map((path) =>
  fileURLToPath(new URL(path, import.meta.url)),
);

export default defineConfig({
  base: './',
  build: { rolldownOptions: { input: pages } },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  plugins: [{
    name: 'pipsqueak-footer',
    transformIndexHtml(html, context) {
      const footer = readFileSync(new URL('./site-footer.html', import.meta.url), 'utf8');
      const siteRoot = context.filename === pages[0] ? './' : '../';
      return html.replace('<!-- site-footer -->', footer.replaceAll('{{siteRoot}}', siteRoot));
    },
  }],
});
