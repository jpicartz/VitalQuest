import type { WeightUnit } from './utils/units';
export enum Gender {
  Male = 'Male',
  Female = 'Female',
  PreferNotToSay = 'PreferNotToSay'
}

export enum ActivityLevel {
  Sedentary = 'Sedentary (office job, little exercise)',
  Light = 'Lightly Active (1-3 days/week)',
  Moderate = 'Moderately Active (3-5 days/week)',
  VeryActive = 'Very Active (6-7 days/week)',
  ExtraActive = 'Extra Active (physical job or training)'
}

export enum Goal {
  FatLoss = 'Fat Loss',
  MuscleGain = 'Muscle Gain',
  Endurance = 'Endurance / Performance',
  GeneralHealth = 'General Health & Maintenance'
}

export enum DietaryRestriction {
  Vegan = 'Vegan',
  Vegetarian = 'Vegetarian',
  GlutenFree = 'Gluten-Free',
  LactoseFree = 'Lactose-Free',
  Kosher = 'Kosher',
  Halal = 'Halal',
  None = 'None'
}

export interface UserProfile {
  age: number;
  gender: Gender;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  dailySteps?: number;
  goal: Goal;
  dietaryRestrictions: DietaryRestriction[];
  medicationsOrConditions: string;
  sleepHours: number;
  /**
   * Display unit for weights. Storage is always kg — this only controls what
   * the user types and reads. Optional so profiles saved before this existed
   * hydrate cleanly; absent means kg.
   */
  weightUnit?: WeightUnit;
  /**
   * Manual protein target in grams per kg of bodyweight.
   *
   * Overrides the goal-based default. Stored per kg even when entered as
   * g/lb, for the same reason weight is: one stored unit, converted only at
   * the input and display edges.
   */
  proteinPerKg?: number;
}

// Calculated locally
export interface CalculatedMetrics {
  bmi: number;
  bmr: number;
  tdee: number;
  bmiCategory: string;
  macros: {
    protein: number;
    fat: number;
    carbs: number;
  }
}

// Targets for the tracker
export interface MacroTargets {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

// AI Generated Response Structure
export interface SupplementRecommendation {
  name: string;
  reason: string;
  caution: string; // Safety note
  priority: 'High' | 'Medium' | 'Low';
}

export interface Habit {
  id: string;
  title: string;
  description: string;
  category: 'Nutrition' | 'Sleep' | 'Movement' | 'Mindfulness';
  xpReward: number;
}

export interface WellnessPlan {
  summary: string;
  currentStrengths: string[]; // What the user is doing well
  areasForImprovement: string[]; // What needs work
  nutritionFocus: string; // Food-first advice
  nutritionGaps: string[];
  safeSupplements: SupplementRecommendation[];
  dailyQuests: Habit[];
  safetyDisclaimer: string; // AI generated context-specific disclaimer
  /** True when the AI call failed and this is generic offline guidance,
   *  not advice generated from the user's profile. Surfaced in the UI so a
   *  network error is never mistaken for a personalized recommendation. */
  isFallback?: boolean;
}

export interface GamificationState {
  xp: number;
  level: number;
  streak: number;
  completedQuestIds: string[]; // Resets daily
  badges: string[];            // Earned badge IDs
  lastQuestDate?: string;      // ISO date of last quest completion reset
  lastLogDate?: string;        // ISO date of last food log (for streak)
}

/** A user-set weight target. Validated by utils/goalProjection before use. */
export interface StoredWeightGoal {
  targetKg: number;
  targetDate: string;  // ISO date YYYY-MM-DD
  setOn: string;       // ISO date the goal was created
}

export interface WaterLog {
  date: string;       // ISO date YYYY-MM-DD
  mlConsumed: number;
}

export interface WeightEntry {
  date: string;      // ISO date YYYY-MM-DD
  kg: number;
  isBaseline?: true; // Set on the onboarding entry — never overwritten by handleLogWeight
}

export interface ExerciseEntry {
  id: string;
  date: string;        // ISO date YYYY-MM-DD
  type: string;        // e.g. 'Running', 'Yoga'
  durationMin: number;
  notes?: string;
  xpEarned: number;
}

// --- New Types for Food Logging & Nutrition ---

export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack';

export interface Micronutrients {
  [key: string]: number; // e.g., "Vitamin C": 40 (mg implied or handled in display)
}

export interface FoodItem {
  id: string;
  name: string;
  servingSize?: string; // e.g., "100g", "1 cup", "4oz"
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  micros?: Micronutrients;
}

export interface MealLog {
  id: string;
  type: MealType;
  food: FoodItem;
  timestamp: number;
}

export interface DailyLog {
  date: string; // ISO date string YYYY-MM-DD
  meals: MealLog[];
}

export interface NutrientEducation {
  description: string;
  sources: string[];
  caution?: string;
  dailyValue?: string; // Text representation e.g. "90mg"
  targetVal?: number;  // Numeric value for percentage calc
  unit?: string;       // Unit string e.g. "mg", "mcg"
  /**
   * How to read `targetVal`. 'goal' (the default) means more is better up to
   * the target. 'ceiling' means the target is an upper limit — Sodium and Sugar
   * are stored identically to goals, so any generic consumed/target loop would
   * otherwise reward a salty day.
   */
  direction?: 'goal' | 'ceiling';
}

export interface MealSuggestion {
  name: string;
  description: string;
  ingredients: string[];
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  micros: Micronutrients;
  rationale: string;
}

export interface NutritionInsight {
  headline: string;
  patterns: string[];
  insights: string[];
  recommendations: string[];
  encouragement?: string;
}