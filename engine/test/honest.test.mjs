// Tovi's reply only claims what reached the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { honestMessage, PROPOSAL_SCHEMA } from '../src/ai.mjs';

test('the summary is written after the changes', () => {
  const keys = Object.keys(PROPOSAL_SCHEMA().properties);
  assert.ok(keys.indexOf('message') > keys.indexOf('edits'));
});

test('a change that was dropped is owned up to', () => {
  const kept = [{ loc: 'a', ops: [{ prop: 'bg' }] }];
  assert.equal(honestMessage('Darker cards.', kept, 1), 'Darker cards.');
  assert.match(honestMessage('Darker cards and a deep obsidian theme.', kept, 2), /One change I described couldn’t be made/);
  assert.match(honestMessage('Darker cards.', kept, 4), /3 of the changes/);
  assert.match(honestMessage('New theme.', [], 2), /nothing on your screen has changed/);
});

test('a picture Tovi will find is not turned into a to-do for the designer', () => {
  const ask = [{ loc: 'b', name: 'Wadi Rum card', structure: { type: 'imageAsk', kind: 'photo' } }];
  assert.equal(honestMessage('A desert night photo for the Wadi Rum card.', ask, 1), 'A desert night photo for the Wadi Rum card.');
});
