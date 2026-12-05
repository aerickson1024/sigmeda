import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  EMPTY,
  Observable,
  catchError,
  defer,
  endWith,
  finalize,
  forkJoin,
  map,
  of,
  repeat,
  switchMap,
  takeWhile,
} from 'rxjs';
import { webSocket } from 'rxjs/webSocket';

export type HealthState = 'ok' | 'warn' | 'down';

interface HealthMessage {
  status: string;
}

export interface Stock {
  description: string | null;
  symbol: string;
  price: number | null;
  open: number | null;
  volume: number | null;
  iv_rank: number | null;
  implied_volatility_index: number | null;
  liquidity_rank: number | null;
  streamer_symbol: string | null;
  average_call_volume: number | null;
  average_put_volume: number | null;
}

interface SymbolItem {
  symbol: string;
  short_description: string | null;
  streamer_symbol?: string | null;
}

interface SymbolsResponse {
  items: SymbolItem[];
}

interface MarketDataItem {
  symbol: string;
  price: number | null;
  open: number | null;
  volume: number | null;
  iv_rank: number | null;
  implied_volatility_index: number | null;
  liquidity_rank: number | null;
}

interface MarketDataResponse {
  items: MarketDataItem[];
}

interface OptionVolumeItem {
  symbol: string;
  average_call_volume: number | null;
  average_put_volume: number | null;
}

export interface TableUpdateLogItem {
  id: number;
  logged_at: string;
  table_name: string;
  success: boolean;
  message: string | null;
}

interface TableUpdateLogResponse {
  items: TableUpdateLogItem[];
}

export interface EvaluateParams {
  targetDte: number;
  minDelta: number;
  maxDelta: number;
  width: number;
  closeDte: number;
  riskFreeRate: number;
  drift: number;
  profitTarget: number;
  stopLoss: number | null;
  paths: number;
}

export interface OptionChainStrike {
  strike: number;
  mid: number;
  iv: number;
  delta: number;
}

interface OptionChainResponse {
  symbol: string;
  expiration: string;
  dte: number;
  spot: number;
  realized_vol: number;
  strikes: OptionChainStrike[];
}

export interface Spread {
  short_strike: number;
  long_strike: number;
  short_delta: number;
  short_iv: number;
  long_iv: number;
  credit: number;
  max_loss: number;
  expected_pnl: number;
  pnl_standard_error: number;
  win_rate: number;
  pct_closed_at_profit_target: number;
  pct_closed_at_stop_loss: number | null;
  pct_closed_at_close_dte: number;
  avg_days_held: number;
}

interface EvaluateRequest {
  symbol: string;
  option_type: 'put_credit_vertical';
  width: number;
  dte: number;
  close_dte: number;
  strikes: OptionChainStrike[];
  spot: number;
  risk_free_rate: number;
  dividend_yield: number;
  realized_vol: number;
  drift: number;
  profit_target: number;
  stop_loss: number | null;
  paths: number;
}

interface EvaluateResponse {
  symbol: string;
  spreads: Spread[];
}

export interface EvaluatedSymbol {
  expiration: string;
  dte: number;
  spreads: Spread[];
}

interface EvaluateBatchRequest {
  symbols: string[];
  target_dte: number;
  min_delta: number;
  max_delta: number;
  width: number;
  close_dte: number;
  risk_free_rate: number;
  drift: number;
  profit_target: number;
  stop_loss: number | null;
  paths: number;
}

export interface Leg {
  strike: number;
  streamer_symbol: string;
}

export type EvaluateMessage =
  | { type: 'status'; symbol: string; status: 'loading' | 'simulating' }
  | { type: 'result'; symbol: string; expiration: string; dte: number; spreads: Spread[]; realized_vol: number; legs: Leg[] }
  | { type: 'error'; symbol?: string; detail: string }
  | { type: 'complete' };

export interface LiveSymbol {
  symbol: string;
  expiration: string;
  dte: number;
  realized_vol: number;
  legs: Leg[];
}

export interface LiveRequest {
  symbols: LiveSymbol[];
  width: number;
  close_dte: number;
  risk_free_rate: number;
  drift: number;
  profit_target: number;
  stop_loss: number | null;
  paths: number;
}

export type LiveMessage =
  | { type: 'live_started' }
  | { type: 'subscriptions'; active: number; sessions: unknown[] }
  | { type: 'result'; symbol: string; expiration: string; dte: number; spreads: Spread[]; realized_vol: number; legs: Leg[]; live: true }
  | { type: 'error'; symbol?: string; detail: string }
  | { type: 'stopped' };

