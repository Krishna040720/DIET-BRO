import type { MealSlot } from "../shared/types.js";

const REMINDER_PREFS_KEY = "dietbro_meal_reminders_v1";
const REMINDER_FIRED_KEY = "dietbro_reminders_fired_v1";

export interface MealReminderConfig {
  meal: MealSlot;
  label: string;
  time: string; // HH:MM (24h)
  enabled: boolean;
}

export const DEFAULT_REMINDERS: MealReminderConfig[] = [
  { meal: "breakfast", label: "Breakfast", time: "08:30", enabled: false },
  { meal: "lunch", label: "Lunch", time: "13:00", enabled: false },
  { meal: "snack", label: "Evening Snack", time: "17:00", enabled: false },
  { meal: "dinner", label: "Dinner", time: "20:30", enabled: false },
];

export function loadReminderPrefs(
  storage: Pick<Storage, "getItem"> = localStorage
): MealReminderConfig[] {
  try {
    const raw = storage.getItem(REMINDER_PREFS_KEY);
    if (!raw) return DEFAULT_REMINDERS.map((r) => ({ ...r }));
    const parsed = JSON.parse(raw) as MealReminderConfig[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_REMINDERS.map((r) => ({ ...r }));
    }
    return DEFAULT_REMINDERS.map((def) => {
      const found = parsed.find((p) => p.meal === def.meal);
      return found ? { ...def, time: found.time, enabled: Boolean(found.enabled) } : { ...def };
    });
  } catch {
    return DEFAULT_REMINDERS.map((r) => ({ ...r }));
  }
}

export function saveReminderPrefs(
  prefs: MealReminderConfig[],
  storage: Pick<Storage, "setItem"> = localStorage
): void {
  try {
    storage.setItem(REMINDER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function getFiredMap(
  storage: Pick<Storage, "getItem"> = localStorage
): Record<string, string[]> {
  try {
    const raw = storage.getItem(REMINDER_FIRED_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string[]>;
  } catch {
    return {};
  }
}

export function markReminderFiredToday(
  meal: MealSlot,
  todayIso: string,
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage
): void {
  const map = getFiredMap(storage);
  const list = Array.isArray(map[todayIso]) ? map[todayIso] : [];
  if (!list.includes(meal)) {
    map[todayIso] = [...list, meal];
  }
  // Keep only recent 3 dates
  const keys = Object.keys(map).sort().slice(-3);
  const trimmed: Record<string, string[]> = {};
  for (const k of keys) trimmed[k] = map[k];
  try {
    storage.setItem(REMINDER_FIRED_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Returns a due reminder if current time is within [scheduled, scheduled + 15 min]
 * and it has not already fired today.
 */
export function findDueMealReminder(
  prefs: MealReminderConfig[],
  now: Date,
  todayIso: string,
  storage: Pick<Storage, "getItem"> = localStorage
): MealReminderConfig | null {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const firedToday = getFiredMap(storage)[todayIso] ?? [];

  for (const r of prefs) {
    if (!r.enabled || firedToday.includes(r.meal)) continue;
    const sched = toMinutes(r.time);
    if (nowMinutes >= sched && nowMinutes <= sched + 15) {
      return r;
    }
  }
  return null;
}
