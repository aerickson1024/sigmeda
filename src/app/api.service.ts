import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, catchError, defer, endWith, map, of, repeat, switchMap } from 'rxjs';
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

function mergeStocks(symbols: SymbolItem[], market: MarketDataItem[]): Stock[] {
  const bySymbol = new Map(market.map((item) => [item.symbol, item]));
  return symbols.map((item) => {
    const data = bySymbol.get(item.symbol);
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
    };
  });
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  getStocks(): Observable<Stock[]> {
    return this.http.get<SymbolsResponse>('/api/symbols').pipe(
      switchMap((res) => {
        const symbols = res.items.map((item) => item.symbol);
        const market$: Observable<MarketDataItem[]> = symbols.length
          ? this.http
              .post<MarketDataResponse>('/api/market-data', { symbols })
              .pipe(map((data) => data.items))
          : of([]);
        return market$.pipe(map((market) => mergeStocks(res.items, market)));
      }),
    );
  }

  healthStream(): Observable<HealthState> {
    return defer(() =>
      webSocket<HealthMessage>(this.healthUrl()).pipe(
        map((msg): HealthState => (msg.status === 'ok' ? 'ok' : 'warn')),
        catchError(() => EMPTY),
        endWith<HealthState>('down'),
      ),
    ).pipe(repeat({ delay: 3000 }));
  }

  private healthUrl(): string {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${scheme}://${location.host}/api/ws/health`;
  }
}
