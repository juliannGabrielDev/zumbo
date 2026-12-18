import type { RoomState } from '../../shared/types/room';
import type { MetricsCollector } from './metrics';

export function verifyRoomIntegrity(room: RoomState, metrics: MetricsCollector): void {
  const seenIds = new Set<string>();
  for (const p of room.players) {
    if (seenIds.has(p.id)) {
      metrics.integrity.rankingInconsistencies++;
      metrics.errors.push(`Duplicate playerId in room ${room.pin}: ${p.id}`);
    }
    seenIds.add(p.id);
    if (!Number.isFinite(p.score) || p.score < 0) {
      metrics.integrity.incorrectScores++;
      metrics.errors.push(`Invalid score for ${p.nickname}: ${p.score}`);
    }
    if (!Number.isFinite(p.streak) || p.streak < 0) {
      metrics.integrity.incorrectScores++;
      metrics.errors.push(`Invalid streak for ${p.nickname}: ${p.streak}`);
    }
  }
}
