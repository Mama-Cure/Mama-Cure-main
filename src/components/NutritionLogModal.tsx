import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Check, LoaderCircle, X } from 'lucide-react';
import {
  EMPTY_NUTRIENTS,
  MEAL_CATEGORIES,
  MEAL_CATEGORY_LABELS,
  getDefaultMealTypeForHour,
  scaleNutrients,
  type MealCategory,
  type NutrientProfile,
} from '@/data/nutrition';
import {
  analyzeFoodPhotoSmart,
  lookupFoodSmart,
  type ApiFoodItem,
} from '@/services/nutritionApi';
import type { MealLogRecord } from '@/utils/nutritionAnalysis';

export type MealDraftPayload = {
  mealType: MealCategory;
  foodName: string;
  servingLabel: string;
  servings: number;
  sourceId: string | null;
  sourceLabel: string;
  loggedTime: string;
  notes: string;
  nutrients: NutrientProfile;
};

type NutritionLogModalProps = {
  isOpen: boolean;
  initialMealType?: MealCategory;
  initialFoodQuery?: string;
  editingMeal: MealLogRecord | null;
  isSaving: boolean;
  onClose: () => void;
  onSave: (payload: MealDraftPayload) => Promise<void>;
};

function getCurrentTimeString() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function toNumericValue(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

export default function NutritionLogModal({
  isOpen,
  initialMealType,
  initialFoodQuery = '',
  editingMeal,
  isSaving,
  onClose,
  onSave,
}: NutritionLogModalProps) {
  const [mealQuery, setMealQuery] = useState(initialFoodQuery);
  const [attachedPhoto, setAttachedPhoto] = useState<File | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isScanningPhoto, setIsScanningPhoto] = useState(false);
  const [lookupNote, setLookupNote] = useState('');

  const lookupAbortRef = useRef<AbortController | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [hasCalculated, setHasCalculated] = useState(Boolean(editingMeal));

  const [hasManualMealType, setHasManualMealType] = useState(
    Boolean(editingMeal || initialMealType),
  );
  const [mealType, setMealType] = useState<MealCategory>(
    () => editingMeal?.mealType ?? initialMealType ?? getDefaultMealTypeForHour(),
  );
  const [foodName, setFoodName] = useState(editingMeal?.foodName ?? '');
  const [servingLabel, setServingLabel] = useState(editingMeal?.servingLabel ?? '1 serving');
  const [loggedTime, setLoggedTime] = useState(editingMeal?.loggedTime ?? getCurrentTimeString());
  const [notes, setNotes] = useState(editingMeal?.notes ?? '');
  const [sourceId, setSourceId] = useState<string | null>(editingMeal?.sourceId ?? null);
  const [sourceLabel, setSourceLabel] = useState<string>(editingMeal?.sourceLabel ?? 'Custom entry');

  const [showNutrientFields, setShowNutrientFields] = useState(Boolean(editingMeal));
  const [nutrients, setNutrients] = useState<NutrientProfile>(() => {
    if (editingMeal) {
      return { ...editingMeal.nutrients };
    }
    return { ...EMPTY_NUTRIENTS };
  });
  const [formError, setFormError] = useState('');

  const applyFoodItem = useCallback((food: ApiFoodItem) => {
    const defaultPortion = food.portions[0] ?? {
      id: 'base-100g',
      label: food.defaultPortionLabel || `${food.defaultPortionGrams} g`,
      grams: food.defaultPortionGrams || 100,
    };

    const normalizedDisplayName = food.brand ? `${food.name} (${food.brand})` : food.name;
    setHasCalculated(true);
    setMealQuery((current) => (current.trim() ? current : `${normalizedDisplayName} (${defaultPortion.label})`));
    setFoodName(normalizedDisplayName);
    setServingLabel(defaultPortion.label);
    setSourceId(food.id);
    setSourceLabel(food.sourceLabel);
    setNutrients(scaleNutrients(food.nutrientsPer100g, defaultPortion.grams / 100));
    setFormError('');
    setLookupNote('');
  }, []);

  const runSmartLookup = useCallback(async (textToLookup: string, photoToUse: File | null) => {
    const trimmed = textToLookup.trim();
    if (!trimmed && !photoToUse) {
      setFormError('Type what you ate (including amount) or attach a photo of your food or packet label.');
      return;
    }

    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    if (photoToUse) {
      setIsScanningPhoto(true);
    } else {
      setIsLookingUp(true);
    }
    setFormError('');
    setLookupNote('');

    try {
      const result = photoToUse
        ? await analyzeFoodPhotoSmart(photoToUse, trimmed, controller.signal)
        : await lookupFoodSmart(trimmed, controller.signal);

      if (result) {
        applyFoodItem(result);
      } else {
        setHasCalculated(true);
        if (trimmed && !foodName.trim()) {
          setFoodName(trimmed);
        }
        setSourceId(null);
        setSourceLabel('Manual entry');
        setShowNutrientFields(true);
        setLookupNote(
          photoToUse
            ? "Couldn't read that photo clearly. Try a closer photo or enter the values below."
            : "Couldn't calculate nutrition automatically for that entry right now. You can enter the values below.",
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setHasCalculated(true);
      if (trimmed && !foodName.trim()) {
        setFoodName(trimmed);
      }
      setShowNutrientFields(true);
      setLookupNote(
        "Couldn't calculate nutrition automatically right now. You can enter the values below.",
      );
    } finally {
      setIsLookingUp(false);
      setIsScanningPhoto(false);
    }
  }, [applyFoodItem, foodName]);

  useEffect(() => {
    if (!isOpen || editingMeal || !initialFoodQuery.trim()) return;
    void runSmartLookup(initialFoodQuery, null);

    return () => {
      lookupAbortRef.current?.abort();
    };
  }, [isOpen, editingMeal, initialFoodQuery, runSmartLookup]);

  useEffect(() => () => {
    lookupAbortRef.current?.abort();
  }, []);

  if (!isOpen) return null;

  const handlePhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setFormError('Please select a photo (.jpg, .png, or .webp) of the food or packet label.');
      return;
    }

    setAttachedPhoto(file);
    await runSmartLookup(mealQuery, file);
  };

  const handleRemovePhoto = () => {
    setAttachedPhoto(null);
    if (mealQuery.trim()) {
      void runSmartLookup(mealQuery, null);
    }
  };

  const handleNutrientChange = (field: keyof NutrientProfile, raw: string) => {
    setNutrients((prev) => ({
      ...prev,
      [field]: toNumericValue(raw),
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError('');

    const trimmedQuery = mealQuery.trim();
    if (!hasCalculated && !showNutrientFields && !editingMeal) {
      if (!trimmedQuery && !attachedPhoto) {
        setFormError('Type what you ate or attach a photo before saving.');
        return;
      }
      await runSmartLookup(trimmedQuery, attachedPhoto);
      return;
    }

    const finalName = (foodName || trimmedQuery).trim();
    if (!finalName) {
      setFormError('Enter a food or meal name before saving.');
      return;
    }

    await onSave({
      mealType,
      foodName: finalName,
      servingLabel: servingLabel.trim() || '1 serving',
      servings: 1,
      sourceId,
      sourceLabel,
      loggedTime: loggedTime || getCurrentTimeString(),
      notes: notes.trim(),
      nutrients,
    });
  };

  const isBusy = isLookingUp || isScanningPhoto;

  const nutrientFields: Array<{
    key: keyof NutrientProfile;
    label: string;
    unit: string;
    step: string;
  }> = [
    { key: 'ironMg', label: 'Iron', unit: 'mg', step: '0.1' },
    { key: 'calciumMg', label: 'Calcium', unit: 'mg', step: '1' },
    { key: 'waterMl', label: 'Water / moisture', unit: 'mL', step: '1' },
    { key: 'proteinG', label: 'Protein', unit: 'g', step: '0.5' },
    { key: 'calories', label: 'Calories', unit: 'kcal', step: '5' },
    { key: 'vitaminCMg', label: 'Vitamin C', unit: 'mg', step: '0.5' },
    { key: 'vitaminDMcg', label: 'Vitamin D', unit: 'mcg', step: '0.1' },
    { key: 'folateMcg', label: 'Folate', unit: 'mcg', step: '1' },
    { key: 'fiberG', label: 'Fiber', unit: 'g', step: '0.5' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#4a4540]/35 px-4 py-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#e9ded5] bg-[#fbf5f0] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#e9ded5] bg-white/80 px-6 py-4 backdrop-blur">
          <div>
            <h2 id="meal-modal-title" className="font-display text-xl font-medium text-[#4a4540]">
              {editingMeal ? 'Edit Logged Food' : 'Log What You Ate'}
            </h2>
            <p className="text-xs font-light text-[#6b655d]">
              Type what you ate with the approximate portion, and optionally attach a food or label photo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close meal logger"
            className="rounded-full p-2 text-[#6b655d] transition-colors hover:bg-[#f7e8e0] hover:text-[#c97b76] disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto px-6 py-5">
          {/* Meal Slot & Time */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-[#6b655d]">
                Meal Slot
              </label>
              <div className="flex flex-wrap gap-1.5">
                {MEAL_CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => {
                      setMealType(category);
                      setHasManualMealType(true);
                    }}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      mealType === category
                        ? 'bg-[#c97b76] text-white shadow-sm'
                        : 'border border-[#e9ded5] bg-white text-[#6b655d] hover:border-[#c97b76] hover:text-[#c97b76]'
                    }`}
                  >
                    {MEAL_CATEGORY_LABELS[category]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label
                htmlFor="meal-logged-time"
                className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-[#6b655d]"
              >
                Time
              </label>
              <input
                id="meal-logged-time"
                type="time"
                value={loggedTime}
                onChange={(event) => {
                  const nextTime = event.target.value;
                  setLoggedTime(nextTime);
                  if (!hasManualMealType) {
                    const match = /^(\d{1,2}):(\d{2})$/.exec(nextTime);
                    if (match) {
                      setMealType(getDefaultMealTypeForHour(Number(match[1])));
                    }
                  }
                }}
                className="w-full rounded-xl border border-[#d8ccc2] bg-white px-3 py-2 text-sm text-[#4a4540] focus:border-[#c97b76] focus:outline-none focus:ring-2 focus:ring-[#c97b76]/20"
              />
            </div>
          </div>

          {/* Single Unified Input Box: Food + Portion + Optional Photo */}
          {!editingMeal && (
            <div className="mt-5 space-y-3 rounded-2xl border border-[#e9ded5] bg-white/85 p-4">
              <div>
                <label
                  htmlFor="simple-meal-input"
                  className="block text-xs font-medium uppercase tracking-wider text-[#6b655d]"
                >
                  What did you eat or drink?
                </label>
                <p className="mt-0.5 text-[11px] font-light text-[#6b655d]">
                  Include the approximate amount or portion (for example, “1 bowl dal with 2 chapatis”, “2 boiled eggs with toast”, or “1 glass milk”).
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="simple-meal-input"
                  type="text"
                  value={mealQuery}
                  onChange={(event) => setMealQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void runSmartLookup(mealQuery, attachedPhoto);
                    }
                  }}
                  placeholder="e.g., 1 bowl dal with 2 chapatis"
                  className="min-w-0 flex-1 rounded-xl border border-[#d8ccc2] bg-[#fbf5f0]/60 px-3.5 py-2.5 text-sm text-[#4a4540] placeholder:text-[#9c9389] focus:border-[#c97b76] focus:outline-none focus:ring-2 focus:ring-[#c97b76]/20"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runSmartLookup(mealQuery, attachedPhoto)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#c97b76] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#b96d68] disabled:opacity-50"
                >
                  {isLookingUp && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                  {isLookingUp ? 'Calculating…' : 'Calculate'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f0e6de] pt-3">
                {attachedPhoto ? (
                  <span className="inline-flex items-center gap-2 rounded-full border border-[#e8a5a0] bg-[#f7e8e0]/60 px-3 py-1 text-xs font-medium text-[#4a4540]">
                    <span className="max-w-48 truncate">{attachedPhoto.name}</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleRemovePhoto}
                      aria-label="Remove attached photo"
                      className="rounded-full p-0.5 text-[#6b655d] hover:bg-white hover:text-[#b4433d]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ) : (
                  <span className="text-xs font-light text-[#6b655d]">
                    Attach a food or packet nutrition label photo (scales automatically to what you typed above)
                  </span>
                )}

                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoChange}
                  className="sr-only"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-[#fbf5f0] px-3.5 py-1.5 text-xs font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] disabled:opacity-50"
                >
                  {isScanningPhoto ? (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#c97b76]" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 text-[#c97b76]" />
                  )}
                  {isScanningPhoto
                    ? 'Reading photo…'
                    : attachedPhoto
                      ? 'Replace photo'
                      : 'Take / attach photo'}
                </button>
              </div>
            </div>
          )}

          {lookupNote && (
            <p className="mt-3 rounded-xl border border-[#edd2a4] bg-[#fef9ef] px-3.5 py-2.5 text-xs text-[#8d5f21]">
              {lookupNote}
            </p>
          )}

          {/* Nutrient Summary */}
          {(hasCalculated || showNutrientFields || editingMeal) && (
            <div className="mt-4 rounded-2xl border border-[#e9ded5] bg-white/90 p-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-[#6b655d]">
                  Approx. Nutrition Breakdown
                </p>
                <p className="mt-0.5 text-sm font-medium text-[#4a4540]">
                  {foodName.trim() || mealQuery.trim() || 'Meal entry'}
                  <span className="ml-1.5 text-xs font-light text-[#6b655d]">
                    · {servingLabel}
                  </span>
                </p>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#f0e6de] pt-3 text-xs">
                <span className="rounded-full bg-[#f7e8e0] px-2.5 py-0.5 font-medium text-[#b05d58]">
                  Iron ~{nutrients.ironMg} mg
                </span>
                <span className="rounded-full bg-[#e8efe3] px-2.5 py-0.5 font-medium text-[#3c6848]">
                  Calcium ~{nutrients.calciumMg} mg
                </span>
                <span className="rounded-full bg-[#e6f1f6] px-2.5 py-0.5 font-medium text-[#2d627a]">
                  Water ~{nutrients.waterMl} mL
                </span>
                <span className="rounded-full bg-[#f5efe9] px-2.5 py-0.5 text-[#4a4540]">
                  ~{nutrients.proteinG} g protein · ~{nutrients.calories} kcal
                </span>
                <span className="rounded-full bg-[#f5efe9] px-2.5 py-0.5 text-[#6b655d]">
                  Vit C ~{nutrients.vitaminCMg} mg · Vit D ~{nutrients.vitaminDMcg} mcg · Folate ~
                  {nutrients.folateMcg} mcg · Fiber ~{nutrients.fiberG} g
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowNutrientFields((prev) => !prev)}
                className="mt-2.5 text-[11px] font-medium text-[#c97b76] hover:underline"
              >
                {showNutrientFields ? 'Hide manual nutrient fields' : 'Edit name or nutrient numbers'}
              </button>

              <div className="mt-3">
                <input
                  type="text"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional note (e.g., paired with lemon juice)"
                  className="w-full rounded-xl border border-[#e9ded5] bg-[#fbf5f0]/70 px-3 py-2 text-xs text-[#4a4540] placeholder:text-[#9c9389] focus:border-[#c97b76] focus:outline-none"
                />
              </div>
            </div>
          )}

          {!hasCalculated && !showNutrientFields && !editingMeal && (
            <button
              type="button"
              onClick={() => setShowNutrientFields(true)}
              className="mt-3 self-start text-xs font-medium text-[#c97b76] hover:underline"
            >
              Or enter nutrient values manually
            </button>
          )}

          {showNutrientFields && (
            <div className="mt-4 space-y-3 rounded-2xl border border-[#e9ded5] bg-white/80 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="manual-food-name" className="mb-1 block text-xs font-medium text-[#6b655d]">
                    Food / Supplement Name *
                  </label>
                  <input
                    id="manual-food-name"
                    type="text"
                    value={foodName}
                    onChange={(event) => setFoodName(event.target.value)}
                    placeholder="e.g., Vegetable oats or Iron supplement"
                    className="w-full rounded-xl border border-[#d8ccc2] bg-white px-3 py-2 text-sm text-[#4a4540] focus:border-[#c97b76] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="manual-serving-label" className="mb-1 block text-xs font-medium text-[#6b655d]">
                    Portion / Serving Description
                  </label>
                  <input
                    id="manual-serving-label"
                    type="text"
                    value={servingLabel}
                    onChange={(event) => setServingLabel(event.target.value)}
                    placeholder="e.g., 1 medium bowl (250 g)"
                    className="w-full rounded-xl border border-[#d8ccc2] bg-white px-3 py-2 text-sm text-[#4a4540] focus:border-[#c97b76] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {nutrientFields.map((field) => (
                  <label
                    key={field.key}
                    className="rounded-xl border border-[#e9ded5] bg-[#fbf5f0]/60 px-3 py-2"
                  >
                    <span className="block text-[11px] font-medium text-[#6b655d]">
                      {field.label} ({field.unit})
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={field.step}
                      value={nutrients[field.key]}
                      onChange={(event) => handleNutrientChange(field.key, event.target.value)}
                      className="mt-1 w-full bg-transparent text-sm font-medium text-[#4a4540] focus:outline-none"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {formError && (
            <p role="alert" className="mt-3 rounded-xl bg-[#fdecea] px-3.5 py-2 text-xs font-medium text-[#b4433d]">
              {formError}
            </p>
          )}

          <div className="mt-5 flex items-center justify-end gap-3 border-t border-[#e9ded5] pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-full border border-[#d8ccc2] bg-white px-5 py-2.5 text-sm font-medium text-[#4a4540] transition-colors hover:border-[#c97b76] hover:text-[#c97b76] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || isBusy}
              className="inline-flex items-center gap-2 rounded-full bg-[#c97b76] px-6 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#b96d68] disabled:opacity-60"
            >
              {isSaving ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              {editingMeal
                ? 'Update Entry'
                : !hasCalculated && !showNutrientFields
                  ? 'Calculate & Continue'
                  : 'Save Meal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
