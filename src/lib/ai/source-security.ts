import { lookup as dnsLookup } from "node:dns/promises";
import { Agent, request as httpsRequest } from "node:https";
import { isIP } from "node:net";

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

export class UnsafeSourceUrlError extends Error {
  constructor(message = "Source URL is not allowed.") {
    super(message);
    this.name = "UnsafeSourceUrlError";
  }
}

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || b === 168)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

export function isPublicIpAddress(address: string): boolean {
  const normalized = address.toLowerCase().split("%", 1)[0];
  const family = isIP(normalized);
  if (family === 4) return isPublicIpv4(normalized);
  if (family !== 6) return false;

  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice("::ffff:".length);
    if (isIP(mapped) === 4) return isPublicIpv4(mapped);
    const words = mapped.split(":");
    if (words.length === 2 && words.every((word) => /^[\da-f]{1,4}$/.test(word))) {
      const first = Number.parseInt(words[0], 16);
      const second = Number.parseInt(words[1], 16);
      return isPublicIpv4(`${first >> 8}.${first & 255}.${second >> 8}.${second & 255}`);
    }
    return false;
  }

  // Public IPv6 unicast is within 2000::/3. Reject local, link-local,
  // multicast, documentation, and translation ranges rather than guessing.
  const firstWord = Number.parseInt(normalized.split(":")[0] || "0", 16);
  if ((firstWord & 0xe000) !== 0x2000) return false;
  if (normalized.startsWith("2001:db8:")) return false;
  if (normalized.startsWith("64:ff9b:")) return false;
  return true;
}

export function validatePublicHttpsUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeSourceUrlError("Source URL must be a valid absolute URL.");
  }
  if (url.protocol !== "https:") throw new UnsafeSourceUrlError("Only HTTPS source URLs are allowed.");
  if (url.username || url.password) throw new UnsafeSourceUrlError("Source URL must not contain credentials.");
  if (url.port && url.port !== "443") throw new UnsafeSourceUrlError("Only the standard HTTPS port is allowed.");
  if (!url.hostname || url.hostname.endsWith(".localhost") || url.hostname.endsWith(".local") || url.hostname.endsWith(".internal")) {
    throw new UnsafeSourceUrlError("Local and internal hostnames are not allowed.");
  }
  const bareHost = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(bareHost) && !isPublicIpAddress(bareHost)) throw new UnsafeSourceUrlError("Private or reserved IP addresses are not allowed.");
  url.hash = "";
  return url;
}

export function validateSourcePlatformUrl(input: string, platform: string): URL {
  const url = validatePublicHttpsUrl(input);
  if (platform === "facebook" && !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname.toLowerCase())) {
    throw new UnsafeSourceUrlError("Facebook sources must use a Facebook Page URL.");
  }
  return url;
}

async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bareHost)) {
    if (!isPublicIpAddress(bareHost)) throw new UnsafeSourceUrlError("Private or reserved IP addresses are not allowed.");
    return { address: bareHost, family: isIP(bareHost) as 4 | 6 };
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dnsLookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new Error("Source hostname could not be resolved.");
  }
  if (!addresses.length || addresses.some((entry) => !isPublicIpAddress(entry.address))) {
    throw new UnsafeSourceUrlError("Source hostname resolved to a private or reserved address.");
  }
  const selected = addresses[0];
  return { address: selected.address, family: selected.family as 4 | 6 };
}

export async function assertPublicSourceDestination(input: string): Promise<URL> {
  const url = validatePublicHttpsUrl(input);
  await resolvePublicAddress(url.hostname);
  return url;
}

type RequestResult = { status: number; headers: import("node:http").IncomingHttpHeaders; body: string };

async function requestPinned(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<RequestResult> {
  const selected = await resolvePublicAddress(url.hostname);
  return new Promise((resolve, reject) => {
    const agent = new Agent({
      keepAlive: false,
      lookup: (_hostname, _options, callback) => callback(null, selected.address, selected.family),
    });
    const req = httpsRequest(url, {
      method: "GET",
      agent,
      headers: { "User-Agent": "BankiNewsBot/1.0 (+https://www.bankinews.com)", "Accept-Encoding": "identity", ...headers },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        res.resume();
        resolve({ status, headers: res.headers, body: "" });
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > MAX_RESPONSE_BYTES) {
          req.destroy(new Error("Source response exceeded the size limit."));
          return;
        }
        chunks.push(buffer);
      });
      res.on("end", () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("Source request timed out.")));
    req.on("error", reject);
    req.on("close", () => agent.destroy());
    req.end();
  });
}

export async function fetchPublicSourceText(
  input: string,
  options: { headers?: Record<string, string>; timeoutMs?: number; allowedHosts?: string[]; allowStatus?: number[] } = {}
): Promise<{ url: string; status: number; contentType: string; text: string }> {
  let url = validatePublicHttpsUrl(input);
  const allowedHosts = options.allowedHosts?.map((host) => host.toLowerCase());
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (allowedHosts && !allowedHosts.includes(url.hostname.toLowerCase())) {
      throw new UnsafeSourceUrlError("Redirect host is not allowed for this source.");
    }
    const result = await requestPinned(url, options.headers ?? {}, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      const location = result.headers.location;
      if (!location) throw new Error("Source redirect omitted its destination.");
      if (redirects === MAX_REDIRECTS) throw new Error("Source exceeded the redirect limit.");
      const next = validatePublicHttpsUrl(new URL(location, url).toString());
      if (options.headers && next.hostname !== url.hostname && Object.keys(options.headers).some((name) => name.toLowerCase() === "authorization")) {
        throw new UnsafeSourceUrlError("Authorization-bearing requests cannot redirect to another host.");
      }
      url = next;
      continue;
    }
    if ((result.status < 200 || result.status >= 300) && !options.allowStatus?.includes(result.status)) {
      throw new Error(`Source returned HTTP ${result.status}.`);
    }
    return { url: url.toString(), status: result.status, contentType: String(result.headers["content-type"] ?? "").toLowerCase(), text: result.body };
  }
  throw new Error("Source redirect limit exceeded.");
}
