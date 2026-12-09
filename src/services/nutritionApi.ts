import {
  EMPTY_NUTRIENTS,
  scaleNutrients,
  type NutrientProfile,
} from '@/data/nutrition';

export type FoodApiSource = 'usda' | 'openfoodfacts' | 'ai';

export type FoodPortion = {
  id: string;
  label: string;
  grams: number;
};

export type ApiFoodItem = {
  id: string;
  source: FoodApiSource;
  sourceLabel: string;
  fdcId?: number;
  name: string;
  brand?: string;
  category?: string;
  isRegionalMatch?: boolean;
  nutrientsPer100g: NutrientProfile;
  portions: FoodPortion[];
  defaultPortionGrams: number;
  defaultPortionLabel: string;
};

const USDA_API_BASE = 'https://api.nal.usda.gov/fdc/v1';
const OFF_WORLD_SEARCH_URL = 'https://world.openfoodfacts.org/cgi/search.pl';

function isIndiaLocaleOrTimezone(): boolean {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return true;
  } catch {
    // Ignore Intl errors
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return /-IN$/i.test(navigator.language);
  }
  return false;
}
const GEMINI_MODELS = [
  'gemini-3-flash-preview',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
];

const searchCache = new Map<string, ApiFoodItem[]>();
const portionCache = new Map<number, FoodPortion[]>();
const smartLookupCache = new Map<string, ApiFoodItem>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getPositiveNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function getUsdaApiKey(): string {
  const configured = import.meta.env.VITE_USDA_API_KEY?.trim();
  return configured && configured.length > 0 ? configured : 'DEMO_KEY';
}

function convertUsdaMassUnit(value: number, unitName: string, targetUnit: 'G' | 'MG' | 'UG'): number {
  const unit = unitName.toUpperCase();
  if (targetUnit === 'MG') {
    if (unit === 'G') return value * 1000;
    if (unit === 'UG' || unit === 'MCG' || unit === 'µG') return value / 1000;
    return value;
  }
  if (targetUnit === 'UG') {
    if (unit === 'MG') return value * 1000;
    if (unit === 'G') return value * 1_000_000;
    return value;
  }
  if (unit === 'MG') return value / 1000;
  return value;
}

type UsdaRawNutrient = {
  nutrientId?: number;
  unitName?: string;
  value?: number;
  amount?: number;
  nutrient?: {
    id?: number;
    unitName?: string;
  };
};

function parseUsdaNutrients(rawList: unknown): NutrientProfile {
  if (!Array.isArray(rawList)) return { ...EMPTY_NUTRIENTS };

  const byId = new Map<number, { value: number; unit: string }>();
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const raw = item as UsdaRawNutrient;
    const nutrientId = typeof raw.nutrientId === 'number'
      ? raw.nutrientId
      : typeof raw.nutrient?.id === 'number'
        ? raw.nutrient.id
        : null;
    if (nutrientId === null) continue;

    const val = typeof raw.value === 'number'
      ? raw.value
      : typeof raw.amount === 'number'
        ? raw.amount
        : null;
    if (val === null || !Number.isFinite(val) || val < 0) continue;

    const unit = typeof raw.unitName === 'string'
      ? raw.unitName
      : typeof raw.nutrient?.unitName === 'string'
        ? raw.nutrient.unitName
        : '';
    byId.set(nutrientId, { value: val, unit });
  }

  const kcalDirect = byId.get(1008)?.value
    ?? byId.get(2047)?.value
    ?? byId.get(2048)?.value
    ?? (byId.has(1062) ? (byId.get(1062)?.value ?? 0) / 4.184 : 0);

  const proteinEntry = byId.get(1003);
  const fiberEntry = byId.get(1079);
  const waterEntry = byId.get(1051);
  const ironEntry = byId.get(1089);
  const calciumEntry = byId.get(1087);
  const vitCEntry = byId.get(1162);
  const vitDMcgEntry = byId.get(1114);
  const vitDIuEntry = byId.get(1110);
  const folateEntry = byId.get(1190) ?? byId.get(1177);

  const vitaminDMcg = vitDMcgEntry
    ? convertUsdaMassUnit(vitDMcgEntry.value, vitDMcgEntry.unit || 'UG', 'UG')
    : vitDIuEntry
      ? vitDIuEntry.value / 40
      : 0;

  return {
    calories: Math.round(kcalDirect),
    proteinG: roundTo(proteinEntry ? convertUsdaMassUnit(proteinEntry.value, proteinEntry.unit || 'G', 'G') : 0, 1),
    ironMg: roundTo(ironEntry ? convertUsdaMassUnit(ironEntry.value, ironEntry.unit || 'MG', 'MG') : 0, 2),
    calciumMg: Math.round(calciumEntry ? convertUsdaMassUnit(calciumEntry.value, calciumEntry.unit || 'MG', 'MG') : 0),
    vitaminCMg: roundTo(vitCEntry ? convertUsdaMassUnit(vitCEntry.value, vitCEntry.unit || 'MG', 'MG') : 0, 1),
    vitaminDMcg: roundTo(vitaminDMcg, 1),
    folateMcg: Math.round(folateEntry ? convertUsdaMassUnit(folateEntry.value, folateEntry.unit || 'UG', 'UG') : 0),
    fiberG: roundTo(fiberEntry ? convertUsdaMassUnit(fiberEntry.value, fiberEntry.unit || 'G', 'G') : 0, 1),
    waterMl: Math.round(waterEntry ? convertUsdaMassUnit(waterEntry.value, waterEntry.unit || 'G', 'G') : 0),
  };
}

