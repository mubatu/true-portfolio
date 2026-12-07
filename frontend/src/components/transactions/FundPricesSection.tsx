import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Database, Loader2 } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/ui/Panel';
import { SectionLoadError } from '@/components/ui/SectionLoadError';
import { toDisplayTicker } from '@/config';
import { getFundPrices } from '@/lib/api';
import { useTransactionFormatters } from './format';

/**
 * Stored price range of a TEFAS fund portfolio's funds. Prices come from
 * TEFAS's API on the backend; users cannot upload them (they are shared by
 * every portfolio holding the fund).
 */
export function FundPricesSection({ portfolioId, market }: { portfolioId: number; market: string }) {
  const { t } = useTranslation();
  const fmt = useTransactionFormatters(market);

  const { data: funds = [], isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['fund-prices', portfolioId],
    queryFn: () => getFundPrices(portfolioId),
  });

  return (
    <Panel className="mt-6 p-4 md:p-6">
      <PanelHeader
        icon={Database}
        title={t('fundPrices.title')}
        description={t('fundPrices.hint')}
        className="mb-4"
      />

      {isLoading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
        </div>
      ) : isError ? (
        <SectionLoadError onRetry={() => refetch()} isRetrying={isFetching} />
      ) : funds.length === 0 ? (
        <div
          className="rounded-lg border-2 border-dashed p-6 text-center text-sm"
          style={{ borderColor: 'hsl(var(--border))', color: 'hsl(var(--muted-foreground))' }}
        >
          {t('fundPrices.empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {funds.map((fund) => (
            <div
              key={fund.ticker}
              className="rounded-lg border p-4 flex flex-wrap items-center gap-x-3 gap-y-1"
              style={{ borderColor: 'hsl(var(--border))' }}
            >
              <span className="font-semibold">{toDisplayTicker(fund.ticker, market)}</span>
              <span className="text-sm" style={{ color: 'hsl(var(--muted-foreground))' }}>
                {fund.first_date && fund.last_date
                  ? t('fundPrices.range', {
                      from: fmt.date(fund.first_date),
                      to: fmt.date(fund.last_date),
                      days: fund.days.toLocaleString(),
                    })
                  : t('fundPrices.missing')}
              </span>
            </div>
          ))}
        </div>
      )}

    </Panel>
  );
}
