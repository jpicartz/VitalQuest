import React, { useState, useRef, useMemo } from 'react';
import { FoodItem, MealType, MealSuggestion } from '../types';
import { useProfile } from '../contexts/ProfileContext';
import { WeightUnit, toDisplayWeight } from '../utils/units';
import { useTargets, useGoalAdjustment } from '../contexts/useTargets';
import { useLogs, useLogActions } from '../contexts/LogsContext';
import { Card } from './ui/Card';
import { Field } from './ui/Field';
import { SegmentedControl } from './ui/SegmentedControl';
import { Button } from './ui/Button';
import { MetricChipRail, metricsFromFood, metricsFromWater, type Metric } from './ui/MetricChip';
import { StatTile } from './ui/StatTile';
import { NUTRIENT_INFO, MICRO_KEYS } from '../data/nutrientData';
import { targetFor } from '../data/nutrientTargets';
import { parseFoodLog, suggestMeals } from '../services/claudeService';
import { getLastNDaysSummaries, getWeeklyMacroTotals, computeConsumedMicros, sumMacros, scoreFromConsumed, weightOnDate, averagesForRange, mostMissedNutrients, PRIORITY_MICROS } from '../utils/nutritionAggregates';
import { toISODateString, addDaysISO, formatNavigatorLabel } from '../utils/dateUtils';
import { computeStatSeries, computeConsistency } from '../utils/nutritionStats';
import { TrendCharts } from './TrendCharts';
import { StatTrends } from './StatTrends';
import { NutritionInsights } from './NutritionInsights';
import { RecipeModal } from './RecipeModal';
import { RecipeBuilderModal } from './RecipeBuilderModal';
import { Modal } from './ui/Modal';
import { BodySystems } from './BodySystems';
import { Coach } from './Coach';
import type { BodySystemScore } from '../utils/bodySystems';
import { useSpeechInput } from '../utils/useSpeechInput';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import {
  IconX, IconChevronLeft, IconChevronRight, IconDroplet, IconRefresh, IconSun,
  IconSparkles, IconCalendar, IconStar, IconStarFilled, IconChevronDown, IconChevronUp,
  IconPlus, IconTrash, IconScale, IconFileText, IconBowl, IconFlame, IconCheck,
  IconMicrophone, IconPlayerStopFilled, IconTargetArrow, IconChefHat,
} from '@tabler/icons-react';

interface NutritionTrackerProps {
  /**
   * Which surface to render. Supplied by Dashboard in the v2 IA, where these
   * three views live under different top-level tabs; the internal sub-tab bar
   * is hidden when set. Left undefined, the component keeps its own sub-tabs.
   *
   * This is now the component's ONLY prop. Everything else it needs comes from
   * the profile and logs contexts -- it was taking 20, repeated verbatim at
   * three call sites in Dashboard.
   */
  view?: 'log' | 'trends' | 'analysis';
}

const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

const rangeOptions = [7, 14, 30];

/**
 * The meal it probably is right now.
 *
 * The floating log button skips the meal picker, so it has to guess — and
 * guessing by clock beats defaulting to Breakfast at 8pm. The user can still
 * change it in the form.
 */
const mealTypeForNow = (): MealType => {
  const hour = new Date().getHours();
  if (hour < 11) return 'Breakfast';
  if (hour < 16) return 'Lunch';
  if (hour < 21) return 'Dinner';
  return 'Snack';
};