function buildUsdaPortions(food: Record<string, unknown>): FoodPortion[] {
  const portions: FoodPortion[] = [];
  const seenLabels = new Set<string>();

  if (Array.isArray(food.foodMeasures)) {
    for (const measure of food.foodMeasures) {
      if (!isRecord(measure)) continue;
      const grams = getPositiveNumber(measure.gramWeight);
      const text = typeof measure.disseminationText === 'string' ? measure.disseminationText.trim() : '';
      if (grams <= 0 || !text) continue;
      if (/^guideline amount/i.test(text)) continue;

      const cleanText = /^quantity not specified$/i.test(text) ? '1 standard serving' : text;
      const label = `${cleanText} (${Math.round(grams)} g)`;
      if (seenLabels.has(label)) continue;
      seenLabels.add(label);
      portions.push({
        id: `measure-${String(measure.id ?? portions.length)}`,
        label,
        grams: roundTo(grams, 1),
      });
    }
  }

  const servingSize = getPositiveNumber(food.servingSize);
  const servingUnit = typeof food.servingSizeUnit === 'string' ? food.servingSizeUnit.trim() : 'g';
  const householdServing = typeof food.householdServingFullText === 'string'
    ? food.householdServingFullText.trim()
    : '';
  if (servingSize > 0) {
    const label = householdServing
      ? `${householdServing} (${roundTo(servingSize, 1)} ${servingUnit})`
      : `1 package serving (${roundTo(servingSize, 1)} ${servingUnit})`;
    if (!seenLabels.has(label)) {
      seenLabels.add(label);
      portions.unshift({
        id: 'serving-size',
        label,
        grams: roundTo(servingSize, 1),
      });
    }
  }

  if (!portions.some((portion) => portion.grams === 100)) {
    portions.push({ id: 'base-100g', label: '100 g', grams: 100 });
  }

  return portions;
}

function formatFoodTitle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Food item';
  if (trimmed === trimmed.toUpperCase()) {
    return trimmed.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return trimmed;
}

export async function searchUsdaFoods(
  queryText: string,
  options: { includeBranded?: boolean; signal?: AbortSignal } = {},
): Promise<ApiFoodItem[]> {
  const trimmed = queryText.trim();
  if (!trimmed) return [];

  const includeBranded = options.includeBranded === true;
  const cacheKey = `usda:${includeBranded ? 'all' : 'whole'}:${trimmed.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const dataType = includeBranded
    ? ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded']
    : ['Foundation', 'SR Legacy', 'Survey (FNDDS)'];

  const apiKey = getUsdaApiKey();
  const response = await fetch(
    `${USDA_API_BASE}/foods/search?api_key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: trimmed,
        dataType,
        pageSize: 8,
      }),
      signal: options.signal,
    },
  );

  if (!response.ok) return [];

  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.foods)) return [];

  const items: ApiFoodItem[] = [];
  for (const rawFood of data.foods) {
    if (!isRecord(rawFood)) continue;
    const fdcId = typeof rawFood.fdcId === 'number' ? rawFood.fdcId : null;
    const description = typeof rawFood.description === 'string' ? rawFood.description : '';
    if (fdcId === null || !description) continue;

    const portions = buildUsdaPortions(rawFood);
    const defaultPortion = portions[0] ?? { id: 'base-100g', label: '100 g', grams: 100 };

    items.push({
      id: `usda:${fdcId}`,
      source: 'usda',
      sourceLabel: 'Verified nutrition reference',
      fdcId,
      name: formatFoodTitle(description),
      brand: typeof rawFood.brandOwner === 'string' ? rawFood.brandOwner.trim() : undefined,
      category: typeof rawFood.foodCategory === 'string' ? rawFood.foodCategory : undefined,
      nutrientsPer100g: parseUsdaNutrients(rawFood.foodNutrients),
      portions,
      defaultPortionGrams: defaultPortion.grams,
      defaultPortionLabel: defaultPortion.label,
    });
  }

  searchCache.set(cacheKey, items);
  return items;
}

