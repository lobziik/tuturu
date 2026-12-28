/**
 * SFU producer — produce audio/video tracks on the send transport.
 *
 * @module client/sfu/producer
 */

import type { types as msTypes } from 'mediasoup-client';
import { normalizeCodec, setupSenderTransform, type E2eeCodec } from '../e2ee/e2ee-transform';

/** Key and worker used to encrypt every outgoing frame. */
export interface SenderEncryption {
  key: CryptoKey;
  worker: Worker;
}

/**
 * Codec per kind under E2EE. The transform is attached before negotiation, so
 * the codec has to be known up front; the SFU router offers only these two
 * (`MEDIA_CODECS` in `server/sfu/codecs.ts`). Checked against the negotiated
 * codec after produce().
 */
const E2EE_CODEC_BY_KIND: Readonly<Record<'audio' | 'video', E2eeCodec>> = {
  audio: 'opus',
  video: 'vp8',
};

/**
 * Produce one track, attaching the encrypt transform before any media can flow.
 *
 * `onRtpSender` runs right after `addTransceiver()`, before the SDP exchange.
 * Attaching after `produce()` resolves is too late: the server has already
 * created the producer, and Safari may have sent plaintext frames by then.
 *
 * @throws If the transform can't be attached, or the negotiated codec differs
 *   from the one the transform was set up for. The caller must close the transport.
 */
async function produceTrack(
  sendTransport: msTypes.Transport,
  track: MediaStreamTrack,
  kind: 'audio' | 'video',
  encryption: SenderEncryption | null,
): Promise<msTypes.Producer> {
  if (!encryption) return sendTransport.produce({ track });

  const expectedCodec = E2EE_CODEC_BY_KIND[kind];
  let transformAttached = false;

  const producer = await sendTransport.produce({
    track,
    onRtpSender: (sender) => {
      setupSenderTransform(sender, encryption.key, encryption.worker, expectedCodec);
      transformAttached = true;
    },
  });

  // Older mediasoup-client handlers didn't all call onRtpSender. Don't rely on it.
  if (!transformAttached) {
    throw new Error(`[E2EE] ${kind} produced without an encrypt transform: onRtpSender not called`);
  }

  // mediasoup contract: rtpParameters.codecs is non-empty after produce().
  const negotiatedCodec = normalizeCodec(producer.rtpParameters.codecs[0]!.mimeType);
  if (negotiatedCodec !== expectedCodec) {
    throw new Error(
      `[E2EE] ${kind} negotiated ${negotiatedCodec}, but the transform expects ${expectedCodec}`,
    );
  }

  return producer;
}

/**
 * Produce audio and video tracks from a local MediaStream on the send transport.
 *
 * @param sendTransport - The mediasoup-client send Transport.
 * @param localStream - The local MediaStream with audio/video tracks.
 * @param encryption - Key and worker for media E2EE, or null when the server has it off.
 * @returns Map of kind → Producer for the produced tracks.
 * @throws If any track fails. Tracks produced before it stay live, so the
 *   caller must close the transport.
 */
export async function produceLocalTracks(
  sendTransport: msTypes.Transport,
  localStream: MediaStream,
  encryption: SenderEncryption | null,
): Promise<Map<string, msTypes.Producer>> {
  const producers = new Map<string, msTypes.Producer>();

  const audioTrack = localStream.getAudioTracks()[0];
  if (audioTrack) {
    const audioProducer = await produceTrack(sendTransport, audioTrack, 'audio', encryption);
    producers.set('audio', audioProducer);
    console.log(`[SFU:Producer] Producing audio (producer ${audioProducer.id})`);
  }

  const videoTrack = localStream.getVideoTracks()[0];
  if (videoTrack) {
    const videoProducer = await produceTrack(sendTransport, videoTrack, 'video', encryption);
    producers.set('video', videoProducer);
    console.log(`[SFU:Producer] Producing video (producer ${videoProducer.id})`);
  }

  return producers;
}
