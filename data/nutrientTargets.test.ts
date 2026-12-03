import { describe, it, expect } from 'vitest';
import { targetFor, targetsFor, differsFromDV } from './nutrientTargets';
import { NUTRIENT_INFO, MICRO_KEYS } from './nutrientData';
import { aProfile } from '../test/fixtures';
import { Gender } from '../types';

const person = (gender: Gender, age = 30) => aProfile({ gender, age });

describe('iron, the reason this exists', () => {
  it('uses 8mg for an adult man, not the 18mg label value', () => {
    // The DV is a menstruating woman's requirement. Scored against it, a man
    // needs 2.25x what he actually needs to reach 100%, so he reads as
    // chronically deficient and "most missed nutrients" sends him after a
    // problem he does not have.
    expect(targetFor('Iron', person(Gender.Male))).toBe(8);
    expect(NUTRIENT_INFO.Iron.targetVal).toBe(18);
  });

  it('keeps 18mg for a woman of reproductive age', () => {
    expect(targetFor('Iron', person(Gender.Female, 30))).toBe(18);
  });

  it('drops to 8mg for a woman over 51', () => {
    expect(targetFor('Iron', person(Gender.Female, 55))).toBe(8);
  });
});

describe('age bands', () => {
  it.each([
    ['Magnesium', Gender.Male, 30, 400], ['Magnesium', Gender.Male, 55, 420],
    ['Calcium', Gender.Female, 30, 1000], ['Calcium', Gender.Female, 55, 1200],
    ['Vitamin B6', Gender.Male, 30, 1.3], ['Vitamin B6', Gender.Male, 55, 1.7],
    ['Fiber', Gender.Male, 30, 38], ['Fiber', Gender.Male, 55, 30],
  ])('%s for a %s aged %i is %i', (nutrient, gender, age, expected) => {
    expect(targetFor(nutrient as string, person(gender as Gender, age as number))).toBe(expected);
  });

  it('treats a missing or malformed age as the younger band', () => {
    for (const age of [undefined, NaN, 'x']) {
      const p = aProfile({ gender: Gender.Male, age: age as number });
      expect(targetFor('Magnesium', p)).toBe(400);
    }
  });
});

describe('when sex is not given', () => {
  it('takes the higher of the two rather than guessing', () => {
    // Understating a requirement for someone who declined to answer is the
    // worse error: it tells them they are fine when they may not be.
    expect(targetFor('Iron', person(Gender.PreferNotToSay))).toBe(18);
    expect(targetFor('Vitamin C', person(Gender.PreferNotToSay))).toBe(90);
    expect(targetFor('Fiber', person(Gender.PreferNotToSay))).toBe(38);
  });
});

describe('nutrients that are not personalised', () => {
  it('keeps the shared value where sex and age do not change it', () => {
    for (const n of ['Vitamin B12', 'Folate', 'Biotin', 'Selenium', 'Iodine', 'Copper']) {
      expect(targetFor(n, person(Gender.Male))).toBe(NUTRIENT_INFO[n].targetVal);
      expect(targetFor(n, person(Gender.Female))).toBe(NUTRIENT_INFO[n].targetVal);
    }
  });

  it('never personalises a ceiling', () => {
    // Sodium and sugar are limits, not requirements. A "personalised" limit
    // would be the app deciding how much of something bad is fine for you.
    for (const n of ['Sodium', 'Sugar']) {
      expect(NUTRIENT_INFO[n].direction).toBe('ceiling');
      expect(targetFor(n, person(Gender.Male))).toBe(NUTRIENT_INFO[n].targetVal);
      expect(targetFor(n, person(Gender.Female))).toBe(NUTRIENT_INFO[n].targetVal);
    }
  });

  it('falls back to the label value with no profile at all', () => {
    for (const n of MICRO_KEYS) {
      expect(targetFor(n, undefined)).toBe(NUTRIENT_INFO[n].targetVal);
    }
  });
});

describe('the whole table stays usable', () => {
  it('gives every tracked nutrient a positive target for either sex', () => {
    for (const gender of [Gender.Male, Gender.Female, Gender.PreferNotToSay]) {
      const targets = targetsFor(person(gender));
      for (const n of MICRO_KEYS) {
        expect(targets[n], `${n} has no target for ${gender}`).toBeGreaterThan(0);
      }
    }
  });

  it('never names a nutrient the app does not track', () => {
    const targets = targetsFor(person(Gender.Male));
    for (const n of Object.keys(targets)) {
      expect(NUTRIENT_INFO[n], `${n} is not in NUTRIENT_INFO`).toBeDefined();
    }
  });

  it('reports which targets differ from the label value', () => {
    expect(differsFromDV('Iron', person(Gender.Male))).toBe(true);
    expect(differsFromDV('Iron', person(Gender.Female, 30))).toBe(false);
    expect(differsFromDV('Vitamin B12', person(Gender.Male))).toBe(false);
  });
});
