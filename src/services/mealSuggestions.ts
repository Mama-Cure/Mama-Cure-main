import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/firebase';
import { callGeminiJson } from '@/services/nutritionApi';

export type MealFood = {
  id: string;
  name: string;
  cuisine_origin: 'Indian' | 'International';
  diet_type: 'vegan' | 'vegetarian' | 'non_vegetarian';
  serving: { description: string; grams: number };
  main_ingredients: string[];
  nutrients: Record<string, number | null>;
  active?: boolean;
};

// Order here is the order shown on screen.
export const NUTRIENT_KEYS = [
  'energy_kcal', 'protein_g', 'carbohydrate_g', 'fat_g', 'fiber_g', 'sugar_g', 'free_sugar_g', 'water_g',
  'calcium_mg', 'iron_mg', 'magnesium_mg', 'phosphorus_mg', 'potassium_mg', 'sodium_mg', 'zinc_mg',
  'copper_mg', 'manganese_mg', 'selenium_ug', 'chromium_mg', 'molybdenum_mg',
  'vitamin_a_ug', 'vitamin_c_mg', 'vitamin_d_ug', 'vitamin_d2_ug', 'vitamin_d3_ug', 'vitamin_e_mg',
  'vitamin_k_ug', 'vitamin_k1_ug', 'vitamin_k2_ug', 'thiamin_b1_mg', 'riboflavin_b2_mg', 'niacin_b3_mg',
  'pantothenic_acid_b5_mg', 'vitamin_b6_mg', 'biotin_b7_ug', 'folate_ug', 'vitamin_b12_ug', 'choline_mg',
  'carotenoids_ug', 'saturated_mg', 'monounsaturated_mg', 'polyunsaturated_mg', 'cholesterol_mg',
];

export type Diet = 'any' | 'vegan' | 'vegetarian' | 'non_vegetarian';

export type MealFilters = {
  diet: Diet;
  constraints: Array<{ nutrient: string; min?: number; max?: number }>;
  sort: Array<{ nutrient: string; order: 'asc' | 'desc' }>;
  unsupported: string[];
};

const nutrientSchema = { type: 'string', enum: NUTRIENT_KEYS };
const SCHEMA = {
  type: 'object',
  properties: {
    diet: { type: 'string', enum: ['any', 'vegan', 'vegetarian', 'non_vegetarian'] },
    constraints: {
      type: 'array',
      items: {
        type: 'object',
        properties: { nutrient: nutrientSchema, min: { type: 'number' }, max: { type: 'number' } },
        required: ['nutrient'],
      },
    },
    sort: {
      type: 'array',
      items: {
        type: 'object',
        properties: { nutrient: nutrientSchema, order: { type: 'string', enum: ['asc', 'desc'] } },
        required: ['nutrient', 'order'],
      },
    },
    unsupported: { type: 'array', items: { type: 'string' } },
  },
  required: ['diet', 'constraints', 'sort', 'unsupported'],
};

const PROMPT = `Convert this food request into search filters. Do not suggest foods or state nutrient values.
Values are per serving. The unit is the suffix of each nutrient key (_g, _mg, _ug); convert the user's units.
saturated, monounsaturated, polyunsaturated and cholesterol are in mg.
"Under X" sets max, "at least X" sets min. A number with neither is a target: set min to 85% and max to 115% of it.
"High X" without a number means sort X desc; "low X" means sort X asc.
Put anything the filters cannot express (allergies, excluded ingredients, medical conditions, milk supply,
iodine, omega-3, cuisine) in "unsupported".
Request: `;

/** Applies the typed calorie number in code, so it does not depend on how Gemini reads it. */
export function applyCalorieRule(text: string, filters: MealFilters): MealFilters {
  const found = [...text.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*(?:k?cals?\b|calories?\b)/g)];
  if (found.length !== 1) return filters;
  const before = text.toLowerCase().slice(0, found[0].index);
  if (/\d\s*(?:-|–|to|and)\s*$/.test(before)) return filters; // a range such as "300 to 400 kcal"
  const amount = Number(found[0][1]);
  const near = before.slice(-25);
  const limit = /(under|below|less than|(?:no|not) more than|at most|max(?:imum)?(?: of)?|up ?to|within|<=?)\s*$/.test(near)
    ? { max: amount }
    : /(at least|over|above|more than|(?:no|not) less than|min(?:imum)?(?: of)?|>=?)\s*$/.test(near)
      ? { min: amount }
      : { min: Math.round(amount * 0.85), max: Math.round(amount * 1.15) };
  return {
    ...filters,
    constraints: [
      ...filters.constraints.filter((item) => item.nutrient !== 'energy_kcal'),
      { nutrient: 'energy_kcal', ...limit },
    ],
    sort: filters.sort.filter((item) => item.nutrient !== 'energy_kcal'),
  };
}

