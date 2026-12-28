/**
 * Preact context for state management
 * Provides AppState + dispatch to all components via context
 *
 * @module state/context
 */

import { createContext } from 'preact';
import type { AppState, Action } from './types';

/** Dispatch function type */
export type Dispatch = (action: Action) => void;

/** App context shape: current state + dispatch function */
interface AppContextValue {
  state: AppState;
  dispatch: Dispatch;
}

/**
 * Preact context for accessing state and dispatch from any component.
 * Must be provided by `<App />` via `AppContext.Provider`.
 */
export const AppContext = createContext<AppContextValue>(null!);

/**
 * Wraps a reducer with debug logging.
 * Logs action types, phase transitions, and screen transitions to the console.
 *
 * @remarks
 * Active in every build, so it must never log action payloads: `SUBMIT_LOGIN`
 * carries `aesKey` and `roomId`, and chat actions carry decrypted messages.
 */
export function createDebugReducer(
  reducerFn: (s: AppState, a: Action) => AppState,
): (s: AppState, a: Action) => AppState {
  return (state: AppState, action: Action): AppState => {
    console.log('[ACTION]', action.type);
    const newState = reducerFn(state, action);

    // Log phase transitions
    if (newState.phase !== state.phase) {
      console.log('[PHASE]', state.phase, '\u2192', newState.phase);
    }

    // Log screen transitions within room phase
    const prevScreen = state.phase === 'room' ? state.screen.type : null;
    const newScreen = newState.phase === 'room' ? newState.screen.type : null;
    if (prevScreen !== newScreen) {
      console.log('[SCREEN]', prevScreen, '\u2192', newScreen);
    }

    return newState;
  };
}
