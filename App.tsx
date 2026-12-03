import React, { useState, useEffect, useCallback, useRef } from 'react';
import { readItem, writeItem, removeItem, StorageFailure } from './utils/safeStorage';
import { Onboarding } from './components/Onboarding';
import { RestoreFromSync } from './components/RestoreFromSync';
import { UpdateBanner } from './components/UpdateBanner';
import { Dashboard } from './components/Dashboard';
import { ProfileProvider } from './contexts/ProfileContext';
import { LogsProvider } from './contexts/LogsContext';
import {
  UserProfile, CalculatedMetrics, WellnessPlan, GamificationState,
  MealLog, MealType, FoodItem, WaterLog, WeightEntry, ExerciseEntry, StoredWeightGoal,
} from './types';
import { generateWellnessPlan } from './services/claudeService';
import { toISODateString, isSameISODate, timestampForISODate } from './utils/dateUtils';
import { updateStreak, resetQuestsIfNewDay } from './utils/streakUtils';
import { syncNow, savedCode, saveCode, takeCodeFromUrl } from './services/syncService';
import type { SyncData } from './utils/syncMerge';
import { recordProfileChange, affectsTargets, type ProfileSnapshot } from './utils/profileHistory';
import { checkBadges } from './utils/badgeUtils';
import { computeMicroScore } from './utils/nutritionAggregates';
import { calculateMetrics } from './utils/metricsUtils';
import { WeightUnit } from './utils/units';
import { SavedRecipe } from './utils/recipes';
import { IconBolt, IconSun, IconMoon, IconAlertTriangle } from '@tabler/icons-react';

type Theme = 'light' | 'dark';

const initialGamification: GamificationState = {
  xp: 0, level: 1, streak: 0,
  completedQuestIds: [], badges: [],
  lastQuestDate: undefined, lastLogDate: undefined,
};

