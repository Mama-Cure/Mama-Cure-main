import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, LoaderCircle, Search, X } from 'lucide-react';
import LogoBadge from '@/components/LogoBadge';
import { useAuth } from '@/context/AuthContext';
import {
  NUTRIENT_KEYS,
  loadFoods,
  loadRejections,
  parseRequirement,
  pickThree,
  removeRejection,
  saveRejection,
  type MealFilters,
  type MealFood,
} from '@/services/mealSuggestions';

function label(key: string): { name: string; unit: string } {
  const unit = key.match(/_(kcal|mg|ug|g)$/)?.[1] ?? '';
  const name = key.replace(/_(kcal|mg|ug|g)$/, '').replace(/_/g, ' ');
  return { name: name[0].toUpperCase() + name.slice(1), unit: unit === 'ug' ? 'µg' : unit };
}

export default function MealSuggestions() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [filters, setFilters] = useState<MealFilters | null>(null);
  const [foods, setFoods] = useState<MealFood[]>([]);
  const [rejected, setRejected] = useState<Map<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    loadRejections(user.uid)
      .then(setRejected)
      .catch(() => setError("We couldn't load your rejected dishes. Please reload the page."));
  }, [user]);

  const picks = useMemo(
    () => (filters && rejected ? pickThree(foods, filters, new Set(rejected.keys())) : []),
    [foods, filters, rejected],
  );
  const highlight = new Set([...(filters?.constraints ?? []), ...(filters?.sort ?? [])].map((i) => i.nutrient));

  const describe = (current: MealFilters) => [
    ...(current.diet === 'any' ? [] : [current.diet.replace('_', '-')]),
    ...current.constraints.map(({ nutrient, min, max }) => {
      const { name, unit } = label(nutrient);
      const range = min != null && max != null ? `${min} to ${max}` : min != null ? `at least ${min}` : `at most ${max}`;
      return `${name} ${range} ${unit}`;
    }),
    ...current.sort.map(({ nutrient, order }) => `${order === 'desc' ? 'high' : 'low'} ${label(nutrient).name.toLowerCase()}`),
  ].join(', ');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = text.trim();
    // Wait for rejections, so a dish rejected earlier is never shown.
    if (!query || busy || !rejected) return;
    setBusy(true);
    setError('');
    setFilters(null);
    setAsked(query);
    try {
      const [parsed, list] = await Promise.all([parseRequirement(query), loadFoods()]);
      if (!parsed.constraints.length && !parsed.sort.length) {
        setError('Name at least one nutrient, for example “at least 8 g protein” or “high iron”.');
        return;
      }
      setFoods(list);
      setFilters(parsed);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const reject = async (food: MealFood) => {
    if (!user) return;
    setRejected((current) => new Map(current).set(food.id, food.name));
    try {
      await saveRejection(user.uid, food);
    } catch {
      setError('This dish is hidden for now, but we could not save your choice.');
    }
  };

  const restore = async (id: string) => {
    if (!user) return;
    try {
      await removeRejection(user.uid, id);
      setRejected((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
    } catch {
      setError("We couldn't restore that dish. Please try again.");
    }
  };

  const indianCount = picks.filter((food) => food.cuisine_origin === 'Indian').length;

  return (
    <div className="flex min-h-screen flex-col bg-[#fbf5f0]">
      <header className="flex items-center justify-between px-6 py-6 sm:px-12">
        <LogoBadge className="h-12" />
        <button
          type="button"
          onClick={() => navigate('/nutrition')}
          className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/80 px-4 py-2.5 text-sm font-medium text-[#4a4540] hover:border-[#c97b76] hover:text-[#c97b76]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-16">
        <form onSubmit={handleSubmit} className="rounded-3xl border-2 border-[#c97b76] bg-[#fdecea] p-6 shadow-sm">
          <label htmlFor="meal-need" className="font-display text-xl font-medium text-[#4a4540]">
            What do you need from your meal?
          </label>
          <textarea
            id="meal-need"
            rows={3}
            maxLength={500}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="e.g., vegetarian, at least 8 g protein, high iron, under 300 kcal"
            className="mt-3 w-full rounded-xl border border-[#d8ccc2] bg-white px-3.5 py-2.5 text-sm text-[#4a4540] focus:border-[#c97b76] focus:outline-none focus:ring-2 focus:ring-[#c97b76]/20"
          />
          <button
            type="submit"
            disabled={busy || !rejected}
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#c97b76] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#b96d68] disabled:opacity-50"
          >
            {busy && <LoaderCircle className="h-4 w-4 animate-spin" />}
            Suggest 3 dishes
          </button>
          {asked && <p className="mt-3 text-sm font-medium text-[#4a4540]">You asked for: {asked}</p>}
          {filters && <p className="mt-1 text-sm text-[#4a4540]">Searching for: {describe(filters)}</p>}
        </form>

        {error && (
          <p role="alert" className="rounded-2xl bg-[#fdecea] px-5 py-3 text-sm text-[#9c322c]">{error}</p>
        )}
        {filters && filters.unsupported.length > 0 && (
          <p role="alert" className="rounded-2xl border border-[#edd2a4] bg-[#fef9ef] px-5 py-3 text-sm text-[#8d5f21]">
            Not checked: {filters.unsupported.join(', ')}. Look up the recipe and reject any dish that is unsafe for you.
          </p>
        )}
        {filters && picks.length < 3 && (
          <p className="text-sm text-[#6b655d]">
            Only {indianCount} Indian and {picks.length - indianCount} global dishes fit. Try relaxing a limit.
          </p>
        )}

        {picks.map((food) => (
          <article key={food.id} className="rounded-3xl border border-[#e9ded5] bg-white/90 p-6 shadow-sm">
            <h2 className="font-display text-xl font-medium text-[#4a4540]">{food.name}</h2>
            <p className="mt-1 text-xs text-[#6b655d]">
              Serving: {food.serving.description} ({food.serving.grams} g)
            </p>
            {food.main_ingredients.length > 0 && (
              <p className="mt-1 text-xs text-[#6b655d]">Main ingredients: {food.main_ingredients.join(', ')}</p>
            )}

            <dl className="mt-4 grid gap-x-6 text-sm sm:grid-cols-2">
              {NUTRIENT_KEYS.map((key) => {
                const value = food.nutrients[key];
                const { name, unit } = label(key);
                return (
                  <div
                    key={key}
                    className={`flex justify-between gap-2 border-b border-[#f0e6de] px-1 py-1 ${
                      highlight.has(key) ? 'bg-[#fdecea] font-semibold text-[#9c322c]' : 'text-[#4a4540]'
                    }`}
                  >
                    <dt>{name}</dt>
                    <dd>{value == null ? 'Not available' : `${Math.round(value * 100) / 100} ${unit}`}</dd>
                  </div>
                );
              })}
            </dl>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void reject(food)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-white px-4 py-2 text-xs font-medium text-[#b4433d] hover:border-[#b4433d]"
              >
                <X className="h-3.5 w-3.5" />
                Reject, show next best
              </button>
              <a
                href={`https://www.google.com/search?q=${encodeURIComponent(`${food.name} recipe ingredients`)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#d8ccc2] bg-white px-4 py-2 text-xs font-medium text-[#4a4540] hover:border-[#c97b76]"
              >
                <Search className="h-3.5 w-3.5" />
                Look up recipe
              </a>
            </div>
          </article>
        ))}

        {rejected && rejected.size > 0 && (
          <details className="rounded-2xl border border-[#e9ded5] bg-white/80 px-5 py-3 text-sm text-[#4a4540]">
            <summary className="cursor-pointer">Rejected dishes ({rejected.size})</summary>
            <ul className="mt-2 space-y-1">
              {[...rejected].map(([id, name]) => (
                <li key={id} className="flex justify-between gap-3">
                  <span>{name}</span>
                  <button type="button" onClick={() => void restore(id)} className="text-[#c97b76] underline">
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        <p className="text-xs text-[#8a8278]">
          General suggestions from food databases, not medical advice. They have not been reviewed by a dietitian.
        </p>
      </main>
    </div>
  );
}
