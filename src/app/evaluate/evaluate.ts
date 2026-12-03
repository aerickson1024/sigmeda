import { DecimalPipe, PercentPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService, EvaluateMessage, EvaluateParams, Spread } from '../api.service';
import { SelectedStocks } from '../stocks/stocks';

interface EvaluateForm {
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
  targetApr: number;
}

const DEFAULT_FORM: EvaluateForm = {
  targetDte: 45,
  minDelta: 20,
  maxDelta: 35,
  width: 10,
  closeDte: 21,
  riskFreeRate: 5,
  drift: 8,
  profitTarget: 50,
  stopLoss: null,
  paths: 200_000_000,
  targetApr: 20,
};

interface EvaluationResult {
  status: 'idle' | 'pending' | 'loading' | 'simulating' | 'done' | 'error';
  expiration?: string;
  dte?: number;
  spreads: Spread[];
  error?: string;
}

const IDLE: EvaluationResult = { status: 'idle', spreads: [] };

type MainSortKey = 'symbol' | 'apr' | 'status';
type SpreadSortKey =
  | 'short_strike'
  | 'long_strike'
  | 'short_delta'
  | 'credit'
  | 'max_loss'
  | 'expected_pnl'
  | 'win_rate'
  | 'avg_days_held'
  | 'apr'
  | 'cagr'
  | 'mvp';
type AriaSort = 'ascending' | 'descending' | 'none';

interface SortState<K extends string> {
  key: K;
  dir: 'desc' | 'asc';
}

function nextSort<K extends string>(current: SortState<K> | null, key: K): SortState<K> | null {
  if (current?.key !== key) return { key, dir: 'desc' };
  return current.dir === 'desc' ? { key, dir: 'asc' } : null;
}

function ariaSortOf<K extends string>(state: SortState<K> | null, key: K): AriaSort {
  if (state?.key !== key) return 'none';
  return state.dir === 'asc' ? 'ascending' : 'descending';
}

function arrowOf(sort: AriaSort): string {
  if (sort === 'descending') return '\u25BC';
  if (sort === 'ascending') return '\u25B2';
  return '';
}

function compareNullable(
  av: string | number | null | undefined,
  bv: string | number | null | undefined,
  sign: number,
): number {
  if (av == null || bv == null) return (av == null ? 1 : 0) - (bv == null ? 1 : 0);
  if (typeof av === 'string' && typeof bv === 'string') return sign * av.localeCompare(bv);
  return sign * ((av as number) - (bv as number));
}

export interface Annualized {
  apr: number | null;
  cagr: number | null;
}

// Same formulas as analyze() in sigmeda-api/app/analysis.py; capital is width minus credit.
export function annualize(spread: Spread, width: number): Annualized {
  const capital = width - spread.credit;
  if (!(capital > 0) || !(spread.avg_days_held > 0)) return { apr: null, cagr: null };
  const ror = spread.expected_pnl / capital;
  const tradesPerYear = 365 / spread.avg_days_held;
  const cagr = ror <= -1 ? -1 : (1 + ror) ** tradesPerYear - 1;
  // Number.MAX_VALUE keeps overflowed values sortable; it still displays as HIGH.
  return { apr: ror * tradesPerYear, cagr: Number.isFinite(cagr) ? cagr : Number.MAX_VALUE };
}

// Assumes expected P&L shifts one for one with credit (ignores exit scaling).
export function minViablePrice(spread: Spread, width: number, targetApr: number): number | null {
  if (!(width > 0) || !(spread.avg_days_held > 0)) return null;
  const k = (targetApr / 100) * (spread.avg_days_held / 365);
  const mvp = (k * width + spread.credit - spread.expected_pnl) / (1 + k);
  if (!Number.isFinite(mvp) || mvp >= width) return null;
  return Math.max(0, mvp);
}

@Component({
  selector: 'app-evaluate',
  templateUrl: './evaluate.html',
  styleUrl: './evaluate.css',
  imports: [DecimalPipe, PercentPipe],
})
export class Evaluate {
  // Navigation state is gone after a reload, so history.state is the fallback.
  protected readonly selected: SelectedStocks =
    inject(Router).getCurrentNavigation()?.extras.state?.['selected'] ?? history.state?.selected ?? {};
  protected readonly rows = signal(Object.values(this.selected));
  protected readonly droppedCount = signal(0);
  private readonly api = inject(ApiService);

  protected readonly form = signal<EvaluateForm>(DEFAULT_FORM);
  protected readonly invalid = computed(() => {
    const f = this.form();
    return !(
      this.rows().length > 0 &&
      Number.isInteger(f.targetDte) && f.targetDte >= 1 &&
      f.closeDte >= 0 && f.closeDte < f.targetDte &&
      f.width > 0 &&
      f.minDelta > 0 && f.minDelta < f.maxDelta && f.maxDelta <= 100 &&
      f.riskFreeRate >= -10 && f.riskFreeRate <= 100 &&
      f.drift >= -100 && f.drift <= 500 &&
      f.profitTarget > 0 && f.profitTarget <= 100 &&
      (f.stopLoss === null || f.stopLoss > 0) &&
      Number.isInteger(f.paths) && f.paths >= 1000 && f.paths <= 2_000_000_000 &&
      f.targetApr > 0
    );
  });

