import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { ApiService, Stock } from '../api.service';

export type SelectedStocks = Record<string, Stock>;

interface StocksView {
  loading: boolean;
  error: boolean;
  rows: Stock[];
}

export type SortKey =
  | 'description'
  | 'symbol'
  | 'price'
  | 'volume'
  | 'iv_rank'
  | 'implied_volatility_index'
  | 'average_call_volume'
  | 'average_put_volume';

interface SortState {
  key: SortKey;
  dir: 'desc' | 'asc';
}

function compareRows(a: Stock, b: Stock, key: SortKey, sign: number): number {
  const av = a[key];
  const bv = b[key];
  if (av == null || bv == null) return (av == null ? 1 : 0) - (bv == null ? 1 : 0);
  if (typeof av === 'string' && typeof bv === 'string') return sign * av.localeCompare(bv);
  return sign * ((av as number) - (bv as number));
}

const VOLUME_MIN_OPTIONS = [100_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000];
const VOLUME_MAX_OPTIONS = [500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 25_000_000];
const ADV_OPTIONS = [10, 100, 1_000, 10_000];
const ADV_DEFAULT = 1_000;
const FILTER_DEBOUNCE_MS = 500;
const IV_MIN_GAP = 1;
const PRICE_DEFAULT = 50;
const IV_RANK_DEFAULT = { min: 40, max: 80 };
const IV_INDEX_DEFAULT = { min: 40, max: 80 };
type FilterTarget = 'text' | 'minPrice' | 'minVolume' | 'maxVolume' | 'iv' | 'ivIndex' | 'adcv' | 'adpv';

interface FilterCriteria {
  text: string;
  minVol: number | null;
  maxVol: number | null;
  minPrice: number | null;
  minIv: number;
  maxIv: number;
  minIvIndex: number;
  maxIvIndex: number;
  minAdcv: number | null;
  minAdpv: number | null;
}

function matchesFilters(row: Stock, c: FilterCriteria): boolean {
  if (c.text && !(row.description?.toLowerCase().includes(c.text) || row.symbol.toLowerCase().includes(c.text))) {
    return false;
  }
  if (c.minVol !== null || c.maxVol !== null) {
    if (row.volume === null) return false;
    if (c.minVol !== null && row.volume < c.minVol) return false;
    if (c.maxVol !== null && row.volume > c.maxVol) return false;
  }
  if (c.minPrice !== null && (row.price === null || row.price < c.minPrice)) return false;
  if (c.minIv > 0 || c.maxIv < 100) {
    if (row.iv_rank === null) return false;
    const ivRank = Math.round(row.iv_rank * 1000) / 10;
    if (ivRank < c.minIv || ivRank > c.maxIv) return false;
  }
  if (c.minIvIndex > 0 || c.maxIvIndex < 100) {
    if (row.implied_volatility_index === null) return false;
    const ivIndex = Math.round(row.implied_volatility_index * 1000) / 10;
    if (ivIndex < c.minIvIndex || ivIndex > c.maxIvIndex) return false;
  }
  if (c.minAdcv !== null && (row.average_call_volume === null || row.average_call_volume <= c.minAdcv)) return false;
  if (c.minAdpv !== null && (row.average_put_volume === null || row.average_put_volume <= c.minAdpv)) return false;
  return true;
}

function optionValue(event: Event): number | null {
  const raw = (event.target as HTMLSelectElement).value;
  return raw === '' ? null : Number(raw);
}

