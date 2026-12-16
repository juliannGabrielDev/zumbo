import angular from '../dist/server/server.mjs';
import { Room } from './room';
import { generatePin } from './utils/generate-pin';

export { Room };

interface WorkerEnv {
	ROOMS: DurableObjectNamespace<Room>;
}

export default {
	async fetch(request: Request, env: WorkerEnv) {
		const url = new URL(request.url);

		// Create a new room
		if (
			url.pathname === '/api/rooms' &&
			request.method === 'POST'
		) {
			for (let i = 0; i < 10; i++) {
				const pin = generatePin();
				const room = env.ROOMS.getByName(pin);
				const hostToken = crypto.randomUUID();

				const created = await room.create(pin, hostToken);

				if (created) {
					return Response.json(
						{ pin, hostToken },
						{ status: 201, headers: { 'Cache-Control': 'no-store' } }
					);
				}
			}

			return Response.json(
				{ error: 'Could not generate a PIN' },
				{ status: 503 }
			);
		}

		// WebSocket connection
		const wsMatch = url.pathname.match(
			/^\/api\/rooms\/(\d{6})\/ws$/
		);

		if (wsMatch && request.method === 'GET') {
			const pin = wsMatch[1];
			const room = env.ROOMS.getByName(pin);

			return room.fetch(request);
		}

		// Get room state
		const match = url.pathname.match(
			/^\/api\/rooms\/(\d{6})$/
		);

		if (match && request.method === 'GET') {
			const pin = match[1];
			const room = env.ROOMS.getByName(pin);

			const state = await room.getState();

			if (!state) {
				return Response.json(
					{ error: 'Room not found' },
					{ status: 404 }
				);
			}

			return Response.json(state);
		}

		// Angular SSR
		return angular.fetch(request);
	},
};