  protected readonly results = signal<Record<string, EvaluationResult>>({});
  protected readonly running = computed(() =>
    Object.values(this.results()).some(
      (r) => r.status === 'pending' || r.status === 'loading' || r.status === 'simulating',
    ),
  );
  protected readonly evaluated = computed(() => Object.keys(this.results()).length > 0 && !this.running());
  protected readonly profitableCount = computed(
    () => this.rows().filter((row) => (this.bestPnl(row.symbol) ?? 0) > 0).length,
  );
  protected readonly expanded = signal<Record<string, boolean>>({});
  private runSub: Subscription | undefined;

  protected readonly sortState = signal<SortState<MainSortKey> | null>({ key: 'apr', dir: 'desc' });
  protected readonly sortedRows = computed(() => {
    const state = this.sortState();
    if (!state) return this.rows();
    const sign = state.dir === 'asc' ? 1 : -1;
    const value = (symbol: string): string | number | null => {
      switch (state.key) {
        case 'status':
          return this.spreadCount(symbol);
        case 'apr':
          return this.bestApr(symbol);
        case 'symbol':
          return symbol;
      }
    };
    return [...this.rows()].sort((a, b) => compareNullable(value(a.symbol), value(b.symbol), sign));
  });
  protected readonly spreadSort = signal<SortState<SpreadSortKey> | null>({ key: 'apr', dir: 'desc' });
  protected readonly runWidth = signal(DEFAULT_FORM.width);
  protected readonly runTargetApr = signal(DEFAULT_FORM.targetApr);

