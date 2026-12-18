import { isDevMode } from '@angular/core';
import {
  AngularAppEngine,
  createRequestHandler,
  type RequestHandlerFunction,
} from '@angular/ssr';
import { resolveAllowedHosts } from './app/core/ssr/allowed-hosts';

export interface SsrRuntimeEnv {
  ENVIRONMENT?: string;
  ALLOWED_HOSTS?: string;
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
} as const;

function applySecurityAndNoStoreHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getRequestHostname(req: Request): string | undefined {
  const hostHeader = req.headers.get('host')?.trim();
  if (hostHeader) {
    try {
      return new URL(`http://${hostHeader}`).hostname;
    } catch {
      return undefined;
    }
  }
  try {
    return new URL(req.url).hostname;
  } catch {
    return undefined;
  }
}

export interface EngineLike {
  handle(request: Request, requestContext?: unknown): Promise<Response | null>;
}

export type ZumboRequestHandler = (
  req: Request,
  requestContext?: unknown,
) => Promise<Response | null>;

export function createZumboRequestHandler(
  engineFactory: (allowedHosts: string[]) => EngineLike = (allowedHosts) =>
    new AngularAppEngine({ allowedHosts }),
): ZumboRequestHandler {
  const engines = new Map<string, EngineLike>();

  const getEngine = (allowedHosts: string[]): EngineLike => {
    const key = allowedHosts.join(',');
    let engine = engines.get(key);
    if (!engine) {
      engine = engineFactory(allowedHosts);
      engines.set(key, engine);
    }
    return engine;
  };

  const handler: ZumboRequestHandler = async (req, requestContext) => {
    const url = new URL(req.url);

    // API de Zumbo
    if (url.pathname === '/api/health' && req.method === 'GET') {
      return Response.json(
        {
          status: 'ok',
          message: 'Zumbo is alive!',
          timestamp: Date.now(),
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    const env =
      requestContext && typeof requestContext === 'object'
        ? (requestContext as SsrRuntimeEnv)
        : undefined;
    const isDev = env?.ENVIRONMENT === 'development' || isDevMode();
    const allowedHosts = resolveAllowedHosts({
      isDev,
      envAllowedHosts: env?.ALLOWED_HOSTS,
      requestHostname: getRequestHostname(req),
    });

    // Angular SSR
    const res = await getEngine(allowedHosts).handle(req, requestContext);
    if (!res) {
      return new Response('Page not found.', {
        status: 404,
        headers: NO_STORE_HEADERS,
      });
    }

    return applySecurityAndNoStoreHeaders(res);
  };

  return createRequestHandler(
    handler as RequestHandlerFunction,
  ) as ZumboRequestHandler;
}

export const reqHandler = createZumboRequestHandler();

export default { fetch: reqHandler };
