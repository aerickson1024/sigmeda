import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, catchError, defer, endWith, map, repeat } from 'rxjs';
import { webSocket } from 'rxjs/webSocket';

export type HealthState = 'ok' | 'warn' | 'down';

interface HealthMessage {
  status: string;
}

export interface Stock {
  description: string | null;
  symbol: string;
  last: number | null;
  volume: number | null;
  iv_rank: number | null;
}

interface StocksResponse {
  items: Partial<Stock>[];
}

function normalizeStock(raw: Partial<Stock>): Stock {
  return {
    description: raw.description || null,
    symbol: raw.symbol ?? '',
    last: raw.last ?? null,
    volume: raw.volume ?? null,
    iv_rank: raw.iv_rank ?? null,
  };
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  getStocks(): Observable<Stock[]> {
    return this.http
      .get<StocksResponse>('/api/stocks')
      .pipe(map((res) => res.items.map(normalizeStock)));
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
