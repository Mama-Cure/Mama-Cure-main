import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import LogoBadge from '@/components/LogoBadge';
import NutritionCalendarPopover from '@/components/NutritionCalendarPopover';
import NutritionLogModal, { type MealDraftPayload } from '@/components/NutritionLogModal';
import { useAuth } from '@/context/AuthContext';
import {
  EMPTY_NUTRIENTS,
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  WATER_QUICK_PRESETS,
  type MealCategory,
  type NutrientProfile,
} from '@/data/nutrition';
import { db } from '@/firebase';
import {
  analyzeNutrition,
  getLocalDateKey,
  type MealLogRecord,
  type WaterLogRecord,
} from '@/utils/nutritionAnalysis';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function parseNutrients(value: unknown): NutrientProfile {
  if (!isRecord(value)) return { ...EMPTY_NUTRIENTS };
  return {
    calories: getNumber(value.calories),
    proteinG: getNumber(value.proteinG),
    ironMg: getNumber(value.ironMg),
    calciumMg: getNumber(value.calciumMg),
    vitaminCMg: getNumber(value.vitaminCMg),
    vitaminDMcg: getNumber(value.vitaminDMcg),
    folateMcg: getNumber(value.folateMcg),
    fiberG: getNumber(value.fiberG),
    waterMl: getNumber(value.waterMl),
  };
}

function isMealCategory(value: unknown): value is MealCategory {
  return typeof value === 'string' && (MEAL_CATEGORIES as string[]).includes(value);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shifted = new Date(year, (month || 1) - 1, (day || 1) + deltaDays);
  return getLocalDateKey(shifted);
}

