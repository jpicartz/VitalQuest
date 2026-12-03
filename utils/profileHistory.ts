import { UserProfile } from '../types';

/**
 * Which profile was in force on a given day.
 *
 * Changing your activity level today must not rewrite what last Tuesday was
 * measured against. A day you hit perfectly should stay hit — the targets it
 * was logged against are part of what happened, and silently re-scoring it
 * because a setting changed today makes the history meaningless.
 *
 * This is the same rule `targetsForDate` already applies to weight goals via
 * `setOn`, extended to the profile itself.
 *
 * Entries record a SUPERSEDED profile and the day it stopped applying, rather
 * than when a new one started. That way no onboarding date is needed: whatever
 * is not covered by an entry is the current profile.
 */
export interface ProfileSnapshot {
  /** ISO date. This profile applied to every day BEFORE this one. */
  until: string;
  profile: UserProfile;
}

/**
 * The profile that applied on `dateISO`.
 *
 * Falls back to the current profile, which is correct both for today and for
 * anyone who has never edited anything.
 */
export const profileForDate = (
  current: UserProfile,
  history: ProfileSnapshot[] | undefined,
  dateISO: string,
): UserProfile => {
  const sorted = [...(history ?? [])]
    .filter((s) => s?.until && s.profile)
    .sort((a, b) => a.until.localeCompare(b.until));

  // The earliest snapshot whose window still contains this date.
  for (const snapshot of sorted) {
    if (dateISO < snapshot.until) return snapshot.profile;
  }
  return current;
};

/**
 * Record that `previous` has been superseded as of `effectiveFrom`.
 *
 * Editing twice in one day must not create two entries: the second edit never
 * governed a past day, so pushing it would make the first edit's profile apply
 * to days it never covered.
 */
export const recordProfileChange = (
  history: ProfileSnapshot[] | undefined,
  previous: UserProfile,
  effectiveFrom: string,
): ProfileSnapshot[] => {
  const existing = history ?? [];
  if (existing.some((s) => s.until === effectiveFrom)) return existing;
  return [...existing, { until: effectiveFrom, profile: previous }];
};

/** Fields whose change alters the numbers, and so needs a snapshot. */
const TARGET_FIELDS: (keyof UserProfile)[] = [
  'age', 'gender', 'heightCm', 'weightKg', 'activityLevel', 'goal', 'proteinPerKg',
  // dailySteps OVERRIDES activityLevel in calculateMetrics, so it moves every
  // calorie target. Leaving it out meant a steps change silently re-scored
  // every day already logged, which is the exact thing this file prevents.
  'dailySteps',
];

/**
 * Does this edit actually change any target?
 *
 * Renaming yourself or switching kg to lbs must not fork the history — an
 * entry per cosmetic edit would grow the synced blob and make every past day
 * resolve through a chain of identical profiles.
 */
export const affectsTargets = (before: UserProfile, after: UserProfile): boolean =>
  TARGET_FIELDS.some((field) => before?.[field] !== after?.[field]);