export async function getUsdaFoodPortions(
  fdcId: number,
  signal?: AbortSignal,
): Promise<FoodPortion[]> {
  const cached = portionCache.get(fdcId);
  if (cached) return cached;

  const apiKey = getUsdaApiKey();
  const response = await fetch(
    `${USDA_API_BASE}/food/${fdcId}?api_key=${encodeURIComponent(apiKey)}`,
    { signal },
  );
  if (!response.ok) return [];

  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.foodPortions)) return [];

  const portions: FoodPortion[] = [];
  const seen = new Set<string>();

  for (const rawPortion of data.foodPortions) {
    if (!isRecord(rawPortion)) continue;
    const grams = getPositiveNumber(rawPortion.gramWeight);
    if (grams <= 0) continue;

    const amount = getPositiveNumber(rawPortion.amount) || 1;
    const modifier = typeof rawPortion.modifier === 'string' ? rawPortion.modifier.trim() : '';
    const unitName = isRecord(rawPortion.measureUnit) && typeof rawPortion.measureUnit.name === 'string'
      ? rawPortion.measureUnit.name.trim()
      : '';

    const unitPart = modifier || (unitName && unitName !== 'undetermined' ? unitName : 'serving');
    const label = `${amount} ${unitPart} (${roundTo(grams, 1)} g)`;
    if (seen.has(label)) continue;
    seen.add(label);

    portions.push({
      id: `portion-${String(rawPortion.id ?? portions.length)}`,
      label,
      grams: roundTo(grams, 1),
    });
  }

  if (!portions.some((portion) => portion.grams === 100)) {
    portions.push({ id: 'base-100g', label: '100 g', grams: 100 });
  }

  portionCache.set(fdcId, portions);
  return portions;
}

