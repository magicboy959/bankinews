import { fetchPublicSourceText } from "@/lib/ai/source-security";

export type RegisteredSourceForCollection = {
  id: number;
  name: string;
  url: string;
  platform: "facebook" | "website" | "rss" | "other";
  platformObjectId: string | null;
  language: string;
  categorySlug: string | null;
};

export type NormalizedSourceItem = {
  title: string;
  link: string;
  summary: string;
  publishedAt: Date | null;
  providerItemId: string | null;
};

type RssParser = (xml: string, limit?: number) => NormalizedSourceItem[];

export class RobotsDisallowedError extends Error {
  constructor() {
    super("The source robots.txt disallows BankiNewsBot from this URL.");
    this.name = "RobotsDisallowedError";
  }
}

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_whole, number: string) => String.fromCodePoint(Number(number)))
    .replace(/&#x([\da-f]+);/gi, (_whole, number: string) => String.fromCodePoint(Number.parseInt(number, 16)));
}

function plainText(value: string): string {
  return decodeHtml(value.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}

export function parseWebsiteLinks(html: string, sourceUrl: string, limit = 50): NormalizedSourceItem[] {
  const base = new URL(sourceUrl);
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? html;
  const items: NormalizedSourceItem[] = [];
  const seen = new Set<string>();
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorPattern.exec(main)) && items.length < limit) {
    const attributes = match[1];
    const hrefMatch = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
    const title = plainText(match[2]).slice(0, 700);
    if (!rawHref || title.length < 8) continue;
    let link: URL;
    try {
      link = new URL(decodeHtml(rawHref), base);
    } catch {
      continue;
    }
    if (link.protocol !== "https:" || link.origin !== base.origin || link.href === base.href) continue;
    link.hash = "";
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    items.push({ title, link: link.toString(), summary: title, publishedAt: null, providerItemId: null });
  }
  return items;
}

function robotsRuleMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;
  const anchored = pattern.endsWith("$");
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
  try {
    return new RegExp(`^${escaped}${anchored ? "" : ".*"}`).test(path);
  } catch {
    return false;
  }
}

export function isAllowedByRobots(content: string, target: URL): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let current: { agents: string[]; rules: Array<{ allow: boolean; path: string }> } | null = null;
  let hasRules = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0].trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const directive = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (directive === "user-agent") {
      if (!current || hasRules) {
        current = { agents: [], rules: [] };
        groups.push(current);
        hasRules = false;
      }
      current.agents.push(value.toLowerCase());
    } else if ((directive === "allow" || directive === "disallow") && current) {
      hasRules = true;
      if (value) current.rules.push({ allow: directive === "allow", path: value });
    }
  }
  const specific = groups.filter((group) => group.agents.some((agent) => agent !== "*" && "bankinewsbot".includes(agent)));
  const selectedGroups = specific.length ? specific : groups.filter((group) => group.agents.includes("*"));
  const path = `${target.pathname}${target.search}`;
  const matched = selectedGroups.flatMap((group) => group.rules)
    .filter((rule) => robotsRuleMatches(rule.path, path))
    .sort((a, b) => b.path.replace(/[*$]/g, "").length - a.path.replace(/[*$]/g, "").length);
  if (!matched.length) return true;
  const longest = matched[0].path.replace(/[*$]/g, "").length;
  return matched.find((rule) => rule.path.replace(/[*$]/g, "").length === longest)?.allow ?? true;
}

async function assertRobotsAllowed(sourceUrl: string): Promise<void> {
  const source = new URL(sourceUrl);
  const robotsUrl = new URL("/robots.txt", source.origin);
  const response = await fetchPublicSourceText(robotsUrl.toString(), {
    allowedHosts: [source.hostname],
    allowStatus: [404],
  });
  if (response.status !== 404 && !isAllowedByRobots(response.text, source)) throw new RobotsDisallowedError();
}

function parseFacebookDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function collectFacebook(source: RegisteredSourceForCollection): Promise<NormalizedSourceItem[]> {
  const token = process.env.META_GRAPH_ACCESS_TOKEN;
  const version = process.env.META_GRAPH_API_VERSION;
  if (!token || !version || !/^v\d+\.\d+$/.test(version)) {
    throw new Error("Authorized Meta Graph API access is not configured.");
  }
  if (!source.platformObjectId || !/^\d{1,32}$/.test(source.platformObjectId)) {
    throw new Error("Administrator-verified Facebook Page ID is required for Graph API collection.");
  }
  const graphUrl = new URL(`https://graph.facebook.com/${version}/${source.platformObjectId}/posts`);
  graphUrl.searchParams.set("fields", "id,message,story,permalink_url,created_time");
  graphUrl.searchParams.set("limit", "50");
  const response = await fetchPublicSourceText(graphUrl.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    allowedHosts: ["graph.facebook.com"],
  });
  let payload: { data?: Array<Record<string, unknown>>; error?: { code?: number } };
  try {
    payload = JSON.parse(response.text) as typeof payload;
  } catch {
    throw new Error("Meta Graph API returned an invalid response.");
  }
  if (payload.error) throw new Error(`Meta Graph API denied or failed the request (code ${payload.error.code ?? "unknown"}).`);
  return (payload.data ?? []).flatMap((post) => {
    const text = [post.message, post.story].filter((part): part is string => typeof part === "string").join(" — ").trim();
    const link = typeof post.permalink_url === "string" ? post.permalink_url : "";
    const id = typeof post.id === "string" ? post.id : "";
    if (!text || !link || !id) return [];
    return [{
      title: text.split(/\r?\n/)[0].slice(0, 700) || "Facebook announcement",
      link,
      summary: text.slice(0, 6000),
      publishedAt: parseFacebookDate(post.created_time),
      providerItemId: id,
    }];
  });
}

export async function collectSourceItems(
  source: RegisteredSourceForCollection,
  rssParser: RssParser
): Promise<NormalizedSourceItem[]> {
  if (source.platform === "facebook") return collectFacebook(source);
  if (source.platform !== "website" && source.platform !== "rss") {
    throw new Error("This public source platform does not have an approved collector.");
  }
  await assertRobotsAllowed(source.url);
  const response = await fetchPublicSourceText(source.url, { allowedHosts: [new URL(source.url).hostname] });
  if (source.platform === "rss") {
    return rssParser(response.text, 50).flatMap((item) => {
      try {
        const link = new URL(item.link, response.url);
        if (link.protocol !== "https:" || link.username || link.password) return [];
        return [{ ...item, link: link.toString() }];
      } catch {
        return [];
      }
    });
  }
  if (!response.contentType.includes("text/html") && !/<html\b|<main\b/i.test(response.text.slice(0, 1000))) {
    throw new Error("Website source did not return HTML.");
  }
  return parseWebsiteLinks(response.text, response.url, 50);
}
