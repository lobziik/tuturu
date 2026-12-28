/**
 * Shared constants used by both client and server.
 * Server-side defaults; some are configurable via environment variables.
 *
 * @module shared/constants
 */

/** Number of messages per history page (cursor-based pagination) */
export const HISTORY_BATCH_SIZE = 100;

/**
 * Name of the `<meta>` tag that carries the E2EE worker's content hash from the
 * server to the client. A tag and not a script, because the CSP blocks inline scripts.
 */
export const E2EE_WORKER_HASH_META = 'e2ee-worker-hash';

/** Maximum blob upload size in bytes (15 MB — covers 10 MB plaintext + encryption overhead) */
export const BLOB_MAX_BYTES = 15_728_640;

/**
 * Maximum size of one client → server WebSocket message in bytes. Bun closes the
 * connection on anything larger. SDP and mediasoup parameters are around 10 KB
 * at most, so chat is what sets the limit.
 */
export const WS_MAX_PAYLOAD_BYTES = 65_536;

/**
 * Maximum chat text size in bytes, as UTF-8 inside JSON. Leaves room for message
 * metadata, encryption and base64 (+33%) within {@link WS_MAX_PAYLOAD_BYTES}.
 */
export const CHAT_TEXT_MAX_BYTES = 40_000;

/** Per-connection chat limit. Each message is stored and relayed to the whole room. */
export const WS_CHAT_RATE_LIMIT = { burst: 30, perSecond: 2 } as const;

/**
 * Per-connection limit on all messages, malformed ones included. Loose on
 * purpose: ICE candidates and SFU signaling come in bursts when a call starts.
 */
export const WS_MESSAGE_RATE_LIMIT = { burst: 300, perSecond: 50 } as const;

/** Server-to-client ping interval in milliseconds */
export const WS_PING_INTERVAL_MS = 30_000;

/** Server closes connection if no pong received within this period */
export const WS_PONG_TIMEOUT_MS = 90_000;

/** Client considers connection dead if no ping received within this period.
 *  Must exceed WS_PONG_TIMEOUT_MS to avoid premature reconnects on jittery networks. */
export const WS_DEAD_DETECTION_MS = 100_000;

/** Maximum number of WebSocket reconnect attempts before giving up */
export const MAX_RECONNECT_ATTEMPTS = 20;

/** Maximum number of participants in a single video call (full mesh topology) */
export const MAX_CALL_PARTICIPANTS = 6;

/** IndexedDB database name */
export const DB_NAME = 'tuturu';

/** IndexedDB schema version — increment when adding migrations */
export const DB_VERSION = 4;