export async function searchOpenFoodFacts(
  queryText: string,
  signal?: AbortSignal,
  countryTag?: string,
): Promise<ApiFoodItem[]> {
  const trimmed = queryText.trim();
  if (!trimmed) return [];

  const isRegional = Boolean(countryTag);
  const cacheKey = `off:${countryTag ?? 'world'}:${trimmed.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const url = new URL(OFF_WORLD_SEARCH_URL);
  url.searchParams.set('search_terms', trimmed);
  url.searchParams.set('search_simple', '1');
  url.searchParams.set('action', 'process');
  url.searchParams.set('json', '1');
  url.searchParams.set('page_size', '8');
  if (countryTag) {
    url.searchParams.set('countries_tags_en', countryTag);
  }
  url.searchParams.set('fields', 'code,product_name,brands,serving_size,serving_quantity,nutriments');

  const response = await fetch(url.toString(), { signal });
  if (!response.ok) return [];

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return [];
  }
  if (!isRecord(data) || !Array.isArray(data.products)) return [];

  const items: ApiFoodItem[] = [];
  for (const product of data.products) {
    if (!isRecord(product)) continue;
    const name = typeof product.product_name === 'string' ? product.product_name.trim() : '';
    const code = typeof product.code === 'string' ? product.code : String(product.code ?? '');
    if (!name || !code) continue;

    const nutriments = isRecord(product.nutriments) ? product.nutriments : {};
    const kcal = getPositiveNumber(nutriments['energy-kcal_100g'])
      || (getPositiveNumber(nutriments.energy_100g) > 0
        ? getPositiveNumber(nutriments.energy_100g) / 4.184
        : 0);

    const nutrientsPer100g: NutrientProfile = {
      calories: Math.round(kcal),
      proteinG: roundTo(getPositiveNumber(nutriments.proteins_100g), 1),
      ironMg: roundTo(getPositiveNumber(nutriments.iron_100g) * 1000, 2),
      calciumMg: Math.round(getPositiveNumber(nutriments.calcium_100g) * 1000),
      vitaminCMg: roundTo(getPositiveNumber(nutriments['vitamin-c_100g']) * 1000, 1),
      vitaminDMcg: roundTo(getPositiveNumber(nutriments['vitamin-d_100g']) * 1_000_000, 1),
      folateMcg: Math.round(
        (getPositiveNumber(nutriments['vitamin-b9_100g'])
          || getPositiveNumber(nutriments.folates_100g)) * 1_000_000,
      ),
      fiberG: roundTo(getPositiveNumber(nutriments.fiber_100g), 1),
      waterMl: Math.round(getPositiveNumber(nutriments.water_100g)),
    };

    const portions: FoodPortion[] = [];
    const servingQty = getPositiveNumber(
      typeof product.serving_quantity === 'string'
        ? Number(product.serving_quantity)
        : product.serving_quantity,
    );
    const servingSizeText = typeof product.serving_size === 'string' ? product.serving_size.trim() : '';
    if (servingQty > 0) {
      portions.push({
        id: 'off-serving',
        label: servingSizeText ? `${servingSizeText} (${roundTo(servingQty, 1)} g)` : `1 serving (${roundTo(servingQty, 1)} g)`,
        grams: roundTo(servingQty, 1),
      });
    }
    if (!portions.some((portion) => portion.grams === 100)) {
      portions.push({ id: 'base-100g', label: '100 g', grams: 100 });
    }

    const defaultPortion = portions[0];
    items.push({
      id: `off:${code}`,
      source: 'openfoodfacts',
      sourceLabel: 'Packaged food label',
      name,
      brand: typeof product.brands === 'string' ? product.brands.split(',')[0]?.trim() : undefined,
      isRegionalMatch: isRegional,
      nutrientsPer100g,
      portions,
      defaultPortionGrams: defaultPortion.grams,
      defaultPortionLabel: defaultPortion.label,
    });
  }

  searchCache.set(cacheKey, items);
  return items;
}

function normalizeMatchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'with',
  'and',
  'or',
  'of',
  'the',
  'a',
  'an',
  'in',
  'on',
  'for',
  'from',
  'to',
  'without',
  'added',
  'prepared',
  'plus',
]);

function extractSignificantTokens(text: string): string[] {
  return normalizeMatchText(text)
    .split(' ')
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
}

function tokensMatch(queryWord: string, targetToken: string): boolean {
  if (targetToken === queryWord) return true;
  if (`${queryWord}s` === targetToken || `${targetToken}s` === queryWord) return true;
  if (`${queryWord}es` === targetToken || `${targetToken}es` === queryWord) return true;
  if (queryWord.length >= 4 && (targetToken.startsWith(queryWord) || queryWord.startsWith(targetToken))) {
    return true;
  }
  return false;
}

function scoreFoodMatch(item: ApiFoodItem, queryText: string): number {
  const words = extractSignificantTokens(queryText);
  if (words.length === 0) return 0;

  const haystackTokens = extractSignificantTokens(`${item.name} ${item.brand ?? ''}`);
  const brandTokens = extractSignificantTokens(item.brand ?? '');
  if (haystackTokens.length === 0) return 0;

  let score = 0;
  let matchedWords = 0;
  for (const word of words) {
    if (haystackTokens.some((token) => tokensMatch(word, token))) {
      score += 10;
      matchedWords += 1;
    }
  }

  // Reject weak partial overlaps (e.g., matching only "milk" or "butter" inside a long unrelated USDA title)
  const coverage = matchedWords / words.length;
  if (matchedWords === 0 || coverage < 0.6) {
    return 0;
  }

  if (brandTokens.length > 0 && words.some((word) => brandTokens.some((b) => tokensMatch(word, b)))) {
    score += 12;
  }
  if (matchedWords === words.length && words.length >= 2) {
    score += 10;
  }
  if (item.isRegionalMatch) {
    score += 16;
  }
  if (item.nutrientsPer100g.calories === 0 && item.nutrientsPer100g.proteinG === 0) {
    score -= 35;
  } else {
    score += 4;
  }
  if (item.nutrientsPer100g.ironMg > 0 || item.nutrientsPer100g.calciumMg > 0) score += 2;
  if (item.defaultPortionGrams === 100) score += 1;
  return score;
}

const MEAL_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    normalizedName: { type: 'STRING' },
    servingLabel: { type: 'STRING' },
    estimatedGrams: { type: 'NUMBER' },
    calories: { type: 'NUMBER' },
    proteinG: { type: 'NUMBER' },
    ironMg: { type: 'NUMBER' },
    calciumMg: { type: 'NUMBER' },
    vitaminCMg: { type: 'NUMBER' },
    vitaminDMcg: { type: 'NUMBER' },
    folateMcg: { type: 'NUMBER' },
    fiberG: { type: 'NUMBER' },
    waterMl: { type: 'NUMBER' },
  },
  required: [
    'normalizedName',
    'servingLabel',
    'estimatedGrams',
    'calories',
    'proteinG',
    'ironMg',
    'calciumMg',
    'vitaminCMg',
    'vitaminDMcg',
    'folateMcg',
    'fiberG',
    'waterMl',
  ],
};

export async function callGeminiJson(
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  schema: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });

  for (const model of GEMINI_MODELS) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal,
        },
      );

      if (!response.ok) {
        if ([400, 404, 429, 500, 503].includes(response.status)) continue;
        return null;
      }

      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.candidates)) continue;
      const candidate = payload.candidates[0];
      const responseParts = isRecord(candidate) && isRecord(candidate.content) && Array.isArray(candidate.content.parts)
        ? candidate.content.parts
        : [];
      const text = responseParts
        .filter((part): part is { text: string } => isRecord(part) && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n');

      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) return parsed;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }

  return null;
}

function buildFoodItemFromAiObject(
  parsed: Record<string, unknown>,
  fallbackName: string,
  sourceLabel: string,
): ApiFoodItem {
  const grams = getPositiveNumber(parsed.estimatedGrams) || 100;
  const totalPortion: NutrientProfile = {
    calories: Math.round(getPositiveNumber(parsed.calories)),
    proteinG: roundTo(getPositiveNumber(parsed.proteinG), 1),
    ironMg: roundTo(getPositiveNumber(parsed.ironMg), 2),
    calciumMg: Math.round(getPositiveNumber(parsed.calciumMg)),
    vitaminCMg: roundTo(getPositiveNumber(parsed.vitaminCMg), 1),
    vitaminDMcg: roundTo(getPositiveNumber(parsed.vitaminDMcg), 1),
    folateMcg: Math.round(getPositiveNumber(parsed.folateMcg)),
    fiberG: roundTo(getPositiveNumber(parsed.fiberG), 1),
    waterMl: Math.round(getPositiveNumber(parsed.waterMl)),
  };

  const nutrientsPer100g = scaleNutrients(totalPortion, 100 / grams);
  const servingLabel = typeof parsed.servingLabel === 'string' && parsed.servingLabel.trim()
    ? parsed.servingLabel.trim()
    : `1 serving (${Math.round(grams)} g)`;

  return {
    id: `smart:${Date.now()}`,
    source: 'ai',
    sourceLabel,
    name: typeof parsed.normalizedName === 'string' && parsed.normalizedName.trim()
      ? parsed.normalizedName.trim()
      : fallbackName,
    nutrientsPer100g,
    portions: [
      { id: 'smart-portion', label: servingLabel, grams: roundTo(grams, 1) },
      ...(Math.round(grams) !== 100 ? [{ id: 'base-100g', label: '100 g', grams: 100 }] : []),
    ],
    defaultPortionGrams: roundTo(grams, 1),
    defaultPortionLabel: servingLabel,
  };
}

function parseExplicitGrams(text: string): number | null {
  // If user wrote fractional/multiplier wording like "half of 60g packet" or "2 packets of 60g",
  // let the portion parser compute the consumed gram weight rather than grabbing "60".
  if (/\b(half|quarter|third|fourth|double|twice|of)\b|\d+\s*\/\s*\d+/i.test(text)) {
    return null;
  }
  const match = /(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams|ml)\b/i.exec(text.trim());
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function extractFoodSearchPhrase(text: string): string {
  const cleaned = text
    .replace(/\b(half|quarter|one|two|three|four|of|a|an|packet|pack|pouch|bowl|cup|cups|glass|glasses|piece|pieces|slice|slices|tbsp|tsp|serving|servings|with|and|plus)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(g|gm|gms|gram|grams|ml|kg|l|oz)?\b/gi, ' ')
    .replace(/\d+\s*\/\s*\d+/g, ' ')
    .replace(/[,+&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : text.trim();
}

function splitCompositeSegments(text: string): string[] {
  return text
    .split(/(?:[,+&]|\b(?:with|and|plus)\b)/i)
    .map((segment) => segment.trim())
    .filter((segment) => extractSignificantTokens(segment).length > 0);
}

function isCompositeMealEntry(text: string): boolean {
  const segments = splitCompositeSegments(text);
  if (segments.length >= 2) return true;
  // Also catch multiple explicit quantity + food items written without connectors
  const qtyMatches = text.match(/(?:^|\s)\d+(?:\.\d+)?\s+(?!(?:g|gm|gms|gram|grams|ml|kg|l|oz)\b)[a-z]/gi);
  return (qtyMatches?.length ?? 0) >= 2;
}

const SESSION_CACHE_PREFIX = 'mamacure:food-lookup:v4:';

function readCachedLookup(key: string): ApiFoodItem | null {
  const mem = smartLookupCache.get(key);
  if (mem) return mem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ApiFoodItem;
    if (parsed && typeof parsed.name === 'string' && parsed.nutrientsPer100g) {
      smartLookupCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeCachedLookup(key: string, item: ApiFoodItem): void {
  smartLookupCache.set(key, item);
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${key}`, JSON.stringify(item));
  } catch {
    // Ignore storage quota errors
  }
}