  protected readonly toasts = signal<{ id: number; message: string }[]>([]);
  private toastId = 0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.toastTimer);
      this.runSub?.unsubscribe();
    });
  }

  protected async copySymbol(symbol: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(symbol);
      this.showToast('Copied to Clipboard');
    } catch {
      this.showToast('Copy failed');
    }
  }

  private showToast(message: string): void {
    clearTimeout(this.toastTimer);
    this.toastId++;
    this.toasts.set([{ id: this.toastId, message }]);
    this.toastTimer = setTimeout(() => this.toasts.set([]), 2000);
  }

  protected sortBy(key: MainSortKey): void {
    this.sortState.update((current) => nextSort(current, key));
  }

  protected ariaSort(key: MainSortKey): AriaSort {
    return ariaSortOf(this.sortState(), key);
  }

  protected arrow(key: MainSortKey): string {
    return arrowOf(this.ariaSort(key));
  }

  protected spreadSortBy(key: SpreadSortKey): void {
    this.spreadSort.update((current) => nextSort(current, key));
  }

  protected spreadAriaSort(key: SpreadSortKey): AriaSort {
    return ariaSortOf(this.spreadSort(), key);
  }

  protected spreadArrow(key: SpreadSortKey): string {
    return arrowOf(this.spreadAriaSort(key));
  }

  protected sortedSpreads(symbol: string): Spread[] {
    const spreads = this.result(symbol).spreads;
    const state = this.spreadSort();
    if (!state) return spreads;
    const sign = state.dir === 'asc' ? 1 : -1;
    return [...spreads].sort((a, b) =>
      compareNullable(this.spreadValue(a, state.key), this.spreadValue(b, state.key), sign),
    );
  }

  protected annual(spread: Spread): Annualized {
    return annualize(spread, this.runWidth());
  }

  protected annualText(value: number | null): string {
    if (value === null) return '-';
    if (value > 9.99) return 'HIGH';
    if (value < -1) return 'BROKE';
    return `${(value * 100).toFixed(1)}%`;
  }

  protected annualClass(value: number | null): string {
    if (value === null) return '';
    if (value > 9.99) return 'high';
    if (value < -1) return 'broke';
    return '';
  }

  protected minViable(spread: Spread): number | null {
    return minViablePrice(spread, this.runWidth(), this.runTargetApr());
  }

  protected mvpText(spread: Spread): string {
    const value = this.minViable(spread);
    return value === null ? '-' : value.toFixed(2);
  }

  protected mvpClass(spread: Spread): string {
    const value = this.minViable(spread);
    return value !== null && spread.credit < value ? 'below' : '';
  }

  private spreadValue(spread: Spread, key: SpreadSortKey): number | null {
    if (key === 'mvp') return this.minViable(spread);
    if (key === 'apr' || key === 'cagr') return annualize(spread, this.runWidth())[key];
    return spread[key];
  }

  private spreadCount(symbol: string): number | null {
    const r = this.result(symbol);
    return r.status === 'done' ? r.spreads.length : null;
  }

  private bestPnl(symbol: string): number | null {
    const r = this.result(symbol);
    return r.status === 'done' ? Math.max(...r.spreads.map((s) => s.expected_pnl)) : null;
  }

  private bestApr(symbol: string): number | null {
    const r = this.result(symbol);
    if (r.status !== 'done') return null;
    const aprs = r.spreads.map((s) => this.annual(s).apr).filter((v): v is number => v !== null);
    return aprs.length > 0 ? Math.max(...aprs) : null;
  }

  protected isUnprofitable(symbol: string): boolean {
    const best = this.bestPnl(symbol);
    return best !== null && !(best > 0);
  }

  protected isSpreadUnprofitable(spread: Spread): boolean {
    return !(spread.expected_pnl > 0);
  }

  protected setField(key: keyof EvaluateForm, event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const value = raw === '' ? null : Number(raw);
    this.form.update((f) => ({ ...f, [key]: key === 'stopLoss' ? value : (value ?? 0) }));
  }

  protected stepField(key: keyof EvaluateForm, delta: number): void {
    this.form.update((f) => {
      const next = Math.max(0, Math.round(((f[key] ?? 0) + delta) * 1e6) / 1e6);
      return { ...f, [key]: next };
    });
  }

  protected result(symbol: string): EvaluationResult {
    return this.results()[symbol] ?? IDLE;
  }

  protected statusText(symbol: string): string {
    const r = this.result(symbol);
    switch (r.status) {
      case 'idle':
        return 'Not run';
      case 'pending':
        return 'Pending';
      case 'loading':
        return 'Running';
      case 'simulating':
        return 'Simulating';
      case 'error':
        return r.error ?? 'Request failed';
      case 'done':
        return r.spreads.length ? `${r.spreads.length} spreads` : 'No strikes in range';
    }
  }

  protected isExpanded(symbol: string): boolean {
    return !!this.expanded()[symbol];
  }

  protected toggle(symbol: string): void {
    this.expanded.update((e) => ({ ...e, [symbol]: !e[symbol] }));
  }

  protected readonly doneSymbols = computed(() =>
    this.rows()
      .filter((row) => this.result(row.symbol).status === 'done')
      .map((row) => row.symbol),
  );
  protected readonly allExpanded = computed(() => {
    const done = this.doneSymbols();
    return done.length > 0 && done.every((symbol) => this.isExpanded(symbol));
  });

  protected toggleAll(): void {
    if (this.allExpanded()) {
      this.expanded.set({});
      return;
    }
    this.expanded.set(Object.fromEntries(this.doneSymbols().map((symbol): [string, boolean] => [symbol, true])));
  }

  protected run(): void {
    if (this.invalid() || this.running()) return;
    this.runSub?.unsubscribe();
    const symbols = this.rows().map((row) => row.symbol);
    this.results.set(
      Object.fromEntries(
        symbols.map((symbol): [string, EvaluationResult] => [symbol, { status: 'pending', spreads: [] }]),
      ),
    );
    this.expanded.set({});
    this.runWidth.set(this.form().width);
    this.runTargetApr.set(this.form().targetApr);
    this.runSub = this.api.evaluateStream(symbols, this.apiParams()).subscribe({
      next: (msg) => this.handle(msg),
      error: () => this.failUnfinished('Connection failed'),
      complete: () => this.failUnfinished('Connection closed'),
    });
  }

  private handle(msg: EvaluateMessage): void {
    switch (msg.type) {
      case 'status':
        this.setResult(msg.symbol, {
          status: msg.status === 'loading' ? 'loading' : 'simulating',
          spreads: [],
        });
        break;
      case 'result':
        if (msg.spreads.length === 0) {
          this.drop(msg.symbol);
          break;
        }
        this.setResult(msg.symbol, {
          status: 'done',
          expiration: msg.expiration,
          dte: msg.dte,
          spreads: msg.spreads,
        });
        break;
      case 'error':
        if (msg.symbol) {
          this.drop(msg.symbol);
        } else {
          this.failUnfinished(msg.detail || 'Request failed');
        }
        break;
      case 'complete':
        break;
    }
  }

  // Removes a symbol that cannot be simulated; it is not sent again during this page visit.
  private drop(symbol: string): void {
    this.rows.update((all) => all.filter((row) => row.symbol !== symbol));
    this.results.update((all) => withoutKey(all, symbol));
    this.expanded.update((all) => withoutKey(all, symbol));
    this.droppedCount.update((n) => n + 1);
  }

  // Marks every row that never received a result as failed, e.g. when the socket drops.
  private failUnfinished(detail: string): void {
    this.results.update((all) =>
      Object.fromEntries(
        Object.entries(all).map(([symbol, r]): [string, EvaluationResult] =>
          r.status === 'pending' || r.status === 'loading' || r.status === 'simulating'
            ? [symbol, { status: 'error', spreads: [], error: detail }]
            : [symbol, r],
        ),
      ),
    );
  }

  private apiParams(): EvaluateParams {
    const f = this.form();
    return {
      targetDte: f.targetDte,
      minDelta: f.minDelta / 100,
      maxDelta: f.maxDelta / 100,
      width: f.width,
      closeDte: f.closeDte,
      riskFreeRate: f.riskFreeRate / 100,
      drift: f.drift / 100,
      profitTarget: f.profitTarget / 100,
      stopLoss: f.stopLoss,
      paths: f.paths,
    };
  }

  private setResult(symbol: string, result: EvaluationResult): void {
    this.results.update((all) => ({ ...all, [symbol]: result }));
  }
}

function withoutKey<T>(all: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));
}
