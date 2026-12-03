import { describe, it, expect } from 'vitest';
import { profileForDate, recordProfileChange, affectsTargets, ProfileSnapshot } from './profileHistory';
import { aProfile } from '../test/fixtures';
import { ActivityLevel, Goal } from '../types';

const sedentary = aProfile({ activityLevel: ActivityLevel.Sedentary });
const active = aProfile({ activityLevel: ActivityLevel.VeryActive });

describe('profileForDate', () => {
  const history: ProfileSnapshot[] = [{ until: '2026-06-01', profile: sedentary }];

  it('uses the superseded profile for days before the change', () => {
    expect(profileForDate(active, history, '2026-05-31')).toBe(sedentary);
  });

  it('uses the current profile from the change day onward', () => {
    expect(profileForDate(active, history, '2026-06-01')).toBe(active);
    expect(profileForDate(active, history, '2026-12-25')).toBe(active);
  });

  it('uses the current profile when nothing was ever edited', () => {
    // Every existing user is in this state, so it must behave exactly as
    // before the feature existed.
    expect(profileForDate(active, [], '2026-01-01')).toBe(active);
    expect(profileForDate(active, undefined, '2026-01-01')).toBe(active);
  });

  it('walks several changes in order', () => {
    const middle = aProfile({ activityLevel: ActivityLevel.Light });
    const many: ProfileSnapshot[] = [
      { until: '2026-09-01', profile: middle },
      { until: '2026-03-01', profile: sedentary },
    ];
    expect(profileForDate(active, many, '2026-02-01')).toBe(sedentary);
    expect(profileForDate(active, many, '2026-05-01')).toBe(middle);
    expect(profileForDate(active, many, '2026-10-01')).toBe(active);
  });

  it('ignores malformed entries rather than throwing', () => {
    const broken = [
      { until: '', profile: sedentary },
      { until: '2026-06-01' } as ProfileSnapshot,
    ];
    expect(profileForDate(active, broken, '2026-01-01')).toBe(active);
  });
});

describe('recordProfileChange', () => {
  it('stores the profile being replaced, not the new one', () => {
    // The entry describes the PAST, so it must hold what was in force then.
    const out = recordProfileChange([], sedentary, '2026-06-01');
    expect(out).toEqual([{ until: '2026-06-01', profile: sedentary }]);
  });

  it('does not fork the history when edited twice in one day', () => {
    // A second edit today never governed a past day. Recording it would make
    // the first edit's profile apply to days it never covered.
    const once = recordProfileChange([], sedentary, '2026-06-01');
    const twice = recordProfileChange(once, active, '2026-06-01');
    expect(twice).toHaveLength(1);
    expect(twice[0].profile).toBe(sedentary);
  });

  it('appends a genuinely later change', () => {
    const first = recordProfileChange([], sedentary, '2026-06-01');
    const second = recordProfileChange(first, active, '2026-09-01');
    expect(second).toHaveLength(2);
  });
});

describe('affectsTargets', () => {
  it.each([
    ['activity', { activityLevel: ActivityLevel.ExtraActive }],
    ['goal', { goal: Goal.MuscleGain }],
    ['age', { age: 55 }],
    ['height', { heightCm: 150 }],
    ['weight', { weightKg: 95 }],
    ['protein override', { proteinPerKg: 2.6 }],
  ])('is true when %s changes', (_label, patch) => {
    expect(affectsTargets(sedentary, aProfile({ ...sedentary, ...patch }))).toBe(true);
  });

  it('is false for a cosmetic change', () => {
    // A snapshot per unit toggle would grow the synced blob and make every
    // past day resolve through a chain of identical profiles.
    expect(affectsTargets(sedentary, aProfile({ ...sedentary, weightUnit: 'lbs' }))).toBe(false);
    expect(affectsTargets(sedentary, aProfile({ ...sedentary, dietaryRestrictions: [] }))).toBe(false);
  });
});

describe('daily steps are a target change', () => {
  it('snapshots when steps change', () => {
    // Steps override activityLevel entirely in calculateMetrics, so they move
    // every calorie target. Omitting them silently re-scored logged days.
    expect(affectsTargets(sedentary, aProfile({ ...sedentary, dailySteps: 12000 }))).toBe(true);
  });

  it('snapshots when steps are cleared back to the activity level', () => {
    const withSteps = aProfile({ ...sedentary, dailySteps: 12000 });
    expect(affectsTargets(withSteps, aProfile({ ...withSteps, dailySteps: undefined }))).toBe(true);
  });
});
