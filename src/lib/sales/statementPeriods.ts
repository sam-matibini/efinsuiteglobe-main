/** Period presets for customer statements (local dates, yyyy-mm-dd). */
export type PeriodPreset = "this_month" | "last_month" | "this_quarter" | "ytd" | "last_90" | "custom";

export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function presetRange(preset: PeriodPreset, today = new Date()): { start: string; end: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (preset) {
    case "last_month":
      return { start: isoDate(new Date(y, m - 1, 1)), end: isoDate(new Date(y, m, 0)) };
    case "this_quarter":
      return { start: isoDate(new Date(y, Math.floor(m / 3) * 3, 1)), end: isoDate(today) };
    case "ytd":
      return { start: isoDate(new Date(y, 0, 1)), end: isoDate(today) };
    case "last_90":
      return { start: isoDate(new Date(y, m, today.getDate() - 89)), end: isoDate(today) };
    default:
      return { start: isoDate(new Date(y, m, 1)), end: isoDate(today) };
  }
}
