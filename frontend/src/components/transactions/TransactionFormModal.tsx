import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import { useFormatters } from '@/components/analysis/format';
import { todayIso } from '@/lib/dates';
import { DEFAULT_COMMISSION_RATE, type Transaction } from '@/services/portfolioService';

type Operation = Transaction['operation'];

export interface TransactionFormValues {
  ticker: string;
  operation: Operation;
  quantity: number;
  price: number;
  /** Fraction, e.g. 0.0002 for 0.02%. */
  commission_rate: number;
  date: string;
}

/** Commission rates above this (10%) are almost certainly a typo. */
const MAX_COMMISSION_PCT = 10;
/** Earliest trade date the database accepts. */
const MIN_DATE = '1990-01-01';
/** Code without its market suffix (THYAO, IPB); a suffix typed by hand is kept. */
const TICKER_PATTERN = /^[A-Z0-9]+(\.[A-Z]+)?$/;

/** 0.0002 → "0.02" without float noise like 0.015000000000000001. */
const rateToPct = (rate: number) => String(Number((rate * 100).toPrecision(10)));

const OPERATIONS: Operation[] = ['buy', 'sell', 'rights_sale'];
/** Funds have no rights issues. */
const FUND_OPERATIONS: Operation[] = ['buy', 'sell'];

const OPERATION_COLORS: Record<Operation, { color: string; background: string }> = {
  buy: { color: 'hsl(var(--gain))', background: 'hsl(var(--gain) / 0.1)' },
  sell: { color: 'hsl(var(--loss))', background: 'hsl(var(--loss) / 0.1)' },
  rights_sale: { color: 'hsl(var(--warning))', background: 'hsl(var(--warning) / 0.12)' },
};

const INPUT_CLASS = 'w-full px-3 py-2 rounded-md border bg-transparent';
const INPUT_STYLE = { borderColor: 'hsl(var(--input))' };

/**
 * Add / edit transaction dialog. Owns its field state; the parent remounts
 * it (via ``key``) for each opening so fields always start fresh.
 */