/** Gemini only reads the request. Dishes and numbers always come from Firestore. */
export async function parseRequirement(text: string): Promise<MealFilters> {
  const raw = await callGeminiJson([{ text: PROMPT + JSON.stringify(text.slice(0, 500)) }], SCHEMA);
  if (!raw) throw new Error("We couldn't read your request just now. Please try again.");

  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const known = (item: { nutrient?: unknown }) => NUTRIENT_KEYS.includes(String(item?.nutrient));
  return applyCalorieRule(text, {
    diet: ['vegan', 'vegetarian', 'non_vegetarian'].includes(String(raw.diet)) ? (raw.diet as Diet) : 'any',
    constraints: list(raw.constraints).filter(known),
    sort: list(raw.sort).filter(known),
    unsupported: list(raw.unsupported).map(String),
  });
}

/** Always 2 Indian + 1 global. Rejected dishes are skipped, so the next best takes their place. */
export function pickThree(foods: MealFood[], filters: MealFilters, rejected: Set<string>): MealFood[] {
  const needed = [...filters.constraints, ...filters.sort].map((item) => item.nutrient);
  const value = (food: MealFood, key: string) => food.nutrients[key] as number;

  const matches = foods.filter((food) =>
    food.active !== false
    && !rejected.has(food.id)
    && (filters.diet === 'any'
      || food.diet_type === filters.diet
      || (filters.diet === 'vegetarian' && food.diet_type === 'vegan'))
    // Unknown is not zero: skip dishes with no value for a requested nutrient.
    && needed.every((key) => food.nutrients[key] != null)
    && filters.constraints.every((c) =>
      (c.min == null || value(food, c.nutrient) >= c.min)
      && (c.max == null || value(food, c.nutrient) <= c.max)));

  const score = new Map(matches.map((food) => [food.id, 0]));
  for (const { nutrient, order } of filters.sort) {
    [...matches]
      .sort((a, b) => (order === 'asc' ? 1 : -1) * (value(a, nutrient) - value(b, nutrient)))
      .forEach((food, index) => score.set(food.id, score.get(food.id)! + index));
  }
  matches.sort((a, b) => score.get(a.id)! - score.get(b.id)!);

  return [
    ...matches.filter((food) => food.cuisine_origin === 'Indian').slice(0, 2),
    ...matches.filter((food) => food.cuisine_origin === 'International').slice(0, 1),
  ];
}

let cache: Promise<MealFood[]> | null = null;

export function loadFoods(): Promise<MealFood[]> {
  cache ??= getDocs(collection(db, 'foods'))
    .then((snapshot) => {
      if (snapshot.empty) throw new Error('The meal list has not been uploaded yet.');
      return snapshot.docs.map((item) => ({ ...item.data(), id: item.id }) as MealFood);
    })
    .catch((error) => {
      cache = null;
      throw error;
    });
  return cache;
}

// Rejections are saved per user, so an unsafe dish does not come back next visit.
export async function loadRejections(uid: string): Promise<Map<string, string>> {
  const snapshot = await getDocs(collection(db, 'users', uid, 'meal_rejections'));
  return new Map(snapshot.docs.map((item) => [item.id, String(item.data().name ?? item.id)]));
}

export function saveRejection(uid: string, food: MealFood) {
  return setDoc(doc(db, 'users', uid, 'meal_rejections', food.id), {
    name: food.name,
    createdAt: serverTimestamp(),
  });
}

export function removeRejection(uid: string, foodId: string) {
  return deleteDoc(doc(db, 'users', uid, 'meal_rejections', foodId));
}
