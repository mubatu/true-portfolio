import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, DatabaseZap } from 'lucide-react';
import { useServerWake } from '@/hooks/useServerWake';
import { estimateProgress, type WakePhase } from '@/lib/serverWake';

/** Progress a syncing phase starts from when no waking came before it. */
const SYNC_START = 0.08;

/**
 * Shown on every page while an API request is slow: the server starting
 * (Render's free plan sleeps when idle), or the day's first market data
 * sync. The wording speaks only of data being updated. A thin bar along the top
 * of the window and a card under the header with what is happening, the
 * seconds waited and an estimated progress (styles in index.css, "wake-").
 */
export function ServerWakeIndicator() {
  const { t, i18n } = useTranslation();
  const wake = useServerWake();
  const [view, setView] = useState({ now: 0, progress: 0 });
  const shown = useRef(0);
  const syncFrom = useRef<number | null>(null);

  useEffect(() => {
    if (wake.phase === 'idle') {
      shown.current = 0;
      syncFrom.current = null;
      return;
    }
    const tick = () => {
      const now = Date.now();
      if (wake.phase === 'syncing' && syncFrom.current === null) {
        syncFrom.current = Math.max(shown.current, SYNC_START);
      }
      // Never move backwards.
      const progress = Math.max(shown.current, estimateProgress(wake, now, syncFrom.current ?? SYNC_START));
      shown.current = progress;
      setView({ now, progress });
    };
    const first = setTimeout(tick, 0);
    const interval = setInterval(tick, 250);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [wake]);

  if (wake.phase === 'idle') return null;

  const seconds = wake.startedAt && view.now ? Math.max(0, Math.floor((view.now - wake.startedAt) / 1000)) : 0;
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }).format(
    view.progress
  );
  const done = wake.phase === 'done';

  return (
    <>
      <div className="wake-topline" aria-hidden="true">
        <div className="wake-topline-fill" style={{ width: `${view.progress * 100}%` }} />
      </div>

      <div className="pointer-events-none fixed inset-x-0 top-[4.5rem] z-[60] flex justify-center px-4">
        <div
          className={`wake-card pointer-events-auto w-full max-w-sm rounded-2xl border bg-card/95 p-4 shadow-xl backdrop-blur-md ${done ? 'wake-card-done' : ''}`}
          role="status"
        >
          <div className="flex items-start gap-3">
            <WakeIcon phase={wake.phase} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold" aria-live="polite">
                  {t(`serverWake.${wake.phase}.title`)}
                </p>
                {!done && (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                    {t('serverWake.elapsed', { seconds })}
                  </span>
                )}
              </div>
              {!done && (
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {t(`serverWake.${wake.phase}.body`)}
                </p>
              )}
            </div>
          </div>

          <div className="mt-3" aria-hidden="true">
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className={`h-full rounded-full ${done ? 'wake-bar-done' : 'wake-bar'}`} style={{ width: `${view.progress * 100}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-muted-foreground">
              <span>{t('serverWake.progress')}</span>
              <span>{percent}</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function WakeIcon({ phase }: { phase: WakePhase }) {
  if (phase === 'done') {
    return (
      <div className="wake-pop flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'hsl(var(--gain) / 0.12)' }}>
        <CheckCircle2 className="h-5 w-5" style={{ color: 'hsl(var(--gain))' }} />
      </div>
    );
  }
  if (phase === 'syncing') {
    // Bars rising and falling: market data coming in.
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
        <div className="wake-eq">
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }
  // Data being fetched: rings going out from a breathing database.
  return (
    <div className="relative h-10 w-10 shrink-0">
      <span className="wake-ring" />
      <span className="wake-ring wake-ring-2" />
      <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
        <DatabaseZap className="wake-breathe h-5 w-5 text-primary" />
      </div>
    </div>
  );
}
