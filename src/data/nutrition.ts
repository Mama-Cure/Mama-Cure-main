export type MealCategory = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'supplement';

export type NutrientProfile = {
  calories: number;
  proteinG: number;
  ironMg: number;
  calciumMg: number;
  vitaminCMg: number;
  vitaminDMcg: number;
  folateMcg: number;
  fiberG: number;
  waterMl: number;
};

export const MEAL_CATEGORY_LABELS: Record<MealCategory, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
  supplement: 'Supplements',
};

export const MEAL_CATEGORIES: MealCategory[] = [
  'breakfast',
  'lunch',
  'dinner',
  'snack',
  'supplement',
];

export const EMPTY_NUTRIENTS: NutrientProfile = {
  calories: 0,
  proteinG: 0,
  ironMg: 0,
  calciumMg: 0,
  vitaminCMg: 0,
  vitaminDMcg: 0,
  folateMcg: 0,
  fiberG: 0,
  waterMl: 0,
};

/**
 * Picks a sensible default meal slot from an hour of the day (0-23).
 */
export function getDefaultMealTypeForHour(hour: number = new Date().getHours()): MealCategory {
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 19) return 'snack';
  return 'dinner';
}

export function scaleNutrients(nutrients: NutrientProfile, factorValue: number): NutrientProfile {
  const factor = Number.isFinite(factorValue) && factorValue > 0 ? factorValue : 1;
  const round1 = (value: number) => Math.round(value * factor * 10) / 10;
  const round0 = (value: number) => Math.round(value * factor);

  return {
    calories: round0(nutrients.calories),
    proteinG: round1(nutrients.proteinG),
    ironMg: round1(nutrients.ironMg),
    calciumMg: round0(nutrients.calciumMg),
    vitaminCMg: round1(nutrients.vitaminCMg),
    vitaminDMcg: round1(nutrients.vitaminDMcg),
    folateMcg: round0(nutrients.folateMcg),
    fiberG: round1(nutrients.fiberG),
    waterMl: round0(nutrients.waterMl),
  };
}

export function sumNutrients(items: NutrientProfile[]): NutrientProfile {
  const totals: NutrientProfile = { ...EMPTY_NUTRIENTS };
  for (const item of items) {
    totals.calories += item.calories;
    totals.proteinG += item.proteinG;
    totals.ironMg += item.ironMg;
    totals.calciumMg += item.calciumMg;
    totals.vitaminCMg += item.vitaminCMg;
    totals.vitaminDMcg += item.vitaminDMcg;
    totals.folateMcg += item.folateMcg;
    totals.fiberG += item.fiberG;
    totals.waterMl += item.waterMl;
  }
  return {
    calories: Math.round(totals.calories),
    proteinG: Math.round(totals.proteinG * 10) / 10,
    ironMg: Math.round(totals.ironMg * 10) / 10,
    calciumMg: Math.round(totals.calciumMg),
    vitaminCMg: Math.round(totals.vitaminCMg * 10) / 10,
    vitaminDMcg: Math.round(totals.vitaminDMcg * 10) / 10,
    folateMcg: Math.round(totals.folateMcg),
    fiberG: Math.round(totals.fiberG * 10) / 10,
    waterMl: Math.round(totals.waterMl),
  };
}

export const WATER_QUICK_PRESETS = [
  { label: 'Small cup', amountMl: 150 },
  { label: '1 glass', amountMl: 250 },
  { label: 'Water bottle', amountMl: 500 },
  { label: 'Large tumbler', amountMl: 750 },
] as const;
