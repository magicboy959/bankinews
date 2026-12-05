export type AdReportRange = { from: string; to: string };

const DAY_MS = 86400000;

function parseDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : parsed;
}

export function getAdReportRange(fromValue?: string, toValue?: string, now = new Date()): AdReportRange | null {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const parsedTo = parseDate(toValue);
  const parsedFrom = parseDate(fromValue);
  if ((toValue && !parsedTo) || (fromValue && !parsedFrom)) return null;
  const to = parsedTo ?? today;
  const from = parsedFrom ?? new Date(to.getTime() - 29 * DAY_MS);
  const days = Math.floor((to.getTime() - from.getTime()) / DAY_MS) + 1;
  if (days < 1 || days > 366) return null;
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}
