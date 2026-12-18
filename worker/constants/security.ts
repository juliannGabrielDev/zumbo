/**
 * Defensive limits for WebSocket connections, payloads, and per-socket rate limiting.
 *
 * Justifications:
 * - MAX_WS_MESSAGE_BYTES (4096): Largest legitimate client payload (avatar/session/answer)
 *   is < 300 bytes; 4 KB leaves >10x headroom while blocking oversized JSON DoS.
 * - MAX_SOCKETS_PER_ROOM (45): Supports MAX_PLAYERS (30) + 1 host + up to 14 transient
 *   overlapping reconnect/replacement sockets before old sockets are closed.
 * - MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM (15): Caps idle/unauthenticated connections to
 *   prevent connection-table exhaustion while allowing simultaneous lobby arrivals.
 * - MAX_INVALID_MESSAGES_PER_SOCKET (8): Closes abusive sockets after repeated malformed,
 *   oversized, or schema-invalid frames without affecting occasional client typos.
 */
export const MAX_WS_MESSAGE_BYTES = 4096;
export const MAX_SOCKETS_PER_ROOM = 45;
export const MAX_UNAUTHENTICATED_SOCKETS_PER_ROOM = 15;
export const MAX_INVALID_MESSAGES_PER_SOCKET = 8;
export const MAX_PROTOCOL_ID_LENGTH = 128;

export interface RateLimitRule {
  readonly limit: number;
  readonly windowMs: number;
}

/**
 * Per-socket rate-limit buckets distinguishing frequent operations from admin actions.
 * Because limits are tracked per WebSocket connection, 30 simultaneous players answering
 * concurrently never contend with each other.
 */
export const WS_RATE_LIMITS = {
  /** Overall burst cap per socket across all message types. */
  globalBurst: { limit: 25, windowMs: 5_000 },
  /** Clock synchronization pings (normally 1 on connect/reconnect). */
  timeSync: { limit: 6, windowMs: 10_000 },
  /** Avatar persistence in lobby (sent on Save, not on every preview click). */
  updateAvatar: { limit: 12, windowMs: 10_000 },
  /** Answer submissions per socket (only 1 is accepted per question). */
  submitAnswer: { limit: 5, windowMs: 10_000 },
  /** Auth / Join / Session recovery attempts per socket to hinder token brute force. */
  auth: { limit: 6, windowMs: 10_000 },
  /** Explicit snapshot resync requests from client when a revision gap is detected. */
  resync: { limit: 4, windowMs: 10_000 },
  /** Host-only administrative transitions & kicks (generous enough for rapid kicks). */
  hostAdmin: { limit: 12, windowMs: 5_000 },
} as const satisfies Record<string, RateLimitRule>;
