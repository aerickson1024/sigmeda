import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { App, failureLines } from './app';
import { ApiService, HealthState } from './api.service';
import { routes } from './app.routes';

describe('App', () => {
  let health: Subject<HealthState>;

  beforeEach(async () => {
    health = new Subject<HealthState>();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        {
          provide: ApiService,
          useValue: { healthStream: () => health.asObservable(), getStocks: () => of([]), getTableUpdateLog: () => of([]) },
        },
      ],
    }).compileComponents();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('header h1')?.textContent).toContain('Sigmeda');
    expect(compiled.querySelector('header .tagline')?.textContent).toBe('Measure the probability. Rehearse the trade.');
  });

  it('should link to the Stocks and Evaluate pages in the nav', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('header nav a'));
    expect(links.map((a) => a.textContent?.trim())).toEqual(['Stocks', 'Evaluate']);
  });

  it('should navigate to the Evaluate page and mark its nav link active', async () => {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/evaluate');
    fixture.detectChanges();
    await fixture.whenStable();
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('header nav a'));
    expect(links[1].classList).toContain('active');
    expect(links[0].classList).not.toContain('active');
  });

  it('should show ok when the socket reports ok', async () => {
    const fixture = TestBed.createComponent(App);
    health.next('ok');
    await fixture.whenStable();
    const status = (fixture.nativeElement as HTMLElement).querySelector('header .status');
    expect(status?.getAttribute('data-status')).toBe('ok');
  });

  it('should show warn when the socket reports a non-ok status', async () => {
    const fixture = TestBed.createComponent(App);
    health.next('warn');
    await fixture.whenStable();
    const status = (fixture.nativeElement as HTMLElement).querySelector('header .status');
    expect(status?.getAttribute('data-status')).toBe('warn');
  });

  it('should show down when the socket is down', async () => {
    const fixture = TestBed.createComponent(App);
    health.next('down');
    await fixture.whenStable();
    const status = (fixture.nativeElement as HTMLElement).querySelector('header .status');
    expect(status?.getAttribute('data-status')).toBe('down');
  });
});

describe('failureLines', () => {
  const row = (table_name: string, success: boolean, message: string | null = null) => ({
    id: 0,
    logged_at: '',
    table_name,
    success,
    message,
  });

  it('formats a single failure', () => {
    expect(failureLines([row('option_volume_daily', false, "There were multiple 502's")])).toBe(
      "FAILURE - Update: option_volume_daily | Message: There were multiple 502's",
    );
  });

  it('joins failures from different tables with the separator', () => {
    expect(failureLines([row('a', false, 'x'), row('b', false, 'y')])).toBe(
      'FAILURE - Update: a | Message: x  ###  FAILURE - Update: b | Message: y',
    );
  });

  it('hides a failure when a later row for the same table succeeded', () => {
    expect(failureLines([row('a', false, 'x'), row('a', true)])).toBe('');
  });

  it('shows nothing when every row succeeded', () => {
    expect(failureLines([row('a', true)])).toBe('');
  });
});
