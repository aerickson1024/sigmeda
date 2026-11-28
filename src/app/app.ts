import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService, HealthState } from './api.service';

type ApiStatus = 'checking' | HealthState;

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly title = signal('Tasty-lite');
  protected readonly apiStatus = signal<ApiStatus>('checking');

  constructor() {
    inject(ApiService)
      .healthStream()
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.apiStatus.set(state));
  }
}
