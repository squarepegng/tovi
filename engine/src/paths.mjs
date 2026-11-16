// Where Tovi may write: only the app's own files, never through links that lead elsewhere, never setup files.
import fs from 'node:fs';
import path from 'node:path';

// Is this file really inside the app? Links (symlinks) are followed first, so a link inside the project that
// points somewhere else on the Mac (a dotfile, another repo) never counts as the app's own file.
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export function insideApp(file, webRoot) {
  const root = real(webRoot), f = real(file);
  return f.startsWith(root + path.sep) && !/[\\/](node_modules|\.next|\.git|\.kerf|dist|build|out)[\\/]/.test(f.slice(root.length));
}
// Files that run as programs on this Mac (build and tool configs) or hold secrets and dependencies. Tovi's
// targeted edits (fonts, colour tokens) handle tailwind.config itself; free-form code edits never touch these.
export const PROTECTED = /(^|[\\/])([^\\/]*\.config\.[cm]?[jt]s|\.env[^\\/]*|package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^\\/]*\.json|middleware\.[jt]s)$/;

