/**
 * Unit tests for SFU effects: failures while producing local tracks.
 *
 * @module state/effects/sfu.test
 */

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { Device, types as msTypes } from 'mediasoup-client';
import { createDeviceManager } from '../../sfu/device';
import { reducer } from '../reducer';
import { SFU_PEER_ID, type Action, type RoomState } from '../types';
import type { ResourceRefs } from './types';
import { handleSfuEffects } from './sfu';

/** Room state of a user waiting for peers in an SFU call with media E2EE on */
const callState: RoomState = {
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
  screen: { type: 'call', muted: false, videoOff: false, pipHidden: false },
  iceServers: [],
  iceTransportPolicy: 'all',
  callActive: true,
  callPeers: [],
  peerConnectionStates: { 'peer-b': 'connected' },
  overlay: null,
  sfuMode: true,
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

const sendTransportCreated: Action = {
  type: 'SFU_TRANSPORT_CREATED',
  direction: 'send',
  id: 'transport-1',
  iceParameters: {} as msTypes.IceParameters,
  iceCandidates: [],
  dtlsParameters: {} as msTypes.DtlsParameters,
};

/** Refs wired to a send transport whose produce() is controlled by the test. */
function createProducingRefs(produce: () => Promise<msTypes.Producer>) {
  const close = mock(() => {});
  const transport = { id: 'transport-1', on: () => {}, produce, close };
  const device = { createSendTransport: () => transport } as unknown as Device;

  const audioTrack = { kind: 'audio', stop: () => {} };
  const refs = createEmptyRefs();
  refs.deviceManager.current = { ...createDeviceManager(), getDevice: () => device };
  refs.aesKey.current = {} as CryptoKey;
  refs.e2eeWorker.current = { terminate: () => {} } as unknown as Worker;
  refs.localStream.current = {
    getTracks: () => [audioTrack],
    getAudioTracks: () => [audioTrack],
    getVideoTracks: () => [],
  } as unknown as MediaStream;
  return { refs, close };
}

/** Let the un-awaited produce promise chain settle. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('handleSfuEffects: produce failures with media E2EE on', () => {
  let errorSpy: ReturnType<typeof spyOn<Console, 'error'>>;

  beforeEach(() => {
    errorSpy = spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  /** Run the effect for a new send transport and collect dispatched actions. */
  function startProducing(refs: ResourceRefs): Action[] {
    const dispatched: Action[] = [];
    handleSfuEffects(
      { refs, dispatch: (a) => dispatched.push(a) },
      { prevState: callState, newState: callState, action: sendTransportCreated },
    );
    return dispatched;
  }

  test('closes the transport and ends the call while another peer is connected', async () => {
    // Resolves without calling onRtpSender, i.e. the track has no transform.
    const { refs, close } = createProducingRefs(async () => ({}) as msTypes.Producer);

    const dispatched = startProducing(refs);
    await flush();

    expect(close).toHaveBeenCalled();
    expect(refs.sfuProducers.current.size).toBe(0);
    expect(dispatched).toHaveLength(1);
    const failure = dispatched[0]!;
    expect(failure).toMatchObject({ type: 'RTC_FAILED', peerId: SFU_PEER_ID });

    expect(reducer(callState, failure)).toMatchObject({ screen: { type: 'error' } });
  });

  test('never calls produce() when the room key is missing', async () => {
    const produce = mock(async () => ({}) as msTypes.Producer);
    const { refs, close } = createProducingRefs(produce);
    refs.aesKey.current = null;

    const dispatched = startProducing(refs);
    await flush();

    expect(produce).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(dispatched).toHaveLength(1);
  });

  test('a late failure from a previous call does not end the current one', async () => {
    const pending = Promise.withResolvers<msTypes.Producer>();
    const { refs, close } = createProducingRefs(() => pending.promise);

    const dispatched = startProducing(refs);
    const nextTransport = {} as msTypes.Transport;
    refs.sfuSendTransport.current = nextTransport;
    pending.reject(new Error('sfu-produce timed out'));
    await flush();

    expect(close).toHaveBeenCalled();
    expect(dispatched).toEqual([]);
    expect(refs.sfuSendTransport.current).toBe(nextTransport);
  });
});
