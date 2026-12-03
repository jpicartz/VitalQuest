import React, { useState, useCallback } from 'react';
import { GamificationState, UserProfile } from '../types';
import { PlanDisplay } from './PlanDisplay';
import { Button } from './ui/Button';
import { NutritionTracker } from './NutritionTracker';
import { BADGE_MAP } from '../data/badgeDefinitions';
import { ScoreRing } from './ui/ScoreRing';
import { Modal } from './ui/Modal';
import { GoalPanel } from './GoalPanel';
import { AvatarPanel } from './panels/AvatarPanel';
import { WeightPanel } from './panels/WeightPanel';
import { ExercisePanel } from './panels/ExercisePanel';
import { AchievementsPanel } from './panels/AchievementsPanel';
import { StatsPanel } from './panels/StatsPanel';
import { UnitPreference } from './panels/UnitPreference';
import { SyncPanel } from './panels/SyncPanel';
import { EditProfilePanel } from './panels/EditProfilePanel';
import { CoachTabPanel } from './panels/CoachTabPanel';
import { SegmentedControl } from './ui/SegmentedControl';
import { useProfile } from '../contexts/ProfileContext';
import { useTargets } from '../contexts/useTargets';
import { useLogs } from '../contexts/LogsContext';
import { AVATAR_ACHIEVEMENTS } from '../utils/avatar';
import {
  IconFlame, IconApple, IconBowl, IconHeartbeat, IconTargetArrow,
  IconMessageCircle, IconUserCircle, IconX,
} from '@tabler/icons-react';

interface DashboardProps {
  // Gamification stays prop-drilled on purpose: two readers, and a context for
  // it would be abstraction without a problem to solve.
  gamification: GamificationState;
  onUpdateGamification: (newState: GamificationState, questsCompletedDelta?: number) => void;
  onReset: () => void;
  /** One pull-merge-push cycle; resolves with what arrived from the other device. */
  onSync: (code: string) => Promise<{ added: number }>;
  /** Applies a profile edit from today forward. */
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
}

export type TabId = 'today' | 'body' | 'goal' | 'coach';

/** Four destinations. Each answers one question; see the surface inventory. */
const TABS: { id: TabId; label: string; Icon: typeof IconBowl }[] = [
  { id: 'today', label: 'Today',  Icon: IconBowl },     // what did I eat
  { id: 'body',  label: 'Body',   Icon: IconHeartbeat },// what did it do
  { id: 'goal',  label: 'Goal',   Icon: IconTargetArrow },// where am I heading
  { id: 'coach', label: 'Coach',  Icon: IconMessageCircle },// ask why
];

