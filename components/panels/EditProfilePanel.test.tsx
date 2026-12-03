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
    const age = screen.getByRole('spinbutton', { name: /age/i });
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