export const NutritionTracker: React.FC<NutritionTrackerProps> = ({ view }) => {
  const { profile, plan } = useProfile();
  const weightUnit: WeightUnit = profile.weightUnit ?? 'kg';
  // Goal-aware and date-aware: the target for the day on screen.
  const targets = useTargets();
  const goalAdjustment = useGoalAdjustment();
  const {
    foodLogs: logs, allFoodLogs, selectedDate, waterLog, weightHistory, favouriteFoods, recipes,
  } = useLogs();
  const {
    onAddFood, onDeleteLog, onResetTodayLog, onSelectDate, onSaveRecipe, onDeleteRecipe,
    onLogWater, onResetWater, onAddFavourite, onRemoveFavourite, onQuickAddFavourite,
  } = useLogActions();
  const [ownTab, setOwnTab] = useState<'log' | 'trends' | 'analysis'>('log');
  // When Dashboard drives the view, the internal sub-tabs are redundant.
  const activeTab = view ?? ownTab;
  const setActiveTab = setOwnTab;

  const [rangeDays, setRangeDays] = useState(7);
  const insightsSummaries = useMemo(() => getLastNDaysSummaries(allFoodLogs, 7), [allFoodLogs]);
  const trendDailySummaries = useMemo(
    () => getLastNDaysSummaries(allFoodLogs, rangeDays),
    [allFoodLogs, rangeDays]
  );
  const trendTotals = useMemo(
    () => getWeeklyMacroTotals(trendDailySummaries),
    [trendDailySummaries]
  );

  // Both analytics cards follow the 7/14/30 selector, so they are derived from
  // trendDailySummaries rather than from buildInsightsPayload, which is fixed
  // at 7 days and shaped for the model rather than the screen.
  const rangeAverages = useMemo(() => averagesForRange(trendDailySummaries), [trendDailySummaries]);
  const missedNutrients = useMemo(
    () => mostMissedNutrients(allFoodLogs, trendDailySummaries.map((d) => d.dateKey), 5, profile),
    [allFoodLogs, trendDailySummaries],
  );

  const rangeDateKeys = useMemo(
    () => trendDailySummaries.map((d) => d.dateKey),
    [trendDailySummaries],
  );
  const statSeries = useMemo(
    () => computeStatSeries(allFoodLogs, rangeDateKeys, profile),
    [allFoodLogs, rangeDateKeys, profile],
  );
  const consistency = useMemo(
    () => computeConsistency(allFoodLogs, rangeDateKeys, targets.calories),
    [allFoodLogs, rangeDateKeys, targets.calories],
  );

  const [isAdding, setIsAdding] = useState(false);
  const [isAddingSunlight, setIsAddingSunlight] = useState(false);
  const [isMealBuilderOpen, setIsMealBuilderOpen] = useState(false);
  const [isRecipesOpen, setIsRecipesOpen] = useState(false);
  
  const [selectedMeal, setSelectedMeal] = useState<MealType>('Breakfast');
  const [aiInput, setAiInput] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // Dictation writes into the same aiInput the typed path uses, so the AI
  // parser is shared and speech is purely additive.
  const speech = useSpeechInput((text) => setAiInput((prev) => (prev ? `${prev} ${text}` : text)));
  const [selectedNutrient, setSelectedNutrient] = useState<string | null>(null);
  const [mealCriteria, setMealCriteria] = useState('');
const [mealSuggestions, setMealSuggestions] = useState<MealSuggestion[]>([]);
const [isMealLoading, setIsMealLoading] = useState(false);
const [targetMeal, setTargetMeal] = useState<MealType>('Lunch');
const [mealError, setMealError] = useState<string | null>(null);
const [sunlightMins, setSunlightMins] = useState('');
const [showResetConfirm, setShowResetConfirm] = useState(false);
const [recipeModal, setRecipeModal] = useState<MealSuggestion | null>(null);
const [isAddingWater, setIsAddingWater] = useState(false);
const [waterInput, setWaterInput] = useState('');
const [showFavourites, setShowFavourites] = useState(false);
const [coach, setCoach] = useState<{ subject: BodySystemScore; systems: BodySystemScore[] } | null>(null);
const [isExporting, setIsExporting] = useState(false);
const [exportError, setExportError] = useState<string | null>(null);
const [favMealType, setFavMealType] = useState<MealType>('Breakfast');

// Water goal: 35 ml/kg capped at 3500 ml
const waterGoalMl = Math.min(Math.round(profile.weightKg * 35), 3500);
const waterPct = Math.min(Math.round((waterLog.mlConsumed / waterGoalMl) * 100), 100);
const isViewingToday = selectedDate === toISODateString();

  // Export state
  const reportRef = useRef<HTMLDivElement>(null);
  
  // Shared with the trend charts and the weekly insights payload, for the same
  // reason consumedMicros is shared with the score: one definition of the day's
  // total means the donut, the bars and the charts cannot disagree.
  const consumedMacros = useMemo(() => sumMacros(logs), [logs]);

  // `logs` is already the selected day's logs, so no date filter is needed here.
  // Shared with computeMicroScore so the tiles and the score can never disagree.
  const consumedMicros = useMemo(() => computeConsumedMicros(logs), [logs]);

  // Everything in the Daily Summary must describe the day being viewed.
  const weightOnSelectedDate = useMemo(
    () => weightOnDate(weightHistory, selectedDate),
    [weightHistory, selectedDate],
  );

  // Scored from the SAME map the tiles render, not re-aggregated. Previously
  // this called computeMicroScore(logs, selectedDate) while the tiles used an
  // unfiltered aggregation; they agreed only because `logs` arrives
  // pre-filtered by App. One of them changing would have been invisible.
  const microScore = scoreFromConsumed(consumedMicros, profile);

  // Find "nailed" nutrients (>= 100% of target)
  const nailedNutrients = MICRO_KEYS
    .filter(key => {
      const info = NUTRIENT_INFO[key];
      const target = targetFor(key, profile);
      if (!info || !target) return false;
      // Ceilings are excluded. `current >= target` means the OPPOSITE thing for
      // them, so a day at 3450mg sodium and 60g sugar was listed under
      // "You're nailing these" — the app congratulating someone for being 50%
      // over both limits. Same error as the breakdown tiles once had, in a
      // surface the tile fix did not touch.
      if (info.direction === 'ceiling') return false;
      const current = consumedMicros[key] || 0;
      return current >= target;
    });

  // Priority nutrients below 50% of daily target
  const nutrientGaps = PRIORITY_MICROS.flatMap((key) => {
    const info = NUTRIENT_INFO[key];
    const target = targetFor(key, profile);
    if (!target) return [];
    const current = consumedMicros[key] || 0;
    const pct = Math.round((current / target) * 100);
    if (pct >= 50) return [];
    return [{
      key,
      displayPct: current > 0 ? `${pct}%` : '0%',
      sources: info.sources.slice(0, 3),
    }];
  });

  // -- Handlers --
  const handleAiParse = async () => {
    if(!aiInput.trim()) return;
    setIsAiLoading(true);
    setAiError(null);
    try {
      const foods = await parseFoodLog(aiInput);
      if (foods.length === 0) {
        // Request succeeded but nothing was recognised — keep the text so the
        // user can reword it rather than silently closing the form.
        setAiError("We couldn't recognise any food in that. Try something like \"2 eggs and a slice of toast\".");
        return;
      }
      foods.forEach(f => logFood(selectedMeal, f));
      setAiInput('');
      setIsAdding(false);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setIsAiLoading(false);
    }
  };


  const deleteLog = (id: string) => {
    if (window.confirm("Are you sure you want to delete this item?")) {
        onDeleteLog(id);
    }
  };

  const ProgressBar = ({ current, target, colorClass, label, unit }: any) => {
    // Same coercion rule as everywhere else: Number(x) || fallback.
    const val = Number(current) || 0;
    const tgt = Number(target) || 1;
    const pct = Math.min((val / tgt) * 100, 100);
    return (
      <div className="mb-4 break-inside-avoid">
        <div className="flex justify-between text-sm font-semibold text-fg mb-1">
          <span>{label}</span>
          <span className="nums text-fg-soft">{Math.round(val * 10) / 10} / {Math.round(tgt)}{unit}</span>
        </div>
        <div className="h-3 bg-track rounded-full overflow-hidden">
          <div className={`h-full transition-all duration-500 rounded-full ${colorClass}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  };



  const handleSaveSunlight = () => {
      const val = parseInt(sunlightMins);
      if (val > 0) {
           const vitD = Math.round(val * 0.7); 
           const sunItem: FoodItem = {
               id: `sun-${Date.now()}`,
               name: 'Sunlight Exposure',
               servingSize: `${val} mins`,
               calories: 0,
               protein: 0,
               carbs: 0,
               fat: 0,
               micros: { "Vitamin D": vitD }
           };
           logFood('Snack', sunItem);
           setIsAddingSunlight(false);
           setSunlightMins('');
      }
  };

  const handleSaveWater = (ml: number) => {
    logWater(ml);
    setWaterInput('');
    setIsAddingWater(false);
  };

  const handleCustomWater = () => {
    const ml = parseInt(waterInput);
    if (ml > 0) handleSaveWater(ml);
  };

  const handleMealGenerate = async () => {
    if (!mealCriteria.trim()) return;
    setIsMealLoading(true);
    setMealError(null);
    try {
      const results = await suggestMeals(mealCriteria, profile, targets);
      if (!results || results.length === 0) {
        setMealError("We couldn't come up with meals for that. Try describing it differently.");
      }
      setMealSuggestions(results);
    } catch (e) {
      console.error('handleMealGenerate error:', e);
      setMealError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setIsMealLoading(false);
    }
  };

  const handleAddMealSuggestion = (s: MealSuggestion) => {
    const item: FoodItem = {
      id: `suggestion-${Date.now()}`,
      name: s.name,
      servingSize: "1 Meal",
      calories: s.calories,
      protein: s.protein,
      carbs: s.carbs,
      fat: s.fat,
      micros: s.micros
    };
    logFood(targetMeal, item);
    setIsMealBuilderOpen(false);
    setMealSuggestions([]);
    setMealCriteria('');
  };

  const handleExportPDF = async () => {
    if (!reportRef.current) return;
    setIsExporting(true);
    setExportError(null);
    try {
      // Loaded on demand: html2canvas + jspdf are ~200 KB gzipped and this is a
      // rarely-used action, so they shouldn't sit in the initial bundle.
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ]);

      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        // html2canvas renders a fresh clone of the DOM, which restarts every CSS
        // animation from frame zero and then snapshots it immediately. The
        // staggered entrance on the body-system tiles was therefore captured
        // mid-fade, and the later tiles came out half-transparent in the PDF.
        // Freezing animations in the clone captures their resting state instead.
        // Only animation/transition are disabled -- forcing opacity here would
        // also flatten the deliberately translucent surfaces.
        onclone: (doc) => {
          const freeze = doc.createElement('style');
          freeze.textContent =
            '*,*::before,*::after{animation:none!important;transition:none!important;}' +
            // The Body tab is a two-column grid at lg and above, which is right
            // for a screen and wrong for an A4 page — html2canvas captures at the
            // live viewport width, so the export would inherit half-width columns
            // and slice them across page breaks. Collapsing the clone back to one
            // column keeps the PDF reading as it always has, while the screen
            // keeps both columns.
            '[data-report-cols]{display:block!important;}' +
            '[data-report-cols]>*{margin-bottom:2rem;}';
          doc.head.appendChild(freeze);
        },
      });
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();

      // The report is several A4 pages tall. Each page gets ONLY its own slice
      // of the canvas: the previous version embedded the entire full-height PNG
      // once per page and just repositioned it, which produced a 40 MB file for
      // a one-day report.
      const pxPerMm = canvas.width / pageWidth;
      const pageHeightPx = Math.max(1, Math.floor(pageHeight * pxPerMm));

      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      const ctx = slice.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');

      for (let y = 0, page = 0; y < canvas.height; y += pageHeightPx, page++) {
        const sliceHeight = Math.min(pageHeightPx, canvas.height - y);
        // Assigning height also clears the canvas, so no stale pixels carry over.
        slice.height = sliceHeight;
        ctx.drawImage(
          canvas,
          0, y, canvas.width, sliceHeight,
          0, 0, canvas.width, sliceHeight,
        );
        if (page > 0) pdf.addPage();
        pdf.addImage(
          slice.toDataURL('image/png'), 'PNG',
          0, 0, pageWidth, sliceHeight / pxPerMm,
          undefined, 'FAST',
        );
      }

      pdf.save(`vitalquest-report-${selectedDate}.pdf`);
    } catch (error) {
      console.error('Error generating PDF:', error);
      setExportError("Couldn't generate the PDF. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  /*
    Micro-feedback on log. `onAddFood` and `onLogWater` still do exactly what
    they did — these wrappers only add the chips, so nothing about how a log is
    recorded moves into this component.

    Keyed by timestamp so a second log while the first burst is still on screen
    replaces it cleanly instead of merging into it.
  */
  const [chips, setChips] = useState<Metric[]>([]);

  const logFood = (meal: MealType, item: FoodItem) => {
    onAddFood(meal, item);
    setChips(metricsFromFood(item, Date.now()));
  };

  const logWater = (ml: number) => {
    onLogWater(ml);
    setChips(metricsFromWater(ml, Date.now()));
  };

  return (
    <div className="space-y-6">
      {/* Sits above the content so a burst never shifts the layout under the
          user's finger mid-tap. */}
      <MetricChipRail metrics={chips} className="min-h-[30px]" />
      {/* Hidden when Dashboard drives the view: the top-level tabs replace it. */}
      {!view && (
        <SegmentedControl<'log' | 'trends' | 'analysis'>
          role="tablist"
          label="Nutrition view"
          value={activeTab}
          onChange={setActiveTab}
          segmentClassName="px-4 py-2 rounded-[8px] text-sm font-semibold whitespace-nowrap"
          segments={[
            { value: 'log', label: 'Food Log' },
            { value: 'trends', label: 'Trends' },
            { value: 'analysis', label: 'Analysis' },
          ]}
        />
      )}

      {showResetConfirm && (
        <Modal onClose={() => setShowResetConfirm(false)} labelledBy="reset-modal-title" className="bg-card rounded-modal p-6 max-w-sm w-full shadow-e3 space-y-4">
             <div className="flex justify-between items-center">
                <h3 id="reset-modal-title" className="text-xl font-bold text-fg">Reset Today's Log?</h3>
                <button onClick={() => setShowResetConfirm(false)} aria-label="Close" className="text-fg-mute hover:text-fg"><IconX size={18} /></button>
             </div>
             <p className="text-sm text-fg-soft">
                Are you sure you want to clear all food logs for today? This action cannot be undone.
             </p>
             <div className="flex gap-3 pt-2">
               <Button variant="outline" className="flex-1" onClick={() => setShowResetConfirm(false)}>Cancel</Button>
               <Button variant="primary" className="flex-1 bg-red-500 hover:brightness-105" onClick={() => {
                 onResetTodayLog();
                 setShowResetConfirm(false);
               }}>
                  Yes, Reset
               </Button>
             </div>
        </Modal>
      )}

      {activeTab === 'log' && (
        <div className="animate-fade-in">
          {!isAdding ? (
            <>
              {/* Date Navigator */}
              {(() => {
                const { title, subtitle } = formatNavigatorLabel(selectedDate);
                const tomorrowISO = addDaysISO(toISODateString(), 1);
                return (
                  <div className="flex items-center justify-between bg-card p-2.5 rounded-card shadow-e1 border border-edge mb-4">
                    <button
                      onClick={() => onSelectDate(addDaysISO(selectedDate, -1))}
                      aria-label="Previous day"
                      className="p-2 rounded-control hover:bg-raised text-fg-soft"
                    >
                      <IconChevronLeft size={20} />
                    </button>
                    <div className="text-center">
                      <p className="font-semibold text-fg text-sm">{title}</p>
                      <p className="text-sm text-fg-mute">{subtitle}</p>
                    </div>
                    <button
                      onClick={() => {
                        const next = addDaysISO(selectedDate, 1);
                        if (next <= tomorrowISO) onSelectDate(next);
                      }}
                      aria-label="Next day"
                      className="p-2 rounded-control hover:bg-raised text-fg-soft"
                    >
                      <IconChevronRight size={20} />
                    </button>
                  </div>
                );
              })()}<div className="bg-card p-6 rounded-card shadow-e1 border border-edge mb-5 flex justify-between items-center">
                <div>
                   <h3 className="font-semibold text-fg-soft text-xs uppercase tracking-wide">Calories Remaining</h3>
                   <div className="nums text-4xl font-bold text-fg">{Math.max(0, Math.round(targets.calories - consumedMacros.calories))}</div>
                   {/* Only shown when a goal is actually moving this number, so
                       nothing changes for someone who has not set one. */}
                   {goalAdjustment !== null && (
                     <p className="nums text-xs text-fg-soft mt-1.5 inline-flex items-center gap-1">
                       <IconTargetArrow size={13} className="text-accent shrink-0" />
                       Goal-adjusted · {Math.abs(goalAdjustment)} kcal{' '}
                       {goalAdjustment < 0 ? 'below' : 'above'} maintenance
                     </p>
                   )}
                </div>
                <div className="text-right">
                   <div className="text-xs text-fg-soft uppercase tracking-wide">Eaten</div>
                   <div className="nums font-bold text-xl text-nutri">{Math.round(consumedMacros.calories)} kcal</div>
                </div>
              </div>

              {/* Today-only trackers: water + sunlight */}
              {isViewingToday ? (
                <>
                  {/* Water progress bar */}
                  <div className="bg-card p-4 rounded-card shadow-e1 border border-edge mb-4">
                    <div className="flex justify-between items-center mb-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-hydro text-sm"><IconDroplet size={16} /> Water Today</span>
                      <span className="nums text-sm font-semibold text-fg-soft">{waterLog.mlConsumed} / {waterGoalMl} ml <span className="text-fg-mute font-normal">({waterPct}%)</span></span>
                    </div>
                    <div className="h-2.5 bg-track rounded-full overflow-hidden mb-3">
                      <div className="h-full bg-hydro transition-all duration-500 rounded-full" style={{ width: `${waterPct}%` }} />
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => logWater(250)} className="flex-1 py-1.5 text-xs font-bold bg-hydro/10 text-hydro rounded-control hover:bg-hydro/20 transition-colors">+250 ml</button>
                      <button onClick={() => logWater(500)} className="flex-1 py-1.5 text-xs font-bold bg-hydro/10 text-hydro rounded-control hover:bg-hydro/20 transition-colors">+500 ml</button>
                      <button onClick={() => setIsAddingWater(true)} className="flex-1 py-1.5 text-xs font-bold bg-hydro/10 text-hydro rounded-control hover:bg-hydro/20 transition-colors">Custom</button>
                      {waterLog.mlConsumed > 0 && (
                        <button onClick={onResetWater} aria-label="Reset water" className="py-1.5 px-2 text-fg-mute bg-raised rounded-control hover:text-fg transition-colors"><IconRefresh size={14} /></button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 mb-6">
                    <button onClick={() => setIsAddingSunlight(true)} className="inline-flex items-center justify-center gap-2 py-3 bg-spark/10 rounded-tile font-bold text-spark hover:bg-spark/20 transition-colors"><IconSun size={18} /> Sunlight</button>
                    <button onClick={() => setIsMealBuilderOpen(true)} className="inline-flex items-center justify-center gap-2 py-3 bg-nutri/10 rounded-tile font-bold text-nutri hover:bg-nutri/20 transition-colors"><IconSparkles size={18} /> Builder</button>
                    <button onClick={() => setIsRecipesOpen(true)} className="inline-flex items-center justify-center gap-2 py-3 bg-accent/10 rounded-tile font-bold text-accent hover:bg-accent/20 transition-colors"><IconChefHat size={18} /> Recipes</button>
                  </div>
                </>
              ) : (
                <>
                  {/* Past-day banner */}
                  <div className="flex items-center gap-3 bg-raised border border-edge rounded-card px-4 py-3 mb-4 text-sm text-fg-soft">
                    <IconCalendar size={18} className="text-fg-mute shrink-0" />
                    <span>Viewing a past day — water &amp; sunlight tracking only available for today.</span>
                  </div>

                  {/* Meal builder still available for past-day edits */}
                  <div className="grid grid-cols-2 gap-3 mb-6">
                    <button onClick={() => setIsMealBuilderOpen(true)} className="inline-flex items-center justify-center gap-2 py-3 bg-nutri/10 rounded-tile font-bold text-nutri hover:bg-nutri/20 transition-colors"><IconSparkles size={18} /> Builder</button>
                    <button onClick={() => setIsRecipesOpen(true)} className="inline-flex items-center justify-center gap-2 py-3 bg-accent/10 rounded-tile font-bold text-accent hover:bg-accent/20 transition-colors"><IconChefHat size={18} /> Recipes</button>
                  </div>
                </>
              )}

              {/* Favourites quick-add */}
              {favouriteFoods.length > 0 && (
                <div className="mb-6">
                  <button
                    onClick={() => setShowFavourites(f => !f)}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 bg-spark/10 rounded-tile font-bold text-spark hover:bg-spark/20 transition-colors text-sm mb-2"
                  >
                    <IconStar size={16} /> Favourites ({favouriteFoods.length}) {showFavourites ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                  </button>
                  {showFavourites && (
                    <div className="bg-card rounded-card border border-edge overflow-hidden">
                      <div className="bg-raised px-4 py-2 border-b border-edge flex items-center justify-between">
                        <span className="text-xs font-semibold text-fg-soft uppercase tracking-wide">Quick add to:</span>
                        <select
                          value={favMealType}
                          onChange={e => setFavMealType(e.target.value as MealType)}
                          className="text-xs font-semibold bg-card border border-edge rounded-control px-2 py-1 text-fg"
                        >
                          {MEAL_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                      <div className="divide-y divide-edge max-h-64 overflow-y-auto">
                        {favouriteFoods.map(food => (
                          <div key={food.id} className="px-4 py-3 flex justify-between items-center hover:bg-raised transition-colors">
                            <div className="flex-1">
                              <p className="font-medium text-fg text-sm">{food.name}</p>
                              <p className="nums text-xs text-fg-mute">{Math.round(Number(food.calories) || 0)} kcal · P:{food.protein}g C:{food.carbs}g F:{food.fat}g</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => onQuickAddFavourite(food, favMealType)}
                                className="inline-flex items-center gap-1 text-xs font-bold bg-nutri-strong text-white dark:text-[#08210f] px-3 py-1.5 rounded-control hover:brightness-[1.05] transition-all"
                              ><IconPlus size={14} stroke={2.5} /> Add</button>
                              <button
                                onClick={() => onRemoveFavourite(food.id)}
                                className="text-spark hover:text-fat transition-colors"
                                aria-label="Remove from favourites"
                              ><IconStarFilled size={16} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Two across from lg up. The rest of Today stays a single
                  column — logging is a focused task and splitting the whole
                  screen would work against it — but four stacked meal cards
                  are the one part of this tab that is pure vertical scroll. */}
              <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-4 lg:items-start">
                {MEAL_TYPES.map(type => {
                  const mealLogs = logs.filter(l => l.type === type);
                  return (
                    <div key={type} className="bg-card rounded-card border border-edge shadow-e1 overflow-hidden">
                      <div className="bg-raised p-4 flex justify-between items-center border-b border-edge">
                        <h4 className="font-display font-bold text-fg">{type}</h4>
                        <span className="nums text-sm text-fg-soft">{Math.round(mealLogs.reduce((acc, l) => acc + (Number(l.food.calories) || 0), 0))} kcal</span>
                      </div>
                      <div className="divide-y divide-edge">
                        {mealLogs.length === 0 ? (
                          <div className="p-4 text-center text-fg-mute text-sm italic">Empty</div>
                        ) : (
                          mealLogs.map(log => (
                            <div key={log.id} className="p-4 flex justify-between items-center hover:bg-raised transition-colors group">
                               <div className="flex-1">
                                 <div className="font-medium text-fg">{log.food.name} <span className="text-nutri text-xs ml-2">({log.food.servingSize})</span></div>
                                 <div className="nums text-xs text-fg-mute">P: {log.food.protein}g • C: {log.food.carbs}g • F: {log.food.fat}g</div>
                               </div>
                               <div className="flex items-center gap-3">
                                   <div className="nums font-bold text-fg-soft">{Math.round(Number(log.food.calories) || 0)}</div>
                                   <div className="flex gap-1.5">
                                       {(() => {
                                         const existingFav = favouriteFoods.find(f => f.name === log.food.name);
                                         return (
                                           <button
                                             onClick={() => existingFav ? onRemoveFavourite(existingFav.id) : onAddFavourite(log.food)}
                                             aria-label={existingFav ? 'Remove from favourites' : 'Save to favourites'}
                                             className={`p-1.5 transition-colors ${existingFav ? 'text-spark' : 'text-fg-mute hover:text-spark'}`}
                                           >{existingFav ? <IconStarFilled size={16} /> : <IconStar size={16} />}</button>
                                         );
                                       })()}
                                       <button onClick={() => deleteLog(log.id)} aria-label="Delete food" className="p-1.5 text-fg-mute hover:text-fat transition-colors">
                                         <IconTrash size={16} />
                                       </button>
                                   </div>
                               </div>
                            </div>
                          ))
                        )}
                        <button onClick={() => { setSelectedMeal(type); setIsAdding(true); }} className="w-full inline-flex items-center justify-center gap-1.5 p-3 text-sm font-bold text-nutri hover:bg-nutri/5 transition-colors"><IconPlus size={16} stroke={2.5} /> Add Food</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="bg-card rounded-modal shadow-lg dark:shadow-none border border-edge p-6">
              <div className="flex justify-between items-center mb-6">
                <h3 className="font-display text-xl font-bold text-fg leading-tight tracking-[-0.01em]">Add to {selectedMeal}</h3>
                <button onClick={() => setIsAdding(false)} className="text-fg-soft hover:text-fg text-sm font-medium">Cancel</button>
              </div>
              <div className="mb-8">
                 <label htmlFor="ai-food-input" className="inline-flex items-center gap-1.5 text-sm font-bold text-fg mb-2"><IconSparkles size={16} className="text-nutri" /> Quick add with AI</label>
                 <div className="flex gap-2">
                   <input
                     id="ai-food-input"
                     type="text"
                     value={aiInput}
                     onChange={e => setAiInput(e.target.value)}
                     onKeyDown={e => { if (e.key === 'Enter' && !isAiLoading && aiInput) handleAiParse(); }}
                     placeholder="e.g. 2 eggs and a banana"
                     aria-invalid={!!aiError}
                     aria-describedby={aiError ? 'ai-food-error' : undefined}
                     className="flex-1 p-3 bg-card border-2 border-edge rounded-control text-fg placeholder:text-fg-mute focus:border-nutri focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri focus-visible:ring-offset-2 focus-visible:ring-offset-page"
                   />
                   {speech.supported && (
                     <button
                       type="button"
                       onClick={speech.listening ? speech.stop : speech.start}
                       aria-label={speech.listening ? 'Stop dictating' : 'Dictate your food'}
                       aria-pressed={speech.listening}
                       disabled={isAiLoading}
                       className={`shrink-0 w-12 rounded-control border-2 flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-50 ${
                         speech.listening
                           ? 'border-fat bg-fat/10 text-fat animate-pulse'
                           : 'border-edge text-fg-soft hover:border-nutri hover:text-nutri'
                       }`}
                     >
                       {speech.listening ? <IconPlayerStopFilled size={18} /> : <IconMicrophone size={18} />}
                     </button>
                   )}
                   <Button onClick={handleAiParse} disabled={!aiInput} loading={isAiLoading} loadingLabel="Adding…">Add</Button>
                 </div>
                 {speech.listening && (
                   <p className="mt-2 text-sm text-fg-soft" aria-live="polite">Listening… say what you ate.</p>
                 )}
                 {(aiError || speech.error) && (
                   <p id="ai-food-error" role="alert" className="mt-2 text-sm text-fat">{aiError ?? speech.error}</p>
                 )}
              </div>
            </div>
          )}

          {/* Destructive, so it sits after the log it clears rather than above
              it. Nobody arrives on this screen wanting to erase the day. */}
          {isViewingToday && (
            <div className="flex justify-end pt-2">
              <Button
                variant="danger"
                onClick={() => setShowResetConfirm(true)}
                className="text-sm font-bold"
              >
                Reset Today&apos;s Log
              </Button>
            </div>
          )}

          {/* Thumb-reach logging, phones only.
              On a laptop "Add Food" sits inside each meal card and that is
              fine. On a phone those buttons are a scroll away from wherever you
              are, and the entire reason to open this on a phone is to log
              something in ten seconds. Hidden once the add form is already
              open, and hidden on past days, which are read-only by design. */}
          {!isAdding && isViewingToday && (
            <button
              onClick={() => { setSelectedMeal(mealTypeForNow()); setIsAdding(true); }}
              aria-label="Log food"
              className="lg:hidden fixed right-5 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30
                         w-14 h-14 rounded-full bg-nutri-strong text-white shadow-e3
                         flex items-center justify-center active:scale-95 transition-transform
                         focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri focus-visible:ring-offset-2"
            >
              <IconPlus size={26} stroke={2.5} />
            </button>
          )}
        </div>
      )}

      {activeTab === 'trends' && (
        <div className="animate-fade-in space-y-6">
          <NutritionInsights
            dailySummaries={insightsSummaries}
            targets={targets}
            profile={profile}
            plan={plan}
          />
          <div className="flex justify-end">
            <SegmentedControl<number>
              label="Trend range"
              nums
              value={rangeDays}
              onChange={setRangeDays}
              segments={rangeOptions.map((days) => ({
                value: days,
                label: `${days}D`,
                ariaLabel: `Last ${days} days`,
              }))}
            />
          </div>
          {/* The two numbers people actually came for. Averages were already
              computed for the AI payload and never shown; "what do I keep
              missing" was answered nowhere — the daily gaps list only ever
              described today. */}
          {rangeAverages.daysLogged > 0 && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Card
                title="Your averages"
                description={`Across the ${rangeAverages.daysLogged} day${rangeAverages.daysLogged === 1 ? '' : 's'} you logged in this range.`}
              >
                <div className="grid grid-cols-2 gap-3">
                  <StatTile
                    label="Avg calories"
                    value={rangeAverages.avgCalories.toLocaleString()}
                    unit="kcal"
                    tone="nutri"
                    caption={`Target ${targets.calories.toLocaleString()}`}
                  />
                  <StatTile
                    label="Avg protein"
                    value={rangeAverages.avgProtein}
                    unit="g"
                    tone="spark"
                    caption={`Target ${targets.protein}g`}
                  />
                </div>
              </Card>

              <Card
                title="Most missed nutrients"
                description="Days you came in under half your target. Ceilings like sodium are excluded."
              >
                {missedNutrients.length === 0 ? (
                  <p className="text-sm text-fg-soft">
                    Nothing consistently short in this range — you hit at least half your
                    target on every nutrient, every logged day.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {missedNutrients.map((m) => (
                      <li key={m.nutrient} className="flex items-center justify-between gap-3">
                        <button
                          onClick={() => setSelectedNutrient(m.nutrient)}
                          className="text-left min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri rounded-control"
                        >
                          <div className="font-semibold text-sm text-fg group-hover:text-nutri transition-colors truncate">
                            {m.nutrient}
                          </div>
                          <div className="text-[11px] text-fg-mute truncate">
                            {NUTRIENT_INFO[m.nutrient]?.sources.slice(0, 2).join(' · ')}
                          </div>
                        </button>
                        <div className="text-right shrink-0">
                          <div className="nums text-sm font-bold text-fat">
                            {m.daysMissed}<span className="text-fg-mute font-medium"> of {m.daysLogged}</span>
                          </div>
                          <div className="nums text-[11px] text-fg-mute">avg {m.avgPct}% of target</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}

          <StatTrends series={statSeries} consistency={consistency} rangeDays={rangeDays} />

          <TrendCharts
            dailySummaries={trendDailySummaries}
            weeklyTotals={trendTotals}
            calorieTarget={targets.calories}
            proteinTarget={targets.protein}
            rangeDays={rangeDays}
          />

        </div>
      )}

      {activeTab === 'analysis' && (
        <div className="animate-fade-in space-y-8">
          {/* A plain stack. The two-column area is the `data-report-cols`
              wrapper below, so full-width surfaces stay full width without
              needing a span, and the PDF clone flattens only that wrapper. */}
          <div ref={reportRef} data-report-root className="space-y-8">

           {/* Body-system support leads the tab: it is the surface that makes
               the raw percentages below legible. Inside reportRef so the
               exported PDF leads with it too. Deterministic, no AI call.
               Full width: it has nine rings in its own grid. */}
           <BodySystems
             consumedMicros={consumedMicros}
             consumedMacros={consumedMacros}
             targets={targets}
             profile={profile}
             onAskCoach={(subject, systems) => setCoach({ subject, systems })}
           />

           {/* Two independent column stacks, NOT a row-based grid.

               Auto-placement fills row by row and sizes each row to its
               tallest card, so a short card leaves a hole beneath it and an
               odd number of cards leaves a whole empty cell. Measured at
               1440px that was 874px of dead space: 155 under Daily Summary,
               413 under Micronutrient Score, and 306 beside Macro Targets
               sitting alone in a two-column row.

               Two stacks pack tightly instead, and the split is by subject
               rather than by arithmetic: micronutrients on the left, energy
               and the day on the right. Their heights happen to land within
               ~10px of each other, which is why this grouping was chosen over
               the several others that also balanced. */}
           <div
             data-report-cols
             className="space-y-8 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start"
           >
             <div className="space-y-8">
             <section className="p-6 rounded-modal text-white shadow-lg" style={{background: 'linear-gradient(135deg, #16a34a, #15803d)'}}>
               <div className="flex justify-between items-center mb-4">
                  <div><h3 className="font-display text-xl font-bold leading-tight">Micronutrient Score</h3></div>
                  <div className="nums text-5xl font-bold">{microScore}</div>
               </div>
               <div className="h-2 bg-black/20 rounded-full overflow-hidden mb-6">
                  <div className="h-full bg-white/90 transition-all duration-1000" style={{ width: `${microScore}%` }} />
               </div>

               {nailedNutrients.length > 0 && (
                  <div className="bg-white/10 p-4 rounded-tile backdrop-blur-sm border border-white/20">
                      <h4 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-white/70 mb-2"><IconFlame size={14} /> You're nailing these:</h4>
                      <div className="flex flex-wrap gap-2">
                          {nailedNutrients.map(n => (
                              <span key={n} className="bg-white/20 px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1">
                                  <IconCheck size={13} stroke={3} /> {n}
                              </span>
                          ))}
                      </div>
                  </div>
               )}
               {nailedNutrients.length === 0 && (
                  <div className="text-sm text-white/70 italic">
                    Track more nutrient-dense whole foods to see your essential wins here!
                  </div>
               )}
             </section>

             {/* Priority-nutrient bars. Lived in Trends in v1; it answers
                 "how am I doing today?", not "how has the week gone?" ── */}
             <Card title="Micronutrient Snapshot">
               <p className="text-sm text-fg-mute mb-6">Today&apos;s progress toward priority nutrient targets</p>
               <div className="space-y-4">
                 {PRIORITY_MICROS.map((key) => {
                   const info = NUTRIENT_INFO[key];
                   const rowTarget = targetFor(key, profile);
                   if (!rowTarget) return null;
                   const current = consumedMicros[key] || 0;
                   const pct = Math.round((current / rowTarget) * 100);
                   const barPct = Math.min(pct, 100);
                   const colorClass =
                     pct >= 80 ? 'bg-nutri' : pct >= 40 ? 'bg-spark' : 'bg-fat';
                   const displayAmount =
                     current > 0 ? Math.round(current * 10) / 10 : 0;

                   return (
                     <div key={key}>
                       <div className="flex justify-between items-baseline gap-3 mb-1.5">
                         <span className="text-sm font-semibold text-fg">{key}</span>
                         <span className="nums text-xs text-fg-soft shrink-0">
                           {displayAmount}
                           {info.unit}
                           <span className="mx-1 text-fg-mute">·</span>
                           <span className={`font-bold ${pct >= 80 ? 'text-nutri' : pct >= 40 ? 'text-spark' : 'text-fat'}`}>
                             {pct}% of target
                           </span>
                         </span>
                       </div>
                       <div className="h-2.5 bg-track rounded-full overflow-hidden">
                         <div
                           className={`h-full transition-all duration-500 ${colorClass}`}
                           style={{ width: `${barPct}%` }}
                         />
                       </div>
                     </div>
                   );
                 })}
               </div>
             </Card>
             </div>

             <div className="space-y-8">
             {/* ── Daily Summary (water + weight) — included in PDF export ── */}
             <Card title="Daily Summary">
               <div className="grid grid-cols-2 gap-4">
                 {/* Water */}
                 <div className="bg-hydro/10 rounded-tile p-4">
                   <p className="inline-flex items-center gap-1 text-xs font-semibold text-hydro uppercase tracking-widest mb-1"><IconDroplet size={13} /> Water</p>
                   {/* Only one day of water is stored (waterLog is a single
                       {date, mlConsumed}), so a past day has no figure to show.
                       It used to render today's number regardless of the date
                       being viewed, which made a past report quietly wrong. */}
                   {waterLog.date === selectedDate ? (
                     <>
                       <p className="nums text-2xl font-bold text-hydro">{waterLog.mlConsumed} <span className="text-sm font-normal opacity-70">/ {Math.min(Math.round(profile.weightKg * 35), 3500)} ml</span></p>
                       <div className="h-1.5 bg-hydro/20 rounded-full mt-2 overflow-hidden">
                         <div className="h-full bg-hydro rounded-full" style={{ width: `${Math.min(Math.round((waterLog.mlConsumed / Math.min(Math.round(profile.weightKg * 35), 3500)) * 100), 100)}%` }} />
                       </div>
                     </>
                   ) : (
                     <p className="text-sm text-fg-mute italic mt-1">Only tracked for today</p>
                   )}
                 </div>
                 {/* Weight */}
                 <div className="bg-raised rounded-tile p-4">
                   <p className="inline-flex items-center gap-1 text-xs font-semibold text-fg-mute uppercase tracking-widest mb-1"><IconScale size={13} /> Weight</p>
                   {/* The weight in force on the day being viewed, not the most
                       recent weigh-in: a report for last Tuesday was showing
                       today's weight. */}
                   {weightOnSelectedDate !== null ? (
                     <>
                       <p className="nums text-2xl font-bold text-fg">{toDisplayWeight(weightOnSelectedDate, weightUnit)} <span className="text-sm font-normal text-fg-mute">{weightUnit}</span></p>
                       {weightHistory.length > 1 && (() => {
                         const baseline = (weightHistory.find(e => e.isBaseline) ?? weightHistory[0]).kg;
                         const current = weightOnSelectedDate;
                         const delta = +(current - baseline).toFixed(1);
                         return (
                           <p className={`nums text-xs font-bold mt-1 ${delta < 0 ? 'text-nutri' : delta > 0 ? 'text-spark' : 'text-fg-mute'}`}>
                             {delta > 0 ? '+' : ''}{toDisplayWeight(delta, weightUnit)} {weightUnit} from start
                           </p>
                         );
                       })()}
                     </>
                   ) : (
                     <p className="text-sm text-fg-mute italic mt-1">Not logged yet</p>
                   )}
                 </div>
               </div>
             </Card>

             {/* ── Macro donut chart ── */}
             {(() => {
               const proteinKcal = Math.round(consumedMacros.protein * 4);
               const carbsKcal   = Math.round(consumedMacros.carbs * 4);
               const fatKcal     = Math.round(consumedMacros.fat * 9);
               const totalKcal   = proteinKcal + carbsKcal + fatKcal;
               // Concrete hex (not CSS vars) so the SVG fill renders in Safari too; these vivid hues read on both light and dark.
               const COLORS = ['#22c55e', '#f59e0b', '#f43f5e'];
               const macroSlices = [
                 { name: 'Protein',  kcal: proteinKcal, grams: Math.round(consumedMacros.protein), color: COLORS[0] },
                 { name: 'Carbs',    kcal: carbsKcal,   grams: Math.round(consumedMacros.carbs),   color: COLORS[1] },
                 { name: 'Fat',      kcal: fatKcal,     grams: Math.round(consumedMacros.fat),     color: COLORS[2] },
               ];
               const hasData = totalKcal > 0;
               // The logged calorie figure and the macro grams come from the same
               // AI response but are not derived from each other, so they rarely
               // agree exactly: fibre, alcohol and rounding all land in the gap.
               // Showing 900 here and 1000 on Today with both labelled "kcal" was
               // the bug — the numbers are fine, the silence about them was not.
               const loggedKcal = Math.round(consumedMacros.calories);
               const unaccounted = loggedKcal - totalKcal;
               // 2% or 20 kcal, whichever is larger: below that it is rounding.
               const materialGap = Math.abs(unaccounted) > Math.max(20, loggedKcal * 0.02);

               return (
                 <Card
                   title="Calorie Breakdown"
                   description={`How today's ${loggedKcal} logged kcal split across the macros.`}
                 >
                   {hasData ? (
                     <div className="flex flex-col sm:flex-row items-center gap-6">
                       <div className="relative w-44 h-44 shrink-0">
                         <ResponsiveContainer width="100%" height="100%">
                           <PieChart>
                             <Pie data={macroSlices.filter(s => s.kcal > 0)} dataKey="kcal"
                               cx="50%" cy="50%" innerRadius={52} outerRadius={72} paddingAngle={3} startAngle={90} endAngle={-270}>
                               {macroSlices.filter(s => s.kcal > 0).map(s => (
                                 <Cell key={s.name} fill={s.color} stroke="none" />
                               ))}
                             </Pie>
                             <Tooltip formatter={(v: number) => [`${v} kcal`]} />
                           </PieChart>
                         </ResponsiveContainer>
                         <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                           <span className="nums text-2xl font-bold text-fg">{totalKcal}</span>
                           <span className="text-xs text-fg-mute font-medium">kcal from macros</span>
                         </div>
                       </div>
                       <div className="flex flex-col gap-3 flex-1 w-full">
                         {macroSlices.map(s => (
                           <div key={s.name} className="flex items-center gap-3">
                             <div className="w-3 h-3 rounded-full shrink-0" style={{ background: s.color }} />
                             <span className="text-sm font-semibold text-fg w-16">{s.name}</span>
                             <div className="flex-1 h-2 bg-track rounded-full overflow-hidden">
                               <div className="h-full rounded-full transition-all duration-500"
                                 style={{ width: `${totalKcal > 0 ? Math.round((s.kcal / totalKcal) * 100) : 0}%`, background: s.color }} />
                             </div>
                             <span className="nums text-sm font-bold text-fg-soft w-12 text-right">{s.grams}g</span>
                             <span className="nums text-xs text-fg-mute w-8 text-right">{totalKcal > 0 ? Math.round((s.kcal / totalKcal) * 100) : 0}%</span>
                           </div>
                         ))}
                       </div>
                     </div>
                   ) : (
                     <div className="flex flex-col items-center justify-center py-8 text-fg-mute">
                       <IconBowl size={40} className="mb-2 opacity-60" />
                       <p className="text-sm font-medium">Log food to see your macro breakdown</p>
                     </div>
                   )}

                   {/* Reconcile the two figures rather than leaving the reader to
                       notice they differ. Only when the gap is bigger than
                       rounding — otherwise this is noise on every single day. */}
                   {hasData && materialGap && (
                     <p className="nums text-xs text-fg-mute mt-4 pt-3 border-t border-edge">
                       {loggedKcal} kcal logged · {Math.abs(unaccounted)}{' '}
                       {unaccounted > 0 ? 'not explained by these macros' : 'more than the logged total'}.{' '}
                       <span className="text-fg-soft">
                         Fibre, alcohol and rounding usually account for the difference.
                       </span>
                     </p>
                   )}
                 </Card>
               );
             })()}

             <Card title="Macro Targets">
               <ProgressBar label="Protein" current={consumedMacros.protein} target={targets.protein} unit="g" colorClass="bg-protein" />
               <ProgressBar label="Carbohydrates" current={consumedMacros.carbs} target={targets.carbs} unit="g" colorClass="bg-carbs" />
               <ProgressBar label="Fats" current={consumedMacros.fat} target={targets.fat} unit="g" colorClass="bg-fat" />
               <ProgressBar label="Fiber" current={consumedMicros["Fiber"] || 0} target={targetFor("Fiber", profile)} unit="g" colorClass="bg-nutri" />
             </Card>
             </div>
           </div>

           <Card
              title="Micronutrient Breakdown"
              description="Targets are set for your age and sex, not the one-size label value."
           >
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                 {/* Fiber is excluded because it has its own progress bar above,
                     with the macros where it belongs — not because it is
                     untracked. Sugar and Sodium ARE here: both are ceilings, and
                     a tracked nutrient the user is never shown is the same
                     collected-but-unused problem as any other. */}
                 {MICRO_KEYS.filter(k => k !== 'Fiber').map(key => {
                    const amount = Number(consumedMicros[key] || 0);
                    const info = NUTRIENT_INFO[key];
                    const target = targetFor(key, profile);
                    const pct = target ? Math.round((amount / target) * 100) : 0;
                    // A ceiling is not a goal. Sodium at 150% means 50% OVER the
                    // limit, and rendering that as "150% DV" in success-green
                    // told the user they were doing well at the exact moment
                    // they should ease off. Ceilings read as "of limit", and
                    // turn warning-coloured once exceeded.
                    const isCeiling = info.direction === 'ceiling';
                    const over = isCeiling && pct > 100;
                    return (
                      <button key={key} onClick={() => setSelectedNutrient(key)} className="p-4 rounded-tile border border-edge bg-raised flex flex-col justify-between hover:border-nutri text-left transition-all active:scale-[0.98]">
                         <div className="text-[10px] font-semibold text-fg-mute uppercase truncate" title={key}>{key}</div>
                         <div className="nums text-lg font-bold text-fg">{amount > 0 ? Math.round(amount * 10) / 10 : '-'}<span className="text-xs font-normal text-fg-soft ml-1">{info.unit}</span></div>
                         {target && amount > 0 && (
                           <div className={`nums text-[10px] font-bold mt-1 ${over ? 'text-fat' : 'text-nutri'}`}>
                             {pct}%{isCeiling ? ' of limit' : ' of target'}
                           </div>
                         )}
                      </button>
                    )
                 })}
              </div>
           </Card>

           {/* Spans both columns: on a bad day this lists ten nutrients, and in
               a half-width column that was a 1600px ribbon with dead space
               beside it. Full width lets the gaps themselves sit two across. */}
           <section className="rounded-card border border-edge shadow-e1 overflow-hidden">
              {nutrientGaps.length > 0 ? (
                <>
                  <div className="bg-gradient-to-r from-spark to-fat px-6 py-4">
                    <h3 className="font-display text-lg font-bold text-white leading-tight">What You&apos;re Missing Today</h3>
                    <p className="text-sm text-white/85 mt-1">
                      Priority nutrients below 50% of your daily target
                    </p>
                  </div>
                  <div className="bg-spark/5 p-6 space-y-4 sm:space-y-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-4 sm:items-start">
                    {nutrientGaps.map(({ key, displayPct, sources }) => (
                      <div
                        key={key}
                        className="bg-card p-4 rounded-tile border border-edge shadow-e1"
                      >
                        <div className="flex justify-between items-start gap-3 mb-3">
                          <h4 className="font-display font-bold text-fg">{key}</h4>
                          <span className="nums text-sm font-black text-fat bg-fat/10 px-2.5 py-1 rounded-control border border-fat/20 shrink-0">
                            {displayPct} DV
                          </span>
                        </div>
                        <p className="text-xs font-bold text-fg-mute uppercase tracking-wider mb-2">
                          Top food sources
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {sources.map((source, idx) => (
                            <span
                              key={idx}
                              className="text-sm font-semibold text-fg bg-raised px-3 py-1.5 rounded-control border border-edge"
                            >
                              {source}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="bg-nutri/5 p-6 border border-nutri/20">
                  <div className="flex items-start gap-4">
                    <span className="w-9 h-9 rounded-full bg-nutri/15 text-nutri flex items-center justify-center shrink-0"><IconCheck size={20} stroke={2.5} /></span>
                    <div>
                      <h3 className="font-display text-lg font-bold text-fg leading-tight">All priority nutrients on track</h3>
                      <p className="text-sm text-fg-soft mt-1">
                        Every priority micronutrient is at least 50% of your daily target today. Keep it up!
                      </p>
                    </div>
                  </div>
                </div>
              )}
           </section>
          </div>

          {/* Sits after the report it exports, not floating above the hero.
              Outside reportRef so the button never appears in the PDF. */}
          <div className="flex flex-col items-end gap-2">
            <Button
              variant="outline"
              onClick={handleExportPDF}
              loading={isExporting}
              loadingLabel="Preparing…"
              className="inline-flex items-center gap-1.5 text-sm font-bold"
            >
              <IconFileText size={16} /> Export PDF
            </Button>
            {exportError && (
              <p role="alert" className="text-sm text-fat">{exportError}</p>
            )}
          </div>
        </div>
      )}
      {coach && (
        <Coach
          profile={profile}
          systems={coach.systems}
          subject={coach.subject}
          planFocus={plan?.nutritionFocus}
          dailyCalorieTarget={targets.calories}
          onClose={() => setCoach(null)}
        />
      )}

      {selectedNutrient && NUTRIENT_INFO[selectedNutrient] && (
        <Modal onClose={() => setSelectedNutrient(null)} labelledBy="nutrient-modal-title" className="bg-card rounded-modal p-6 max-w-md w-full shadow-e3">
            <div className="flex justify-between items-start mb-4">
               <h3 id="nutrient-modal-title" className="text-2xl font-bold text-fg">{selectedNutrient}</h3>
               <button onClick={() => setSelectedNutrient(null)} aria-label="Close" className="text-fg-mute hover:text-fg p-1"><IconX size={20} /></button>
            </div>
            <div className="space-y-6">
              <p className="text-fg-soft leading-relaxed text-sm">{NUTRIENT_INFO[selectedNutrient].description}</p>

              {/* A ceiling is a limit, not something to reach. Labelling Sodium
                  "Daily Target" in success-green and then listing "Suggested
                  Food Sources: Table Salt, Processed Foods, Pickles" told the
                  user to eat more salt to hit it. The underlying data was always
                  honest — the description, the caution and the "<2300mg" are all
                  correct — it was the framing around it that inverted them. */}
              {(() => {
                const info = NUTRIENT_INFO[selectedNutrient];
                const isCeiling = info.direction === 'ceiling';
                return (
                  <>
                    <div className={`flex justify-between items-center p-4 rounded-control ${isCeiling ? 'bg-spark/10' : 'bg-nutri/10'}`}>
                       <span className={`font-bold text-sm ${isCeiling ? 'text-spark' : 'text-nutri'}`}>
                         {isCeiling ? 'Daily Limit' : 'Daily Target'}
                       </span>
                       <span className={`nums font-bold text-xl ${isCeiling ? 'text-spark' : 'text-nutri'}`}>{info.dailyValue}</span>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-fg-mute uppercase tracking-widest mb-3">
                        {isCeiling ? 'Common Sources' : 'Suggested Food Sources'}
                      </h4>
                      {isCeiling && (
                        <p className="text-sm text-fg-soft mb-3">
                          Where this usually comes from — worth watching rather than seeking out.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {info.sources.map((source, idx) => (
                          <div key={idx} className="bg-raised text-fg px-3 py-2 rounded-control text-sm font-semibold border border-edge">
                            {source}
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                );
              })()}

              {NUTRIENT_INFO[selectedNutrient].caution && (
                <div className="bg-spark/10 p-3 rounded-control text-[11px] text-fg-soft leading-tight">
                  <span className="font-bold text-spark">Precaution:</span> {NUTRIENT_INFO[selectedNutrient].caution}
                </div>
              )}
            </div>
        </Modal>
      )}
      {isAddingSunlight && (
        <Modal onClose={() => setIsAddingSunlight(false)} labelledBy="sunlight-modal-title" className="bg-card rounded-modal p-6 max-w-sm w-full shadow-e3 space-y-4">
                 <div className="flex justify-between items-center">
                    <h3 id="sunlight-modal-title" className="inline-flex items-center gap-2 text-xl font-bold text-fg"><IconSun size={20} className="text-spark" /> Log Sunlight</h3>
                    <button onClick={() => setIsAddingSunlight(false)} aria-label="Close" className="text-fg-mute hover:text-fg"><IconX size={18} /></button>
                 </div>
                 <p className="text-sm text-fg-soft">
                    Sun exposure helps your body produce Vitamin D.
                 </p>
                 <Field
                    label="Duration (minutes)"
                    accent="spark"
                    emphasis
                    suffix="min"
                    type="number"
                    autoFocus
                    placeholder="e.g. 15"
                    value={sunlightMins}
                    onChange={e => setSunlightMins(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSaveSunlight()}
                 />
                 <Button variant="primary" className="bg-spark hover:brightness-105 w-full" onClick={handleSaveSunlight}>
                    Add Vitamin D
                 </Button>
        </Modal>
      )}
      {isAddingWater && (
        <Modal onClose={() => setIsAddingWater(false)} labelledBy="water-modal-title" className="bg-card rounded-modal p-6 max-w-sm w-full shadow-e3 space-y-4">
            <div className="flex justify-between items-center">
              <h3 id="water-modal-title" className="inline-flex items-center gap-2 text-xl font-bold text-fg"><IconDroplet size={20} className="text-hydro" /> Log Water</h3>
              <button onClick={() => setIsAddingWater(false)} aria-label="Close" className="text-fg-mute hover:text-fg"><IconX size={18} /></button>
            </div>
            <Field
              label="Amount"
              accent="hydro"
              emphasis
              suffix="ml"
              type="number"
              autoFocus
              placeholder="e.g. 350"
              value={waterInput}
              onChange={e => setWaterInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleCustomWater()}
            />
            <Button variant="primary" className="bg-hydro hover:brightness-105 w-full" onClick={handleCustomWater}>
              Add Water
            </Button>
        </Modal>
      )}
      {isRecipesOpen && (
        <RecipeBuilderModal
          recipes={recipes}
          onSave={onSaveRecipe}
          onDelete={onDeleteRecipe}
          onLog={(meal, food) => { onAddFood(meal, food); setIsRecipesOpen(false); }}
          onClose={() => setIsRecipesOpen(false)}
        />
      )}

      {isMealBuilderOpen && (
        <Modal onClose={() => setIsMealBuilderOpen(false)} labelledBy="mealbuilder-modal-title" className="bg-card rounded-modal p-6 max-w-2xl w-full shadow-e3 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 id="mealbuilder-modal-title" className="inline-flex items-center gap-2 text-2xl font-bold text-fg"><IconSparkles size={22} className="text-nutri" /> Smart Meal Builder</h3>
              <button onClick={() => setIsMealBuilderOpen(false)} aria-label="Close" className="text-fg-mute hover:text-fg"><IconX size={22} /></button>
            </div>
            <div className="mb-6">
              <label htmlFor="meal-criteria" className="block text-xs font-semibold uppercase tracking-wider text-fg-soft mb-1.5">Describe what you need</label>
              <textarea
                id="meal-criteria"
                className="w-full p-4 bg-card border-2 border-edge rounded-control focus:border-nutri focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nutri focus-visible:ring-offset-2 focus-visible:ring-offset-page text-fg placeholder:text-fg-mute mb-3"
                placeholder="e.g., 'A high protein vegan breakfast under 400 calories'"
                rows={2}
                value={mealCriteria}
                onChange={e => setMealCriteria(e.target.value)}
              />
              <div className="flex gap-4 items-center">
                <select
                  value={targetMeal}
                  onChange={e => setTargetMeal(e.target.value as MealType)}
                  className="p-3 border-2 border-edge rounded-control font-medium bg-card text-fg"
                >
                  {MEAL_TYPES.map(t => <option key={t} value={t}>Plan for {t}</option>)}
                </select>
                <Button onClick={handleMealGenerate} disabled={isMealLoading || !mealCriteria} className="flex-1">
                  {isMealLoading ? 'Thinking...' : 'Generate Ideas'}
                </Button>
              </div>
              {mealError && (
                <div className="mt-3 inline-flex items-center gap-2 p-3 bg-fat/10 rounded-control text-fat text-sm font-medium">
                  <IconX size={16} stroke={2.5} /> {mealError}
                </div>
              )}
            </div>
            {mealSuggestions.length > 0 && (
              <div className="space-y-4">
                <h4 className="font-semibold text-fg-mute uppercase text-xs tracking-wider">Suggestions</h4>
                <div className="grid gap-4">
                  {mealSuggestions.map((s, idx) => (
                    <div key={idx} className="border border-edge rounded-card p-5 hover:border-nutri/50 transition-colors bg-raised cursor-pointer" onClick={() => setRecipeModal(s)}>
                      <div className="flex justify-between items-start mb-2">
                        <h5 className="font-bold text-xl text-fg">{s.name}</h5>
                        <Button variant="outline" className="!py-1 !px-3 text-xs" onClick={(e) => { e.stopPropagation(); handleAddMealSuggestion(s); }}>
                          Add to Log
                        </Button>
                      </div>
                      <p className="text-fg-soft text-sm mb-3">{s.description}</p>
                      <div className="nums flex gap-3 text-sm">
                        <span className="font-bold text-fg">{Math.round(Number(s.calories) || 0)} kcal</span>
                        <span className="text-fg-soft">P: <span className="font-semibold text-fg">{s.protein}g</span></span>
                        <span className="text-fg-soft">C: <span className="font-semibold text-fg">{s.carbs}g</span></span>
                        <span className="text-fg-soft">F: <span className="font-semibold text-fg">{s.fat}g</span></span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </Modal>
      )}
{recipeModal && (
        <RecipeModal
          meal={recipeModal}
          profile={profile}
          onClose={() => setRecipeModal(null)}
          onAddToLog={() => {
            logFood(targetMeal, {
              id: `meal-${Date.now()}`,
              name: recipeModal.name,
              servingSize: '1 serving',
              calories: recipeModal.calories,
              protein: recipeModal.protein,
              carbs: recipeModal.carbs,
              fat: recipeModal.fat,
              micros: recipeModal.micros,
            });
          }}
        />
      )}
    </div>
  );
};
