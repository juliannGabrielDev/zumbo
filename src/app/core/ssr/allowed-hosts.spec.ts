import { describe, expect, it } from 'vitest';
import {
  isAllowedWebSocketOrigin,
  parseAllowedHostsList,
  resolveAllowedHosts,
} from './allowed-hosts';

describe('SSR allowedHosts & WebSocket Origin validation', () => {
  it('never permits wildcard "*" even if passed in environment config', () => {
    expect(parseAllowedHostsList('*, *:*, zumbo.example.com, *')).toEqual([
      'zumbo.example.com',
    ]);
    expect(
      resolveAllowedHosts({
        isDev: false,
        envAllowedHosts: '*',
      }),
    ).toEqual([]);
  });

  it('allows explicit local and RFC1918 LAN hosts in development mode', () => {
    const hosts = resolveAllowedHosts({
      isDev: true,
      requestHostname: '192.168.1.42',
    });
    expect(hosts).toContain('localhost');
    expect(hosts).toContain('127.0.0.1');
    expect(hosts).toContain('[::1]');
    expect(hosts).toContain('*.local');
    expect(hosts).toContain('192.168.1.42');
    expect(hosts).not.toContain('*');

    // Public IP must not be auto-added even in dev mode
    const publicHost = resolveAllowedHosts({
      isDev: true,
      requestHostname: '8.8.8.8',
    });
    expect(publicHost).not.toContain('8.8.8.8');
  });

  it('enforces explicit configured domains in production and rejects unknown hosts', () => {
    const prodHosts = resolveAllowedHosts({
      isDev: false,
      envAllowedHosts: 'zumbo.example.com, *.workers.dev',
      requestHostname: 'evil.attacker.com',
    });
    expect(prodHosts).toEqual(['zumbo.example.com', '*.workers.dev']);
    expect(prodHosts).not.toContain('localhost');
    expect(prodHosts).not.toContain('evil.attacker.com');
  });

  it('validates WebSocket Origin headers in production and development', () => {
    const prodUrl = new URL('https://zumbo.myorg.workers.dev/api/rooms/123456/ws');
    expect(
      isAllowedWebSocketOrigin('https://zumbo.myorg.workers.dev', prodUrl, {
        isDev: false,
        envAllowedHosts: '*.workers.dev',
      }),
    ).toBe(true);
    expect(
      isAllowedWebSocketOrigin('https://evil.example.com', prodUrl, {
        isDev: false,
        envAllowedHosts: '*.workers.dev',
      }),
    ).toBe(false);
    expect(
      isAllowedWebSocketOrigin(null, prodUrl, {
        isDev: false,
        envAllowedHosts: '*.workers.dev',
      }),
    ).toBe(false);

    // Development LAN proxy (ng serve --host 0.0.0.0 -> wrangler 127.0.0.1:8787)
    const devApiUrl = new URL('http://127.0.0.1:8787/api/rooms/123456/ws');
    expect(
      isAllowedWebSocketOrigin('http://192.168.1.50:4324', devApiUrl, {
        isDev: true,
      }),
    ).toBe(true);
    expect(
      isAllowedWebSocketOrigin('https://evil.example.com', devApiUrl, {
        isDev: true,
      }),
    ).toBe(false);
  });
});
