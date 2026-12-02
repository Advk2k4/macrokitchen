export interface SeedFood {
  slug: string; name: string; brand?: string; category: string; store: string;
  kcal: number; p: number; c: number; f: number; fiber?: number; sugar?: number; sodium?: number;
  density?: number; macro?: boolean; weigh?: boolean; mode?: "exact" | "status";
  life?: Record<string, number>; verified?: boolean; barcode?: string; units?: [string, number, boolean?][];
}
export const FOODS: SeedFood[];
export const DEFAULT_STAPLES: [string, number, string | null][];