function formatReadableDate(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Today';
  if (dateKey === shiftDateKey(todayKey, -1)) return 'Yesterday';
  const parsed = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function formatTime12Hour(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function getCurrentTimeString(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export default function NutritionTracking() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const todayKey = getLocalDateKey();
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);

  const [meals, setMeals] = useState<MealLogRecord[]>([]);
  const [waterLogs, setWaterLogs] = useState<WaterLogRecord[]>([]);

  const [isLoadingMeals, setIsLoadingMeals] = useState(true);
  const [isLoadingWater, setIsLoadingWater] = useState(true);
  const [error, setError] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState('');

  // Meal modal state
  const [isMealModalOpen, setIsMealModalOpen] = useState(false);
  const [modalInitialCategory, setModalInitialCategory] = useState<MealCategory | undefined>(undefined);
  const [editingMeal, setEditingMeal] = useState<MealLogRecord | null>(null);
  const [modalKeyCounter, setModalKeyCounter] = useState(0);
  const [isSavingMeal, setIsSavingMeal] = useState(false);
  const [deletingMealId, setDeletingMealId] = useState<string | null>(null);

  // Water quick-log state
  const [customWaterMl, setCustomWaterMl] = useState('250');
  const [customDrinkLabel, setCustomDrinkLabel] = useState('Water');
  const [isSavingWater, setIsSavingWater] = useState(false);
  const [deletingWaterId, setDeletingWaterId] = useState<string | null>(null);

  // Subscribe to meals
  useEffect(() => {
    if (!user) {
      setMeals([]);
      setIsLoadingMeals(false);
      return;
    }

    setIsLoadingMeals(true);
    const mealsQuery = query(
      collection(db, 'users', user.uid, 'nutrition_meals'),
      where('userId', '==', user.uid),
    );

    return onSnapshot(
      mealsQuery,
      (snapshot) => {
        const loaded: MealLogRecord[] = [];
        for (const mealDoc of snapshot.docs) {
          const data = mealDoc.data();
          if (typeof data.foodName !== 'string' || typeof data.dateKey !== 'string') continue;
          loaded.push({
            id: mealDoc.id,
            dateKey: data.dateKey,
            mealType: isMealCategory(data.mealType) ? data.mealType : 'snack',
            foodName: data.foodName,
            servingLabel: typeof data.servingLabel === 'string' ? data.servingLabel : '1 serving',
            servings: typeof data.servings === 'number' && data.servings > 0 ? data.servings : 1,
            sourceId: typeof data.sourceId === 'string'
              ? data.sourceId
              : typeof data.presetId === 'string'
                ? data.presetId
                : null,
            sourceLabel: typeof data.sourceLabel === 'string' ? data.sourceLabel : undefined,
            loggedTime: typeof data.loggedTime === 'string' ? data.loggedTime : '12:00',
            notes: typeof data.notes === 'string' ? data.notes : '',
            nutrients: parseNutrients(data.nutrients),
          });
        }
        loaded.sort((a, b) => a.loggedTime.localeCompare(b.loggedTime));
        setMeals(loaded);
        setIsLoadingMeals(false);
      },
      (loadError) => {
        setError(`Unable to load meal logs: ${loadError.message}`);
        setIsLoadingMeals(false);
      },
    );
  }, [user]);

  // Subscribe to water intake logs
  useEffect(() => {
    if (!user) {
      setWaterLogs([]);
      setIsLoadingWater(false);
      return;
    }

    setIsLoadingWater(true);
    const waterQuery = query(
      collection(db, 'users', user.uid, 'nutrition_water'),
      where('userId', '==', user.uid),
    );

    return onSnapshot(
      waterQuery,
      (snapshot) => {
        const loaded: WaterLogRecord[] = [];
        for (const waterDoc of snapshot.docs) {
          const data = waterDoc.data();
          if (typeof data.dateKey !== 'string' || typeof data.amountMl !== 'number') continue;
          loaded.push({
            id: waterDoc.id,
            dateKey: data.dateKey,
            amountMl: data.amountMl,
            drinkLabel: typeof data.drinkLabel === 'string' ? data.drinkLabel : 'Water',
            loggedTime: typeof data.loggedTime === 'string' ? data.loggedTime : '12:00',
          });
        }
        loaded.sort((a, b) => b.loggedTime.localeCompare(a.loggedTime));
        setWaterLogs(loaded);
        setIsLoadingWater(false);
      },
      (loadError) => {
        setError(`Unable to load water logs: ${loadError.message}`);
        setIsLoadingWater(false);
      },
    );
  }, [user]);

  const analysis = useMemo(
    () =>
      analyzeNutrition({
        selectedDateKey,
        meals,
        waterLogs,
      }),
    [selectedDateKey, meals, waterLogs],
  );

  const selectedDayMeals = useMemo(
    () => meals.filter((meal) => meal.dateKey === selectedDateKey),
    [meals, selectedDateKey],
  );

  const selectedDayWater = useMemo(
    () => waterLogs.filter((entry) => entry.dateKey === selectedDateKey),
    [waterLogs, selectedDateKey],
  );

  const loggedDateKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const meal of meals) keys.add(meal.dateKey);
    for (const entry of waterLogs) keys.add(entry.dateKey);
    return keys;
  }, [meals, waterLogs]);

  const showToast = (msg: string) => {
    setFeedbackMessage(msg);
    window.setTimeout(() => {
      setFeedbackMessage((current) => (current === msg ? '' : current));
    }, 3500);
  };

  const openNewMealModal = (category?: MealCategory) => {
    setEditingMeal(null);
    setModalInitialCategory(category);
    setModalKeyCounter((c) => c + 1);
    setIsMealModalOpen(true);
    setError('');
  };

  const openEditMealModal = (meal: MealLogRecord) => {
    setEditingMeal(meal);
    setModalInitialCategory(meal.mealType);
    setModalKeyCounter((c) => c + 1);
    setIsMealModalOpen(true);
    setError('');
  };

  const handleSaveMeal = async (payload: MealDraftPayload) => {
    if (!user) {
      setError('You must be signed in to log meals.');
      return;
    }

    setIsSavingMeal(true);
    setError('');
    try {
      if (editingMeal) {
        await updateDoc(doc(db, 'users', user.uid, 'nutrition_meals', editingMeal.id), {
          mealType: payload.mealType,
          foodName: payload.foodName,
          servingLabel: payload.servingLabel,
          servings: payload.servings,
          sourceId: payload.sourceId,
          sourceLabel: payload.sourceLabel,
          loggedTime: payload.loggedTime,
          notes: payload.notes,
          nutrients: payload.nutrients,
        });
        showToast(`Updated ${payload.foodName}.`);
      } else {
        await addDoc(collection(db, 'users', user.uid, 'nutrition_meals'), {
          userId: user.uid,
          dateKey: selectedDateKey,
          mealType: payload.mealType,
          foodName: payload.foodName,
          servingLabel: payload.servingLabel,
          servings: payload.servings,
          sourceId: payload.sourceId,
          sourceLabel: payload.sourceLabel,
          loggedTime: payload.loggedTime,
          notes: payload.notes,
          nutrients: payload.nutrients,
          createdAt: serverTimestamp(),
        });
        showToast(`Logged ${payload.foodName}.`);
      }
      setIsMealModalOpen(false);
      setEditingMeal(null);
    } catch (saveError) {
      setError(
        `Unable to save meal: ${saveError instanceof Error ? saveError.message : 'Please try again.'}`,
      );
    } finally {
      setIsSavingMeal(false);
    }
  };

  const handleDeleteMeal = async (meal: MealLogRecord) => {
    if (!user) return;
    setDeletingMealId(meal.id);
    setError('');
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'nutrition_meals', meal.id));
      showToast(`Removed ${meal.foodName}.`);
    } catch (deleteError) {
      setError(
        `Unable to remove meal: ${deleteError instanceof Error ? deleteError.message : 'Please try again.'}`,
      );
    } finally {
      setDeletingMealId(null);
    }
  };

  const handleLogWater = async (amountMl: number, drinkLabel = 'Water') => {
    if (!user) {
      setError('You must be signed in to log water intake.');
      return;
    }
    if (!Number.isFinite(amountMl) || amountMl <= 0 || amountMl > 3000) {
      setError('Enter a water amount between 1 mL and 3,000 mL.');
      return;
    }

    setIsSavingWater(true);
    setError('');
    try {
      await addDoc(collection(db, 'users', user.uid, 'nutrition_water'), {
        userId: user.uid,
        dateKey: selectedDateKey,
        amountMl: Math.round(amountMl),
        drinkLabel: drinkLabel.trim() || 'Water',
        loggedTime: getCurrentTimeString(),
        createdAt: serverTimestamp(),
      });
      showToast(`Logged ~${Math.round(amountMl)} mL ${drinkLabel.trim() || 'Water'}.`);
    } catch (waterError) {
      setError(
        `Unable to log water: ${waterError instanceof Error ? waterError.message : 'Please try again.'}`,
      );
    } finally {
      setIsSavingWater(false);
    }
  };

  const handleCustomWaterSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = Number(customWaterMl);
    await handleLogWater(parsed, customDrinkLabel);
  };

  const handleDeleteWater = async (entry: WaterLogRecord) => {
    if (!user) return;
    setDeletingWaterId(entry.id);
    setError('');
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'nutrition_water', entry.id));
    } catch (deleteError) {
      setError(
        `Unable to remove water entry: ${deleteError instanceof Error ? deleteError.message : 'Please try again.'}`,
      );
    } finally {
      setDeletingWaterId(null);
    }
  };

  const isLoading = isLoadingMeals || isLoadingWater;
  const glassCount = Math.round((analysis.totalHydrationMl / 250) * 10) / 10;

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#fbf5f0]">
      {/* Decorative blobs */}
      <div className="pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full bg-[#f3d4cb] opacity-50 blur-3xl pp-float" />
      <div className="pointer-events-none absolute -right-20 top-1/3 h-80 w-80 rounded-full bg-[#cdd9c5] opacity-40 blur-3xl pp-float-slow" />

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-6 py-6 sm:px-12">
        <LogoBadge className="h-12" />
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2.5 text-sm font-medium text-[#4a4540] backdrop-blur transition-colors hover:border-[#c97b76] hover:text-[#c97b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c97b76]"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.7} />
          Back to dashboard
        </button>
      </header>

      <main className="relative z-10 w-full flex-1 px-4 pb-16 pt-4 sm:px-10 sm:pt-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {/* Page Hero + Calendar Switcher */}
          <section className="flex flex-col justify-between gap-5 rounded-3xl border border-[#e9ded5] bg-white/80 p-6 shadow-sm backdrop-blur sm:flex-row sm:items-center sm:p-8">
            <div>
              <span className="inline-flex items-center rounded-full border border-[#e8a5a0]/40 bg-[#fbf5f0] px-3.5 py-1 text-xs font-medium text-[#c97b76]">
                Your care space
              </span>
              <h1 className="font-display mt-3 text-3xl font-medium tracking-tight text-[#4a4540] sm:text-4xl">
                Nutrition Tracking
              </h1>
              <p className="mt-1.5 max-w-xl text-sm font-light leading-relaxed text-[#6b655d]">
                Log your meals, supplements, and water intake for any date to keep a clear approximate overview of daily calories and nutrients.
              </p>
            </div>

            <div className="flex flex-col items-stretch gap-2.5 sm:items-end">
              <NutritionCalendarPopover
                selectedDateKey={selectedDateKey}
                todayKey={todayKey}
                loggedDateKeys={loggedDateKeys}
                onSelectDate={setSelectedDateKey}
              />

              <button
                type="button"
                onClick={() => navigate('/meal-suggestions')}
                className="inline-flex items-center justify-center rounded-full border border-[#c97b76] bg-white px-5 py-2.5 text-sm font-medium text-[#c97b76] transition-colors hover:bg-[#f7e8e0]"
              >
                Suggest meals for me
              </button>

              <button
                type="button"
                onClick={() => openNewMealModal()}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#c97b76] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#b96d68]"
              >
                <Plus className="h-4 w-4" />
                Log Meal or Food
              </button>
            </div>
          </section>

          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#e8a5a0] bg-[#fdecea] px-5 py-3 text-sm text-[#9c322c]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="rounded-full p-1 hover:bg-white/50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {feedbackMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-[#cdd9c5] bg-[#f4f8f1] px-5 py-3 text-sm font-medium text-[#3c6848]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedbackMessage}</span>
            </div>
          )}

          {isLoading ? (
            <div className="flex min-h-60 items-center justify-center rounded-3xl border border-[#e9ded5] bg-white/75 p-10">
              <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-[#e8a5a0] border-t-[#c97b76]" />
            </div>
          ) : (
            <>
              {/* Unified Daily Nutrient Tracker (All 9 Nutrients Together, No Limits) */}
              <section
                aria-label="Daily nutrient totals"
                className="rounded-3xl border border-[#e9ded5] bg-white/85 p-6 shadow-sm backdrop-blur"
              >
                <div>
                  <h2 className="font-display text-xl font-medium text-[#4a4540]">
                    Daily Nutrients
                  </h2>
                  <p className="mt-0.5 text-xs font-light text-[#6b655d]">
                    Approximate (~) nutrition totals logged for{' '}
                    {formatReadableDate(selectedDateKey, todayKey).toLowerCase()}.
                  </p>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {analysis.nutrientSummaries.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-2xl border border-[#f0e6de] bg-[#fbf5f0]/75 px-4 py-3.5"
                    >
                      <p className="text-[11px] font-medium uppercase tracking-wider text-[#6b655d]">
                        {item.label}
                      </p>
                      <p className="font-display mt-1 text-xl font-medium text-[#4a4540]">
                        ~{item.current} {item.unit}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Water Intake Tracker */}
              <section
                aria-label="Water intake tracker"
                className="rounded-3xl border border-[#e9ded5] bg-white/85 p-6 shadow-sm backdrop-blur"
              >
                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="font-display text-xl font-medium text-[#4a4540]">
                        Water Intake
                      </h2>
                      <span className="rounded-full bg-[#e6f1f6] px-3 py-1 text-xs font-medium text-[#2d627a]">
                        ~{analysis.totalHydrationMl} mL (~{glassCount} glasses)
                      </span>
                    </div>

                    <p className="mt-1 text-xs font-light text-[#6b655d]">
                      ~{analysis.directWaterMl} mL logged water + ~{analysis.foodHydrationMl} mL from foods
                    </p>

                    <div className="mt-4 grid grid-cols-2 gap-2">
                      {WATER_QUICK_PRESETS.map((preset) => (
                        <button
                          key={preset.amountMl}
                          type="button"
                          disabled={isSavingWater}
                          onClick={() => void handleLogWater(preset.amountMl, 'Water')}
                          className="flex items-center justify-between rounded-2xl border border-[#dce9ef] bg-[#f7fbfd] px-3.5 py-2.5 text-left transition-colors hover:border-[#7fb1c7] hover:bg-[#edf6fa] disabled:opacity-50"
                        >
                          <span className="text-xs font-medium text-[#4a4540]">{preset.label}</span>
                          <span className="text-xs font-semibold text-[#3f7a94]">
                            +~{preset.amountMl} mL
                          </span>
                        </button>
                      ))}
                    </div>

                    <form onSubmit={handleCustomWaterSubmit} className="mt-3 flex gap-2">
                      <input
                        type="text"
                        value={customDrinkLabel}
                        onChange={(event) => setCustomDrinkLabel(event.target.value)}
                        placeholder="Drink (e.g., Herbal tea)"
                        aria-label="Drink type"
                        className="min-w-0 flex-1 rounded-xl border border-[#d8ccc2] bg-white px-3 py-2 text-xs text-[#4a4540] focus:border-[#c97b76] focus:outline-none"
                      />
                      <input
                        type="number"
                        min={10}
                        max={3000}
                        step={25}
                        value={customWaterMl}
                        onChange={(event) => setCustomWaterMl(event.target.value)}
                        aria-label="Custom water amount in mL"
                        className="w-20 rounded-xl border border-[#d8ccc2] bg-white px-2.5 py-2 text-xs font-medium text-[#4a4540] focus:border-[#c97b76] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isSavingWater}
                        className="rounded-xl bg-[#3f7a94] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#32657c] disabled:opacity-50"
                      >
                        Add mL
                      </button>
                    </form>
                  </div>

                  <div className="border-t border-[#f0e6de] pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                    <p className="mb-2.5 text-xs font-medium uppercase tracking-wider text-[#6b655d]">
                      Hydration Log ({selectedDayWater.length})
                    </p>
                    {selectedDayWater.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-[#d8ccc2] bg-[#fbf5f0]/75 p-5 text-center">
                        <p className="text-xs font-light text-[#8a8278]">
                          No water logged yet for {formatReadableDate(selectedDateKey, todayKey).toLowerCase()}.
                        </p>
                      </div>
                    ) : (
                      <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                        {selectedDayWater.map((entry) => (
                          <li
                            key={entry.id}
                            className="flex items-center justify-between rounded-xl bg-[#fbf5f0] px-3 py-2 text-xs"
                          >
                            <span className="text-[#4a4540]">
                              <span className="font-medium">~{entry.amountMl} mL</span> · {entry.drinkLabel}{' '}
                              <span className="text-[#8a8278]">({formatTime12Hour(entry.loggedTime)})</span>
                            </span>
                            <button
                              type="button"
                              disabled={deletingWaterId === entry.id}
                              onClick={() => void handleDeleteWater(entry)}
                              aria-label={`Remove ${entry.amountMl} mL water entry`}
                              className="rounded-full p-1 text-[#8a8278] hover:bg-white hover:text-[#b4433d] disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </section>

              {/* Meals & Supplements Log (Calories Only) */}
              <section className="rounded-3xl border border-[#e9ded5] bg-white/85 p-6 shadow-sm backdrop-blur">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-medium text-[#4a4540]">
                      Meals &amp; Supplements Log
                    </h2>
                    <p className="mt-0.5 text-xs font-light text-[#6b655d]">
                      {selectedDayMeals.length} {selectedDayMeals.length === 1 ? 'item' : 'items'} logged for{' '}
                      {formatReadableDate(selectedDateKey, todayKey).toLowerCase()} ·{' '}
                      ~{analysis.todayTotals.calories} kcal total
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewMealModal()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#c97b76] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#b96d68]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add food
                  </button>
                </div>

                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  {MEAL_CATEGORIES.map((category) => {
                    const groupMeals = selectedDayMeals.filter((meal) => meal.mealType === category);
                    const groupCalories = Math.round(
                      groupMeals.reduce((sum, item) => sum + item.nutrients.calories, 0),
                    );

                    return (
                      <div
                        key={category}
                        className={`flex flex-col rounded-2xl border border-[#e9ded5] bg-[#fbf5f0]/65 p-4 ${
                          category === 'supplement' ? 'md:col-span-2' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="font-display text-base font-medium text-[#4a4540]">
                              {MEAL_CATEGORY_LABELS[category]}
                            </h3>
                            {groupMeals.length > 0 && (
                              <p className="text-[11px] font-light text-[#6b655d]">
                                ~{groupCalories} kcal
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => openNewMealModal(category)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#d8ccc2] bg-white px-3 py-1 text-xs font-medium text-[#c97b76] transition-colors hover:border-[#c97b76] hover:bg-[#f7e8e0]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add
                          </button>
                        </div>

                        {groupMeals.length === 0 ? (
                          <p className="mt-3 text-xs font-light text-[#8a8278]">
                            Nothing logged under {MEAL_CATEGORY_LABELS[category].toLowerCase()} yet.
                          </p>
                        ) : (
                          <ul className="mt-3 space-y-2">
                            {groupMeals.map((meal) => (
                              <li
                                key={meal.id}
                                className="flex items-start justify-between gap-3 rounded-xl border border-[#e9ded5] bg-white px-3.5 py-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium text-[#4a4540]">
                                      {meal.foodName}
                                    </span>
                                    <span className="text-[11px] text-[#8a8278]">
                                      {formatTime12Hour(meal.loggedTime)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs font-light text-[#6b655d]">
                                    {meal.servings === 1 ? meal.servingLabel : `${meal.servings}× ${meal.servingLabel}`}
                                    {meal.notes ? ` · ${meal.notes}` : ''}
                                  </p>
                                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                                    <span className="rounded-md bg-[#f5efe9] px-2 py-0.5 font-medium text-[#4a4540]">
                                      ~{meal.nutrients.calories} kcal
                                    </span>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditMealModal(meal)}
                                    aria-label={`Edit ${meal.foodName}`}
                                    className="rounded-full p-1.5 text-[#6b655d] transition-colors hover:bg-[#f7e8e0] hover:text-[#c97b76]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingMealId === meal.id}
                                    onClick={() => void handleDeleteMeal(meal)}
                                    aria-label={`Delete ${meal.foodName}`}
                                    className="rounded-full p-1.5 text-[#6b655d] transition-colors hover:bg-[#fdecea] hover:text-[#b4433d] disabled:opacity-40"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      </main>

      <footer className="relative z-10 border-t border-[#e9ded5] bg-white/40 px-6 py-6 text-center text-xs font-light text-[#8a8278] backdrop-blur sm:px-12">
        <p>Made with care for every mother.</p>
      </footer>

      {/* Meal Logger / Editor Modal */}
      {isMealModalOpen && (
        <NutritionLogModal
          key={`${editingMeal?.id ?? 'new'}-${modalInitialCategory ?? 'auto'}-${modalKeyCounter}`}
          isOpen={isMealModalOpen}
          initialMealType={modalInitialCategory}
          editingMeal={editingMeal}
          isSaving={isSavingMeal}
          onClose={() => {
            if (!isSavingMeal) {
              setIsMealModalOpen(false);
              setEditingMeal(null);
            }
          }}
          onSave={handleSaveMeal}
        />
      )}
    </div>
  );
}