function mergeStocks(
  symbols: SymbolItem[],
  market: MarketDataItem[],
  optionVolume: OptionVolumeItem[],
): Stock[] {
  const bySymbol = new Map(market.map((item) => [item.symbol, item]));
  const optionBySymbol = new Map(optionVolume.map((item) => [item.symbol, item]));
  return symbols.map((item) => {
    const data = bySymbol.get(item.symbol);
    const options = optionBySymbol.get(item.symbol);
    return {
      description: item.short_description || null,
      symbol: item.symbol,
      price: data?.price ?? null,
      open: data?.open ?? null,
      volume: data?.volume ?? null,
      iv_rank: data?.iv_rank ?? null,
      implied_volatility_index: data?.implied_volatility_index ?? null,
      liquidity_rank: data?.liquidity_rank ?? null,
      streamer_symbol: item.streamer_symbol || null,
      average_call_volume: options?.average_call_volume ?? null,
      average_put_volume: options?.average_put_volume ?? null,
    };
  });
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  getStocks(): Observable<Stock[]> {
    const symbolsAndMarket$ = this.http.get<SymbolsResponse>('/api/symbols').pipe(
      switchMap((res) => {
        const symbols = res.items.map((item) => item.symbol);
        const market$: Observable<MarketDataItem[]> = symbols.length
          ? this.http
              .post<MarketDataResponse>('/api/market-data', { symbols })
              .pipe(map((data) => data.items))
          : of([]);
        return market$.pipe(map((market) => ({ symbols: res.items, market })));
      }),
    );
    const optionVolume$ = this.http.get<OptionVolumeItem[]>('/api/option-volume');
    return forkJoin([symbolsAndMarket$, optionVolume$]).pipe(
      map(([{ symbols, market }, optionVolume]) => mergeStocks(symbols, market, optionVolume)),
    );
  }

  getTableUpdateLog(date: string): Observable<TableUpdateLogItem[]> {
    return this.http
      .get<TableUpdateLogResponse>('/api/table-update-log', { params: { date } })
      .pipe(map((res) => res.items));
  }

  /**
   * Deprecated: use evaluateStream, which runs the batch with a fixed DXLink session pool.
   * Kept for the single-symbol /api/evaluate route.
   */
  evaluateSymbol(symbol: string, params: EvaluateParams): Observable<EvaluatedSymbol> {
    return this.optionChain(symbol, params).pipe(
      switchMap((chain) => {
        const base = { expiration: chain.expiration, dte: chain.dte };
        if (chain.strikes.length === 0) return of<EvaluatedSymbol>({ ...base, spreads: [] });
        const body: EvaluateRequest = {
          symbol,
          option_type: 'put_credit_vertical',
          width: params.width,
          dte: chain.dte,
          close_dte: params.closeDte,
          strikes: chain.strikes,
          spot: chain.spot,
          risk_free_rate: params.riskFreeRate,
          dividend_yield: 0,
          realized_vol: chain.realized_vol,
          drift: params.drift,
          profit_target: params.profitTarget,
          stop_loss: params.stopLoss,
          paths: params.paths,
        };
        return this.http
          .post<EvaluateResponse>('/api/evaluate', body)
          .pipe(map((res): EvaluatedSymbol => ({ ...base, spreads: res.spreads })));
      }),
    );
  }

  /** Deprecated: used only by evaluateSymbol. Use evaluateStream instead. */
  private optionChain(symbol: string, params: EvaluateParams): Observable<OptionChainResponse> {
    return this.http.post<OptionChainResponse>('/api/option-chain', {
      symbol,
      target_dte: params.targetDte,
      min_delta: params.minDelta,
      max_delta: params.maxDelta,
      width: params.width,
      close_dte: params.closeDte,
    });
  }

  /**
   * Streams per-symbol progress and results for a batch. The API keeps five DXLink
   * sessions busy and simulates each symbol as soon as its chain is ready.
   * Completes after the `complete` message, or when the socket closes.
   */
  evaluateStream(symbols: string[], params: EvaluateParams): Observable<EvaluateMessage> {
    const request: EvaluateBatchRequest = {
      symbols,
      target_dte: params.targetDte,
      min_delta: params.minDelta,
      max_delta: params.maxDelta,
      width: params.width,
      close_dte: params.closeDte,
      risk_free_rate: params.riskFreeRate,
      drift: params.drift,
      profit_target: params.profitTarget,
      stop_loss: params.stopLoss,
      paths: params.paths,
    };
    return defer(() => {
      const socket$ = webSocket<unknown>({
        url: this.wsUrl('/api/ws/evaluate'),
        openObserver: { next: () => socket$.next(request) },
      });
      return socket$.pipe(
        map((msg) => msg as EvaluateMessage),
        takeWhile((msg) => msg.type !== 'complete', true),
      );
    });
  }

  /**
   * Opens the live socket, sends the request once open, and forwards `stop` when `stop$` emits.
   * Completes when the socket closes.
   */
  liveStream(request: LiveRequest, stop$: Observable<void>): Observable<LiveMessage> {
    return defer(() => {
      const socket$ = webSocket<unknown>({
        url: this.wsUrl('/api/ws/evaluate/live'),
        openObserver: { next: () => socket$.next(request) },
      });
      const stopSub = stop$.subscribe(() => socket$.next({ type: 'stop' }));
      return socket$.pipe(
        map((msg) => msg as LiveMessage),
        finalize(() => stopSub.unsubscribe()),
      );
    });
  }

  healthStream(): Observable<HealthState> {
    return defer(() =>
      webSocket<HealthMessage>(this.wsUrl('/api/ws/health')).pipe(
        map((msg): HealthState => (msg.status === 'ok' ? 'ok' : 'warn')),
        catchError(() => EMPTY),
        endWith<HealthState>('down'),
      ),
    ).pipe(repeat({ delay: 3000 }));
  }

  private wsUrl(path: string): string {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${scheme}://${location.host}${path}`;
  }
}
