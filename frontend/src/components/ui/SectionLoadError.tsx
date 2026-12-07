import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/** A panel's data failed to load: say so (not "nothing here") and offer a retry. */
export function SectionLoadError({ onRetry, isRetrying }: { onRetry: () => void; isRetrying?: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className="rounded-lg border p-6 text-center text-sm"
      style={{ borderColor: 'hsl(var(--destructive) / 0.5)', backgroundColor: 'hsl(var(--destructive) / 0.06)' }}
      role="alert"
    >
      <p className="mb-3" style={{ color: 'hsl(var(--destructive))' }}>
        {t('common.sectionLoadError')}
      </p>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={isRetrying}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
