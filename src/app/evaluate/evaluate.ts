import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SelectedStocks } from '../stocks/stocks';

@Component({
  selector: 'app-evaluate',
  templateUrl: './evaluate.html',
  styleUrl: './evaluate.css',
})
export class Evaluate {
  // Navigation state is gone after a reload, so history.state is the fallback.
  protected readonly selected: SelectedStocks =
    inject(Router).getCurrentNavigation()?.extras.state?.['selected'] ?? history.state?.selected ?? {};
  protected readonly rows = Object.values(this.selected);

  protected readonly sortState = signal<{ key: 'description' | 'symbol'; dir: 'desc' | 'asc' } | null>(null);
  protected readonly sortedRows = computed(() => {
    const state = this.sortState();
    if (!state) return this.rows;
    const sign = state.dir === 'asc' ? 1 : -1;
    return [...this.rows].sort((a, b) => {
      const av = a[state.key];
      const bv = b[state.key];
      if (av == null || bv == null) return (av == null ? 1 : 0) - (bv == null ? 1 : 0);
      return sign * av.localeCompare(bv);
    });
  });

  protected readonly toasts = signal<{ id: number; message: string }[]>([]);
  private toastId = 0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.toastTimer));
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

  protected sortBy(key: 'description' | 'symbol'): void {
    this.sortState.update((current) => {
      if (current?.key !== key) return { key, dir: 'desc' };
      return current.dir === 'desc' ? { key, dir: 'asc' } : null;
    });
  }

  protected ariaSort(key: 'description' | 'symbol'): 'ascending' | 'descending' | 'none' {
    const state = this.sortState();
    if (state?.key !== key) return 'none';
    return state.dir === 'asc' ? 'ascending' : 'descending';
  }

  protected arrow(key: 'description' | 'symbol'): string {
    const sort = this.ariaSort(key);
    if (sort === 'descending') return '\u25BC';
    if (sort === 'ascending') return '\u25B2';
    return '';
  }
}
