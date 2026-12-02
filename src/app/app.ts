import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { EMPTY, catchError, switchMap, timer } from 'rxjs';
import { ApiService, HealthState, TableUpdateLogItem } from './api.service';

type ApiStatus = 'checking' | HealthState;

const POLL_MS = 60_000;
const SEPARATOR = '  ###  ';

interface Pass {
  id: number;
  text: string;
}

// Keeps a table's failure only when its latest log row for the day is a failure.
export function failureLines(items: TableUpdateLogItem[]): string {
  const latest = new Map<string, TableUpdateLogItem>();
  for (const item of items) latest.set(item.table_name, item);
  return [...latest.values()]
    .filter((item) => !item.success)
    .map((item) => `FAILURE - Update: ${item.table_name} | Message: ${item.message ?? ''}`)
    .join(SEPARATOR);
}

function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly title = signal('Sigmeda');
  protected readonly apiStatus = signal<ApiStatus>('checking');
  protected readonly passes = signal<Pass[]>([]);
  private latest = '';
  private nextId = 0;

  constructor() {
    const api = inject(ApiService);
    api
      .healthStream()
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.apiStatus.set(state));

    const date = localDate(new Date());
    timer(0, POLL_MS)
      .pipe(
        switchMap(() => api.getTableUpdateLog(date).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(),
      )
      .subscribe((items) => this.onLog(failureLines(items)));
  }

  protected onPassEnd(): void {
    this.startPass();
  }

  private onLog(text: string): void {
    this.latest = text;
    if (text && this.passes().length === 0) this.startPass();
  }

  // A new id creates a fresh element, which restarts the CSS animation.
  private startPass(): void {
    this.passes.set(this.latest ? [{ id: ++this.nextId, text: this.latest }] : []);
  }
}
