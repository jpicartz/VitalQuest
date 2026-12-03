import React, { useState } from 'react';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { useProfile } from '../../contexts/ProfileContext';
import { ActivityLevel, Goal, UserProfile } from '../../types';
import { proteinPerKg, calculateMetrics } from '../../utils/metricsUtils';
import { LBS_PER_KG } from '../../utils/units';
import { IconAdjustments, IconAlertTriangle } from '@tabler/icons-react';

interface EditProfilePanelProps {
  onSave: (patch: Partial<UserProfile>) => void;
}

/**
 * Change the things that drive your numbers.
 *
 * Until now the only editable parts of a profile were weight and the display
 * unit — activity, goal, age, height and sex were frozen at onboarding, so the
 * only way to reflect a changed life was Start Over.
 *
 * Changes take effect from today forward. Past days keep the targets they were
 * logged against; see utils/profileHistory.ts.
 */
export const EditProfilePanel: React.FC<EditProfilePanelProps> = ({ onSave }) => {
  const { profile } = useProfile();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<UserProfile>(profile);
  const [customProtein, setCustomProtein] = useState(profile.proteinPerKg !== undefined);
  const [error, setError] = useState<string | null>(null);

  const lbs = profile.weightUnit === 'lbs';
  /** The override is entered in the user's own unit and stored per kg. */
  const perDisplayUnit = (perKg: number) => (lbs ? perKg / LBS_PER_KG : perKg);
  const toPerKg = (entered: number) => (lbs ? entered * LBS_PER_KG : entered);

  const steps = Number(draft.dailySteps);
  const stepsDrive = Number.isFinite(steps) && steps > 0;
  // calculateMetrics takes activity from dailySteps when one is set, so the
  // dropdown stops mattering. Showing the resulting number makes that
  // visible instead of leaving the user to wonder why nothing moved.
  const maintenance = (() => {
    try { return calculateMetrics(draft).tdee; } catch { return 0; }
  })();

  const effectivePerKg = customProtein
    ? Number(draft.proteinPerKg) || 0
    : proteinPerKg({ ...draft, proteinPerKg: undefined });
  const proteinGrams = Math.round((Number(draft.weightKg) || 0) * effectivePerKg);

  const set = <K extends keyof UserProfile>(key: K, value: UserProfile[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setError(null);
  };

  const save = () => {
    const age = Number(draft.age);
    const height = Number(draft.heightCm);
    // Same bounds onboarding enforces. A negative height produced negative
    // calorie targets before those were added.
    if (!Number.isFinite(age) || age < 13 || age > 110) {
      setError('Age must be between 13 and 110.'); return;
    }
    if (!Number.isFinite(height) || height < 100 || height > 250) {
      setError('Height must be between 100 and 250 cm.'); return;
    }
    const stepsValue = draft.dailySteps;
    if (stepsValue !== undefined) {
      const n = Number(stepsValue);
      if (!Number.isFinite(n) || n < 0 || n > 50000) {
        setError('Daily steps must be between 0 and 50,000, or blank.'); return;
      }
    }
    if (customProtein) {
      const perKg = Number(draft.proteinPerKg);
      if (!Number.isFinite(perKg) || perKg <= 0 || perKg > 4) {
        setError(`Protein must be between 0 and ${lbs ? '1.8 g/lb' : '4 g/kg'}.`); return;
      }
    }
    onSave({
      age, heightCm: height,
      gender: draft.gender,
      activityLevel: draft.activityLevel,
      dailySteps: draft.dailySteps === undefined ? undefined : Number(draft.dailySteps),
      goal: draft.goal,
      proteinPerKg: customProtein ? Number(draft.proteinPerKg) : undefined,
    });
    setOpen(false);
  };

  if (!open) {
    return (
      <section className="bg-raised rounded-tile p-5 border border-edge">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="inline-flex items-center gap-2 font-display font-bold text-fg">
              <IconAdjustments size={18} className="text-nutri" /> Your details
            </h4>
            <p className="text-sm text-fg-soft mt-1.5 leading-snug">
              {profile.dailySteps
                ? `${Number(profile.dailySteps).toLocaleString()} steps/day`
                : profile.activityLevel.replace(/\s*\(.*\)/, '')} · {profile.goal} ·{' '}
              {Math.round((Number(profile.weightKg) || 0) * proteinPerKg(profile))}g protein
            </p>
          </div>
          <Button variant="outline" onClick={() => { setDraft(profile); setOpen(true); }}>Edit</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-raised rounded-tile p-5 border border-edge space-y-4">
      <h4 className="inline-flex items-center gap-2 font-display font-bold text-fg">
        <IconAdjustments size={18} className="text-nutri" /> Your details
      </h4>

      <label className="block" htmlFor="edit-activity">
        <span className="text-xs font-semibold uppercase tracking-widest text-fg-mute">Activity</span>
        <select
          id="edit-activity"
          value={draft.activityLevel}
          onChange={(e) => set('activityLevel', e.target.value as ActivityLevel)}
          className="mt-1.5 w-full bg-card border border-edge rounded-control px-3 py-2.5 text-sm text-fg
                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri"
        >
          {Object.values(ActivityLevel).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>

      <div>
        <Field
          label="Average daily steps (optional)"
          id="edit-steps" type="number" inputMode="numeric"
          value={draft.dailySteps === undefined ? '' : String(draft.dailySteps)}
          onChange={(e) => {
            const raw = e.target.value.trim();
            set('dailySteps', raw === '' ? undefined : Number(raw));
          }}
          placeholder="Leave blank to use the activity level above"
        />
        <p className={`text-xs mt-1.5 leading-snug ${stepsDrive ? 'text-spark' : 'text-fg-mute'}`}>
          {stepsDrive
            ? `Using your step count — the activity level above is ignored while this is set. Maintenance: ${maintenance.toLocaleString()} kcal.`
            : `Using the activity level above. Maintenance: ${maintenance.toLocaleString()} kcal.`}
        </p>
      </div>

      <label className="block" htmlFor="edit-goal">
        <span className="text-xs font-semibold uppercase tracking-widest text-fg-mute">Goal</span>
        <select
          id="edit-goal"
          value={draft.goal}
          onChange={(e) => set('goal', e.target.value as Goal)}
          className="mt-1.5 w-full bg-card border border-edge rounded-control px-3 py-2.5 text-sm text-fg
                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri"
        >
          {Object.values(Goal).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Age" id="edit-age" type="number" inputMode="numeric"
          value={String(draft.age ?? '')} onChange={(e) => set('age', Number(e.target.value))} />
        <Field label="Height (cm)" id="edit-height" type="number" inputMode="numeric"
          value={String(draft.heightCm ?? '')} onChange={(e) => set('heightCm', Number(e.target.value))} />
      </div>

      <div className="border-t border-edge pt-4">
        <label className="flex items-start gap-2.5 cursor-pointer" htmlFor="edit-custom-protein">
          <input
            id="edit-custom-protein"
            type="checkbox"
            checked={customProtein}
            onChange={(e) => {
              setCustomProtein(e.target.checked);
              set('proteinPerKg', e.target.checked
                ? Number(proteinPerKg({ ...draft, proteinPerKg: undefined }).toFixed(2))
                : undefined);
            }}
            className="mt-0.5 accent-nutri"
          />
          <span className="text-sm text-fg">
            Set my own protein target
            <span className="block text-xs text-fg-mute mt-0.5">
              Otherwise it follows your goal — higher in a deficit, where it protects muscle.
            </span>
          </span>
        </label>

        {customProtein && (
          <div className="mt-3 flex items-end gap-3">
            <Field
              label={lbs ? 'Protein (g per lb)' : 'Protein (g per kg)'}
              id="edit-protein" type="number" step="0.1" inputMode="decimal"
              value={String(Math.round(perDisplayUnit(Number(draft.proteinPerKg) || 0) * 100) / 100)}
              onChange={(e) => set('proteinPerKg', toPerKg(Number(e.target.value)))}
            />
            <p className="nums text-sm text-fg-soft pb-2.5 whitespace-nowrap">= {proteinGrams}g/day</p>
          </div>
        )}
      </div>

      <p className="text-xs text-fg-mute leading-snug">
        Changes apply from today onward. Days you have already logged keep the
        targets they were measured against.
      </p>

      {error && (
        <p role="alert" className="inline-flex items-start gap-1.5 text-sm text-fat">
          <IconAlertTriangle size={15} className="mt-0.5 shrink-0" /> {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button variant="primary" onClick={save}>Save changes</Button>
        <Button variant="ghost" onClick={() => { setOpen(false); setError(null); }}>Cancel</Button>
      </div>
    </section>
  );
};
