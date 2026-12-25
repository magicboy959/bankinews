function dateParts(timeZone: string, value: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function wallTimeAsDate(timeZone: string, year: number, month: number, day: number, hour: number, minute: number) {
  const wallTime = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = wallTime;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = dateParts(timeZone, new Date(candidate));
    const representedWallTime = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)
    );
    const adjustment = wallTime - representedWallTime;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(candidate);
}

/** Return the next occurrence of a wall-clock time in an IANA timezone. */
export function nextZonedTime(timeZone: string, clockTime: string, now = new Date()): Date {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clockTime);
  if (!match) throw new Error("Invalid wall-clock time.");
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  const today = dateParts(timeZone, now);
  let candidate = wallTimeAsDate(timeZone, Number(today.year), Number(today.month), Number(today.day), hour, minute);
  if (candidate.getTime() <= now.getTime()) {
    const nextDay = new Date(Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day) + 1));
    candidate = wallTimeAsDate(timeZone, nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate(), hour, minute);
  }
  return candidate;
}
