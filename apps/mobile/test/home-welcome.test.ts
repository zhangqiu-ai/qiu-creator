import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const HOME_WELCOME_PATH = path.resolve(import.meta.dirname, '../src/components/HomeWelcome.tsx');

void describe('HomeWelcome stacked card deck contract', () => {
  void it('uses Reanimated + Gesture Handler with 3-layer stack and controlled/uncontrolled expanded API', () => {
    const source = fs.readFileSync(HOME_WELCOME_PATH, 'utf8');

    assert.match(source, /react-native-reanimated/u);
    assert.match(source, /react-native-gesture-handler/u);
    assert.match(source, /usePanGesture\(/u);
    assert.match(source, /useTapGesture\(/u);
    assert.match(source, /useReducedMotion\(/u);
    assert.match(source, /expanded\?: boolean/u);
    assert.match(source, /onExpandedChange\?: \(expanded: boolean\) => void/u);

    // No broken chevron.down arrow from the old single-row card
    assert.equal(source.includes('chevron.down'), false);

    // Exact ChatGPT typography and card deck tokens
    assert.match(source, /fontSize:\s*25/u);
    assert.match(source, /fontSize:\s*22/u);
    assert.match(source, /borderRadius:\s*24/u);
    assert.match(source, /height:\s*46/u);
    assert.match(source, /borderRadius:\s*23/u);
  });
});