export function TransactionFormModal({
  title,
  isFund = false,
  endDate = null,
  initial,
  isPending,
  error,
  onClose,
  onSubmit,
}: {
  title: string;
  /** A TEFAS fund portfolio: fund wording, no rights sales. */
  isFund?: boolean;
  /** The portfolio's end date: no trade may be dated after it. */
  endDate?: string | null;
  /** Prefilled fields; ticker in display form (without the market suffix). */
  initial?: {
    ticker?: string;
    operation?: Operation;
    quantity?: number;
    price?: number;
    commission_rate?: number;
    date?: string;
  };
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (values: TransactionFormValues) => void;
}) {
  const { t, i18n } = useTranslation();
  // Only its date format is used; the currency does not matter.
  const fmt = useFormatters('TRY');
  const [ticker, setTicker] = useState(initial?.ticker ?? '');
  const [operation, setOperation] = useState<Operation>(initial?.operation ?? 'buy');
  const [quantity, setQuantity] = useState(initial?.quantity != null ? String(initial.quantity) : '');
  const [price, setPrice] = useState(initial?.price != null ? String(initial.price) : '');
  const [commissionPct, setCommissionPct] = useState(
    rateToPct(initial?.commission_rate ?? DEFAULT_COMMISSION_RATE)
  );
  // Latest allowed trade date: today, or the end date of a portfolio that has one.
  const maxDate = endDate && endDate < todayIso() ? endDate : todayIso();
  const [date, setDate] = useState(initial?.date ?? maxDate);

  const commissionValue = Number(commissionPct);
  const commissionValid =
    commissionPct.trim() !== '' && commissionValue >= 0 && commissionValue < MAX_COMMISSION_PCT;
  // The submit button bypasses the browser's min/max checks, so check here
  // (the database rejects these too, but with a generic error).
  const tickerValid = TICKER_PATTERN.test(ticker);
  const quantityValid = Number(quantity) > 0;
  const priceValid = price.trim() !== '' && Number(price) >= 0;
  const dateValid = date >= MIN_DATE && date <= maxDate;
  const afterEnd = !!endDate && date > endDate;
  const isComplete = Boolean(
    ticker && quantity && price && date && tickerValid && quantityValid && priceValid && dateValid && commissionValid
  );
  const gross = Number(quantity) * Number(price);
  const commissionAmount = commissionValid && gross > 0 ? (gross * commissionValue) / 100 : null;
  const isRightsSale = operation === 'rights_sale';
  const labels = isFund ? 'portfolio.addTransactionModal.fund' : 'portfolio.addTransactionModal';

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!isComplete || isPending) return;
    onSubmit({
      ticker: ticker.trim().toUpperCase(),
      operation,
      quantity: parseFloat(quantity),
      price: parseFloat(price),
      commission_rate: commissionValue / 100,
      date,
    });
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => handleSubmit()} disabled={!isComplete || isPending}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t('common.save')}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field id="txn-ticker" label={t(`${labels}.tickerLabel`)}>
          <input
            id="txn-ticker"
            type="text"
            value={ticker}
            // Phone keyboards add trailing spaces; a ticker never has one.
            onChange={(e) => setTicker(e.target.value.replace(/\s/g, '').toUpperCase())}
            placeholder={t(`${labels}.tickerPlaceholder`)}
            autoFocus={!initial?.ticker}
            className={`${INPUT_CLASS} uppercase`}
            style={INPUT_STYLE}
            aria-invalid={ticker !== '' && !tickerValid}
          />
          {ticker !== '' && !tickerValid && <FieldError>{t('portfolio.addTransactionModal.tickerInvalid')}</FieldError>}
        </Field>

        <Field label={t('portfolio.addTransactionModal.operationLabel')}>
          <div className="flex gap-2">
            {(isFund ? FUND_OPERATIONS : OPERATIONS).map((op) => {
              const selected = operation === op;
              const { color, background } = OPERATION_COLORS[op];
              return (
                <button
                  key={op}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setOperation(op)}
                  className="flex-1 py-2 px-3 rounded-md border text-sm font-medium transition-colors"
                  style={{
                    borderColor: selected ? color : 'hsl(var(--input))',
                    backgroundColor: selected ? background : 'transparent',
                    color: selected ? color : 'hsl(var(--foreground))',
                  }}
                >
                  {t(`portfolio.transactions.${op}`)}
                </button>
              );
            })}
          </div>
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field
            id="txn-quantity"
            label={t(
              isRightsSale
                ? 'portfolio.addTransactionModal.rightsQuantityLabel'
                : `${labels}.quantityLabel`
            )}
          >
            <input
              id="txn-quantity"
              type="number"
              step="any"
              min="0"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder={t(`${labels}.quantityPlaceholder`)}
              className={INPUT_CLASS}
              style={INPUT_STYLE}
              aria-invalid={quantity !== '' && !quantityValid}
            />
            {quantity !== '' && !quantityValid && (
              <FieldError>{t('portfolio.addTransactionModal.quantityInvalid')}</FieldError>
            )}
          </Field>
          <Field
            id="txn-price"
            label={t(
              isRightsSale
                ? 'portfolio.addTransactionModal.rightsPriceLabel'
                : `${labels}.priceLabel`
            )}
          >
            <input
              id="txn-price"
              type="number"
              step="any"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder={t('portfolio.addTransactionModal.pricePlaceholder')}
              className={INPUT_CLASS}
              style={INPUT_STYLE}
              aria-invalid={price !== '' && !priceValid}
            />
            {price !== '' && !priceValid && (
              <FieldError>{t('portfolio.addTransactionModal.priceInvalid')}</FieldError>
            )}
          </Field>
        </div>

        <Field id="txn-commission" label={t('portfolio.addTransactionModal.commissionLabel')}>
          <input
            id="txn-commission"
            type="number"
            step="any"
            min="0"
            max={MAX_COMMISSION_PCT}
            value={commissionPct}
            onChange={(e) => setCommissionPct(e.target.value)}
            className={INPUT_CLASS}
            style={INPUT_STYLE}
          />
          <p
            className="text-xs mt-1"
            style={{ color: commissionValid ? 'hsl(var(--muted-foreground))' : 'hsl(var(--destructive))' }}
          >
            {!commissionValid
              ? t('portfolio.addTransactionModal.commissionInvalid', { max: MAX_COMMISSION_PCT })
              : commissionAmount != null
                ? t('portfolio.addTransactionModal.commissionAmount', {
                    amount: commissionAmount.toLocaleString(i18n.language, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    }),
                  })
                : t('portfolio.addTransactionModal.commissionHint')}
          </p>
        </Field>

        <Field id="txn-date" label={t('portfolio.addTransactionModal.dateLabel')}>
          <input
            id="txn-date"
            type="date"
            value={date}
            min={MIN_DATE}
            max={maxDate}
            onChange={(e) => setDate(e.target.value)}
            className={INPUT_CLASS}
            style={INPUT_STYLE}
            aria-invalid={date !== '' && !dateValid}
          />
          {date !== '' && !dateValid && (
            <FieldError>
              {afterEnd
                ? t('portfolio.addTransactionModal.dateAfterEnd', { date: endDate && fmt.date(endDate) })
                : t('portfolio.addTransactionModal.dateInvalid')}
            </FieldError>
          )}
        </Field>

        {error && (
          <p className="text-sm" style={{ color: 'hsl(var(--destructive))' }}>
            {error.includes('trade_after_portfolio_end')
              ? t('portfolio.addTransactionModal.dateAfterEnd', { date: endDate && fmt.date(endDate) })
              : error}
          </p>
        )}

        {/* Lets Enter submit the form; the visible button lives in the footer. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function Field({ id, label, children }: { id?: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-2">
        {label}
      </label>
      {children}
    </div>
  );
}

function FieldError({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs mt-1" style={{ color: 'hsl(var(--destructive))' }}>
      {children}
    </p>
  );
}
