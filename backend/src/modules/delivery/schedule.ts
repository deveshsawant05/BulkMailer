import { z } from "zod";

export const scheduleInput = z.strictObject({
  localTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  timeZone: z.string().min(1).max(100).optional(),
  occurrence: z.enum(["earlier", "later"]).optional(),
});

export function resolveSchedule(
  schedule: z.infer<typeof scheduleInput>,
  defaultZone: string,
  now = Date.now(),
) {
  const timeZone = schedule.timeZone ?? defaultZone;
  // Reject numeric offset identifiers. Save a named zone for audit and display.
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone)) return null;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return null;
  }

  const local = Date.parse(schedule.localTime + ":00Z");
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 16) !== schedule.localTime)
    return null;
  const render = (instant: number) => format.format(instant).replace(" ", "T");
  const candidates = new Set<number>();
  // Gather offsets on either side of a possible transition, then round-trip each instant.
  for (const hours of [-48, -24, 0, 24, 48]) {
    const probe = local + hours * 3_600_000;
    const offset = Date.parse(render(probe) + ":00Z") - probe;
    const instant = local - offset;
    if (render(instant) === schedule.localTime) candidates.add(instant);
  }
  const ordered = [...candidates].sort((a, b) => a - b);
  if (ordered.length === 0) return { error: "SCHEDULE_NONEXISTENT" } as const;
  if (ordered.length > 1 && !schedule.occurrence) return { error: "SCHEDULE_AMBIGUOUS" } as const;
  const selected = schedule.occurrence === "later" ? ordered.at(-1) : ordered[0];
  if (selected === undefined || selected <= now) return null;
  return { due: new Date(selected).toISOString(), timeZone: format.resolvedOptions().timeZone };
}
