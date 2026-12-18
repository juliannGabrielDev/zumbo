import angular from '../dist/server/server.mjs';
import { isAllowedWebSocketOrigin } from '../src/app/core/ssr/allowed-hosts';
import { Room } from './room';
import { generatePin } from './utils/generate-pin';

export { Room };

export interface WorkerEnv {
	ROOMS: DurableObjectNamespace<Room>;
	ENVIRONMENT?: string;
	ALLOWED_HOSTS?: string;
}

const NO_STORE_HEADERS = {
	'Cache-Control': 'no-store',
	'X-Content-Type-Options': 'nosniff',
} as const;

export default {
	async fetch(request: Request, env: WorkerEnv) {
		const url = new URL(request.url);
		const isDev = env.ENVIRONMENT === 'development';

		// Create a new room
		if (
			url.pathname === '/api/rooms' &&
			request.method === 'POST'
		) {
			for (let i = 0; i < 10; i++) {
				const pin = generatePin();
				const room = env.ROOMS.getByName(pin);
				const hostToken = crypto.randomUUID();

				const quizId = isDev ? url.searchParams.get('quiz') ?? undefined : undefined;
				const created = await room.create(pin, hostToken, quizId);

				if (created) {
					return Response.json(
						{ pin, hostToken },
						{ status: 201, headers: NO_STORE_HEADERS }
					);
				}
			}

			return Response.json(
				{ error: 'Could not generate a PIN' },
				{ status: 503, headers: NO_STORE_HEADERS }
			);
		}

		// WebSocket connection
		const wsMatch = url.pathname.match(
			/^\/api\/rooms\/(\d{6})\/ws$/
		);

		if (wsMatch && request.method === 'GET') {
			const origin = request.headers.get('Origin');
			if (
				!isAllowedWebSocketOrigin(origin, url, {
					isDev,
					envAllowedHosts: env.ALLOWED_HOSTS,
				})
			) {
				return new Response('Forbidden origin', {
					status: 403,
					headers: NO_STORE_HEADERS,
				});
			}

			const pin = wsMatch[1];
			const room = env.ROOMS.getByName(pin);

			return room.fetch(request);
		}

		// Local-only debug metrics endpoint (development only)
		const debugMatch = url.pathname.match(
			/^\/api\/rooms\/(\d{6})\/__debug$/
		);
		if (debugMatch && request.method === 'GET') {
			if (!isDev) {
				return new Response('Not found', { status: 404, headers: NO_STORE_HEADERS });
			}
			const pin = debugMatch[1];
			const room = env.ROOMS.getByName(pin);
			const metrics = await room.getDebugMetrics();
			if (!metrics) {
				return new Response('Not found', { status: 404, headers: NO_STORE_HEADERS });
			}
			return Response.json(metrics, { headers: NO_STORE_HEADERS });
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
					{ status: 404, headers: NO_STORE_HEADERS }
				);
			}

			return Response.json(state, { headers: NO_STORE_HEADERS });
		}

		// Angular SSR (passes runtime env for allowedHosts verification)
		return angular.fetch(request, env);
	},
};
