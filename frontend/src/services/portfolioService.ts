import { supabase } from '@/lib/supabase';
import { apiClient } from '@/lib/api';
import { type Market, toFullTicker } from '@/config';
import { todayIso } from '@/lib/dates';
export { analyzePortfolio } from '@/lib/api';

export interface Portfolio {
  id: number;
  user_id: string;
  name: string;
  market: Market;
  slug: string;
  created_at: string;
  /** Trial portfolio: left out of the Overview. */
  is_experimental?: boolean;
  /** Shown on Explore to everyone, as percentages only. */
  is_public?: boolean;
  /** Last day of the portfolio (yyyy-mm-dd): from then on whatever it still
   * holds counts as sold at that day's close. Null while it runs. */
  end_date?: string | null;
  transaction_count?: number;
}

/** Latest end date the database accepts. */
export const MAX_END_DATE = '2100-12-31';

/** Date of the latest trade and whether anything is still held. */
export function tradeSummary(transactions: Transaction[]): { lastTrade: string | null; holding: boolean } {
  const held = new Map<string, number>();
  let lastTrade: string | null = null;
  for (const t of transactions) {
    if (!lastTrade || t.date > lastTrade) lastTrade = t.date;
    const quantity = t.adjusted_quantity ?? t.quantity;
    const sign = t.operation === 'buy' ? 1 : t.operation === 'sell' ? -1 : 0;
    held.set(t.ticker, (held.get(t.ticker) ?? 0) + sign * quantity);
  }
  return { lastTrade, holding: [...held.values()].some((q) => q > 1e-9) };
}

/** Whether an end date can be saved: none, or one from the last trade to MAX_END_DATE. */
export const endDateValid = (value: string | null, lastTrade: string | null) =>
  value === null || (value !== '' && value <= MAX_END_DATE && (!lastTrade || value >= lastTrade));

/** Whether a portfolio has reached its end date. */
export const isClosed = (portfolio: { end_date?: string | null }, today = todayIso()) =>
  !!portfolio.end_date && portfolio.end_date <= today;

/** ``rights_sale``: selling rüçhan rights (quantity = rights, price = per right). */
export type TransactionOperation = 'buy' | 'sell' | 'rights_sale';

export interface Transaction {
  id: number;
  portfolio_id: number;
  ticker: string;
  operation: TransactionOperation;
  quantity: number;
  adjusted_quantity?: number | null;
  price: number;
  adjusted_price?: number | null;
  /** Fraction of quantity × price, e.g. 0.0002 = on binde 2. */
  commission_rate: number;
  date: string;
  created_at: string;
}

/** Default broker commission for new trades: on binde 2 (0.02%). */
export const DEFAULT_COMMISSION_RATE = 0.0002;

export interface PortfolioSettings {
  is_public: boolean;
  is_experimental: boolean;
}

export interface CreatePortfolioInput extends PortfolioSettings {
  name: string;
  market: Market;
}

export interface UpdatePortfolioInput extends PortfolioSettings {
  id: number;
  name: string;
  end_date: string | null;
}

export interface CreateTransactionInput {
  portfolio_id: number;
  ticker: string;
  operation: TransactionOperation;
  quantity: number;
  price: number;
  commission_rate: number;
  date: string;
}

export interface UpdateTransactionInput {
  id: number;
  ticker: string;
  operation: TransactionOperation;
  quantity: number;
  price: number;
  commission_rate: number;
  date: string;
}

