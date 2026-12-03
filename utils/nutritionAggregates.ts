import { MealLog } from '../types';
import { toISODateString, isSameISODate } from './dateUtils';
import { NUTRIENT_INFO, MICRO_KEYS } from '../data/nutrientData';
import { targetFor } from '../data/nutrientTargets';
import type { UserProfile } from '../types';

/** Canonical priority micronutrients used for the score and snapshot bar. */
export const PRIORITY_MICROS = [
  'Fiber', 'Vitamin C', 'Vitamin D', 'Magnesium', 'Potassium',
  'Iron', 'Calcium', 'Vitamin B12', 'Zinc', 'Omega-3',
] as const;

/**
 * Total micronutrient intake across a set of logs, keyed by canonical nutrient
 * name. Optionally filtered to a single calendar day.
 *
 * This is the SINGLE aggregation path. Every surface that shows a micronutrient
 * number must go through it — the score, the snapshot, the breakdown grid and
 * the body-system scores. Previously `NutritionTracker` maintained its own copy
 * of this loop with a weaker coercion, so the page could show `NaN% DV` in the
 * tiles directly beneath a correct score.
 */
export const computeConsumedMicros = (
  logs: MealLog[],
  dateISO?: string
): Record<string, number> => {
  const relevant = dateISO
    ? logs.filter(l => l.timestamp && isSameISODate(l.timestamp, dateISO))
    : logs;

  const consumed: Record<string, number> = {};
  relevant.forEach(log => {
    if (log.food.micros) {
      Object.entries(log.food.micros).forEach(([key, val]) => {
        // `Number(val) || 0`, NOT `Number(val || 0)`. The AI sometimes returns
        // "28g" instead of 28; the latter form yields NaN, which then poisons
        // every total it is added to.
        consumed[key] = (consumed[key] || 0) + (Number(val) || 0);
      });
    }
  });
  return consumed;
};

/**
 * Compute the Micronutrient Score (0–100) for a set of food logs.
 * If `dateISO` is provided, only logs for that calendar day are included.
 *
 * Kept as the canonical aggregate even after body-system scores land: it is the
 * input to the `nutrition-nerd` badge, and body systems are a presentation
 * layer over the same consumed map rather than a replacement for it.
 */
/**
 * Score an already-aggregated consumed map.
 *
 * Exists so the score and the tiles provably read the SAME numbers. They used
 * to re-aggregate independently — `computeConsumedMicros(logs)` with no date
 * and `computeMicroScore(logs, selectedDate)` with one — which happened to
 * agree only because the caller pre-filtered its logs. Any future caller
 * passing unfiltered logs would have made the headline score disagree with the
 * tiles underneath it, silently.
 */
export const scoreFromConsumed = (
  consumed: Record<string, number>,
  profile?: UserProfile,
): number => {
  let totalRatio = 0;
  let count = 0;
  PRIORITY_MICROS.forEach(key => {
    // Personalised where sex or age changes the requirement; otherwise the
    // same number as before. Omitting the profile keeps the label value, so
    // every existing caller behaves exactly as it did.
    const target = targetFor(key, profile);
    if (!target) return;
    // Clamp each ratio to 0..1 — Math.min alone lets a negative value through
    // and drags the whole score below zero.
    const ratio = (consumed[key] || 0) / target;
    totalRatio += Math.max(0, Math.min(ratio, 1));
    count++;
  });
  return count === 0 ? 0 : Math.round((totalRatio / count) * 100);
};

export const computeMicroScore = (
  logs: MealLog[], dateISO?: string, profile?: UserProfile,
): number => scoreFromConsumed(computeConsumedMicros(logs, dateISO), profile);

export interface DailyNutritionSummary {
  label: string;
  dateKey: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  mealCount: number;
}