async function queryDatabasesForFood(
  queryText: string,
  signal?: AbortSignal,
): Promise<ApiFoodItem[]> {
  const preferIndia = isIndiaLocaleOrTimezone();

  const [offPrimary, usdaDirect] = await Promise.allSettled([
    searchOpenFoodFacts(queryText, signal, preferIndia ? 'india' : undefined),
    searchUsdaFoods(queryText, { includeBranded: false, signal }),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let allItems = [
    ...(offPrimary.status === 'fulfilled' ? offPrimary.value : []),
    ...(usdaDirect.status === 'fulfilled' ? usdaDirect.value : []),
  ];

  // Single fallback to global Open Food Facts only if regional search returned nothing valid
  const hasValidRegional = allItems.some(
    (item) => item.nutrientsPer100g.calories > 0 && item.nutrientsPer100g.calories <= 900,
  );
  if (preferIndia && !hasValidRegional) {
    try {
      const globalItems = await searchOpenFoodFacts(queryText, signal);
      allItems = [...allItems, ...globalItems];
    } catch {
      // Ignore fallback errors
    }
  }

  const seenIds = new Set<string>();
  const validItems = allItems.filter((item) => {
    if (seenIds.has(item.id)) return false;
    seenIds.add(item.id);
    const n = item.nutrientsPer100g;
    // Filter out impossible/corrupted community entries (>900 kcal/100g or >100g macro/100g)
    if (n.calories > 900 || n.proteinG > 100 || n.fiberG > 100) return false;
    return n.calories > 0 || n.ironMg > 0 || n.calciumMg > 0;
  });

  validItems.sort((a, b) => scoreFoodMatch(b, queryText) - scoreFoodMatch(a, queryText));
  return validItems;
}

const CANONICAL_QUERY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    canonicalProductName: { type: 'STRING' },
  },
  required: ['canonicalProductName'],
};