// Portfolio CRUD operations
export async function getPortfolios(): Promise<Portfolio[]> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // Get portfolios with transaction count
  const { data: portfolios, error } = await supabase
    .from('portfolios')
    .select(`
      *,
      transactions:transactions(count)
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  // Transform the data to include transaction_count
  type PortfolioRow = Portfolio & { transactions?: { count: number }[] };
  return ((portfolios || []) as PortfolioRow[]).map((p) => ({
    ...p,
    transaction_count: p.transactions?.[0]?.count || 0,
  }));
}

export async function getPortfolio(id: number): Promise<Portfolio | null> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase
    .from('portfolios')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return null; // Not found
    }
    throw new Error(error.message);
  }

  return data;
}

export async function getPortfolioBySlug(slug: string): Promise<Portfolio | null> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase
    .from('portfolios')
    .select('*')
    .eq('slug', slug)
    .eq('user_id', user.id)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return null; // Not found
    }
    throw new Error(error.message);
  }

  return data;
}

export async function createPortfolio(input: CreatePortfolioInput): Promise<Portfolio> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase
    .from('portfolios')
    .insert({
      name: input.name,
      market: input.market,
      is_public: input.is_public,
      is_experimental: input.is_experimental,
      user_id: user.id,
    })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function deletePortfolio(id: number): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { error } = await supabase
    .from('portfolios')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) {
    throw new Error(error.message);
  }
}

export async function updatePortfolio(input: UpdatePortfolioInput): Promise<Portfolio> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase
    .from('portfolios')
    .update({
      name: input.name,
      is_public: input.is_public,
      is_experimental: input.is_experimental,
      end_date: input.end_date,
    })
    .eq('id', input.id)
    .eq('user_id', user.id)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function deletePortfolioBySlug(slug: string): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  const { error } = await supabase
    .from('portfolios')
    .delete()
    .eq('slug', slug)
    .eq('user_id', user.id);

  if (error) {
    throw new Error(error.message);
  }
}

// Transaction CRUD operations
export async function getTransactions(portfolioId: number): Promise<Transaction[]> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // First verify the portfolio belongs to the user
  const portfolio = await getPortfolio(portfolioId);
  if (!portfolio) {
    throw new Error('Portfolio not found');
  }

  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('portfolio_id', portfolioId)
    .order('date', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data || [];
}

export async function getTransactionsBySlug(slug: string): Promise<Transaction[]> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // First verify the portfolio belongs to the user and get its id
  const portfolio = await getPortfolioBySlug(slug);
  if (!portfolio) {
    throw new Error('Portfolio not found');
  }

  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('portfolio_id', portfolio.id)
    .order('date', { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data || [];
}

async function getAdjustedValues(
  portfolioId: number,
  ticker: string,
  quantity: number,
  price: number,
  txnDate: string
): Promise<{ adjustedQuantity: number; adjustedPrice: number }> {
  try {
    const response = await apiClient.get(`/portfolios/${portfolioId}/adjusted-price`, {
      params: {
        ticker,
        quantity,
        price,
        date: txnDate,
      },
    });

    const adjustedQuantity = Number(response.data?.adjusted_quantity);
    const adjustedPrice = Number(response.data?.adjusted_price);
    return {
      adjustedQuantity: Number.isFinite(adjustedQuantity)
        ? adjustedQuantity
        : quantity,
      adjustedPrice: Number.isFinite(adjustedPrice) ? adjustedPrice : price,
    };
  } catch {
    // Fallback to raw values if API is unavailable; analyze flow refreshes later.
    return {
      adjustedQuantity: quantity,
      adjustedPrice: price,
    };
  }
}

export async function createTransaction(input: CreateTransactionInput): Promise<Transaction> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // First verify the portfolio belongs to the user
  const portfolio = await getPortfolio(input.portfolio_id);
  if (!portfolio) {
    throw new Error('Portfolio not found');
  }
  const portfolioMarket = portfolio.market || 'BIST';
  const fullTicker = toFullTicker(input.ticker.trim().toUpperCase(), portfolioMarket);
  const adjusted = await getAdjustedValues(
    input.portfolio_id,
    fullTicker,
    input.quantity,
    input.price,
    input.date
  );

  const { data, error } = await supabase
    .from('transactions')
    .insert({
      portfolio_id: input.portfolio_id,
      ticker: fullTicker,
      operation: input.operation,
      quantity: input.quantity,
      adjusted_quantity: adjusted.adjustedQuantity,
      price: input.price,
      adjusted_price: adjusted.adjustedPrice,
      commission_rate: input.commission_rate,
      date: input.date,
    })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function deleteTransaction(id: number): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // Get the transaction to verify ownership through portfolio
  const { data: transaction, error: fetchError } = await supabase
    .from('transactions')
    .select('portfolio_id')
    .eq('id', id)
    .single();

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  // Verify the portfolio belongs to the user
  const portfolio = await getPortfolio(transaction.portfolio_id);
  if (!portfolio) {
    throw new Error('Transaction not found');
  }

  const { error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id);

  if (error) {
    throw new Error(error.message);
  }
}

export async function updateTransaction(input: UpdateTransactionInput): Promise<Transaction> {
  const { data: { user } } = await supabase.auth.getUser();
  
  if (!user) {
    throw new Error('User not authenticated');
  }

  // Get the transaction to verify ownership through portfolio
  const { data: existingTransaction, error: fetchError } = await supabase
    .from('transactions')
    .select('portfolio_id')
    .eq('id', input.id)
    .single();

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  // Verify the portfolio belongs to the user
  const portfolio = await getPortfolio(existingTransaction.portfolio_id);
  if (!portfolio) {
    throw new Error('Transaction not found');
  }
  const portfolioMarket = portfolio.market || 'BIST';
  const fullTicker = toFullTicker(input.ticker.trim().toUpperCase(), portfolioMarket);
  const adjusted = await getAdjustedValues(
    existingTransaction.portfolio_id,
    fullTicker,
    input.quantity,
    input.price,
    input.date
  );

  const { data, error } = await supabase
    .from('transactions')
    .update({
      ticker: fullTicker,
      operation: input.operation,
      quantity: input.quantity,
      adjusted_quantity: adjusted.adjustedQuantity,
      price: input.price,
      adjusted_price: adjusted.adjustedPrice,
      commission_rate: input.commission_rate,
      date: input.date,
    })
    .eq('id', input.id)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}
