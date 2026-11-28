import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Stocks } from './stocks';

const items = [
  { description: 'Beta Corp', symbol: 'BBB', last: 20, volume: 200, iv_rank: 0.2 },
  { description: null, symbol: 'AAA', last: null, volume: 100, iv_rank: 0.5 },
  { description: 'Alpha Inc', symbol: 'CCC', last: 10, volume: 300, iv_rank: 0.1 },
];

function clickHeader(fixture: ComponentFixture<Stocks>, index: number): void {
  (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('thead button')[index].click();
  fixture.detectChanges();
}

function symbolOrder(fixture: ComponentFixture<Stocks>): string[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map(
    (tr) => tr.querySelector('td:nth-child(2)')?.textContent?.trim() ?? '',
  );
}

async function loadStocks(payload: { items: unknown[] }): Promise<ComponentFixture<Stocks>> {
  const fixture = TestBed.createComponent(Stocks);
  TestBed.inject(HttpTestingController).expectOne('/api/stocks').flush(payload);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

describe('Stocks', () => {
  beforeEach(() => vi.useFakeTimers());

  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Stocks],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('should render a formatted row per stock', async () => {
    const fixture = TestBed.createComponent(Stocks);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/stocks')
      .flush({
        items: [
          { description: 'Test Co', symbol: 'SPY', last: 512.345, volume: 1234567, iv_rank: 0.4567 },
        ],
      });
    fixture.detectChanges();
    await fixture.whenStable();
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['Test Co', 'SPY', '1,234,567', '45.7%']);
  });

  it('should show a dash for missing values', async () => {
    const fixture = await loadStocks({ items: [{ symbol: 'XYZ', description: '' }] });
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['-', 'XYZ', '-', '-']);
  });

  it('should show an error message when the request fails', async () => {
    const fixture = TestBed.createComponent(Stocks);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/stocks')
      .flush(null, { status: 502, statusText: 'Bad Gateway' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Could not load stocks.');
  });

  it('should sort descending, then ascending, then restore API order', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['AAA', 'BBB', 'CCC']);
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should sort text columns alphabetically', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 0);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC', 'AAA']);
    clickHeader(fixture, 0);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should keep missing values last in both directions', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 0);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC', 'AAA']);
    clickHeader(fixture, 0);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should start a newly clicked column at descending', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 0);
    clickHeader(fixture, 0);
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should set aria-sort on the active column', async () => {
    const fixture = await loadStocks({ items });
    const volumeHeader = (fixture.nativeElement as HTMLElement).querySelectorAll('thead th')[2];
    expect(volumeHeader.getAttribute('aria-sort')).toBe('none');
    clickHeader(fixture, 2);
    expect(volumeHeader.getAttribute('aria-sort')).toBe('descending');
    clickHeader(fixture, 2);
    expect(volumeHeader.getAttribute('aria-sort')).toBe('ascending');
  });

  function openFilters(fixture: ComponentFixture<Stocks>): void {
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.filter-toggle')?.click();
    fixture.detectChanges();
  }

  function typeField(fixture: ComponentFixture<Stocks>, selector: string, value: string, eventName: string): void {
    const el = (fixture.nativeElement as HTMLElement).querySelector(selector) as HTMLInputElement | HTMLSelectElement;
    el.value = value;
    el.dispatchEvent(new Event(eventName));
    fixture.detectChanges();
  }

  function setField(fixture: ComponentFixture<Stocks>, selector: string, value: string, eventName: string): void {
    typeField(fixture, selector, value, eventName);
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
  }

  function filterCount(fixture: ComponentFixture<Stocks>): string {
    return (fixture.nativeElement as HTMLElement).querySelector('.count')?.textContent?.trim() ?? '';
  }

  it('should filter by description or symbol text', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-text', 'corp', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB']);
    setField(fixture, '.filter-text', 'aaa', 'input');
    expect(symbolOrder(fixture)).toEqual(['AAA']);
  });

  it('should apply inclusive volume bounds and hide missing volume', async () => {
    const fixture = await loadStocks({
      items: [
        { description: 'Low', symbol: 'LOW', last: 1, volume: 100000, iv_rank: 0.1 },
        { description: 'Mid A', symbol: 'MIDA', last: 1, volume: 500000, iv_rank: 0.1 },
        { description: 'Mid B', symbol: 'MIDB', last: 1, volume: 1000000, iv_rank: 0.1 },
        { description: 'High', symbol: 'HIGH', last: 1, volume: 2500000, iv_rank: 0.1 },
        { description: 'Missing', symbol: 'NONE', last: 1, volume: null, iv_rank: 0.1 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-min-volume', '500000', 'change');
    setField(fixture, '.filter-max-volume', '1000000', 'change');
    expect(symbolOrder(fixture)).toEqual(['MIDA', 'MIDB']);
    setField(fixture, '.filter-max-volume', '', 'change');
    expect(symbolOrder(fixture)).toEqual(['MIDA', 'MIDB', 'HIGH']);
    setField(fixture, '.filter-min-volume', '', 'change');
    setField(fixture, '.filter-max-volume', '500000', 'change');
    expect(symbolOrder(fixture)).toEqual(['LOW', 'MIDA']);
  });

  it('should keep the lower volume bound below the upper bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-max-volume', '2500000', 'change');
    const minOptions = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLOptionElement>('.filter-min-volume option'),
    );
    expect(minOptions.map((o) => o.disabled)).toEqual([false, false, false, false, true, true, true]);
  });

  it('should show only IV rank at or above the filter', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-range', '20', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA']);
  });

  it('should count visible rows and clear filters when the panel closes', async () => {
    const fixture = await loadStocks({ items });
    expect(filterCount(fixture)).toContain('3 results');
    openFilters(fixture);
    setField(fixture, '.filter-text', 'alpha', 'input');
    expect(filterCount(fixture)).toContain('1 results');
    openFilters(fixture);
    expect(filterCount(fixture)).toContain('3 results');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-text')?.value).toBe('');
  });

  it('should apply a filter only after 500ms', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    typeField(fixture, '.filter-text', 'corp', 'input');
    vi.advanceTimersByTime(499);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB']);
  });

  it('should apply only the last value of rapid changes', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    typeField(fixture, '.filter-text', 'a', 'input');
    vi.advanceTimersByTime(100);
    typeField(fixture, '.filter-text', 'alpha', 'input');
    vi.advanceTimersByTime(499);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['CCC']);
  });

  it('should drop pending filters immediately when the panel closes', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    typeField(fixture, '.filter-text', 'corp', 'input');
    openFilters(fixture);
    expect(filterCount(fixture)).toContain('3 results');
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });
});