const App: React.FC = () => {
  const [view, setView] = useState<'onboarding' | 'dashboard'>('onboarding');
  const [isLoading, setIsLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [metrics, setMetrics] = useState<CalculatedMetrics | null>(null);
  const [plan, setPlan] = useState<WellnessPlan | null>(null);
  const [gamification, setGamification] = useState<GamificationState>(initialGamification);
  const [foodLogs, setFoodLogs] = useState<MealLog[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(toISODateString());

  // New state
  const [waterLog, setWaterLog] = useState<WaterLog>({ date: toISODateString(), mlConsumed: 0 });
  const [weightHistory, setWeightHistory] = useState<WeightEntry[]>([]);
  const [favouriteFoods, setFavouriteFoods] = useState<FoodItem[]>([]);
  const [recipes, setRecipes] = useState<SavedRecipe[]>([]);
  const [lifetimeQuestsCompleted, setLifetimeQuestsCompleted] = useState<number>(0);
  const [weightGoal, setWeightGoal] = useState<StoredWeightGoal | null>(null);
  const [exerciseLogs, setExerciseLogs] = useState<ExerciseEntry[]>([]);

  // Ids this device has deleted, and when. Carried in the sync blob so the
  // other device learns about the deletion instead of restoring the entry.
  const [deletedIds, setDeletedIds] = useState<Record<string, number>>({});

  // Superseded profiles, so a day resolves against what was in force when it
  // was logged rather than against whatever the settings say today.
  const [profileHistory, setProfileHistory] = useState<ProfileSnapshot[]>([]);

  // Null while saving works. Set when a write fails so the UI can say so.
  const [storageFailure, setStorageFailure] = useState<StorageFailure | null>(null);

  // Gates the opening sync. Syncing before localStorage has loaded would merge
  // the remote snapshot against EMPTY local state and push that back, quietly
  // deleting everything logged on the other device.
  const [hydrated, setHydrated] = useState(false);

  // ── Theme (dual-mode) — isolated from vitalQuestData, own localStorage key ──
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readItem('vitalQuestTheme');
    if (saved === 'light' || saved === 'dark') return saved;
    return typeof window !== 'undefined'
      && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    writeItem('vitalQuestTheme', theme);
  }, [theme]);

  // ── Load from localStorage ────────────────────────────────────────────────
  useEffect(() => {
    const savedData = readItem('vitalQuestData');
    if (savedData) {
      try {
        const parsed = JSON.parse(savedData);
        if (parsed.profile && parsed.metrics && parsed.plan) {
          setProfile(parsed.profile);
          setMetrics(parsed.metrics);
          setPlan(parsed.plan);

          const today = toISODateString();

          // Strip any completedQuestIds that no longer exist in the current plan
          // (handles plan regeneration — old IDs would otherwise persist silently)
          const validQuestIds = new Set<string>(
            (parsed.plan.dailyQuests as { id: string }[]).map(q => q.id)
          );
          const rawGami: GamificationState = parsed.gamification || initialGamification;
          const sanitisedGami: GamificationState = {
            ...rawGami,
            // Defensive fallbacks for users on old schema that predates these array fields
            badges: rawGami.badges ?? [],
            completedQuestIds: (rawGami.completedQuestIds ?? []).filter(id => validQuestIds.has(id)),
          };

          // Apply daily quest reset on top of the sanitised state
          const gami = resetQuestsIfNewDay(sanitisedGami, today);
          setGamification(gami);

          setFoodLogs(parsed.foodLogs || []);
          setLifetimeQuestsCompleted(parsed.lifetimeQuestsCompleted || 0);
          setWeightGoal(parsed.weightGoal || null);

          // Water log — reset if new day
          const savedWater: WaterLog = parsed.waterLog || { date: today, mlConsumed: 0 };
          setWaterLog(savedWater.date === today ? savedWater : { date: today, mlConsumed: 0 });

          setWeightHistory(parsed.weightHistory || []);
          setFavouriteFoods(parsed.favouriteFoods || []);
          setRecipes(parsed.recipes || []);
          setExerciseLogs(parsed.exerciseLogs || []);
          setDeletedIds(parsed.deletedIds || {});
          setProfileHistory(parsed.profileHistory || []);
          setView('dashboard');
        }
      } catch (e) {
        console.error('Failed to parse saved data', e);
      }
    }
    // A pairing link puts the code in the URL fragment. Taking it here also
    // strips it from the address bar, so it does not linger in history.
    const fromUrl = takeCodeFromUrl();
    if (fromUrl) saveCode(fromUrl);
    setHydrated(true);
  }, []);

  // Everything this device holds, in one place.
  //
  // The localStorage write and the sync blob MUST describe the same thing. When
  // they were two separate object literals, adding a slice to one and not the
  // other would have synced a silently incomplete snapshot — the exact drift
  // that decisions.md §13 is about for aggregation.
  const snapshot = useCallback((): SyncData => ({
    profile, metrics, plan, gamification, foodLogs,
    waterLog, weightHistory, favouriteFoods, lifetimeQuestsCompleted, exerciseLogs, recipes,
    weightGoal, deletedIds, profileHistory,
  }), [profile, metrics, plan, gamification, foodLogs, waterLog, weightHistory,
       favouriteFoods, lifetimeQuestsCompleted, exerciseLogs, recipes, weightGoal,
       deletedIds, profileHistory]);

  /**
   * Remember that something was deleted.
   *
   * A plain filter is not enough once two devices are involved: the other one
   * still holds the entry, so the merge restores it and pushes it back, and
   * the deletion is undone everywhere. Every delete handler records here.
   */
  /**
   * Apply a profile edit from today forward.
   *
   * The previous profile is kept so past days keep the targets they were
   * logged against, and `metrics` is recomputed because BMI and BMR follow
   * these fields — the bug that left metrics frozen at onboarding weight.
   */
  const handleUpdateProfile = useCallback((patch: Partial<UserProfile>) => {
    setProfile(prev => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      if (affectsTargets(prev, next)) {
        setProfileHistory(h => recordProfileChange(h, prev, toISODateString()));
      }
      setMetrics(calculateMetrics(next));
      return next;
    });
  }, []);

  const recordDeletion = useCallback((...ids: string[]) => {
    const at = Date.now();
    setDeletedIds(prev => {
      const next = { ...prev };
      for (const id of ids) if (id) next[id] = at;
      return next;
    });
  }, []);

  // ── Persist to localStorage ───────────────────────────────────────────────
  useEffect(() => {
    if (profile && metrics && plan) {
      // A failed write means nothing the user does is being saved. Surface it
      // rather than letting the app look like it is working.
      setStorageFailure(writeItem('vitalQuestData', JSON.stringify(snapshot())));
    }
  }, [profile, metrics, plan, snapshot]);

  /** Apply a merged snapshot back into state. Used after every sync. */
  const applySnapshot = useCallback((data: SyncData) => {
    setDeletedIds((data.deletedIds ?? {}) as Record<string, number>);
    setProfileHistory((data.profileHistory ?? []) as ProfileSnapshot[]);
    // A first sync onto a NEW device is the whole point of the feature, and
    // that device is sitting on the onboarding form. Restoring the profile
    // without leaving that form meant the data arrived, was saved, and the
    // user was still asked to type it all in again — and completing the form
    // would then have overwritten what had just synced.
    //
    // Same completeness check the localStorage hydrate uses: a partial
    // snapshot must not skip onboarding, or the app reaches the dashboard
    // without the plan and targets every tab reads.
    if (data.profile && data.metrics && data.plan) setView('dashboard');

    if (data.profile) setProfile(data.profile as UserProfile);
    if (data.metrics) setMetrics(data.metrics as CalculatedMetrics);
    if (data.plan) setPlan(data.plan as WellnessPlan);
    if (data.gamification) setGamification(data.gamification as GamificationState);
    setFoodLogs((data.foodLogs ?? []) as MealLog[]);
    setWeightHistory((data.weightHistory ?? []) as WeightEntry[]);
    setFavouriteFoods((data.favouriteFoods ?? []) as FoodItem[]);
    setRecipes((data.recipes ?? []) as SavedRecipe[]);
    setExerciseLogs((data.exerciseLogs ?? []) as ExerciseEntry[]);
    setLifetimeQuestsCompleted(Number(data.lifetimeQuestsCompleted) || 0);
    setWeightGoal((data.weightGoal ?? null) as StoredWeightGoal | null);
    // Water is per-day: only adopt the remote row if it describes TODAY, or a
    // stale row from another device would wipe today's intake.
    const incomingWater = data.waterLog as WaterLog | undefined;
    if (incomingWater?.date === toISODateString()) setWaterLog(incomingWater);
  }, []);

  /** One sync cycle. Returns how many entries arrived, for the panel to report. */
  const handleSync = useCallback(async (code: string) => {
    const outcome = await syncNow(code, snapshot());
    applySnapshot(outcome.data);
    return { added: outcome.summary.added };
  }, [snapshot, applySnapshot]);

  // ── Pull once on open ─────────────────────────────────────────────────────
  // Only on open and on demand. Syncing on every change would spend requests on
  // every water tap and race two devices against each other for no benefit.
  const openingSyncDone = useRef(false);
  useEffect(() => {
    if (!hydrated || openingSyncDone.current) return;
    const code = savedCode();
    if (!code) return;
    openingSyncDone.current = true;
    // Deliberately not awaited and never fatal: a failed sync must not stop the
    // app loading, and the panel surfaces the error when the user asks for one.
    handleSync(code).catch((e) => console.error('opening sync failed:', e));
  }, [hydrated, handleSync]);

  // ── Badge checker — runs whenever gamification changes ────────────────────
  const runBadgeCheck = useCallback((
    gami: GamificationState,
    ltq: number,
    microScore = 0,
    waterMl = 0,
  ) => {
    const newBadges = checkBadges({ gamification: gami, lifetimeQuestsCompleted: ltq, microScore, waterMl });
    if (newBadges.length > 0) {
      setGamification(prev => ({ ...prev, badges: [...prev.badges, ...newBadges] }));
    }
  }, []);

  // ── Onboarding ────────────────────────────────────────────────────────────
  const handleOnboardingComplete = async (userProfile: UserProfile) => {
    setIsLoading(true);
    try {
      const calculated = calculateMetrics(userProfile);
      const generatedPlan = await generateWellnessPlan(userProfile);
      const today = toISODateString();
      const freshGami: GamificationState = { ...initialGamification, lastQuestDate: today, streak: 1, lastLogDate: today };
      setProfile(userProfile);
      setMetrics(calculated);
      setPlan(generatedPlan);
      setGamification(freshGami);
      // Seed weight history with onboarding weight, marked as the immutable baseline
      setWeightHistory([{ date: today, kg: userProfile.weightKg, isBaseline: true }]);
      setView('dashboard');
    } catch {
      alert('Failed to generate plan. Please check API Key.');
    } finally {
      setIsLoading(false);
    }
  };

  // ── Food logging ──────────────────────────────────────────────────────────
  const handleAddFood = (type: MealType, food: FoodItem) => {
    const today = toISODateString();
    const uniqueId = `log-${Date.now()}-${Math.random().toString(36).substring(7)}`;
    const newLog: MealLog = {
      id: uniqueId,
      type,
      food,
      timestamp: timestampForISODate(selectedDate),
    };
    setFoodLogs(prev => [...prev, newLog]);

    // Update streak only when logging for today
    if (selectedDate === today) {
      setGamification(prev => {
        const updated = updateStreak(prev, today);
        // Pass real micro score so Nutrition Nerd badge can unlock
        runBadgeCheck(updated, lifetimeQuestsCompleted, computeMicroScore([...foodLogs, newLog], today));
        return updated;
      });
    }
  };

  const handleDeleteLog = (logId: string) => {
    setFoodLogs(prev => prev.filter(log => log.id !== logId));
    recordDeletion(logId);
  };

  const handleResetTodayLog = () => {
    const today = toISODateString();
    setFoodLogs(prev => {
      const removed = prev.filter(log => !log.timestamp || isSameISODate(log.timestamp, today));
      recordDeletion(...removed.map(log => log.id));
      return prev.filter(log => log.timestamp && !isSameISODate(log.timestamp, today));
    });
  };

  // ── Gamification (quest completion forwarded from Dashboard) ──────────────
  const handleUpdateGamification = (newState: GamificationState, questsCompletedDelta = 0) => {
    const newLtq = lifetimeQuestsCompleted + questsCompletedDelta;
    if (questsCompletedDelta > 0) setLifetimeQuestsCompleted(newLtq);
    setGamification(newState);
    runBadgeCheck(newState, newLtq, computeMicroScore(foodLogs, toISODateString()), waterLog.mlConsumed);
  };

  // ── Water ─────────────────────────────────────────────────────────────────
  const handleLogWater = (ml: number) => {
    const today = toISODateString();
    setWaterLog(prev => {
      const base = prev.date === today ? prev.mlConsumed : 0;
      const newMl = base + ml;
      // Run badge check with updated water + real micro score
      setGamification(prev2 => {
        runBadgeCheck(prev2, lifetimeQuestsCompleted, computeMicroScore(foodLogs, toISODateString()), newMl);
        return prev2;
      });
      return { date: today, mlConsumed: newMl };
    });
  };

  const handleResetWater = () => {
    setWaterLog({ date: toISODateString(), mlConsumed: 0 });
  };

  // ── Weight ────────────────────────────────────────────────────────────────
  // Display preference only — no weight changed, so nothing to recompute.
  const handleSetWeightUnit = useCallback((unit: WeightUnit) => {
    setProfile(prev => (prev ? { ...prev, weightUnit: unit } : prev));
  }, []);

  const handleLogWeight = (kg: number) => {
    const today = toISODateString();
    setWeightHistory(prev => {
      // Keep the baseline entry intact; replace any other same-day entry
      const filtered = prev.filter(e => e.isBaseline || e.date !== today);
      return [...filtered, { date: today, kg }].sort((a, b) => a.date.localeCompare(b.date));
    });
    // Update the profile's current weight, and recompute the metrics derived
    // from it. Before this, `metrics` was written at onboarding and never
    // again, so BMI and BMR stayed pinned to the starting weight forever.
    // Forward-only by nature: nothing recomputes past days.
    if (profile) {
      const updated = { ...profile, weightKg: kg };
      setProfile(updated);
      setMetrics(calculateMetrics(updated));
    }
  };

  // ── Exercise ─────────────────────────────────────────────────────────────
  const handleLogExercise = (type: string, durationMin: number, notes?: string) => {
    const today = toISODateString();
    // 5 XP per 15 min, max 30 XP per entry
    const xpEarned = Math.min(Math.floor(durationMin / 15) * 5, 30);
    const entry: ExerciseEntry = {
      id: `ex-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      date: today,
      type,
      durationMin,
      notes,
      xpEarned,
    };
    setExerciseLogs(prev => [...prev, entry]);
    if (xpEarned > 0) {
      setGamification(prev => {
        const newXp = prev.xp + xpEarned;
        const newLevel = Math.floor(newXp / 100) + 1;
        const updated = { ...prev, xp: newXp, level: Math.max(prev.level, newLevel) };
        runBadgeCheck(updated, lifetimeQuestsCompleted, computeMicroScore(foodLogs, today), waterLog.mlConsumed);
        return updated;
      });
    }
  };

  const handleDeleteExercise = (id: string) => {
    setExerciseLogs(prev => prev.filter(e => e.id !== id));
    recordDeletion(id);
  };

  // ── Favourites ────────────────────────────────────────────────────────────
  const handleSaveRecipe = (recipe: SavedRecipe) => {
    // Replace on re-save so editing a recipe does not leave a stale twin.
    setRecipes(prev => [recipe, ...prev.filter(r => r.id !== recipe.id)]);
  };

  const handleDeleteRecipe = (id: string) => {
    setRecipes(prev => prev.filter(r => r.id !== id));
    recordDeletion(id);
  };

  const handleAddFavourite = (food: FoodItem) => {
    setFavouriteFoods(prev => {
      if (prev.some(f => f.id === food.id || f.name === food.name)) return prev;
      const updated = [{ ...food, id: `fav-${food.name}-${Date.now()}` }, ...prev];
      return updated.slice(0, 30); // cap at 30
    });
  };

  const handleRemoveFavourite = (foodId: string) => {
    setFavouriteFoods(prev => prev.filter(f => f.id !== foodId));
    recordDeletion(foodId);
  };

  const handleQuickAddFavourite = (food: FoodItem, mealType: MealType) => {
    handleAddFood(mealType, {
      ...food,
      id: `log-fav-${Date.now()}-${Math.random().toString(36).substring(7)}`,
    });
  };

  // ── Reset ─────────────────────────────────────────────────────────────────
  const handleReset = () => {
    removeItem('vitalQuestData');
    setProfile(null);
    setMetrics(null);
    setPlan(null);
    setFoodLogs([]);
    setGamification(initialGamification);
    setWaterLog({ date: toISODateString(), mlConsumed: 0 });
    setWeightHistory([]);
    setFavouriteFoods([]);
    setLifetimeQuestsCompleted(0);
    setExerciseLogs([]);
    setView('onboarding');
    window.location.reload();
  };

  const selectedLogs = foodLogs.filter(
    (log) => log.timestamp && isSameISODate(log.timestamp, selectedDate)
  );

  return (
    <div className="min-h-screen bg-page text-fg flex flex-col font-sans transition-colors">
      <nav className="bg-card/85 backdrop-blur border-b border-edge sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-nutri-strong rounded-[10px] flex items-center justify-center text-white">
              <IconBolt size={18} stroke={2.5} />
            </div>
            <span className="font-extrabold text-xl tracking-tight text-fg">VitalQuest</span>
          </div>
          <div className="flex items-center gap-3">
            {view === 'dashboard' && (
              <span className="inline-flex items-center gap-1 nums text-sm font-semibold text-fg-soft">
                <IconBolt size={15} className="text-spark" /> {gamification.xp} XP
              </span>
            )}
            <button
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label="Toggle light or dark theme"
              className="w-9 h-9 rounded-control flex items-center justify-center text-fg-soft hover:bg-raised hover:text-fg transition-colors"
            >
              {theme === 'light' ? <IconMoon size={18} /> : <IconSun size={18} />}
            </button>
          </div>
        </div>
      </nav>
      <UpdateBanner />

      {storageFailure && (
        <div role="alert" className="bg-fat/10 border-b border-fat/30 px-4 py-3">
          <div className="max-w-4xl mx-auto flex items-start gap-3">
            <IconAlertTriangle size={18} className="text-fat shrink-0 mt-0.5" />
            <p className="text-sm text-fg">
              <span className="font-bold">Your changes aren&apos;t being saved.</span>{' '}
              {storageFailure === 'quota'
                ? 'This browser\u2019s storage for the site is full. Exporting a PDF of anything you want to keep, then using Start Over, will clear space.'
                : 'This browser is blocking site storage \u2014 private browsing usually does. VitalQuest still works for this session, but nothing will be here when you come back.'}
            </p>
          </div>
        </div>
      )}

      <main className="flex-grow">
        {view === 'onboarding' ? (
          <div className="py-12 px-4">
            <Onboarding onComplete={handleOnboardingComplete} isLoading={isLoading} />
            {/* The only route back in on a device with nothing stored. iOS
                gives a home-screen web app its own storage container, so
                installing the app lands here with the data sitting in Safari
                and no way to ask for it. */}
            <RestoreFromSync onRestore={handleSync} />
          </div>
        ) : (
          profile && metrics && plan && (
            <ProfileProvider profile={profile} metrics={metrics} plan={plan} onSetWeightUnit={handleSetWeightUnit}>
              <LogsProvider
                logs={{
                  foodLogs: selectedLogs,
                  allFoodLogs: foodLogs,
                  selectedDate,
                  waterLog,
                  weightHistory,
                  favouriteFoods,
                  recipes,
                  exerciseLogs,
                  weightGoal,
                }}
                actions={{
                  onAddFood: handleAddFood,
                  onUpdateLog: () => {},
                  onDeleteLog: handleDeleteLog,
                  onResetTodayLog: handleResetTodayLog,
                  onSelectDate: setSelectedDate,
                  onLogWater: handleLogWater,
                  onResetWater: handleResetWater,
                  onLogWeight: handleLogWeight,
                  onSetWeightGoal: setWeightGoal,
                  onSaveRecipe: handleSaveRecipe,
                  onDeleteRecipe: handleDeleteRecipe,
                  onAddFavourite: handleAddFavourite,
                  onRemoveFavourite: handleRemoveFavourite,
                  onQuickAddFavourite: handleQuickAddFavourite,
                  onLogExercise: handleLogExercise,
                  onDeleteExercise: handleDeleteExercise,
                }}
              >
                <Dashboard
                  gamification={gamification}
                  onUpdateGamification={handleUpdateGamification}
                  onReset={handleReset}
                  onSync={handleSync}
                  onUpdateProfile={handleUpdateProfile}
                />
              </LogsProvider>
            </ProfileProvider>
          )
        )}
      </main>

      <footer className="border-t border-edge mt-auto">
        <div className="max-w-4xl mx-auto px-4 py-6 text-xs text-fg-mute space-y-2">
          <p>
            <strong className="text-fg-soft">Not medical advice.</strong> VitalQuest
            provides general wellness information generated by AI, which can be
            inaccurate. It is not a substitute for professional medical advice,
            diagnosis, or treatment. Always consult a qualified healthcare provider
            before changing your diet, starting a supplement, or altering medication.
          </p>
          <p>
            <strong className="text-fg-soft">Your data.</strong> Everything you log is
            stored only in this browser — there is no account and no database. The
            profile details you enter are sent to Anthropic's API to generate your
            plan and parse food entries. Clearing your browser data deletes everything.
          </p>
        </div>
      </footer>
    </div>
  );
};

export default App;