@Component({
  selector: 'app-stocks',
  imports: [DecimalPipe],
  styleUrl: './stocks.css',
  templateUrl: './stocks.html',
})
export class Stocks {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.cancelPending();
      clearTimeout(this.toastTimer);
    });
  }

  protected readonly view = toSignal(
    this.api.getStocks().pipe(
      map((rows): StocksView => ({ loading: false, error: false, rows })),
      catchError((err) => {
        console.error(err);
        return of<StocksView>({ loading: false, error: true, rows: [] });
      }),
    ),
    { initialValue: { loading: true, error: false, rows: [] } as StocksView },
  );

  protected readonly sortState = signal<SortState | null>(null);

  protected readonly filtersOpen = signal(true);
  protected readonly text = signal('');
  protected readonly minVol = signal<number | null>(null);
  protected readonly maxVol = signal<number | null>(null);
  protected readonly minPrice = signal<number | null>(PRICE_DEFAULT);
  protected readonly minPriceText = signal(PRICE_DEFAULT.toFixed(2));
  protected readonly minIv = signal(IV_RANK_DEFAULT.min);
  protected readonly maxIv = signal(IV_RANK_DEFAULT.max);
  protected readonly minIvIndex = signal(IV_INDEX_DEFAULT.min);
  protected readonly maxIvIndex = signal(IV_INDEX_DEFAULT.max);
  protected readonly minOptions = VOLUME_MIN_OPTIONS;
  protected readonly maxOptions = VOLUME_MAX_OPTIONS;
  protected readonly minAdcv = signal<number | null>(ADV_DEFAULT);
  protected readonly minAdpv = signal<number | null>(ADV_DEFAULT);
  protected readonly advOptions = ADV_OPTIONS;

  private readonly applied = signal<FilterCriteria>({
    text: '',
    minVol: null,
    maxVol: null,
    minPrice: PRICE_DEFAULT,
    minIv: IV_RANK_DEFAULT.min,
    maxIv: IV_RANK_DEFAULT.max,
    minIvIndex: IV_INDEX_DEFAULT.min,
    maxIvIndex: IV_INDEX_DEFAULT.max,
    minAdcv: ADV_DEFAULT,
    minAdpv: ADV_DEFAULT,
  });
  private applyTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly toasts = signal<{ id: number; message: string }[]>([]);
  private toastId = 0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly filteredRows = computed(() => {
    const criteria = this.applied();
    return this.view().rows.filter((row) => matchesFilters(row, criteria));
  });

  protected readonly sortedRows = computed(() => {
    const rows = this.filteredRows();
    const state = this.sortState();
    if (!state) return rows;
    const sign = state.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => compareRows(a, b, state.key, sign));
  });

  protected readonly selected = signal<SelectedStocks>({});
  protected readonly loadingChars = [...'Loading...'];
  protected readonly selectedRows = computed(() => {
    const selected = this.selected();
    return this.sortedRows().filter((row) => Object.hasOwn(selected, row.symbol));
  });
  protected readonly selectedCount = computed(() => this.selectedRows().length);
  protected readonly allVisibleSelected = computed(() => {
    const rows = this.sortedRows();
    const selected = this.selected();
    return rows.length > 0 && rows.every((row) => Object.hasOwn(selected, row.symbol));
  });

  protected sortBy(key: SortKey): void {
    this.sortState.update((current) => {
      if (current?.key !== key) return { key, dir: 'desc' };
      return current.dir === 'desc' ? { key, dir: 'asc' } : null;
    });
  }

  protected ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    const state = this.sortState();
    if (state?.key !== key) return 'none';
    return state.dir === 'asc' ? 'ascending' : 'descending';
  }

  protected arrow(key: SortKey): string {
    const sort = this.ariaSort(key);
    if (sort === 'descending') return '\u25BC';
    if (sort === 'ascending') return '\u25B2';
    return '';
  }

  protected isSelected(symbol: string): boolean {
    return Object.hasOwn(this.selected(), symbol);
  }

  protected toggleRow(row: Stock, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selected.update((current) => {
      const next = { ...current };
      if (checked) next[row.symbol] = row;
      else delete next[row.symbol];
      return next;
    });
  }

  protected toggleAll(event: Event): void {
    if (!(event.target as HTMLInputElement).checked) {
      this.selected.set({});
      return;
    }
    this.selected.update((current) => {
      const next = { ...current };
      for (const row of this.sortedRows()) next[row.symbol] = row;
      return next;
    });
  }

  protected evaluateSelected(): void {
    const selected: SelectedStocks = {};
    for (const row of this.selectedRows()) selected[row.symbol] = row;
    void this.router.navigate(['/evaluate'], { state: { selected } });
  }

  protected priceTrend(row: Stock): 'up' | 'down' | 'flat' {
    if (row.price === null || row.open === null || row.price === row.open) return 'flat';
    return row.price > row.open ? 'up' : 'down';
  }

  protected toggleFilters(): void {
    if (this.filtersOpen()) {
      this.clearFilters();
    } else {
      this.minPrice.set(PRICE_DEFAULT);
      this.minPriceText.set(PRICE_DEFAULT.toFixed(2));
      this.minIv.set(IV_RANK_DEFAULT.min);
      this.maxIv.set(IV_RANK_DEFAULT.max);
      this.minIvIndex.set(IV_INDEX_DEFAULT.min);
      this.maxIvIndex.set(IV_INDEX_DEFAULT.max);
      this.minAdcv.set(ADV_DEFAULT);
      this.minAdpv.set(ADV_DEFAULT);
      this.applyNow();
    }
    this.filtersOpen.update((open) => !open);
  }

  protected onText(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
    this.scheduleApply();
  }

  protected onMinVolume(event: Event): void {
    this.minVol.set(optionValue(event));
    this.scheduleApply();
  }

  protected onMaxVolume(event: Event): void {
    this.maxVol.set(optionValue(event));
    this.scheduleApply();
  }

  protected onMinAdcv(event: Event): void {
    this.minAdcv.set(optionValue(event));
    this.scheduleApply();
  }

  protected onMinAdpv(event: Event): void {
    this.minAdpv.set(optionValue(event));
    this.scheduleApply();
  }

  protected onMinPrice(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    const value = raw === '' ? NaN : Number(raw);
    this.minPriceText.set(raw);
    this.minPrice.set(Number.isFinite(value) && value >= 0 ? value : null);
    this.scheduleApply();
  }

  protected onMinPriceBlur(): void {
    const value = this.minPrice();
    if (value === null) {
      this.minPriceText.set('');
      return;
    }
    const rounded = Math.round(value * 100) / 100;
    this.minPrice.set(rounded);
    this.minPriceText.set(rounded.toFixed(2));
    if (rounded !== value) this.scheduleApply();
  }

  protected blurOnEnter(event: Event): void {
    (event.target as HTMLInputElement).blur();
  }

  protected stepMinPrice(delta: number): void {
    const next = Math.max(0, Math.round(((this.minPrice() ?? 0) + delta) * 100) / 100);
    this.minPrice.set(next);
    this.minPriceText.set(next.toFixed(2));
    this.scheduleApply();
  }

  protected onMinIv(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Math.min(Number(input.value), this.maxIv() - IV_MIN_GAP);
    input.value = String(value);
    this.minIv.set(value);
    this.scheduleApply();
  }

  protected onMaxIv(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Math.max(Number(input.value), this.minIv() + IV_MIN_GAP);
    input.value = String(value);
    this.maxIv.set(value);
    this.scheduleApply();
  }

  protected onMinIvIndex(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Math.min(Number(input.value), this.maxIvIndex() - IV_MIN_GAP);
    input.value = String(value);
    this.minIvIndex.set(value);
    this.scheduleApply();
  }

  protected onMaxIvIndex(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Math.max(Number(input.value), this.minIvIndex() + IV_MIN_GAP);
    input.value = String(value);
    this.maxIvIndex.set(value);
    this.scheduleApply();
  }

  protected ctrlClear(event: MouseEvent, target: FilterTarget): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    switch (target) {
      case 'text':
        this.text.set('');
        break;
      case 'minPrice':
        this.minPrice.set(null);
        this.minPriceText.set('');
        break;
      case 'minVolume':
        this.minVol.set(null);
        break;
      case 'maxVolume':
        this.maxVol.set(null);
        break;
      case 'iv':
        this.minIv.set(0);
        this.maxIv.set(100);
        break;
      case 'ivIndex':
        this.minIvIndex.set(0);
        this.maxIvIndex.set(100);
        break;
      case 'adcv':
        this.minAdcv.set(null);
        break;
      case 'adpv':
        this.minAdpv.set(null);
        break;
    }
    this.scheduleApply();
  }

  protected async copySymbol(symbol: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(symbol);
      this.showToast('Copied to Clipboard');
    } catch {
      this.showToast('Copy failed');
    }
  }

  protected minDisabled(value: number): boolean {
    const max = this.maxVol();
    return max !== null && value >= max;
  }

  protected maxDisabled(value: number): boolean {
    const min = this.minVol();
    return min !== null && value <= min;
  }

  private clearFilters(): void {
    this.cancelPending();
    this.text.set('');
    this.minVol.set(null);
    this.maxVol.set(null);
    this.minPrice.set(null);
    this.minPriceText.set('');
    this.minIv.set(0);
    this.maxIv.set(100);
    this.minIvIndex.set(0);
    this.maxIvIndex.set(100);
    this.minAdcv.set(null);
    this.minAdpv.set(null);
    this.applyNow();
  }

  private scheduleApply(): void {
    this.selected.set({});
    this.cancelPending();
    this.applyTimer = setTimeout(() => this.applyNow(), FILTER_DEBOUNCE_MS);
  }

  private applyNow(): void {
    this.selected.set({});
    this.applyTimer = undefined;
    this.applied.set({
      text: this.text().trim().toLowerCase(),
      minVol: this.minVol(),
      maxVol: this.maxVol(),
      minPrice: this.minPrice(),
      minIv: this.minIv(),
      maxIv: this.maxIv(),
      minIvIndex: this.minIvIndex(),
      maxIvIndex: this.maxIvIndex(),
      minAdcv: this.minAdcv(),
      minAdpv: this.minAdpv(),
    });
  }

  private showToast(message: string): void {
    clearTimeout(this.toastTimer);
    this.toastId++;
    this.toasts.set([{ id: this.toastId, message }]);
    this.toastTimer = setTimeout(() => this.toasts.set([]), 2000);
  }

  private cancelPending(): void {
    clearTimeout(this.applyTimer);
    this.applyTimer = undefined;
  }
}
