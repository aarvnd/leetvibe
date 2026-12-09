const DAY = 86_400;

/** Unix timestamp (seconds) of UTC midnight for a date. LeetCode's calendar is keyed this way. */
export function dayKey(date: Date): number {
  return Math.floor(date.getTime() / 1000 / DAY) * DAY;
}

/** 0 = nothing, 1..4 = more submissions */
export function level(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

export interface HeatmapGrid {
  /** rows[weekday][week]: submission count, or null for days after today. Row 0 = Sunday. */
  rows: Array<Array<number | null>>;
  /** One label per week column: a month name on the week a month starts, else "" */
  months: string[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Grid of the last `weeks` weeks, ending with the week that contains `today`. */
export function buildGrid(
  calendar: Record<string, number>,
  weeks: number,
  today = new Date(),
): HeatmapGrid {
  const todayKey = dayKey(today);
  const weekday = new Date(todayKey * 1000).getUTCDay();
  const start = todayKey - (weekday + (weeks - 1) * 7) * DAY;

  const rows: Array<Array<number | null>> = Array.from({ length: 7 }, () => []);
  const months: string[] = [];
  let lastMonth = -1;
  for (let week = 0; week < weeks; week++) {
    const weekStart = start + week * 7 * DAY;
    const month = new Date(weekStart * 1000).getUTCMonth();
    months.push(month !== lastMonth ? MONTHS[month]! : '');
    lastMonth = month;
    for (let day = 0; day < 7; day++) {
      const key = weekStart + day * DAY;
      rows[day]!.push(key > todayKey ? null : (calendar[String(key)] ?? 0));
    }
  }
  return { rows, months };
}

/** Days in a row up to today. A day with no submission yet today does not break the streak. */
export function currentStreak(calendar: Record<string, number>, today = new Date()): number {
  let key = dayKey(today);
  if (!calendar[String(key)]) key -= DAY;
  let streak = 0;
  while (calendar[String(key)]) {
    streak++;
    key -= DAY;
  }
  return streak;
}

export function longestStreak(calendar: Record<string, number>): number {
  const days = Object.keys(calendar)
    .filter((key) => calendar[key]! > 0)
    .map(Number)
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let previous = Number.NaN;
  for (const day of days) {
    run = day - previous === DAY ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}
