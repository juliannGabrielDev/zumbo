import { ɵisHostAllowed as isHostAllowed } from '@angular/platform-server';
import { describe, expect, it } from 'vitest';
import { createZumboRequestHandler } from './server';

describe('SSR Host Enforcement (AUD-001)', () => {
  const createValidatingHandler = () =>
    createZumboRequestHandler((allowedHosts) => ({
      async handle(request: Request) {
        const url = new URL(request.url);
        const set = new Set(allowedHosts.map((h) => h.toLowerCase()));
        if (!isHostAllowed(url.hostname.toLowerCase(), set, url.port)) {
          return new Response('Host not allowed', { status: 400 });
        }
        return new Response('<html>ok</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    }));

  it('accepts configured production domains and rejects unknown hosts', async () => {
    const handler = createValidatingHandler();
    const env = {
      ENVIRONMENT: 'production',
      ALLOWED_HOSTS: 'zumbo.example.com, *.workers.dev',
    };

    const okCustom = await handler(new Request('https://zumbo.example.com/'), env);
    expect(okCustom?.status).toBe(200);
    expect(okCustom?.headers.get('Cache-Control')).toBe('no-store');
    expect(okCustom?.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const okWorkers = await handler(new Request('https://zumbo.team.workers.dev/'), env);
    expect(okWorkers?.status).toBe(200);

    const rejected = await handler(new Request('https://attacker.evil.com/'), env);
    expect(rejected?.status).toBe(400);

    const rejectedWildcard = await handler(new Request('https://attacker.evil.com/'), {
      ENVIRONMENT: 'production',
      ALLOWED_HOSTS: '*',
    });
    expect(rejectedWildcard?.status).toBe(400);
  });

  it('accepts local and LAN hosts in development mode and rejects public unknown hosts', async () => {
    const handler = createValidatingHandler();
    const devEnv = { ENVIRONMENT: 'development' };

    expect((await handler(new Request('http://localhost:4200/'), devEnv))?.status).toBe(200);
    expect((await handler(new Request('http://127.0.0.1:8787/'), devEnv))?.status).toBe(200);
    expect((await handler(new Request('http://192.168.1.25:4324/'), devEnv))?.status).toBe(200);
    expect((await handler(new Request('https://evil.example.com/'), devEnv))?.status).toBe(400);
  });

  it('returns Cache-Control: no-store on /api/health', async () => {
    const handler = createValidatingHandler();
    const res = await handler(new Request('https://zumbo.example.com/api/health'));
    expect(res?.status).toBe(200);
    expect(res?.headers.get('Cache-Control')).toBe('no-store');
  });
});
