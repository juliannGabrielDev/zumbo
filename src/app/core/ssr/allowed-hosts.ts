const DEV_BASE_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1', '*.local'] as const;

const VALID_HOST_PATTERN =
  /^(?:\*\.[a-z0-9.-]+|[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?$/i;

function isPrivateLanIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;

  const [a, b] = nums;
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function normalizeHostEntry(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === '*' || trimmed === '*:*' || trimmed.startsWith('*:')) {
    return null;
  }
  if (!VALID_HOST_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function parseAllowedHostsList(raw?: string): string[] {
  if (!raw) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = normalizeHostEntry(part);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export interface ResolveAllowedHostsOptions {
  isDev: boolean;
  envAllowedHosts?: string;
  requestHostname?: string;
}

/**
 * Resolves the AngularAppEngine `allowedHosts` list without ever permitting `*`.
 * - Development: allows explicit local hosts, `*.local`, and private RFC1918 LAN IPv4s
 *   (supporting `dev:web`, `dev:lan`, `start`, and local `wrangler dev`).
 * - Production: allows only domains explicitly configured via `ALLOWED_HOSTS`.
 */
export function resolveAllowedHosts(options: ResolveAllowedHostsOptions): string[] {
  const hosts = new Set<string>(parseAllowedHostsList(options.envAllowedHosts));

  if (options.isDev) {
    for (const host of DEV_BASE_HOSTS) {
      hosts.add(host);
    }
    const reqHost = options.requestHostname?.trim().toLowerCase();
    if (reqHost && isPrivateLanIpv4(reqHost)) {
      hosts.add(reqHost);
    }
  }

  return Array.from(hosts);
}

/**
 * Validates a browser `Origin` header against the request host and allowed hosts.
 */
export function isAllowedWebSocketOrigin(
  originHeader: string | null,
  requestUrl: URL,
  options: ResolveAllowedHostsOptions,
): boolean {
  if (!originHeader) {
    // Browsers always send Origin on WebSocket upgrades; allow missing Origin only in dev/local tests.
    return options.isDev;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }

  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }

  const originHostname = originUrl.hostname.toLowerCase();
  const requestHostname = requestUrl.hostname.toLowerCase();

  if (originHostname === requestHostname) {
    return true;
  }

  const allowed = resolveAllowedHosts({
    ...options,
    requestHostname: originHostname,
  });

  for (const pattern of allowed) {
    const bare = pattern.replace(/:\d+$/, '');
    if (bare === originHostname) {
      return true;
    }
    if (bare.startsWith('*.')) {
      const suffix = bare.slice(1); // '.domain'
      if (originHostname.endsWith(suffix) && originHostname.length > suffix.length) {
        return true;
      }
    }
  }

  return false;
}
