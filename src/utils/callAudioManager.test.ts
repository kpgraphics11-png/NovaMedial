import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCallRingtoneSuppressed,
  startOutgoingCallRingtone,
  stopAndSuppressCallRingtone
} from './callAudioManager.ts';

test('callAudioManager suppresses ringtone permanently per callId and closes any active AudioContext cleanly', () => {
  const originalWindow = (globalThis as any).window;
  const events: string[] = [];

  class FakeOscillator {
    type = 'sine';
    frequency = { setValueAtTime: () => {} };
    onended: (() => void) | null = null;
    connect() {}
    disconnect() {
      events.push('osc:disconnect');
    }
    start() {
      events.push('osc:start');
    }
    stop() {
      events.push('osc:stop');
    }
  }

  class FakeGain {
    gain = {
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
      cancelScheduledValues: () => {}
    };
    connect() {}
    disconnect() {
      events.push('gain:disconnect');
    }
  }

  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    createOscillator() {
      return new FakeOscillator();
    }
    createGain() {
      return new FakeGain();
    }
    suspend() {
      events.push('ctx:suspend');
      return Promise.resolve();
    }
    close() {
      this.state = 'closed';
      events.push('ctx:close');
      return Promise.resolve();
    }
  }

  (globalThis as any).window = { AudioContext: FakeAudioContext };

  try {
    const callId = `test_call_${Date.now()}`;
    assert.equal(isCallRingtoneSuppressed(callId), false);

    startOutgoingCallRingtone(callId, () => true);
    assert.ok(events.includes('osc:start'), 'Ringback pulse should start when allowed');

    stopAndSuppressCallRingtone(callId);
    assert.equal(isCallRingtoneSuppressed(callId), true, 'callId must remain permanently suppressed after pickup/end');
    assert.ok(events.includes('osc:stop'), 'Active oscillator must stop synchronously');
    assert.ok(events.includes('ctx:close'), 'Active AudioContext must close synchronously');

    const countBefore = events.length;
    startOutgoingCallRingtone(callId, () => true);
    assert.equal(events.length, countBefore, 'Delayed call_ringing for suppressed callId must never restart oscillator');
  } finally {
    stopAndSuppressCallRingtone();
    (globalThis as any).window = originalWindow;
  }
});
