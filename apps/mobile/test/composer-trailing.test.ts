import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { composerTextAlign, composerTrailing } from '../src/lib/composerTrailing.ts';

const idle = { text: '', stoppable: false, sending: false, labelled: false, disabled: false };

void describe('composer trailing button (mobile-bot-parity)', () => {
  void it('shows the microphone while the box is empty, and the send button once there is text', () => {
    assert.deepEqual(composerTrailing(idle), { kind: 'mic', enabled: true });
    assert.deepEqual(composerTrailing({ ...idle, text: '晚上 8 點' }), {
      kind: 'send',
      enabled: true,
    });
    // Whitespace is not text: still the microphone.
    assert.deepEqual(composerTrailing({ ...idle, text: '  \n ' }), { kind: 'mic', enabled: true });
  });

  void it('goes back to the microphone when the text is cleared', () => {
    const typed = composerTrailing({ ...idle, text: 'a' });
    const cleared = composerTrailing({ ...idle, text: '' });
    assert.equal(typed.kind, 'send');
    assert.equal(cleared.kind, 'mic');
  });

  void it('keeps the send button but disables it while sending is not possible', () => {
    assert.deepEqual(composerTrailing({ ...idle, text: 'hi', disabled: true }), {
      kind: 'send',
      enabled: false,
    });
  });

  void it('stop and busy win over text', () => {
    assert.deepEqual(composerTrailing({ ...idle, text: 'hi', stoppable: true }), { kind: 'stop' });
    assert.deepEqual(composerTrailing({ ...idle, text: 'hi', sending: true }), { kind: 'busy' });
  });

  void it('a draft flow keeps its labelled button, enabled only with text', () => {
    assert.deepEqual(composerTrailing({ ...idle, labelled: true }), {
      kind: 'label',
      enabled: false,
    });
    assert.deepEqual(composerTrailing({ ...idle, labelled: true, text: '題目' }), {
      kind: 'label',
      enabled: true,
    });
  });

  void it('centres the placeholder only while the empty box is not focused', () => {
    assert.equal(composerTextAlign({ focused: false, text: '', labelled: false }), 'center');
    assert.equal(composerTextAlign({ focused: true, text: '', labelled: false }), 'left');
    assert.equal(composerTextAlign({ focused: false, text: 'x', labelled: false }), 'left');
  });
});
