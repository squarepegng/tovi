// The slop guide Tovi's chat and Diagnose read: complete, credited, and free of steps Tovi can't do.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SLOP_GUIDE } from '../src/slop.mjs';

test('the slop guide carries every part of the checklist and its credit', () => {
  for (const part of ['What good looks like', 'Direction', '1. Spacing', '2. Color', '3. Icons', '4. Copy', '5. Type', '6. Layout', '7. Details', '8. Visuals', '9. Motion', 'Do not', 'Checklist', 'Signs of slop', 'Template check', 'CRAFT STANDARDS', 'How to review', 'Landing pages', 'WCAG 1.4.11'])
    assert.ok(SLOP_GUIDE.includes(part), `missing: ${part}`);
  assert.match(SLOP_GUIDE, /Damir Sokolovsky/);
  assert.match(SLOP_GUIDE, /Impeccable by Paul Bakaus/);
  assert.match(fs.readFileSync(new URL('../src/slop.mjs', import.meta.url), 'utf8'), /CC BY 4\.0/);
  assert.doesNotMatch(SLOP_GUIDE, /story video|Playwright|references\//i);
});

test('chat and Diagnose both use the slop guide', () => {
  const ai = fs.readFileSync(new URL('../src/ai.mjs', import.meta.url), 'utf8');
  assert.equal((ai.match(/\$\{SLOP_GUIDE\}/g) || []).length, 2);
});