/**
 * Seamless food & meal nutrient lookup:
 * Interconnects Open Food Facts + USDA reference data internally with AI,
 * deterministic (temperature: 0 + cached) and locks verified packaged label values.
 */
export async function lookupFoodSmart(
  mealDescription: string,
  signal?: AbortSignal,
): Promise<ApiFoodItem | null> {
  const trimmedInput = mealDescription.trim();
  if (!trimmedInput) return null;

  const lookupCacheKey = normalizeMatchText(trimmedInput);
  const cachedLookup = readCachedLookup(lookupCacheKey);
  if (cachedLookup) return cachedLookup;

  const isCompositeMeal = isCompositeMealEntry(trimmedInput);

  // Composite/multi-item meals (e.g. "2 podi dosa sambar and chutney with 1 banana and 2 glass buttermilk")
  // should never match or lock onto a single USDA ingredient. Estimate item-by-item and sum accurately.
  if (isCompositeMeal) {
    const compositePrompt = `Calculate accurate total nutritional values for this complete multi-item meal:
User entry: "${trimmedInput}"

Instructions:
1. Identify EVERY food/drink item and its exact quantity/portion in the meal, fixing any spelling typos (for example, "bannana" -> "Banana", "butter milk" -> "Buttermilk").
2. normalizedName MUST cleanly list the meal with proper capitalization (for example, "2 Podi Dosa, Sambar, Chutney, 1 Banana & 2 Glasses Buttermilk").
3. Estimate the realistic nutrition of each item individually (including water/fluid mL for beverages like buttermilk, milk, juice, tea, and natural moisture in cooked foods like sambar/dosa/fruit), then SUM all nutrients accurately.
4. Set estimatedGrams to the realistic total weight/volume in grams of the whole combined meal, and servingLabel to a clear summary (for example, "Full meal (~950 g)").
5. Return JSON only with normalizedName, servingLabel, estimatedGrams, calories, proteinG, ironMg, calciumMg, vitaminCMg, vitaminDMcg, folateMcg, fiberG, waterMl.`;

    const aiParsed = await callGeminiJson([{ text: compositePrompt }], MEAL_RESPONSE_SCHEMA, signal);
    if (aiParsed) {
      const compositeResult = buildFoodItemFromAiObject(
        aiParsed,
        formatFoodTitle(trimmedInput),
        'Meal nutrition estimate',
      );
      writeCachedLookup(lookupCacheKey, compositeResult);
      return compositeResult;
    }

    // Offline / non-AI fallback: look up and sum individual meal components rather than returning a single unrelated item
    const segments = splitCompositeSegments(trimmedInput);
    const componentResults = await Promise.all(
      segments.slice(0, 5).map(async (segment) => {
        const phrase = extractFoodSearchPhrase(segment);
        const matches = await queryDatabasesForFood(phrase, signal);
        const match = matches.find((item) => scoreFoodMatch(item, phrase) >= 14);
        if (!match) return null;
        return scaleNutrients(match.nutrientsPer100g, (match.defaultPortionGrams || 100) / 100);
      }),
    );
    const validParts = componentResults.filter((part): part is NutrientProfile => part !== null);
    if (validParts.length > 0) {
      const totalNutrients = validParts.reduce<NutrientProfile>(
        (acc, part) => ({
          calories: Math.round(acc.calories + part.calories),
          proteinG: roundTo(acc.proteinG + part.proteinG, 1),
          ironMg: roundTo(acc.ironMg + part.ironMg, 2),
          calciumMg: Math.round(acc.calciumMg + part.calciumMg),
          vitaminCMg: roundTo(acc.vitaminCMg + part.vitaminCMg, 1),
          vitaminDMcg: roundTo(acc.vitaminDMcg + part.vitaminDMcg, 1),
          folateMcg: Math.round(acc.folateMcg + part.folateMcg),
          fiberG: roundTo(acc.fiberG + part.fiberG, 1),
          waterMl: Math.round(acc.waterMl + part.waterMl),
        }),
        { ...EMPTY_NUTRIENTS },
      );
      const fallbackItem: ApiFoodItem = {
        id: `composite:${Date.now()}`,
        source: 'ai',
        sourceLabel: 'Combined food estimate',
        name: formatFoodTitle(trimmedInput),
        nutrientsPer100g: totalNutrients,
        portions: [{ id: 'combined-meal', label: 'Combined meal (approx.)', grams: 100 }],
        defaultPortionGrams: 100,
        defaultPortionLabel: 'Combined meal (approx.)',
      };
      writeCachedLookup(lookupCacheKey, fallbackItem);
      return fallbackItem;
    }
    return null;
  }

  const foodPhrase = extractFoodSearchPhrase(trimmedInput);
  let searchBasis = foodPhrase;
  let rankedMatches = await queryDatabasesForFood(foodPhrase, signal);
  let topScore = rankedMatches[0] ? scoreFoodMatch(rankedMatches[0], foodPhrase) : 0;

  // If typos or colloquial phrasing missed packaged DB matches (e.g. "inidian masla lays"), canonicalize once and re-search
  if (topScore < 20) {
    const canonical = await callGeminiJson(
      [
        {
          text: `Fix any spelling typos and extract ONLY the standard product or food name (without quantity/portion words) to look up in a nutrition database for: "${trimmedInput}". Keep brand + flavor (e.g. "Lay's India's Magic Masala", "Cornitos Nacho Crisps", "Nestle KitKat").`,
        },
      ],
      CANONICAL_QUERY_SCHEMA,
      signal,
    );
    const canonicalName = canonical && typeof canonical.canonicalProductName === 'string'
      ? canonical.canonicalProductName.trim()
      : '';
    if (canonicalName && normalizeMatchText(canonicalName) !== normalizeMatchText(foodPhrase)) {
      const canonicalMatches = await queryDatabasesForFood(canonicalName, signal);
      const canonicalTopScore = canonicalMatches[0]
        ? scoreFoodMatch(canonicalMatches[0], canonicalName)
        : 0;
      if (canonicalTopScore > topScore) {
        rankedMatches = canonicalMatches;
        searchBasis = canonicalName;
        topScore = canonicalTopScore;
      }
    }
  }

  const queryWordCount = extractSignificantTokens(searchBasis).length;
  const minMatchScore = queryWordCount <= 1 ? 14 : 18;
  const strongThreshold = queryWordCount <= 1 ? 14 : 24;

  const topMatches = rankedMatches
    .slice(0, 6)
    .filter((item) => scoreFoodMatch(item, searchBasis) >= minMatchScore);
  const bestMatch = topMatches[0] ?? null;

  if (bestMatch?.source === 'usda' && bestMatch.fdcId && bestMatch.portions.length <= 1) {
    try {
      const detailedPortions = await getUsdaFoodPortions(bestMatch.fdcId, signal);
      if (detailedPortions.length > 0) {
        bestMatch.portions = detailedPortions;
        bestMatch.defaultPortionGrams = detailedPortions[0].grams;
        bestMatch.defaultPortionLabel = detailedPortions[0].label;
      }
    } catch {
      // Keep existing portions silently
    }
  }

  const explicitGrams = parseExplicitGrams(trimmedInput);
  const isStrongPackagedMatch = Boolean(bestMatch && topScore >= strongThreshold);

  const referenceSummary = topMatches.length > 0
    ? `\nVerified database match(es) found:\n${topMatches
        .map((match) => `- ${match.name}${match.brand ? ` (${match.brand})` : ''}: per 100g -> ${match.nutrientsPer100g.calories} kcal, ${match.nutrientsPer100g.proteinG}g protein, ${match.nutrientsPer100g.fiberG}g fiber, ${match.nutrientsPer100g.ironMg}mg iron, ${match.nutrientsPer100g.calciumMg}mg calcium, ${match.nutrientsPer100g.vitaminCMg}mg vit C, ${match.nutrientsPer100g.vitaminDMcg}mcg vit D, ${match.nutrientsPer100g.folateMcg}mcg folate, ${match.nutrientsPer100g.waterMl}mL water; standard serving: ${match.defaultPortionLabel} (${match.defaultPortionGrams}g).`)
        .join('\n')}`
    : '';

  const prompt = `Determine accurate nutritional values for what the user ate:
User entry: "${trimmedInput}"
Identified food: "${searchBasis}"${referenceSummary}

Instructions:
1. normalizedName MUST be a clean, properly capitalized product or food name (e.g. "Dal Tadka", "Nestlé KitKat", "Lay's India's Magic Masala").
2. Parse the exact portion eaten from the user entry! For example, "half of 60g packet" means estimatedGrams=30 and servingLabel="Half of 60 g packet (30 g)"; "2 rotis" means weight of 2 rotis. ${explicitGrams !== null ? `Here the exact weight is ${explicitGrams} g.` : ''}
3. When a verified database match above matches this product, copy its exact per-100g calories, protein, and fiber scaled to estimatedGrams, and only fill in missing 0 micronutrients.
4. Return JSON only with normalizedName, servingLabel, estimatedGrams, calories, proteinG, ironMg, calciumMg, vitaminCMg, vitaminDMcg, folateMcg, fiberG, waterMl.`;

  const aiParsed = await callGeminiJson([{ text: prompt }], MEAL_RESPONSE_SCHEMA, signal);

  let finalResult: ApiFoodItem | null = null;

  if (aiParsed) {
    const aiItem = buildFoodItemFromAiObject(
      aiParsed,
      bestMatch?.name ?? formatFoodTitle(searchBasis),
      bestMatch ? 'Verified food match' : 'Nutrition analysis',
    );

    if (isStrongPackagedMatch && bestMatch) {
      const db100 = bestMatch.nutrientsPer100g;
      const ai100 = aiItem.nutrientsPer100g;
      const lockedPer100g: NutrientProfile = {
        calories: db100.calories > 0 ? db100.calories : ai100.calories,
        proteinG: db100.proteinG > 0 ? db100.proteinG : ai100.proteinG,
        ironMg: db100.ironMg > 0 ? db100.ironMg : ai100.ironMg,
        calciumMg: db100.calciumMg > 0 ? db100.calciumMg : ai100.calciumMg,
        vitaminCMg: db100.vitaminCMg > 0 ? db100.vitaminCMg : ai100.vitaminCMg,
        vitaminDMcg: db100.vitaminDMcg > 0 ? db100.vitaminDMcg : ai100.vitaminDMcg,
        folateMcg: db100.folateMcg > 0 ? db100.folateMcg : ai100.folateMcg,
        fiberG: db100.fiberG > 0 ? db100.fiberG : ai100.fiberG,
        waterMl: db100.waterMl > 0 ? db100.waterMl : ai100.waterMl,
      };
      const targetGrams = explicitGrams ?? aiItem.defaultPortionGrams ?? bestMatch.defaultPortionGrams;
      const targetLabel = explicitGrams ? `${explicitGrams} g` : aiItem.defaultPortionLabel;
      finalResult = {
        ...aiItem,
        id: bestMatch.id,
        nutrientsPer100g: lockedPer100g,
        defaultPortionGrams: targetGrams,
        defaultPortionLabel: targetLabel,
        portions: [{ id: 'locked-portion', label: targetLabel, grams: targetGrams }],
      };
    } else {
      finalResult = aiItem;
    }
  } else if (bestMatch) {
    if (explicitGrams !== null) {
      finalResult = {
        ...bestMatch,
        portions: [{ id: 'requested-amount', label: `${explicitGrams} g`, grams: explicitGrams }],
        defaultPortionGrams: explicitGrams,
        defaultPortionLabel: `${explicitGrams} g`,
      };
    } else {
      finalResult = bestMatch;
    }
  }

  if (finalResult) {
    writeCachedLookup(lookupCacheKey, finalResult);
    return finalResult;
  }

  return null;
}

