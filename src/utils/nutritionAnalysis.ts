import {
  sumNutrients,
  type MealCategory,
  type NutrientProfile,
} from '@/data/nutrition';

export type MealLogRecord = {
  id: string;
  dateKey: string;
  mealType: MealCategory;
  foodName: string;
  servingLabel: string;
  servings: number;
  sourceId: string | null;
  sourceLabel?: string;
  loggedTime: string;
  notes: string;
  nutrients: NutrientProfile;
};

export type WaterLogRecord = {
  id: string;
  dateKey: string;
  amountMl: number;
  drinkLabel: string;
  loggedTime: string;
};

export type NutrientSummaryItem = {
  key: keyof NutrientProfile;
  label: string;
  unit: string;
  current: number;
};

export type NutritionAnalysisResult = {
  todayTotals: NutrientProfile;
  directWaterMl: number;
  foodHydrationMl: number;
  totalHydrationMl: number;
  nutrientSummaries: NutrientSummaryItem[];
};

export function getLocalDateKey(date: Date = new Date()): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function analyzeNutrition(params: {
  selectedDateKey: string;
  meals: MealLogRecord[];
  waterLogs: WaterLogRecord[];
}): NutritionAnalysisResult {
  const { selectedDateKey, meals, waterLogs } = params;

  const selectedMeals = meals.filter((meal) => meal.dateKey === selectedDateKey);
  const selectedWaterLogs = waterLogs.filter((entry) => entry.dateKey === selectedDateKey);

  const mealNutrientTotals = sumNutrients(selectedMeals.map((meal) => meal.nutrients));
  const directWaterMl = Math.round(
    selectedWaterLogs.reduce((total, entry) => total + entry.amountMl, 0),
  );
  const foodHydrationMl = mealNutrientTotals.waterMl;
  const totalHydrationMl = directWaterMl + foodHydrationMl;

  const todayTotals: NutrientProfile = {
    ...mealNutrientTotals,
    waterMl: totalHydrationMl,
  };

  const specs: Array<{ key: keyof NutrientProfile; label: string; unit: string }> = [
    { key: 'calories', label: 'Calories', unit: 'kcal' },
    { key: 'proteinG', label: 'Protein', unit: 'g' },
    { key: 'ironMg', label: 'Iron', unit: 'mg' },
    { key: 'calciumMg', label: 'Calcium', unit: 'mg' },
    { key: 'waterMl', label: 'Water & Hydration', unit: 'mL' },
    { key: 'vitaminDMcg', label: 'Vitamin D', unit: 'mcg' },
    { key: 'folateMcg', label: 'Folate', unit: 'mcg' },
    { key: 'vitaminCMg', label: 'Vitamin C', unit: 'mg' },
    { key: 'fiberG', label: 'Fiber', unit: 'g' },
  ];

  const nutrientSummaries: NutrientSummaryItem[] = specs.map(({ key, label, unit }) => ({
    key,
    label,
    unit,
    current: todayTotals[key],
  }));

  return {
    todayTotals,
    directWaterMl,
    foodHydrationMl,
    totalHydrationMl,
    nutrientSummaries,
  };
}
