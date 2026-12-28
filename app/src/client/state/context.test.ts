/**
 * Unit tests for the logging reducer wrapper.
 * The wrapper runs in production, so it must not leak action payloads.
 *
 * @module state/context.test
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createDebugReducer } from './context';
import type { Action, AppState } from './types';

const initialState: AppState = { phase: 'nickname' };

describe('createDebugReducer', () => {
  let logSpy: ReturnType<typeof spyOn<Console, 'log'>>;

  beforeEach(() => {
    logSpy = spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test('logs only the action type, never the payload', async () => {
    const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const action: Action = {
      type: 'SUBMIT_LOGIN',
      roomId: 'secret-room-id',
      aesKey,
      deviceId: 'device-id',
    };

    createDebugReducer((state) => state)(initialState, action);

    expect(logSpy.mock.calls).toEqual([['[ACTION]', 'SUBMIT_LOGIN']]);
  });

  test('returns the state produced by the wrapped reducer', () => {
    const nextState: AppState = { phase: 'nickname' };

    const result = createDebugReducer(() => nextState)(initialState, { type: 'HANGUP' });

    expect(result).toBe(nextState);
  });
});
