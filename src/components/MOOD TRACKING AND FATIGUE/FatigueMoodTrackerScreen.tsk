import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import LogoBadge from '@/components/LogoBadge';
import './fatigue-mood-tracker.css';
// @ts-expect-error plain JS module in component folder
import { FatigueMoodTracker } from './fatigue-mood-tracker.js';

export default function FatigueMoodTrackerScreen() {
  const navigate = useNavigate();
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let instance: { destroy?: () => void } | null = null;

    async function initTracker() {
      const container = mountRef.current;
      if (!container) return;

      const htmlUrl = new URL('./fatigue-mood-tracker.html', import.meta.url).href;
      const response = await fetch(htmlUrl);
      const htmlText = await response.text();
      if (cancelled || !mountRef.current) return;

      mountRef.current.innerHTML = htmlText;
      const trackerRoot =
        mountRef.current.querySelector('.fm-tracker') || mountRef.current;
      instance = new FatigueMoodTracker(trackerRoot);
    }

    void initTracker();

    return () => {
      cancelled = true;
      instance?.destroy?.();
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#fbf5f0] px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6 flex items-center justify-between gap-4">
          <LogoBadge className="h-11" />
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex items-center gap-2 rounded-full border border-[#d8ccc2] bg-white/85 px-4 py-2 text-sm font-medium text-[#4a4540] transition hover:border-[#c97b76] hover:text-[#c97b76]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to dashboard
          </button>
        </header>

        <div ref={mountRef} />
      </div>
    </div>
  );
}
