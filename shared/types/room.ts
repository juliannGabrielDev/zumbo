import type { Player } from './player';

export type RoomStatus =
	| 'WAITING'
	| 'PLAYING'
	| 'FINISHED';

export interface RoomState {
	pin: string;
	status: RoomStatus;
	players: Player[];
	maxPlayers: number;
	hostConnected: boolean;
	createdAt: number;
	expiresAt: number | null;
	/** Monotonic revision incremented on every room state mutation for incremental sync. */
	revision?: number;
}
