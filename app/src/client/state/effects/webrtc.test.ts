/**
 * Unit tests for mesh WebRTC effects.
 *
 * @module state/effects/webrtc.test
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createDeviceManager } from '../../sfu/device';
import { reducer } from '../reducer';
import type { Action, RoomState } from '../types';
import type { ResourceRefs } from './types';
import { handleWebRTCEffects } from './webrtc';

/** Room state of a user waiting for peers in a mesh call with media E2EE on */
const waitingState: RoomState = {
  phase: 'room',
  roomId: 'room-id',
  deviceId: 'device-id',
  nickname: 'User',
  view: 'call',
  messages: [],
  messageUuids: new Set(),
  wsStatus: 'connected',
  reconnectAttempt: 0,
  selfPeerId: 'peer-a',
  peers: {},
  historyCursor: null,
  historyHasMore: false,
  loadingHistory: false,
  screen: { type: 'waiting-for-peer', muted: false, videoOff: false, pipHidden: false },
  iceServers: [],
  iceTransportPolicy: 'all',
  callActive: true,
  callPeers: [],
  peerConnectionStates: {},
  overlay: null,
  sfuMode: false,
  e2eeMediaEnabled: true,
  activeSpeakerPeerId: null,
};

/** Build empty resource refs: no room key, no live connections */
function createEmptyRefs(): ResourceRefs {
  return {
    ws: { current: null },
    peerConnections: { current: new Map() },
    localStream: { current: null },
    remoteStreams: { current: new Map() },
    errorTimeout: { current: null },
    aesKey: { current: null },
    db: { current: null },
    deadTimer: { current: null },
    reconnectTimer: { current: null },
    reconnectAttempt: { current: 0 },
    seq: { current: 0 },
    seqLoaded: { current: false },
    makingOfferPeers: { current: new Set() },
    inCall: { current: true },
    deviceManager: { current: createDeviceManager() },
    sfuSendTransport: { current: null },
    sfuRecvTransport: { current: null },
    sfuProducers: { current: new Map() },
    sfuConsumers: { current: new Map() },
    e2eeWorker: { current: null },
    pendingProduceCallbacks: { current: [] },
  };
}

describe('handleWebRTCEffects with media E2EE on', () => {
  let errorSpy: ReturnType<typeof spyOn<Console, 'error'>>;

  beforeEach(() => {
    errorSpy = spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  test('fails the peer instead of connecting in plaintext when the room key is missing', () => {
    const refs = createEmptyRefs();
    const dispatched: Action[] = [];
    const action: Action = { type: 'CALL_PEERS_RECEIVED', callPeers: ['peer-a', 'peer-b'] };

    handleWebRTCEffects(
      { refs, dispatch: (a) => dispatched.push(a) },
      { prevState: waitingState, newState: reducer(waitingState, action), action },
    );

    expect(dispatched).toEqual([
      {
        type: 'RTC_FAILED',
        reason:
          'Failed to create peer connection: ' +
          '[E2EE] Server requires E2EE but the room key is missing',
        peerId: 'peer-b',
      },
    ]);
    expect(refs.peerConnections.current.size).toBe(0);
  });
});
