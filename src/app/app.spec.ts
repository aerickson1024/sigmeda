import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { App } from './app';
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
          useValue: { healthStream: () => health.asObservable(), getStocks: () => of([]) },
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

  it('should link to the Stocks page in the nav', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const link = (fixture.nativeElement as HTMLElement).querySelector('header nav a');
    expect(link?.textContent).toContain('Stocks');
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