export interface WeeklyMacroTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** Calories + the three macros. The shape every macro surface reads. */
export interface ConsumedTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/**
 * Calories and macros for a set of logs. The ONE macro aggregation in the app.
 *
 * `logs` must already be scoped to the day you want; this function does not
 * filter by date, exactly like computeConsumedMicros. It is exported because
 * NutritionTracker had its own identical copy of this reduce: two definitions
 * of "what the day adds up to" drift, and the last two arithmetic bugs here
 * were both a fix applied to one copy and missed in the other.
 *
 * Same NaN guard as computeMicroScore: `Number(x) || 0` coerces a stray
 * "350 kcal" to 0 rather than poisoning every downstream total with NaN.
 */
export const sumMacros = (logs: MealLog[]): ConsumedTotals =>
  logs.reduce(
    (acc, log) => ({
      calories: acc.calories + (Number(log.food.calories) || 0),
      protein: acc.protein + (Number(log.food.protein) || 0),
      carbs: acc.carbs + (Number(log.food.carbs) || 0),
      fat: acc.fat + (Number(log.food.fat) || 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

const sumDayLogs = (logs: MealLog[]) => ({
  ...sumMacros(logs),
  mealCount: logs.length,
});

/** Last N calendar days (oldest → newest), including days with zero logs. */
export const getLastNDaysSummaries = (logs: MealLog[], days = 7): DailyNutritionSummary[] => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const summaries: DailyNutritionSummary[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateKey = toISODateString(d);
    const dayLogs = logs.filter(
      (log) => log.timestamp && isSameISODate(log.timestamp, dateKey)
    );
    const totals = sumDayLogs(dayLogs);
    summaries.push({
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      dateKey,
      ...totals,
    });
  }

  return summaries;
};

export const getWeeklyMacroTotals = (summaries: DailyNutritionSummary[]): WeeklyMacroTotals =>
  summaries.reduce(
    (acc, day) => ({
      calories: acc.calories + day.calories,
      protein: acc.protein + day.protein,
      carbs: acc.carbs + day.carbs,
      fat: acc.fat + day.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

export type InsightsPayload = ReturnType<typeof buildInsightsPayload>;

/** Compact payload for Claude pattern analysis (token-efficient). */
export const buildInsightsPayload = (
  summaries: DailyNutritionSummary[],
  calorieTarget: number,
  proteinTarget: number
) => {
  const loggedDays = summaries.filter((d) => d.mealCount > 0);
  const weekly = getWeeklyMacroTotals(summaries);
  const avgCalories =
    loggedDays.length > 0
      ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / loggedDays.length)
      : 0;
  const avgProtein =
    loggedDays.length > 0
      ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / loggedDays.length)
      : 0;

  return {
    // Derived, not hardcoded — this string is sent to Claude, and the caller
    // also feeds 14- and 30-day ranges. Saying "last_7_days" for a 30-day
    // window tells the model the wrong thing about its own input.
    period: `last_${summaries.length}_days`,
    daysLogged: loggedDays.length,
    calorieTarget,
    proteinTarget,
    avgDailyCalories: avgCalories,
    avgDailyProtein: avgProtein,
    weeklyTotals: weekly,
    dailyBreakdown: summaries.map((d) => ({
      day: d.label,
      calories: Math.round(d.calories),
      protein: Math.round(d.protein),
      carbs: Math.round(d.carbs),
      fat: Math.round(d.fat),
      meals: d.mealCount,
    })),
  };
};

/**
 * The weight that was true on a given day: the most recent entry on or before
 * it, not the most recent entry overall.
 *
 * The Daily Summary used `weightHistory[weightHistory.length - 1]`, so a report
 * for last Tuesday showed today's weight. Returns null when the log started
 * after that date — there is no honest number to show for a day before you
 * began weighing yourself.
 */
export const weightOnDate = (
  history: { date: string; kg: number }[],
  dateISO: string,
): number | null => {
  const onOrBefore = history
    .filter(e => e.date <= dateISO)
    .sort((a, b) => a.date.localeCompare(b.date));
  return onOrBefore.length ? onOrBefore[onOrBefore.length - 1].kg : null;
};

export interface RangeAverages {
  daysLogged: number;
  avgCalories: number;
  avgProtein: number;
}

/**
 * Average calories and protein across a range.
 *
 * Divided by days actually LOGGED, not days elapsed. An unlogged day is missing
 * data, not a zero-calorie day, and averaging it in would quietly tell someone
 * who logged four days out of seven that they are eating far less than they are.
 * buildInsightsPayload already made this choice for the AI payload; this is the
 * same rule for the number now shown on screen.
 */
export const averagesForRange = (summaries: DailyNutritionSummary[]): RangeAverages => {
  const logged = summaries.filter((d) => d.mealCount > 0);
  if (logged.length === 0) return { daysLogged: 0, avgCalories: 0, avgProtein: 0 };
  return {
    daysLogged: logged.length,
    avgCalories: Math.round(logged.reduce((sum, d) => sum + (Number(d.calories) || 0), 0) / logged.length),
    avgProtein: Math.round(logged.reduce((sum, d) => sum + (Number(d.protein) || 0), 0) / logged.length),
  };
};

export interface MissedNutrient {
  nutrient: string;
  /** Logged days on which this nutrient came in under half its target. */
  daysMissed: number;
  /** Logged days considered, so the UI can say "4 of 7". */
  daysLogged: number;
  /** Mean percentage of target across those logged days, 0-100+. */
  avgPct: number;
}

/** Below this share of target, a nutrient counts as missed for the day. */
const MISSED_THRESHOLD = 0.5;

/**
 * The nutrients most often missed across a range of days.
 *
 * Answers "what do I keep running short on?", which no surface answered before
 * — the daily gaps list only ever described today.
 *
 * Three rules, each of which changes the answer:
 *  - Only days WITH meals count. An unlogged day would otherwise "miss" all 28
 *    nutrients and the result would just rank how little someone logged.
 *  - Ceilings are skipped. Coming in under the sodium limit is the goal, not a
 *    gap, and listing it here would invert the advice.
 *  - The 50% threshold matches `nutrientGaps` in NutritionTracker, so the daily
 *    and range views can never disagree about what counts as missed.
 */
export const mostMissedNutrients = (
  logs: MealLog[],
  dateKeys: string[],
  limit = 5,
  profile?: UserProfile,
): MissedNutrient[] => {
  const stats = new Map<string, { missed: number; pctSum: number }>();
  let daysLogged = 0;

  for (const dateKey of dateKeys) {
    const dayLogs = logs.filter((l) => l.timestamp && isSameISODate(l.timestamp, dateKey));
    if (dayLogs.length === 0) continue;
    daysLogged++;

    const consumed = computeConsumedMicros(dayLogs);
    for (const nutrient of MICRO_KEYS) {
      const info = NUTRIENT_INFO[nutrient];
      const target = targetFor(nutrient, profile);
      if (!target || info?.direction === 'ceiling') continue;
      const pct = (Number(consumed[nutrient]) || 0) / target;
      const entry = stats.get(nutrient) ?? { missed: 0, pctSum: 0 };
      entry.pctSum += pct;
      if (pct < MISSED_THRESHOLD) entry.missed++;
      stats.set(nutrient, entry);
    }
  }

  if (daysLogged === 0) return [];

  return [...stats.entries()]
    .map(([nutrient, v]) => ({
      nutrient,
      daysMissed: v.missed,
      daysLogged,
      avgPct: Math.round((v.pctSum / daysLogged) * 100),
    }))
    .filter((n) => n.daysMissed > 0)
    // Most often missed first, then the most severe, then alphabetical so the
    // order is stable across renders when days and severity tie.
    .sort((a, b) =>
      b.daysMissed - a.daysMissed ||
      a.avgPct - b.avgPct ||
      a.nutrient.localeCompare(b.nutrient))
    .slice(0, limit);
};
