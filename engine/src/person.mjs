// The designer's name, shown on the versions they save and the changes they make. Kept in ~/Kerf so it
// follows them across projects. Starts from the git name on this Mac; the designer can change it in Settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const PERSON_FILE = path.join(os.homedir(), 'Kerf', 'person.json');

export function readPerson(webRoot) {
  try { const n = JSON.parse(fs.readFileSync(PERSON_FILE, 'utf8')).name; if (n) return String(n); } catch {}
  const git = webRoot ? spawnSync('git', ['config', 'user.name'], { cwd: webRoot, encoding: 'utf8' }).stdout?.trim() : '';
  if (git) return git;
  try { return os.userInfo().username; } catch { return 'You'; }
}

const readFile = () => { try { return JSON.parse(fs.readFileSync(PERSON_FILE, 'utf8')) || {}; } catch { return {}; } };
const writeFile = (d) => { fs.mkdirSync(path.dirname(PERSON_FILE), { recursive: true }); fs.writeFileSync(PERSON_FILE, JSON.stringify(d, null, 2)); };

export function savePerson(name) {
  const clean = String(name || '').trim().slice(0, 60);
  writeFile({ ...readFile(), name: clean });
  return clean;
}

// The designer's own picture, chosen in Settings: a small square image (the page shrinks it before sending), kept
// as a data URL. When there's none, Tovi uses their GitHub picture.
const PIC = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export function readAvatar() { const a = readFile().avatar; return typeof a === 'string' && PIC.test(a) ? a : null; }
export function saveAvatar(dataUrl) {
  if (dataUrl != null && (typeof dataUrl !== 'string' || !PIC.test(dataUrl) || dataUrl.length > 400000)) throw Object.assign(new Error('That picture can’t be used. Try a PNG or JPEG.'), { status: 400 });
  const d = readFile();
  if (dataUrl) d.avatar = dataUrl; else delete d.avatar;
  writeFile(d);
  return readAvatar();
}
// The picture to show: the designer's own, else their GitHub one.
export const avatarFor = (ghLogin) => readAvatar() || (ghLogin ? `https://github.com/${ghLogin}.png?size=96` : null);
