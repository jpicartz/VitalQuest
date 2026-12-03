import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditProfilePanel } from './EditProfilePanel';
import { renderWithApp } from '../../test/renderWithApp';
import { aProfile } from '../../test/fixtures';
import { ActivityLevel, Goal } from '../../types';

const open = async (profile = aProfile()) => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  renderWithApp(<EditProfilePanel onSave={onSave} />, { profile });
  await user.click(screen.getByRole('button', { name: /edit/i }));
  return { user, onSave };
};

describe('editing the things that drive your numbers', () => {
  it('summarises the current settings before opening', () => {
    renderWithApp(<EditProfilePanel onSave={vi.fn()} />, {
      profile: aProfile({ weightKg: 80, goal: Goal.FatLoss, activityLevel: ActivityLevel.VeryActive }),
    });
    // 80kg at 2.2 g/kg for a deficit.
    expect(screen.getByText(/176g protein/)).toBeInTheDocument();
  });

  it('saves a changed activity level', async () => {
    const { user, onSave } = await open();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Activity' }), ActivityLevel.ExtraActive);
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ activityLevel: ActivityLevel.ExtraActive }));
  });

  it('saves a changed goal', async () => {
    const { user, onSave } = await open();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), Goal.MuscleGain);
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ goal: Goal.MuscleGain }));
  });

  it('sends no protein override unless one was asked for', async () => {
    const { user, onSave } = await open();
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave.mock.calls[0][0].proteinPerKg).toBeUndefined();
  });

  it('stores a custom protein target in g/kg even when entered in g/lb', async () => {
    // kg is the only stored unit, converted at the edges — the same rule
    // bodyweight already follows.
    const { user, onSave } = await open(aProfile({ weightUnit: 'lbs', weightKg: 72.6 }));
    await user.click(screen.getByRole('checkbox'));
    const field = screen.getByRole('spinbutton', { name: /protein/i });
    await user.clear(field);
    await user.type(field, '1');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    // 1 g/lb is 2.2 g/kg.
    expect(onSave.mock.calls[0][0].proteinPerKg).toBeCloseTo(2.2, 1);
  });

  it('rejects an impossible age rather than producing a nonsense target', async () => {
    const { user, onSave } = await open();
    const age = screen.getByRole('spinbutton', { name: 'Age' });
    await user.clear(age);
    await user.type(age, '3');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/13 and 110/);
  });

  it('rejects an impossible height', async () => {
    const { user, onSave } = await open();
    const height = screen.getByRole('spinbutton', { name: /height/i });
    await user.clear(height);
    await user.type(height, '40');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/100 and 250/);
  });

  it('says that past days are not rewritten', async () => {
    await open();
    expect(screen.getByText(/keep the targets they were measured against/i)).toBeInTheDocument();
  });

  it('discards the draft on cancel', async () => {
    const { user, onSave } = await open();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), Goal.MuscleGain);
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('daily steps, which override the activity level', () => {
  it('saves a step count', async () => {
    const { user, onSave } = await open();
    await user.type(screen.getByRole('spinbutton', { name: /steps/i }), '12000');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ dailySteps: 12000 }));
  });

  it('says plainly that the activity dropdown is being ignored', async () => {
    // Without this the user changes Activity, saves, and nothing moves —
    // calculateMetrics takes activity from dailySteps whenever one is set.
    const { user } = await open(aProfile({ dailySteps: undefined }));
    await user.type(screen.getByRole('spinbutton', { name: /steps/i }), '12000');
    expect(screen.getByText(/activity level above is ignored/i)).toBeInTheDocument();
  });

  it('says which input is driving the number when steps are blank', async () => {
    await open(aProfile({ dailySteps: undefined }));
    expect(screen.getByText(/Using the activity level above/i)).toBeInTheDocument();
  });

  it('clears back to the activity level when emptied', async () => {
    const { user, onSave } = await open(aProfile({ dailySteps: 12000 }));
    await user.clear(screen.getByRole('spinbutton', { name: /steps/i }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave.mock.calls[0][0].dailySteps).toBeUndefined();
  });

  it('rejects an impossible step count', async () => {
    const { user, onSave } = await open();
    await user.type(screen.getByRole('spinbutton', { name: /steps/i }), '900000');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/50,000/);
  });

  it('shows the maintenance figure that results', async () => {
    await open(aProfile({ weightKg: 80, heightCm: 180, age: 30 }));
    expect(screen.getByText(/Maintenance: [\d,]+ kcal/)).toBeInTheDocument();
  });

  it('summarises steps rather than the activity level when both are set', () => {
    renderWithApp(<EditProfilePanel onSave={vi.fn()} />, {
      profile: aProfile({ dailySteps: 12000, activityLevel: ActivityLevel.Sedentary }),
    });
    expect(screen.getByText(/12,000 steps\/day/)).toBeInTheDocument();
    expect(screen.queryByText(/Sedentary/)).not.toBeInTheDocument();
  });
});
