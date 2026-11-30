// Tovi in GitHub Codespaces: it answers its own codespace's private forwarded address and nothing else, and
// sends people to https addresses there. Off Codespaces nothing changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inCodespace, cloudPort, publicUrl } from '../src/cloud.mjs';
import { checkRequest } from '../src/guard.mjs';

const CS = { CODESPACES: 'true', CODESPACE_NAME: 'fuzzy-space-5g4x9', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev' };
function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(CS)) { old[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const k of Object.keys(CS)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
}
const req = (headers, method = 'GET') => ({ method, headers });
const json = { 'content-type': 'application/json' };

test('off Codespaces: localhost only, as before', () => withEnv({}, () => {
  assert.equal(inCodespace(), false);
  assert.equal(publicUrl(5173, '/__kerf/'), 'http://localhost:5173/__kerf/');
  assert.equal(cloudPort('fuzzy-space-5g4x9-4100.app.github.dev'), null);
  assert.match(checkRequest(req({ host: 'fuzzy-space-5g4x9-4100.app.github.dev' })), /localhost/);
  assert.equal(checkRequest(req({ host: 'localhost:4100' })), null);
}));

test('in a codespace: its own forwarded address works, over https', () => withEnv(CS, () => {
  assert.equal(inCodespace(), true);
  assert.equal(publicUrl(5173, '/__kerf/'), 'https://fuzzy-space-5g4x9-5173.app.github.dev/__kerf/');
  assert.equal(cloudPort('fuzzy-space-5g4x9-5173.app.github.dev'), 5173);
  const host = 'fuzzy-space-5g4x9-4100.app.github.dev';
  assert.equal(checkRequest(req({ host })), null);
  assert.equal(checkRequest(req({ host, origin: `https://${host}`, ...json }, 'POST')), null);
  // GitHub's forwarder may hand the request on as localhost; the page's own forwarded address still counts.
  assert.equal(checkRequest(req({ host: 'localhost:4100', origin: `https://${host}`, ...json }, 'POST')), null);
}));

test('in a codespace: other codespaces, other ports and other websites are still refused', () => withEnv(CS, () => {
  assert.equal(cloudPort('someone-else-4100.app.github.dev'), null);
  assert.match(checkRequest(req({ host: 'someone-else-4100.app.github.dev' })), /localhost/);
  assert.match(checkRequest(req({ host: 'evil.example' })), /localhost/);
  const host = 'fuzzy-space-5g4x9-4100.app.github.dev';
  assert.match(checkRequest(req({ host, origin: 'https://evil.example', ...json }, 'POST')), /other websites/);
  assert.match(checkRequest(req({ host, origin: 'https://someone-else-4100.app.github.dev', ...json }, 'POST')), /other websites/);
  // The app on another port can't drive the start page.
  assert.match(checkRequest(req({ host, origin: 'https://fuzzy-space-5g4x9-5173.app.github.dev', ...json }, 'POST')), /other websites/);
  assert.match(checkRequest(req({ host: 'localhost:4100', origin: 'https://fuzzy-space-5g4x9-5173.app.github.dev', ...json }, 'POST')), /other websites/);
}));
