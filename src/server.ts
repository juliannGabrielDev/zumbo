import { AngularAppEngine, createRequestHandler } from '@angular/ssr';

const angularApp = new AngularAppEngine({
	allowedHosts: ['localhost', '127.0.0.1', '*'],
});

export const reqHandler = createRequestHandler(async (req) => {
	const url = new URL(req.url);

	// API de Zumbo
	if (url.pathname === '/api/health' && req.method === 'GET') {
		return Response.json({
			status: 'ok',
			message: 'Zumbo is alive!',
			timestamp: Date.now(),
		});
	}

	// Angular SSR
	const res = await angularApp.handle(req);

	return res ?? new Response('Page not found.', { status: 404 });
});

export default { fetch: reqHandler };