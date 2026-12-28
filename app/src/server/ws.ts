/**
 * Thin WebSocket router — rate limit → Zod parse → dispatch to handlers.
 *
 * Responsibilities: enforce size and rate limits, validate with Zod, dispatch by type.
 * No business logic. No direct database/rooms calls.
 *
 * @module server/ws
 */

import type { ServerWebSocket } from 'bun';
import { ClientToServerMessageSchema } from '../shared/schemas';
import {
  WS_CHAT_RATE_LIMIT,
  WS_MAX_PAYLOAD_BYTES,
  WS_MESSAGE_RATE_LIMIT,
} from '../shared/constants';
import type { Handlers } from './handlers';
import { createRateLimiter, type RateLimiter } from './rate-limiter';
import type { ServerClientData, SendFn } from './rooms';

/** WebSocket close code: message violates the server's policy (RFC 6455) */
const CLOSE_POLICY_VIOLATION = 1008;

/** Rate limiters of one connection */
interface ConnectionLimits {
  /** All incoming messages, counted before parsing */
  messages: RateLimiter;
  /** Valid `chat` messages */
  chat: RateLimiter;
}

/**
 * Create WebSocket event handlers for Bun.serve().
 *
 * @param handlers - Message handler implementations
 * @param send - Send callback for outgoing messages
 */
export function createWebSocketHandlers(
  handlers: Handlers,
  send: SendFn,
): {
  maxPayloadLength: number;
  open: (ws: ServerWebSocket<ServerClientData>) => void;
  message: (ws: ServerWebSocket<ServerClientData>, raw: string | Buffer) => void;
  close: (ws: ServerWebSocket<ServerClientData>) => void;
} {
  /** Limits per peerId. No entry means the connection is closed or being closed. */
  const limits = new Map<string, ConnectionLimits>();

  /** Close an abusive connection. Room cleanup happens in the close event. */
  function closeRateLimited(ws: ServerWebSocket<ServerClientData>, what: string): void {
    console.warn(`[WS] ${ws.data.peerId} ✗ ${what} rate limit exceeded, closing connection`);
    limits.delete(ws.data.peerId);
    ws.close(CLOSE_POLICY_VIOLATION, `Rate limit exceeded: ${what}`);
  }

  function open(ws: ServerWebSocket<ServerClientData>): void {
    limits.set(ws.data.peerId, {
      messages: createRateLimiter(WS_MESSAGE_RATE_LIMIT),
      chat: createRateLimiter(WS_CHAT_RATE_LIMIT),
    });
    console.log(`[WS] Peer ${ws.data.peerId} connected`);
  }

  function message(ws: ServerWebSocket<ServerClientData>, raw: string | Buffer): void {
    const peerId = ws.data.peerId;

    const connectionLimits = limits.get(peerId);
    // Already closed for abuse: drop messages that were still in flight.
    if (!connectionLimits) return;
    if (!connectionLimits.messages.tryTake()) {
      closeRateLimited(ws, 'messages');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString());
    } catch {
      console.warn(`[WS] ${peerId} ✗ invalid JSON received`);
      send(ws, { type: 'error', v: 1, code: 'INVALID_MESSAGE', message: 'Invalid JSON' });
      return;
    }

    const result = ClientToServerMessageSchema.safeParse(parsed);
    if (!result.success) {
      const rawType =
        typeof parsed === 'object' && parsed !== null && 'type' in parsed
          ? String((parsed as { type: unknown }).type)
          : '<no type>';
      const issues = result.error.issues.map((i) => i.message).join('; ');
      console.warn(`[WS] ${peerId} ✗ validation failed for "${rawType}": ${issues}`);
      send(ws, {
        type: 'error',
        v: 1,
        code: 'INVALID_MESSAGE',
        message: `Message validation failed: ${issues}`,
      });
      return;
    }

    const msg = result.data;
    console.log(`[WS] ${peerId} → ${msg.type}`);

    switch (msg.type) {
      case 'join':
        handlers.handleJoin(ws, peerId, msg);
        break;
      case 'leave':
        handlers.handleLeave(ws, peerId);
        break;
      case 'chat':
        if (!connectionLimits.chat.tryTake()) {
          closeRateLimited(ws, 'chat');
          return;
        }
        handlers.handleChat(ws, peerId, msg);
        break;
      case 'history-request':
        handlers.handleHistoryRequest(ws, peerId, msg);
        break;
      case 'offer':
      case 'answer':
      case 'ice-candidate':
        handlers.handleRelay(ws, peerId, msg);
        break;
      case 'pong':
        handlers.handlePong(ws, peerId);
        break;
      case 'join-call':
        handlers.handleJoinCall(ws, peerId);
        break;
      case 'leave-call':
        handlers.handleLeaveCall(ws, peerId);
        break;
      case 'chat-received':
        handlers.handleChatReceived(ws, peerId, msg);
        break;
      case 'sfu-join':
        handlers.handleSfuJoin(ws, peerId, msg);
        break;
      case 'sfu-create-transport':
        handlers.handleSfuCreateTransport(ws, peerId, msg);
        break;
      case 'sfu-connect-transport':
        handlers.handleSfuConnectTransport(ws, peerId, msg);
        break;
      case 'sfu-produce':
        handlers.handleSfuProduce(ws, peerId, msg);
        break;
      case 'sfu-consume-resume':
        handlers.handleSfuConsumeResume(ws, peerId, msg);
        break;
      case 'sfu-producer-pause':
        handlers.handleSfuProducerPause(ws, peerId, msg);
        break;
      case 'sfu-producer-resume':
        handlers.handleSfuProducerResume(ws, peerId, msg);
        break;
    }
  }

  function close(ws: ServerWebSocket<ServerClientData>): void {
    const peerId = ws.data.peerId;
    console.log(`[WS] Peer ${peerId} disconnected`);
    limits.delete(peerId);
    handlers.handleDisconnect(ws, peerId);
  }

  return { maxPayloadLength: WS_MAX_PAYLOAD_BYTES, open, message, close };
}
