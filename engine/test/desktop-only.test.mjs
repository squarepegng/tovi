// Tovi opens on computers and tablets; a phone gets a short "open it on a bigger screen" note instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../editor/desktop-only.js', import.meta.url), 'utf8');
function blocked({ ua, w, h, touch }) {
  const doc = { documentElement: { innerHTML: '' }, getElementById: () => ({}) };
  const win = { navigator: { userAgent: ua, maxTouchPoints: touch ? 5 : 0 }, screen: { width: w, height: h }, innerWidth: w, innerHeight: h,
    matchMedia: (q) => ({ matches: touch && /hover: none/.test(q) }), stop() {}, document: doc, location: { href: 'http://x' } };
  win.window = win;
  vm.runInNewContext(SRC, win);
  return !!win.TOVI_DESKTOP_ONLY;
}
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36';

test('phones get the note', () => {
  assert.equal(blocked({ ua: IPHONE, w: 390, h: 844, touch: true }), true);
  assert.equal(blocked({ ua: IPHONE, w: 440, h: 956, touch: true }), true); // Pro Max
  assert.equal(blocked({ ua: ANDROID_PHONE, w: 412, h: 915, touch: true }), true);
});

test('tablets and computers open Tovi', () => {
  assert.equal(blocked({ ua: IPAD, w: 744, h: 1133, touch: true }), false); // iPad mini
  assert.equal(blocked({ ua: IPAD, w: 1024, h: 1366, touch: true }), false); // iPad Pro
  assert.equal(blocked({ ua: ANDROID_TABLET, w: 800, h: 1280, touch: true }), false);
  assert.equal(blocked({ ua: MAC, w: 1440, h: 900, touch: false }), false);
  assert.equal(blocked({ ua: MAC, w: 500, h: 800, touch: false }), false); // a narrow desktop window is still a computer
});

test('the start page and the editor both load the check first', () => {
  assert.match(fs.readFileSync(new URL('../editor/index.html', import.meta.url), 'utf8'), /<meta charset="utf-8">\n<script src="\/__kerf\/desktop-only.js"><\/script>/);
  assert.match(fs.readFileSync(new URL('../bin/kerf-home.mjs', import.meta.url), 'utf8'), /<meta charset="utf-8"><script>\$\{DESKTOP_ONLY\}<\/script>/);
});
