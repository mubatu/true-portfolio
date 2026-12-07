import axios from 'axios';
import { supabase } from './supabase';
import { configureHealthUrl, requestEnded, requestStarted } from './serverWake';
import type { AnalysisResponse } from '@/components/analysis/types';

declare module 'axios' {
  interface InternalAxiosRequestConfig {
    /** Id of this request in the server-wake tracker (lib/serverWake.ts). */
    wakeId?: number;
  }
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

// Create axios instance with base configuration
export const apiClient = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Every API request is tracked, so a slow one (the free server waking up,
// or the day's first market data sync) is shown on whatever page is open.
configureHealthUrl(API_URL);
apiClient.interceptors.request.use((config) => {
  config.wakeId = requestStarted();
  return config;
});
apiClient.interceptors.response.use(
  (response) => {
    if (response.config.wakeId !== undefined) requestEnded(response.config.wakeId);
    return response;
  },
  (error) => {
    const id = axios.isAxiosError(error) ? error.config?.wakeId : undefined;
    if (id !== undefined) requestEnded(id);
    return Promise.reject(error);
  }
);

// Request interceptor for adding auth token from Supabase
apiClient.interceptors.request.use(
  async (config) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor for handling errors
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 401) {
      await supabase.auth.signOut();
      window.location.href = '/auth';
    }
    return Promise.reject(error);
  }
);

// ============================================
// API Functions
// ============================================

// Auth (sign-in itself is handled by the Supabase client)
export const getMe = async () => {
  const response = await apiClient.get('/auth/me');
  return response.data;
};

// Analysis (portfolio/transaction CRUD goes straight to Supabase, see services/portfolioService.ts)
export const analyzePortfolio = async (portfolioId: number): Promise<AnalysisResponse> => {
  const response = await apiClient.get<AnalysisResponse>(`/portfolios/${portfolioId}/analyze`);
  return response.data;
};

// Rights issues (bedelli sermaye artırımı)
export interface RightsIssue {
  ticker: string;
  ex_date: string;
  /** New shares per existing share (1 = %100); null until the terms are entered. */
  ratio: number | null;
  subscription_price: number | null;
  price_factor: number;
  source: 'manual' | 'detected';
  needs_review: boolean;
  /** Shares the portfolio held at the close before the ex-date. */
  entitled_shares: number;
  rights: number | null;
}

export interface RightsIssueInput {
  ticker: string;
  ex_date: string;
  ratio: number;
  subscription_price: number;
}

export const getRightsIssues = async (portfolioId: number): Promise<RightsIssue[]> => {
  const response = await apiClient.get<RightsIssue[]>(`/portfolios/${portfolioId}/rights-issues`);
  return response.data;
};

export const saveRightsIssue = async (
  portfolioId: number,
  input: RightsIssueInput
): Promise<RightsIssue> => {
  const response = await apiClient.post<RightsIssue>(`/portfolios/${portfolioId}/rights-issues`, input);
  return response.data;
};

export const deleteRightsIssue = async (portfolioId: number, ticker: string, exDate: string) => {
  await apiClient.delete(
    `/portfolios/${portfolioId}/rights-issues/${encodeURIComponent(ticker)}/${exDate}`
  );
};

/** Stored price range of a TEFAS fund (prices come from TEFAS's API). */
export interface FundPrices {
  ticker: string;
  first_date: string | null;
  last_date: string | null;
  days: number;
}

export const getFundPrices = async (portfolioId: number): Promise<FundPrices[]> => {
  const response = await apiClient.get<FundPrices[]>(`/portfolios/${portfolioId}/fund-prices`);
  return response.data;
};

// Explore: public portfolios, open to everyone. The backend sends
// percentages only (app/services/explore.py), never amounts.
export interface PublicOwner {
  /** "Batuhan B."; null when the owner has no name. */
  display_name: string | null;
  initials: string | null;
}

export interface PublicPortfolioSummary {
  slug: string;
  name: string;
  market: string;
  is_experimental: boolean;
  owner: PublicOwner;
  start_date: string | null;
  /** Last day of the series: the last settled day, or the end date of a closed portfolio. */
  end_date: string | null;
  /** Ended by its owner; ``end_date`` is its end date. */
  closed: boolean;
  /** Unit price return since the start, %. */
  return_pct: number | null;
  return_1m_pct: number | null;
  return_1y_pct: number | null;
  /** Last 90 days of cumulative time-weighted return, %. */
  sparkline: number[];
}

export interface PublicPoint {
  date: string;
  twr_pct: number;
  benchmark_close: number | null;
  usd_close: number | null;
  gold_close: number | null;
}

export interface PublicPortfolioDetail extends Omit<PublicPortfolioSummary, 'sparkline'> {
  points: PublicPoint[];
  allocation: { positions: { ticker: string; weight_pct: number }[]; cash_pct: number };
}

export const getPublicPortfolios = async (): Promise<PublicPortfolioSummary[]> => {
  const response = await apiClient.get<PublicPortfolioSummary[]>('/explore/portfolios');
  return response.data;
};

export const getPublicPortfolio = async (slug: string): Promise<PublicPortfolioDetail> => {
  const response = await apiClient.get<PublicPortfolioDetail>(`/explore/portfolios/${encodeURIComponent(slug)}`);
  return response.data;
};
