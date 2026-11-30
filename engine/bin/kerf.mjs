#!/usr/bin/env node
// Run a React + Tailwind app with Tovi attached: Vite apps here, Next.js apps via kerf-next.mjs.
// The app's repo and config are not modified.
//   node bin/kerf.mjs /path/to/app/web
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import kerf from '../src/plugin.mjs';
import { cloudDomain } from '../src/cloud.mjs';

const webRoot = path.resolve(process.argv[2] || '.');
// Next.js apps get their own runner.
const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
if ({ ...pkg.dependencies, ...pkg.devDependencies }.next) {
  await import('./kerf-next.mjs');
} else {
// Tools like Tailwind and PostCSS look for their config in the working directory.
process.chdir(webRoot);
const req = createRequire(path.join(webRoot, 'package.json'));
const viteDir = path.dirname(req.resolve('vite/package.json'));
const vite = await import(pathToFileURL(path.join(viteDir, 'dist/node/index.js')).href);
const configFile = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs'].map((f) => path.join(webRoot, f)).find((f) => fs.existsSync(f));

// Load the app's config ourselves so Tovi's tagger runs before any other plugin
// (React's plugin rewrites the file, which would shift every line and column).
const loaded = configFile ? await vite.loadConfigFromFile({ command: 'serve', mode: 'development' }, configFile, webRoot) : null;
const userConfig = loaded ? loaded.config : {};
const server = await vite.createServer({
  ...userConfig,
  configFile: false,
  root: webRoot,
  // Only this Mac can reach the app while Tovi is attached (the editor API can change files), even if the app's
  // own config shares it on the network. PORT=5180 node bin/kerf.mjs … picks the port.
  // In GitHub Codespaces the browser reaches it through the codespace's private forwarded address over https.
  server: { ...(userConfig.server || {}), host: 'localhost', ...(process.env.PORT ? { port: +process.env.PORT } : {}),
    ...(cloudDomain() ? { allowedHosts: [`.${cloudDomain()}`], hmr: { ...(typeof userConfig.server?.hmr === 'object' ? userConfig.server.hmr : {}), protocol: 'wss', clientPort: 443 } } : {}) },
  plugins: [kerf(), ...(userConfig.plugins || [])],
});
await server.listen();
server.printUrls();
console.log(`  Tovi editor: ${server.resolvedUrls?.local?.[0] || "http://localhost:5173/"}__kerf/`);
}
