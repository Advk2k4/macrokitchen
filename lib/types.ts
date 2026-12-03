// Hand-written row types for M0. Later: generate with `npx supabase gen types typescript --local`.
export type DayType = "standard" | "high";

export interface Profile {
  id: string;
  user_id: string;
  display_name: string | null;
  height_cm: number | null;
  goal_weight_kg: number | null;
  day_rollover_hour: number;
  timezone: string;
  active_household_id: string | null;
  goal: Goal | null;
  activity: string | null;
  cuisines: string | null;
  kitchen_rules: string | null;
  equipment: string | null;
  /** null until the first-run setup is finished */
  onboarded_at: string | null;
}

export type Goal = "lose" | "maintain" | "gain";

export interface Household {
  id: string;
  name: string;
  invite_code: string;
  created_by: string | null;
}

export interface HouseholdMember {
  id: string;
  household_id: string;
  user_id: string;
  role: "owner" | "member";
  display_name: string | null;
  created_at: string;
}

export interface NutritionTarget {
  id: string;
  user_id: string;
  day_type: DayType;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
}

export interface TrainingDay {
  id: string;
  user_id: string;
  weekday: number;
  day_type: DayType;
  label: string | null;
}