function readImageAsBase64(file: File): Promise<{ mimeType: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Unable to read the selected image.'));
        return;
      }
      const commaIndex = reader.result.indexOf(',');
      if (commaIndex === -1) {
        reject(new Error('Unable to read the selected image.'));
        return;
      }
      resolve({
        mimeType: file.type || 'image/jpeg',
        data: reader.result.slice(commaIndex + 1),
      });
    };
    reader.onerror = () => reject(new Error('Unable to read the selected image.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Reads either a packet Nutrition Facts label photo OR a photo of a meal/food plate,
 * and scales the extracted nutrients to the user's stated portion if provided
 * (e.g., "half of 60g biscuit packet").
 */
export async function analyzeFoodPhotoSmart(
  file: File,
  userMealDescription = '',
  signal?: AbortSignal,
): Promise<ApiFoodItem | null> {
  const imagePart = await readImageAsBase64(file);
  const portionNote = userMealDescription.trim();
  const prompt = `Analyze this food photo. It is either:
1) A packaged food Nutrition Facts / Nutritional Information label, OR
2) A photo of a prepared meal, snack, or drink.

${portionNote ? `User's note / portion eaten: "${portionNote}"
CRITICAL: If the photo is a Nutrition Facts label (which usually lists values per 100g or per full pack/serving), you MUST calculate and scale ALL nutrient values to match the exact portion the user actually ate (for example, if the label is 249 kcal per 100g or 149 kcal per 60g pack and the user wrote "half of 60g packet", return nutrients for 30g -> estimatedGrams=30, servingLabel="Half of 60 g packet (30 g)").` : 'If it is a Nutrition Facts label, extract the exact printed values for the primary serving column shown (prefer per serving if a serving gram weight is shown, otherwise per 100g).'}

Rules:
- Convert % Daily Value if printed without mg/mcg (Iron 100% = 18 mg, Calcium 100% = 1300 mg, Vitamin D 100% = 20 mcg, Vitamin C 100% = 90 mg). Leave unlisted micronutrients as 0 unless clearly printed.
- If it is a photo of a meal on a plate or bowl, identify the meal cleanly and estimate realistic nutrients for the eaten portion.
- normalizedName must be a clean product or meal name.

Return JSON only with normalizedName, servingLabel, estimatedGrams, calories, proteinG, ironMg, calciumMg, vitaminCMg, vitaminDMcg, folateMcg, fiberG, waterMl.`;

  const aiParsed = await callGeminiJson(
    [{ text: prompt }, { inlineData: imagePart }],
    MEAL_RESPONSE_SCHEMA,
    signal,
  );

  if (!aiParsed) return null;
  return buildFoodItemFromAiObject(
    aiParsed,
    portionNote ? formatFoodTitle(extractFoodSearchPhrase(portionNote)) : 'Food from photo',
    'Scanned from photo',
  );
}