export const Dashboard: React.FC<DashboardProps> = ({
  gamification,
  onUpdateGamification,
  onReset,
  onSync,
  onUpdateProfile,
}) => {
  const { plan } = useProfile();
  // The header's denominator is a target, so it follows the same source as
  // every other target rather than raw maintenance.
  const targets = useTargets();
  // The shell needs only today's calorie total; every panel reads its own data.
  const { foodLogs } = useLogs();
  const [activeTab, setActiveTab] = useState<TabId>('today');
  const [showProfile, setShowProfile] = useState(false);
  const [showStartOverConfirm, setShowStartOverConfirm] = useState(false);

  /**
   * Credit an avatar achievement.
   *
   * This replaces completeQuest, which was the app's main XP source — removing
   * the quest checklist without it would have frozen levels for anyone who only
   * logs food, and made the `first-steps` and `quest-master` badges
   * permanently unreachable.
   *
   * It keeps writing to `completedQuestIds` on purpose: that field already
   * resets daily via resetQuestsIfNewDay, so "once per day" needs no new
   * persistence and no schema migration for existing users.
   */
  const awardAchievement = useCallback((achievements: { id: string; xp: number }[]) => {
    // Applied as ONE update. Calling this per achievement computed each new
    // state from the same stale `gamification`, so awards landing together
    // overwrote each other and a perfect day paid 65 XP instead of 120.
    const fresh = achievements.filter((a) => !gamification.completedQuestIds.includes(a.id));
    if (fresh.length === 0) return;

    const newXp = gamification.xp + fresh.reduce((sum, a) => sum + a.xp, 0);
    const newState: GamificationState = {
      ...gamification,
      xp: newXp,
      level: Math.floor(newXp / 100) + 1,
      completedQuestIds: [...gamification.completedQuestIds, ...fresh.map((a) => a.id)],
    };
    onUpdateGamification(newState, fresh.length);
  }, [gamification, onUpdateGamification]);




  const caloriesConsumed = foodLogs.reduce((acc, l) => acc + (Number(l.food.calories) || 0), 0);




  return (
    <div className="max-w-7xl mx-auto p-4 md:p-6 pb-28 lg:pb-20">
      {/* Header */}
      <header className="relative flex flex-col sm:flex-row items-center gap-5 bg-card rounded-card border border-edge shadow-e1 p-5 mb-5 animate-fade-in">
        <div className="flex items-center gap-4 w-full sm:w-auto">
          <ScoreRing value={gamification.xp % 100} max={100} size={88} centerValue={gamification.level} label="Level" colorClass="text-nutri" />
          <div>
            <div className="nums text-2xl font-bold text-fg leading-none">
              {gamification.xp} <span className="text-base font-semibold text-fg-soft">XP</span>
            </div>
            <p className="text-sm text-fg-soft mt-1.5">{100 - (gamification.xp % 100)} to level {gamification.level + 1}</p>
          </div>
        </div>
        <div className="flex gap-3 w-full sm:w-auto sm:ml-auto">
          <div className="flex-1 sm:flex-none flex items-center gap-2.5 bg-raised rounded-tile px-4 py-2.5">
            <IconFlame size={20} className="text-spark" />
            <div>
              <div className="nums text-lg font-bold text-fg leading-none">{gamification.streak}</div>
              <div className="text-[11px] text-fg-soft">day streak</div>
            </div>
          </div>
          <div className="flex-1 sm:flex-none flex items-center gap-2.5 bg-raised rounded-tile px-4 py-2.5">
            <IconApple size={20} className="text-nutri" />
            <div>
              <div className="nums text-lg font-bold text-fg leading-none">
                {Math.round(caloriesConsumed)}<span className="text-xs font-normal text-fg-soft"> / {targets.calories}</span>
              </div>
              <div className="text-[11px] text-fg-soft">kcal eaten</div>
            </div>
          </div>
        </div>
        {/* Stacked mobile header left this on a centred row of its own, reading
            as an orphan. Anchored top-right there; back in flow from sm up. */}
        <button
          onClick={() => setShowProfile(true)}
          aria-label="Open profile, plan and achievements"
          className="absolute top-4 right-4 sm:static shrink-0 w-10 h-10 rounded-control flex items-center justify-center text-fg-soft hover:bg-raised hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          <IconUserCircle size={22} />
        </button>
      </header>

      {/* Badges row */}
      {gamification.badges.length > 0 && (
        <div className="flex gap-2 flex-wrap mb-4 animate-fade-in">
          {gamification.badges.map(id => {
            const b = BADGE_MAP[id];
            if (!b) return null;
            return (
              <span
                key={id}
                title={b.description}
                className="inline-flex items-center gap-1.5 bg-spark/10 border border-spark/25 text-fg text-xs font-semibold px-3 py-1.5 rounded-full"
              >
                <b.Icon size={14} className="text-spark" /> {b.title}
              </span>
            );
          })}
        </div>
      )}

      {/* Four destinations, one job each. See docs/v2-surface-inventory.md.
          Below `lg` this is pinned to the bottom of the viewport: on a phone
          the top of the screen is the hardest place to reach one-handed, and
          this app's whole point on mobile is logging something in ten seconds.
          It is still the same tablist with the same roles, so every test that
          finds a tab by role keeps passing — only the position changed. */}
      <SegmentedControl<TabId>
        role="tablist"
        label="Main navigation"
        value={activeTab}
        onChange={setActiveTab}
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 gap-1 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-card/95 backdrop-blur border-t border-edge
                   lg:static lg:z-auto lg:mb-6 lg:bg-raised lg:p-1 lg:pb-1 lg:rounded-control lg:border-0 lg:w-fit lg:backdrop-blur-none"
        segmentClassName="relative flex flex-col sm:inline-flex sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 px-1 sm:px-4 py-2 rounded-[8px] font-semibold text-[11px] sm:text-sm whitespace-nowrap"
        segments={TABS.map(({ id, label, Icon }) => {
          const remaining = AVATAR_ACHIEVEMENTS.length - gamification.completedQuestIds.length;
          return {
            value: id,
            label: (
              <>
                <Icon size={16} className="shrink-0" />
                {label}
                {id === 'goal' && remaining > 0 && (
                  <span className="nums absolute top-0.5 right-1 sm:static sm:ml-0.5 bg-nutri-strong text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">{remaining}</span>
                )}
              </>
            ),
          };
        })}
      />

      {/* ── Today: log what I ate ── */}
      {activeTab === 'today' && (
        <NutritionTracker view="log" />
      )}

      {/* ── Body: understand what it did ── */}
      {activeTab === 'body' && (
        <NutritionTracker view="analysis" />
      )}

      {/* ── Goal: where I'm heading and what to do now ── */}
      {/* Two columns from lg up. `items-start` matters: without it the grid
          stretches every card to its tallest sibling, and a short panel grows a
          block of dead space instead of ending where it ends. */}
      {activeTab === 'goal' && (
        <div className="animate-fade-in space-y-5 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start">
          {/* All safety refusals live in goalProjection, not in a prompt. */}
          <GoalPanel />

          <div className="space-y-5 lg:row-span-2">
            <WeightPanel />
            <ExercisePanel />
          </div>

          {/* The character replaced the quest checklist. Same slot, same XP,
              but it reads from what was actually logged rather than asking the
              user to tick a box the app could have checked itself. */}
          <AvatarPanel gamification={gamification} onAward={awardAchievement} />

          {/* Trend charts + AI weekly insights (was the Trends sub-tab).
              Spans both columns: the charts need the width more than anything
              beside them would. */}
          <div className="lg:col-span-2">
            <NutritionTracker view="trends" />
          </div>
        </div>
      )}

      {/* ── Coach: ask why ── */}
      {activeTab === 'coach' && (
        <div className="animate-fade-in">
          <CoachTabPanel />
        </div>
      )}

      {/* Profile sheet: everything that is not a daily destination.
          PlanDisplay lives HERE, not inside Goal — it carries the AI
          safetyDisclaimer, per-supplement cautions and the isFallback banner,
          and burying the medical-safety surface in a weight tab weakens it. */}
      {showProfile && (
        <Modal
          onClose={() => setShowProfile(false)}
          labelledBy="profile-title"
          className="bg-card rounded-modal p-6 max-w-2xl w-full shadow-e3 max-h-[85vh] overflow-y-auto"
        >
          <div className="flex justify-between items-start gap-3 mb-5">
            <h3 id="profile-title" className="text-2xl font-bold text-fg">Your Plan &amp; Progress</h3>
            <button onClick={() => setShowProfile(false)} aria-label="Close" className="text-fg-mute hover:text-fg p-1">
              <IconX size={20} />
            </button>
          </div>

          <div className="space-y-6">
            <EditProfilePanel onSave={onUpdateProfile} />
            <PlanDisplay plan={plan} />
            <AchievementsPanel gamification={gamification} />
            <StatsPanel gamification={gamification} />
            <UnitPreference />
            <SyncPanel onSync={onSync} />

            <div className="pt-2 text-center">
              <Button
                variant="ghost"
                onClick={() => { setShowProfile(false); setShowStartOverConfirm(true); }}
                className="text-fg-mute text-sm"
              >
                Start Over
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {showStartOverConfirm && (
        <Modal
          onClose={() => setShowStartOverConfirm(false)}
          labelledBy="startover-modal-title"
          className="bg-card rounded-modal p-6 max-w-sm w-full shadow-e3 space-y-4"
        >
            <h3 id="startover-modal-title" className="text-xl font-bold text-fg">Start Over?</h3>
            <p className="text-sm text-fg-soft">All your data will be permanently deleted.</p>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1" onClick={() => setShowStartOverConfirm(false)}>Cancel</Button>
              <Button variant="primary" className="flex-1 bg-fat hover:brightness-105" onClick={onReset}>Yes, Start Over</Button>
            </div>
        </Modal>
      )}
    </div>
  );
};
