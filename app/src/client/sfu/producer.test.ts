/**
 * Unit tests for SFU producer — local track production on send transport.
 *
 * @module client/sfu/producer.test
 */

import { afterEach, beforeEach, describe, test, expect, mock } from 'bun:test';
import type { types as msTypes } from 'mediasoup-client';
import { produceLocalTracks } from './producer';

// ============================================================================
// Mock factories
// ============================================================================

function createMockProducer(id: string, kind: string): msTypes.Producer {
  return { id, kind } as unknown as msTypes.Producer;
}

function createMockTransport(): msTypes.Transport & { produce: ReturnType<typeof mock> } {
  let callCount = 0;
  return {
    produce: mock(async (opts: { track: MediaStreamTrack }) => {
      return createMockProducer(`producer-${callCount++}`, opts.track.kind);
    }),
  } as unknown as msTypes.Transport & { produce: ReturnType<typeof mock> };
}

function createMockMediaStream(tracks: Array<{ kind: 'audio' | 'video' }>): MediaStream {
  const audioTracks = tracks
    .filter((t) => t.kind === 'audio')
    .map((_, i) => ({ kind: 'audio', id: `audio-${i}` }) as unknown as MediaStreamTrack);
  const videoTracks = tracks
    .filter((t) => t.kind === 'video')
    .map((_, i) => ({ kind: 'video', id: `video-${i}` }) as unknown as MediaStreamTrack);

  return {
    getAudioTracks: () => audioTracks,
    getVideoTracks: () => videoTracks,
  } as unknown as MediaStream;
}

// ============================================================================
// Tests
// ============================================================================

describe('produceLocalTracks', () => {
  test('produces both audio and video', async () => {
    const transport = createMockTransport();
    const stream = createMockMediaStream([{ kind: 'audio' }, { kind: 'video' }]);

    const producers = await produceLocalTracks(transport, stream, null);

    expect(producers.size).toBe(2);
    expect(producers.has('audio')).toBe(true);
    expect(producers.has('video')).toBe(true);
    expect(transport.produce).toHaveBeenCalledTimes(2);
  });

  test('produces only audio when no video track', async () => {
    const transport = createMockTransport();
    const stream = createMockMediaStream([{ kind: 'audio' }]);

    const producers = await produceLocalTracks(transport, stream, null);

    expect(producers.size).toBe(1);
    expect(producers.has('audio')).toBe(true);
    expect(producers.has('video')).toBe(false);
    expect(transport.produce).toHaveBeenCalledTimes(1);
  });

  test('produces only video when no audio track', async () => {
    const transport = createMockTransport();
    const stream = createMockMediaStream([{ kind: 'video' }]);

    const producers = await produceLocalTracks(transport, stream, null);

    expect(producers.size).toBe(1);
    expect(producers.has('video')).toBe(true);
    expect(producers.has('audio')).toBe(false);
  });

  test('returns empty map when no tracks', async () => {
    const transport = createMockTransport();
    const stream = createMockMediaStream([]);

    const producers = await produceLocalTracks(transport, stream, null);

    expect(producers.size).toBe(0);
    expect(transport.produce).toHaveBeenCalledTimes(0);
  });
});

describe('produceLocalTracks with media E2EE', () => {
  const g = globalThis as Record<string, unknown>;
  const originalTransform = g.RTCRtpScriptTransform;
  const encryption = { key: {} as CryptoKey, worker: {} as Worker };

  /** Fake sender: only the `transform` slot matters here. */
  type FakeSender = { transform?: { options: { operation: string; codec: string } } };

  /**
   * Transport that mimics mediasoup-client's order: onRtpSender, then
   * negotiation. Records whether the transform was there when negotiation began.
   */
  function createNegotiatingTransport(
    options: { callsOnRtpSender?: boolean; videoMimeType?: string } = {},
  ) {
    const { callsOnRtpSender = true, videoMimeType = 'video/VP8' } = options;
    const transformsAtNegotiation: Array<FakeSender['transform']> = [];
    const produce = mock(async (opts: msTypes.ProducerOptions) => {
      const sender: FakeSender = {};
      if (callsOnRtpSender) opts.onRtpSender?.(sender as unknown as RTCRtpSender);
      transformsAtNegotiation.push(sender.transform);
      const kind = opts.track!.kind;
      const mimeType = kind === 'audio' ? 'audio/opus' : videoMimeType;
      return { id: kind, kind, rtpParameters: { codecs: [{ mimeType }] } };
    });
    return {
      transport: { produce } as unknown as msTypes.Transport,
      produce,
      transformsAtNegotiation,
    };
  }

  beforeEach(() => {
    g.RTCRtpScriptTransform = class {
      constructor(
        readonly worker: Worker,
        readonly options: { operation: string; codec: string },
      ) {}
    };
  });

  afterEach(() => {
    g.RTCRtpScriptTransform = originalTransform;
  });

  test('attaches the encrypt transform to every sender before negotiation', async () => {
    const { transport, transformsAtNegotiation } = createNegotiatingTransport();
    const stream = createMockMediaStream([{ kind: 'audio' }, { kind: 'video' }]);

    await produceLocalTracks(transport, stream, encryption);

    expect(transformsAtNegotiation.map((t) => t?.options)).toEqual([
      expect.objectContaining({ operation: 'encrypt', codec: 'opus' }),
      expect.objectContaining({ operation: 'encrypt', codec: 'vp8' }),
    ]);
  });

  test('rejects when the handler never exposes the sender', async () => {
    const { transport, produce } = createNegotiatingTransport({ callsOnRtpSender: false });
    const stream = createMockMediaStream([{ kind: 'audio' }, { kind: 'video' }]);

    await expect(produceLocalTracks(transport, stream, encryption)).rejects.toThrow(
      'audio produced without an encrypt transform',
    );
    expect(produce).toHaveBeenCalledTimes(1);
  });

  test('rejects when attaching the transform throws', async () => {
    g.RTCRtpScriptTransform = class {
      constructor() {
        throw new Error('transform refused');
      }
    };
    const { transport, transformsAtNegotiation } = createNegotiatingTransport();

    await expect(
      produceLocalTracks(transport, createMockMediaStream([{ kind: 'audio' }]), encryption),
    ).rejects.toThrow('transform refused');
    expect(transformsAtNegotiation).toEqual([]);
  });

  test('rejects an unsupported negotiated codec', async () => {
    const { transport } = createNegotiatingTransport({ videoMimeType: 'video/H264' });

    await expect(
      produceLocalTracks(transport, createMockMediaStream([{ kind: 'video' }]), encryption),
    ).rejects.toThrow('Unsupported codec');
  });

  test('rejects a supported codec that differs from the transform codec', async () => {
    const { transport } = createNegotiatingTransport({ videoMimeType: 'audio/opus' });

    await expect(
      produceLocalTracks(transport, createMockMediaStream([{ kind: 'video' }]), encryption),
    ).rejects.toThrow('video negotiated opus, but the transform expects vp8');
  });

  test('does not touch the sender when E2EE is off', async () => {
    const { transport, transformsAtNegotiation } = createNegotiatingTransport();

    await produceLocalTracks(transport, createMockMediaStream([{ kind: 'audio' }]), null);

    expect(transformsAtNegotiation).toEqual([undefined]);
  });
});
