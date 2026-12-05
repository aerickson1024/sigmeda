import { DecimalPipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import {
  ApiService,
  EvaluateMessage,
  EvaluateParams,
  Leg,
  LiveMessage,
  LiveRequest,
  LiveSymbol,
  Spread,
} from '../api.service';
import { SelectedStocks } from '../stocks/stocks';
import { FlashOnChange } from './flash-on-change';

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
  realized_vol?: number;
  legs?: Leg[];
}

const IDLE: EvaluationResult = { status: 'idle', spreads: [] };

type MainSortKey = 'symbol' | 'pl_ratio' | 'status';
type TableKey = 'profitable' | 'unprofitable';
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
  | 'mvp'
  | 'pl_ratio';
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

// Expected P&L as a share of max loss; null when max loss is not positive.
export function plRatio(spread: Spread): number | null {
  return spread.max_loss > 0 ? spread.expected_pnl / spread.max_loss : null;
}

@Component({
  selector: 'app-evaluate',
  templateUrl: './evaluate.html',
  styleUrl: './evaluate.css',
  imports: [DecimalPipe, NgTemplateOutlet, PercentPipe, FlashOnChange],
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
  protected readonly mode = signal<'idle' | 'sampling' | 'live'>('idle');
  // Sample results from the last completed Sample run; Live is built from these.
  private readonly held = signal<Record<string, EvaluationResult>>({});
  protected readonly liveSymbols = computed<LiveSymbol[]>(() =>
    Object.entries(this.held()).flatMap(([symbol, r]): LiveSymbol[] =>
      r.status === 'done' && isProfitable(r) && r.expiration && r.dte !== undefined && r.realized_vol !== undefined && r.legs
        ? [{ symbol, expiration: r.expiration, dte: r.dte, realized_vol: r.realized_vol, legs: r.legs }]
        : [],
    ),
  );
  protected readonly liveOpen = signal(false);
  protected readonly liveReady = computed(
    () => this.mode() === 'idle' && !this.liveOpen() && this.liveSymbols().length > 0,
  );
  protected readonly liveStarted = signal(false);
  protected readonly subscriptions = signal(0);
  protected readonly liveNotice = signal<string | null>(null);
  private readonly stopSignal = new Subject<void>();
  private runSub: Subscription | undefined;
  private liveSub: Subscription | undefined;
  private runParams: EvaluateParams | undefined;
  private pendingSample = false;
  private stopRequested = false;
  private liveFinished = false;

  // Symbols whose Sample result had no positive Expected P&L; set during Sample only.
  protected readonly unprofitableSymbols = signal<ReadonlySet<string>>(new Set());
  protected readonly rowSort = signal<Record<TableKey, SortState<MainSortKey> | null>>({
    profitable: { key: 'pl_ratio', dir: 'desc' },
    unprofitable: { key: 'pl_ratio', dir: 'desc' },
  });
  protected readonly hasUnprofitable = computed(() =>
    this.rows().some((row) => this.unprofitableSymbols().has(row.symbol)),
  );

  protected rowsFor(table: TableKey) {
    const unprofitable = this.unprofitableSymbols();
    const state = this.rowSort()[table];
    const list = this.rows().filter((row) => unprofitable.has(row.symbol) === (table === 'unprofitable'));
    if (!state) return list;
    const sign = state.dir === 'asc' ? 1 : -1;
    const value = (symbol: string): string | number | null => {
      switch (state.key) {
        case 'status':
          return this.spreadCount(symbol, table);
        case 'pl_ratio':
          return this.bestPlRatio(symbol);
        case 'symbol':
          return symbol;
      }
    };
    return list.sort((a, b) => compareNullable(value(a.symbol), value(b.symbol), sign));
  }

  protected emptyText(): string {
    if (this.rows().length > 0) return 'No profitable symbols.';
    return this.droppedCount() ? 'All symbols were dropped.' : 'No stocks selected.';
  }
  protected readonly spreadSort = signal<SortState<SpreadSortKey> | null>({ key: 'pl_ratio', dir: 'desc' });
  protected readonly runWidth = signal(DEFAULT_FORM.width);
  protected readonly runTargetApr = signal(DEFAULT_FORM.targetApr);

  protected readonly toasts = signal<{ id: number; message: string }[]>([]);
  private toastId = 0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.toastTimer);
      this.runSub?.unsubscribe();
      this.liveSub?.unsubscribe();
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

  protected sortBy(table: TableKey, key: MainSortKey): void {
    this.rowSort.update((s) => ({ ...s, [table]: nextSort(s[table], key) }));
  }

  protected ariaSort(table: TableKey, key: MainSortKey): AriaSort {
    return ariaSortOf(this.rowSort()[table], key);
  }

  protected arrow(table: TableKey, key: MainSortKey): string {
    return arrowOf(this.ariaSort(table, key));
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

  private visibleSpreads(symbol: string, table: TableKey): Spread[] {
    const spreads = this.result(symbol).spreads;
    return table === 'profitable' ? spreads.filter((s) => !this.isSpreadUnprofitable(s)) : spreads;
  }

  protected sortedSpreads(symbol: string, table: TableKey): Spread[] {
    const spreads = this.visibleSpreads(symbol, table);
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

  protected plRatioText(spread: Spread): string {
    const value = plRatio(spread);
    return value === null ? '-' : `${(value * 100).toFixed(1)}%`;
  }

  private spreadValue(spread: Spread, key: SpreadSortKey): number | null {
    if (key === 'mvp') return this.minViable(spread);
    if (key === 'pl_ratio') return plRatio(spread);
    if (key === 'apr' || key === 'cagr') return annualize(spread, this.runWidth())[key];
    return spread[key];
  }

  private spreadCount(symbol: string, table: TableKey): number | null {
    const r = this.result(symbol);
    return r.status === 'done' ? this.visibleSpreads(symbol, table).length : null;
  }

  private bestPnl(symbol: string): number | null {
    const r = this.result(symbol);
    return r.status === 'done' ? Math.max(...r.spreads.map((s) => s.expected_pnl)) : null;
  }

  private bestPlRatio(symbol: string): number | null {
    const r = this.result(symbol);
    if (r.status !== 'done') return null;
    const ratios = r.spreads.map((s) => plRatio(s)).filter((v): v is number => v !== null);
    return ratios.length > 0 ? Math.max(...ratios) : null;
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

  protected statusText(symbol: string, table: TableKey): string {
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
      case 'done': {
        if (!r.spreads.length) return 'No strikes in range';
        const visible = this.visibleSpreads(symbol, table).length;
        return visible ? `${visible} spreads` : 'No profitable spreads';
      }
    }
  }

  protected isExpanded(symbol: string): boolean {
    return !!this.expanded()[symbol];
  }

  protected toggle(symbol: string): void {
    this.expanded.update((e) => ({ ...e, [symbol]: !e[symbol] }));
  }

  protected doneSymbols(table: TableKey): string[] {
    return this.rowsFor(table)
      .filter((row) => this.result(row.symbol).status === 'done')
      .map((row) => row.symbol);
  }

  protected allExpanded(table: TableKey): boolean {
    const done = this.doneSymbols(table);
    return done.length > 0 && done.every((symbol) => this.isExpanded(symbol));
  }

  protected toggleAll(table: TableKey): void {
    const done = this.doneSymbols(table);
    if (this.allExpanded(table)) {
      this.expanded.update((e) => Object.fromEntries(Object.entries(e).filter(([symbol]) => !done.includes(symbol))));
      return;
    }
    this.expanded.update((e) => ({
      ...e,
      ...Object.fromEntries(done.map((symbol): [string, boolean] => [symbol, true])),
    }));
  }

  protected run(): void {
    if (this.invalid() || this.mode() === 'sampling') return;
    if (this.liveSub) {
      this.pendingSample = true;
      this.requestStop();
      return;
    }
    this.runSub?.unsubscribe();
    const symbols = this.rows().map((row) => row.symbol);
    this.results.set(
      Object.fromEntries(
        symbols.map((symbol): [string, EvaluationResult] => [symbol, { status: 'pending', spreads: [] }]),
      ),
    );
    this.held.set({});
    this.unprofitableSymbols.set(new Set());
    this.liveNotice.set(null);
    this.expanded.set({});
    this.runWidth.set(this.form().width);
    this.runTargetApr.set(this.form().targetApr);
    this.runParams = this.apiParams();
    this.mode.set('sampling');
    this.runSub = this.api.evaluateStream(symbols, this.runParams).subscribe({
      next: (msg) => this.handle(msg),
      error: () => {
        this.failUnfinished('Connection failed');
        this.finishSample();
      },
      complete: () => {
        this.failUnfinished('Connection closed');
        this.finishSample();
      },
    });
  }

  private finishSample(): void {
    if (this.mode() === 'sampling') this.mode.set('idle');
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
          realized_vol: msg.realized_vol,
          legs: msg.legs,
        });
        if (!isProfitable({ status: 'done', spreads: msg.spreads })) {
          this.unprofitableSymbols.update((s) => new Set([...s, msg.symbol]));
        }
        break;
      case 'error':
        if (msg.symbol) {
          this.drop(msg.symbol);
        } else {
          this.failUnfinished(msg.detail || 'Request failed');
        }
        break;
      case 'complete':
        this.held.set(this.results());
        this.finishSample();
        break;
    }
  }

  protected toggleLive(): void {
    if (this.mode() === 'live') this.requestStop();
    else this.startLive();
  }

  private startLive(): void {
    const params = this.runParams;
    if (!params || !this.liveReady()) return;
    const request: LiveRequest = {
      symbols: this.liveSymbols(),
      width: params.width,
      close_dte: params.closeDte,
      risk_free_rate: params.riskFreeRate,
      drift: params.drift,
      profit_target: params.profitTarget,
      stop_loss: params.stopLoss,
      paths: params.paths,
    };
    this.results.set(this.held());
    this.mode.set('live');
    this.liveOpen.set(true);
    this.liveStarted.set(false);
    this.subscriptions.set(0);
    this.liveNotice.set(null);
    this.stopRequested = false;
    this.liveFinished = false;
    this.liveSub = this.api.liveStream(request, this.stopSignal).subscribe({
      next: (msg) => this.handleLive(msg),
      error: () => this.closeLive('Live feed disconnected'),
      complete: () => this.closeLive(this.liveFinished ? null : 'Live feed disconnected'),
    });
  }

  private requestStop(): void {
    if (this.mode() !== 'live' || this.stopRequested) return;
    this.stopRequested = true;
    this.stopSignal.next();
  }

  private handleLive(msg: LiveMessage): void {
    switch (msg.type) {
      case 'live_started':
        this.liveStarted.set(true);
        break;
      case 'subscriptions':
        this.subscriptions.set(msg.active);
        break;
      case 'result':
        this.setResult(msg.symbol, {
          status: 'done',
          expiration: msg.expiration,
          dte: msg.dte,
          spreads: msg.spreads,
          realized_vol: msg.realized_vol,
          legs: msg.legs,
        });
        break;
      case 'error':
        if (msg.symbol) {
          this.setResult(msg.symbol, { status: 'error', spreads: [], error: msg.detail || 'Request failed' });
        } else {
          this.liveFinished = true;
          this.endLiveUi();
          this.liveNotice.set(msg.detail || 'Live request failed');
        }
        break;
      case 'stopped':
        this.liveFinished = true;
        this.endLiveUi();
        break;
    }
  }

  private endLiveUi(): void {
    if (this.mode() === 'live') this.mode.set('idle');
    this.liveStarted.set(false);
    this.subscriptions.set(0);
  }

  // Runs once the live socket has closed; a Sample run waiting on it starts here.
  private closeLive(notice: string | null): void {
    this.liveSub = undefined;
    this.liveOpen.set(false);
    this.endLiveUi();
    if (notice) this.liveNotice.set(notice);
    if (this.pendingSample) {
      this.pendingSample = false;
      this.run();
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

function isProfitable(r: EvaluationResult): boolean {
  return r.spreads.some((s) => s.expected_pnl > 0);
}

function withoutKey<T>(all: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));
}
