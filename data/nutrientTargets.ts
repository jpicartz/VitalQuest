import { Gender, UserProfile } from '../types';
import { NUTRIENT_INFO } from './nutrientData';

/**
 * Micronutrient targets for a specific person.
 *
 * `NUTRIENT_INFO.targetVal` holds the FDA **Daily Value** — the single number
 * printed on a nutrition label. That is a coherent standard and the app was
 * right to label it "% DV", but it is deliberately one-size-fits-all: the DV is
 * generally set near the highest requirement across all groups so a label never
 * understates anyone's needs.
 *
 * Used as a personal target it is wrong in both directions, and iron is the
 * clearest case: the DV is 18 mg, which is the requirement for a menstruating
 * woman. An adult man needs 8 mg. Scored against the DV he needs **2.25x his
 * actual requirement** to reach 100%, so he reads as chronically deficient in
 * iron no matter what he eats, and the app's "most missed nutrients" quietly
 * tells him to fix a problem he does not have.
 *
 * These are the DRI values (RDA where one exists, AI otherwise) for adults,
 * from the NIH Office of Dietary Supplements tables. Only nutrients that
 * actually differ by sex or age appear here; everything else keeps its
 * NUTRIENT_INFO value, which is already the right number for both.
 */

interface DemographicTarget {
  male: number;
  female: number;
  /** Optional overrides that apply from this age upward. */
  from51?: { male: number; female: number };
}

const BY_DEMOGRAPHIC: Record<string, DemographicTarget> = {
  // The one that matters most. Requirement drops sharply after menopause,
  // which is why the 51+ female figure matches the male one.
  'Iron':             { male: 8,    female: 18,  from51: { male: 8, female: 8 } },
  'Vitamin A':        { male: 900,  female: 700 },
  'Vitamin C':        { male: 90,   female: 75 },
  'Vitamin K':        { male: 120,  female: 90 },
  'Thiamin':          { male: 1.2,  female: 1.1 },
  'Riboflavin':       { male: 1.3,  female: 1.1 },
  'Niacin':           { male: 16,   female: 14 },
  'Vitamin B6':       { male: 1.3,  female: 1.3, from51: { male: 1.7, female: 1.5 } },
  'Choline':          { male: 550,  female: 425 },
  'Magnesium':        { male: 400,  female: 310, from51: { male: 420, female: 320 } },
  'Zinc':             { male: 11,   female: 8 },
  'Manganese':        { male: 2.3,  female: 1.8 },
  'Potassium':        { male: 3400, female: 2600 },
  'Fiber':            { male: 38,   female: 25,  from51: { male: 30, female: 21 } },
  'Omega-3':          { male: 1.6,  female: 1.1 },
  // Not sex-dependent, but the DV (1300 mg) is the adolescent figure; adults
  // 19-50 need 1000 mg, rising again at 51 for women and 71 for everyone.
  'Calcium':          { male: 1000, female: 1000, from51: { male: 1000, female: 1200 } },
  // DV is 1250 mg, which is also the adolescent value. Adults need 700 mg.
  'Phosphorus':       { male: 700,  female: 700 },
  // DV is 20 mcg; the adult RDA is 15 mcg, rising to 20 at 71.
  'Vitamin D':        { male: 15,   female: 15 },
};

/**
 * The target for one nutrient, for this person.
 *
 * `PreferNotToSay` takes the HIGHER of the two, deliberately. The alternative
 * is to pick one, and under-stating a requirement for someone who declined to
 * answer is the worse error — it would tell them they are fine when they may
 * not be. The same reasoning the DV itself uses.
 */
export const targetFor = (nutrient: string, profile?: UserProfile): number => {
  const base = NUTRIENT_INFO[nutrient]?.targetVal ?? 0;
  const demo = BY_DEMOGRAPHIC[nutrient];
  if (!demo || !profile) return base;

  // Ceilings (sodium, sugar) are limits, not requirements, and are not in this
  // table — but guard anyway so a future entry cannot silently personalise one.
  if (NUTRIENT_INFO[nutrient]?.direction === 'ceiling') return base;

  const age = Number(profile.age);
  const band = Number.isFinite(age) && age >= 51 && demo.from51 ? demo.from51 : demo;

  switch (profile.gender) {
    case Gender.Male:   return band.male;
    case Gender.Female: return band.female;
    default:            return Math.max(band.male, band.female);
  }
};

/** Every tracked nutrient's target for this person, keyed by nutrient. */
export const targetsFor = (profile?: UserProfile): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const nutrient of Object.keys(NUTRIENT_INFO)) {
    const target = targetFor(nutrient, profile);
    if (target > 0) out[nutrient] = target;
  }
  return out;
};

/** True when this person's target differs from the label Daily Value. */
export const differsFromDV = (nutrient: string, profile?: UserProfile): boolean =>
  targetFor(nutrient, profile) !== (NUTRIENT_INFO[nutrient]?.targetVal ?? 0);
