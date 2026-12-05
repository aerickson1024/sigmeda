import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Stocks } from './stocks';

const items = [
  { description: 'Beta Corp', symbol: 'BBB', price: 20, open: 25, volume: 200, iv_rank: 0.2, liquidity_rank: 2 },
  { description: null, symbol: 'AAA', price: null, open: 5, volume: 100, iv_rank: 0.5, liquidity_rank: null },
  { description: 'Alpha Inc', symbol: 'CCC', price: 10, open: 10, volume: 300, iv_rank: 0.1, liquidity_rank: 10 },
];

function selectBoxes(fixture: ComponentFixture<Stocks>): HTMLInputElement[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('tbody input.select-row'));
}

function checkedStates(fixture: ComponentFixture<Stocks>): boolean[] {
  return selectBoxes(fixture).map((box) => box.checked);
}

function setBox(box: HTMLInputElement, checked: boolean): void {
  box.checked = checked;
  box.dispatchEvent(new Event('change'));
}

function selectRow(fixture: ComponentFixture<Stocks>, index: number, checked: boolean): void {
  setBox(selectBoxes(fixture)[index], checked);
  fixture.detectChanges();
}

function selectAllBox(fixture: ComponentFixture<Stocks>): HTMLInputElement {
  return (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('thead input.select-all')!;
}

function evaluateButton(fixture: ComponentFixture<Stocks>): HTMLButtonElement | null {
  return (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.evaluate-button');
}

function clickHeader(fixture: ComponentFixture<Stocks>, index: number): void {
  (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('thead button')[index].click();
  fixture.detectChanges();
}

function symbolOrder(fixture: ComponentFixture<Stocks>): string[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map(
    (tr) => tr.querySelector('td:nth-child(2)')?.textContent?.trim() ?? '',
  );
}

interface StockPayload {
  items: {
    symbol: string;
    description?: string | null;
    price?: number | null;
    open?: number | null;
    volume?: number | null;
    iv_rank?: number | null;
    implied_volatility_index?: number | null;
    liquidity_rank?: number | null;
    streamer_symbol?: string | null;
    average_call_volume?: number | null;
    average_put_volume?: number | null;
  }[];
}

function flushStocks(payload: StockPayload): void {
  const ctrl = TestBed.inject(HttpTestingController);
  ctrl.expectOne('/api/symbols').flush({
    items: payload.items.map(({ symbol, description, streamer_symbol }) => ({
      symbol,
      short_description: description ?? null,
      streamer_symbol: streamer_symbol ?? null,
    })),
  });
  ctrl.expectOne('/api/option-volume').flush(
    payload.items.map(({ symbol, average_call_volume, average_put_volume }) => ({
      symbol,
      average_call_volume: average_call_volume ?? null,
      average_put_volume: average_put_volume ?? null,
    })),
  );
  if (payload.items.length === 0) return;
  ctrl.expectOne('/api/market-data').flush({
    items: payload.items.map(({ symbol, volume, iv_rank, implied_volatility_index, liquidity_rank, price, open }) => ({
      symbol,
      price: price ?? null,
      open: open ?? null,
      volume: volume ?? null,
      iv_rank: iv_rank ?? null,
      implied_volatility_index: implied_volatility_index ?? null,
      liquidity_rank: liquidity_rank ?? null,
    })),
  });
}

async function loadWithDefaults(payload: StockPayload): Promise<ComponentFixture<Stocks>> {
  const fixture = TestBed.createComponent(Stocks);
  flushStocks(payload);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

// Clears the price minimum and sets both IV ranges to the full 0-100 scale so tests that are not about them see every row.
function widenIvFilters(fixture: ComponentFixture<Stocks>): void {
  const el = fixture.nativeElement as HTMLElement;
  const fields: [string, string][] = [
    ['.filter-min-price', ''],
    ['.filter-iv-min', '0'],
    ['.filter-iv-max', '100'],
    ['.filter-iv-index-min', '0'],
    ['.filter-iv-index-max', '100'],
  ];
  for (const [selector, value] of fields) {
    const input = el.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  fixture.detectChanges();
  vi.advanceTimersByTime(500);
  fixture.detectChanges();
}

// Clears the ADCV and ADPV minimums so tests that are not about them see every row.
function widenAdvFilters(fixture: ComponentFixture<Stocks>): void {
  const el = fixture.nativeElement as HTMLElement;
  for (const selector of ['.filter-min-adcv', '.filter-min-adpv']) {
    el.querySelector<HTMLSelectElement>(selector)!.value = '';
    el.querySelector(selector)!.dispatchEvent(new Event('change'));
  }
  fixture.detectChanges();
  vi.advanceTimersByTime(500);
  fixture.detectChanges();
}

async function loadStocks(payload: StockPayload): Promise<ComponentFixture<Stocks>> {
  const fixture = await loadWithDefaults(payload);
  widenIvFilters(fixture);
  widenAdvFilters(fixture);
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
    flushStocks({
      items: [
        {
          description: 'Test Co',
          symbol: 'SPY',
          price: 512.5,
          open: 500,
          volume: 1234567,
          iv_rank: 0.4567,
          implied_volatility_index: 0.3333,
          liquidity_rank: 12.3456,
          average_call_volume: 12345.67,
          average_put_volume: 9876.54,
        },
      ],
    });
    fixture.detectChanges();
    await fixture.whenStable();
    widenIvFilters(fixture);
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['', 'SPY', 'Test Co', '$512.50', '1,234,567', '45.7%', '33.3%', '12,346', '9,877']);
  });

  it('should show a dash for missing values', async () => {
    const fixture = await loadStocks({ items: [{ symbol: 'XYZ', description: '' }] });
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['', 'XYZ', '-', '-', '-', '-', '-', '-', '-']);
  });

  it('should show an error message when the request fails', async () => {
    const fixture = TestBed.createComponent(Stocks);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/symbols')
      .flush(null, { status: 502, statusText: 'Bad Gateway' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Could not load stocks.');
  });

  it('should request market data for the loaded symbols', () => {
    TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({
      items: [
        { symbol: 'SPY', short_description: null },
        { symbol: 'QQQ', short_description: null },
      ],
    });
    const req = ctrl.expectOne('/api/market-data');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ symbols: ['SPY', 'QQQ'] });
    req.flush({ items: [] });
  });

  it('should keep the table loading until market data returns', async () => {
    const fixture = TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({ items: [{ symbol: 'SPY', short_description: 'Test Co' }] });
    fixture.detectChanges();
    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Loading...');
    expect(text).not.toContain('SPY');
    ctrl
      .expectOne('/api/market-data')
      .flush({ items: [{ symbol: 'SPY', price: 10, open: 9, volume: 100, iv_rank: 0.5, implied_volatility_index: 0.25, liquidity_rank: 4 }] });
    ctrl.expectOne('/api/option-volume').flush([]);
    fixture.detectChanges();
    await fixture.whenStable();
    widenIvFilters(fixture);
    widenAdvFilters(fixture);
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['', 'SPY', 'Test Co', '$10.00', '100', '50.0%', '25.0%', '-', '-']);
  });

  it('should show an error message when market data fails', async () => {
    const fixture = TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({ items: [{ symbol: 'SPY', short_description: null }] });
    ctrl.expectOne('/api/market-data').flush(null, { status: 502, statusText: 'Bad Gateway' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Could not load stocks.');
  });

  it('should skip market data when there are no symbols', async () => {
    const fixture = TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({ items: [] });
    ctrl.expectNone('/api/market-data');
    ctrl.expectOne('/api/option-volume').flush([]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No matching stocks.');
  });

  it('should request option volume alongside symbols', () => {
    TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols');
    ctrl.expectOne('/api/option-volume');
  });

  it('should match option volume by symbol and show a dash when missing', async () => {
    const fixture = TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({
      items: [
        { symbol: 'SPY', short_description: null },
        { symbol: 'QQQ', short_description: null },
      ],
    });
    ctrl.expectOne('/api/market-data').flush({ items: [] });
    ctrl
      .expectOne('/api/option-volume')
      .flush([{ symbol: 'SPY', average_call_volume: 12345.67, average_put_volume: 9876.54 }]);
    fixture.detectChanges();
    await fixture.whenStable();
    widenIvFilters(fixture);
    widenAdvFilters(fixture);
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td'))
        .slice(-2)
        .map((td) => td.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['12,346', '9,877'],
      ['-', '-'],
    ]);
  });

  it('should right align ADCV and ADPV cells', async () => {
    const fixture = await loadStocks({ items: [{ symbol: 'AAA', average_call_volume: 1, average_put_volume: 2 }] });
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('tbody tr td:nth-child(n+8)'),
    );
    expect(cells).toHaveLength(2);
    cells.forEach((cell) => expect(cell.classList).toContain('num'));
  });

  it('should sort by ADCV with missing values last', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', average_call_volume: 100 },
        { symbol: 'NONE', average_call_volume: null },
        { symbol: 'HIGH', average_call_volume: 500 },
      ],
    });
    clickHeader(fixture, 6);
    expect(symbolOrder(fixture)).toEqual(['HIGH', 'LOW', 'NONE']);
    clickHeader(fixture, 6);
    expect(symbolOrder(fixture)).toEqual(['LOW', 'HIGH', 'NONE']);
  });

  it('should show an error and log it when option volume fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(Stocks);
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/symbols').flush({ items: [{ symbol: 'SPY', short_description: null }] });
    ctrl.expectOne('/api/market-data').flush({ items: [] });
    ctrl.expectOne('/api/option-volume').flush(null, { status: 502, statusText: 'Bad Gateway' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Could not load stocks.');
    expect(logError).toHaveBeenCalled();
    logError.mockRestore();
  });

  it('should sort descending, then ascending, then restore API order', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 3);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
    clickHeader(fixture, 3);
    expect(symbolOrder(fixture)).toEqual(['AAA', 'BBB', 'CCC']);
    clickHeader(fixture, 3);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should sort text columns alphabetically', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 1);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC', 'AAA']);
    clickHeader(fixture, 1);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should keep missing values last in both directions', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 1);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC', 'AAA']);
    clickHeader(fixture, 1);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should start a newly clicked column at descending', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 1);
    clickHeader(fixture, 1);
    clickHeader(fixture, 3);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should set aria-sort on the active column', async () => {
    const fixture = await loadStocks({ items });
    const volumeHeader = (fixture.nativeElement as HTMLElement).querySelectorAll('thead th')[4];
    expect(volumeHeader.getAttribute('aria-sort')).toBe('none');
    clickHeader(fixture, 3);
    expect(volumeHeader.getAttribute('aria-sort')).toBe('descending');
    clickHeader(fixture, 3);
    expect(volumeHeader.getAttribute('aria-sort')).toBe('ascending');
  });

  it('should sort by IV index with missing values last', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', implied_volatility_index: 0.1 },
        { symbol: 'NONE', implied_volatility_index: null },
        { symbol: 'HIGH', implied_volatility_index: 0.4 },
      ],
    });
    clickHeader(fixture, 5);
    expect(symbolOrder(fixture)).toEqual(['HIGH', 'LOW', 'NONE']);
    clickHeader(fixture, 5);
    expect(symbolOrder(fixture)).toEqual(['LOW', 'HIGH', 'NONE']);
  });

  it('should sort by price with missing values last', async () => {
    const fixture = await loadStocks({ items });
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC', 'AAA']);
    clickHeader(fixture, 2);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
  });

  it('should color only the price number by its move from open', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'UP', price: 11, open: 10 },
        { symbol: 'DOWN', price: 9, open: 10 },
        { symbol: 'FLAT', price: 10, open: 10 },
        { symbol: 'NONE', price: 10, open: null },
      ],
    });
    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('tbody tr td:nth-child(4)'),
    );
    expect(cells.map((td) => td.querySelector('span:last-child')?.className)).toEqual(['up', 'down', '', '']);
    expect(cells[0].querySelector('span')?.className).toBe('');
    expect(cells[0].textContent).toBe('$11.00');
  });

  it('should hide rows priced below the minimum and rows without a price', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '15', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB']);
  });

  it('should keep rows priced exactly at the minimum', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '10', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC']);
  });

  it('should apply the minimum price after the debounce', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    typeField(fixture, '.filter-min-price', '15', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB']);
  });

  it('should show all rows again when the minimum price is cleared', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '15', 'input');
    setField(fixture, '.filter-min-price', '', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should step the minimum price with the arrow buttons and not go below zero', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLInputElement>('.filter-min-price')!;
    setField(fixture, '.filter-min-price', '', 'input');
    root.querySelector<HTMLButtonElement>('.min-price-up')?.click();
    root.querySelector<HTMLButtonElement>('.min-price-up')?.click();
    fixture.detectChanges();
    expect(input.value).toBe('2.00');
    for (let i = 0; i < 3; i++) root.querySelector<HTMLButtonElement>('.min-price-down')?.click();
    fixture.detectChanges();
    expect(input.value).toBe('0.00');
  });

  it('should display the minimum price with two decimals once the input loses focus', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-min-price')!;
    const shown: string[] = [];
    for (const typed of ['1.12', '21.1', '32']) {
      setField(fixture, '.filter-min-price', typed, 'input');
      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      shown.push(input.value);
    }
    expect(shown).toEqual(['1.12', '21.10', '32.00']);
  });

  it('should reset the minimum price when the filter window closes', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '15', 'input');
    toggleFilters(fixture);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should show the Evaluate Options button only once a row is checked', async () => {
    const fixture = await loadStocks({ items });
    expect(evaluateButton(fixture)).toBeNull();
    selectRow(fixture, 0, true);
    expect(evaluateButton(fixture)?.textContent?.trim()).toBe('Evaluate Options');
  });

  it('should select every visible row from the header checkbox and clear them when unchecked', async () => {
    const fixture = await loadStocks({ items });
    setBox(selectAllBox(fixture), true);
    fixture.detectChanges();
    expect(checkedStates(fixture)).toEqual([true, true, true]);
    setBox(selectAllBox(fixture), false);
    fixture.detectChanges();
    expect(checkedStates(fixture)).toEqual([false, false, false]);
    expect(evaluateButton(fixture)).toBeNull();
  });

  it('should clear every checkbox when a filter changes', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    selectRow(fixture, 0, true);
    setField(fixture, '.filter-text', 'corp', 'input');
    expect(checkedStates(fixture)).not.toContain(true);
    expect(evaluateButton(fixture)).toBeNull();
  });

  it('should clear a checkbox ticked during the debounce window once the filter applies', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    typeField(fixture, '.filter-min-price', '15', 'input');
    selectRow(fixture, 0, true);
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
    expect(checkedStates(fixture)).toEqual([false]);
  });

  it('should keep checkboxes attached to their rows when sorting', async () => {
    const fixture = await loadStocks({ items });
    selectRow(fixture, 0, true);
    clickHeader(fixture, 0);
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
    expect(checkedStates(fixture)).toEqual([false, true, false]);
  });

  it('should publish only the visible selected rows to the Evaluate page', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '15', 'input');
    setBox(selectAllBox(fixture), true);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    evaluateButton(fixture)!.click();
    expect(navigate).toHaveBeenCalledWith(['/evaluate'], { state: { selected: { BBB: expect.objectContaining({ symbol: 'BBB' }) } } });
    expect(Object.keys(navigate.mock.calls[0][1]!.state!['selected'] as object)).toEqual(['BBB']);
  });

  it('should show the filters by default and toggle them with the icon', async () => {
    const fixture = await loadStocks({ items });
    expect(filtersPanel(fixture).classList.contains('closed')).toBe(false);
    toggleFilters(fixture);
    expect(filtersPanel(fixture).classList.contains('closed')).toBe(true);
    toggleFilters(fixture);
    expect(filtersPanel(fixture).classList.contains('closed')).toBe(false);
  });

  it('should clear only the text filter on ctrl+click', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-text', 'corp', 'input');
    setField(fixture, '.filter-min-price', '15', 'input');
    ctrlClickField(fixture, '.filter-text');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-text')!.value).toBe('');
    expect(symbolOrder(fixture)).toEqual(['BBB']);
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-min-price')!.value).toBe('15');
  });

  it('should clear the minimum price on ctrl+click', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-min-price', '15', 'input');
    ctrlClickField(fixture, '.filter-min-price');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-min-price')!.value).toBe('');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should reset the minimum volume to its default on ctrl+click', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', volume: 100000, iv_rank: 0.1 },
        { symbol: 'HIGH', volume: 2500000, iv_rank: 0.1 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-min-volume', '500000', 'change');
    expect(symbolOrder(fixture)).toEqual(['HIGH']);
    ctrlClickField(fixture, '.filter-min-volume');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('.filter-min-volume')!.value).toBe('');
    expect(symbolOrder(fixture)).toEqual(['LOW', 'HIGH']);
  });

  it('should reset the IV rank bounds to 0-100 on ctrl+click', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '20', 'input');
    setField(fixture, '.filter-iv-max', '30', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB']);
    ctrlClickField(fixture, '.iv');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector<HTMLInputElement>('.filter-iv-min')!.value).toBe('0');
    expect(root.querySelector<HTMLInputElement>('.filter-iv-max')!.value).toBe('100');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should not clear a filter on a plain click', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-text', 'corp', 'input');
    ctrlClickField(fixture, '.filter-text', false);
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-text')!.value).toBe('corp');
    expect(symbolOrder(fixture)).toEqual(['BBB']);
  });

  function ctrlClickField(fixture: ComponentFixture<Stocks>, selector: string, ctrlKey = true): void {
    const el = (fixture.nativeElement as HTMLElement).querySelector(selector)!;
    el.dispatchEvent(new MouseEvent('mousedown', { ctrlKey, bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
  }

  function openFilters(fixture: ComponentFixture<Stocks>): void {
    if (filtersPanel(fixture).classList.contains('closed')) toggleFilters(fixture);
  }

  function toggleFilters(fixture: ComponentFixture<Stocks>): void {
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.filter-toggle')?.click();
    fixture.detectChanges();
  }

  function filtersPanel(fixture: ComponentFixture<Stocks>): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#stock-filters')!;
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
        { description: 'Low', symbol: 'LOW', volume: 100000, iv_rank: 0.1 },
        { description: 'Mid A', symbol: 'MIDA', volume: 500000, iv_rank: 0.1 },
        { description: 'Mid B', symbol: 'MIDB', volume: 1000000, iv_rank: 0.1 },
        { description: 'High', symbol: 'HIGH', volume: 2500000, iv_rank: 0.1 },
        { description: 'Missing', symbol: 'NONE', volume: null, iv_rank: 0.1 },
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

  it('should show only IV rank at or above the lower bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '20', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA']);
  });

  it('should show only IV rank at or below the upper bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-max', '30', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC']);
  });

  it('should keep IV rank inclusive between both bounds', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '10', 'input');
    setField(fixture, '.filter-iv-max', '20', 'input');
    expect(symbolOrder(fixture)).toEqual(['BBB', 'CCC']);
  });

  it('should hide rows without IV rank when either bound is moved', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'NONE', iv_rank: null },
        { symbol: 'HAS', iv_rank: 0.3 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-iv-max', '90', 'input');
    expect(symbolOrder(fixture)).toEqual(['HAS']);
  });

  it('should keep the lower bound one point below the upper bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '100', 'input');
    const lower = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-iv-min')!;
    expect(lower.value).toBe('99');
  });

  it('should keep the upper bound one point above the lower bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '50', 'input');
    setField(fixture, '.filter-iv-max', '10', 'input');
    const upper = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-iv-max')!;
    expect(upper.value).toBe('51');
  });

  it('should reset the IV rank bounds when the filter window closes', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-min', '10', 'input');
    setField(fixture, '.filter-iv-max', '20', 'input');
    toggleFilters(fixture);
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    const upper = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-iv-max')!;
    expect(upper.value).toBe('100');
  });

  it('should show only IV index at or above the lower bound', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', implied_volatility_index: 0.1 },
        { symbol: 'NONE', implied_volatility_index: null },
        { symbol: 'HIGH', implied_volatility_index: 0.4 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-iv-index-min', '20', 'input');
    expect(symbolOrder(fixture)).toEqual(['HIGH']);
  });

  it('should show only IV index at or below the upper bound', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', implied_volatility_index: 0.1 },
        { symbol: 'NONE', implied_volatility_index: null },
        { symbol: 'HIGH', implied_volatility_index: 0.4 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-iv-index-max', '30', 'input');
    expect(symbolOrder(fixture)).toEqual(['LOW']);
  });

  it('should keep IV index inclusive between both bounds', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', implied_volatility_index: 0.1 },
        { symbol: 'NONE', implied_volatility_index: null },
        { symbol: 'HIGH', implied_volatility_index: 0.4 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-iv-index-min', '10', 'input');
    setField(fixture, '.filter-iv-index-max', '40', 'input');
    expect(symbolOrder(fixture)).toEqual(['LOW', 'HIGH']);
  });

  it('should keep the IV index lower bound one point below the upper bound', async () => {
    const fixture = await loadStocks({ items });
    openFilters(fixture);
    setField(fixture, '.filter-iv-index-min', '100', 'input');
    const lower = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-iv-index-min')!;
    expect(lower.value).toBe('99');
  });

  it('should reset the IV index bounds when the filter window closes', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', implied_volatility_index: 0.1 },
        { symbol: 'NONE', implied_volatility_index: null },
        { symbol: 'HIGH', implied_volatility_index: 0.4 },
      ],
    });
    openFilters(fixture);
    setField(fixture, '.filter-iv-index-min', '10', 'input');
    setField(fixture, '.filter-iv-index-max', '20', 'input');
    toggleFilters(fixture);
    expect(symbolOrder(fixture)).toEqual(['LOW', 'NONE', 'HIGH']);
    const upper = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-iv-index-max')!;
    expect(upper.value).toBe('100');
  });

  it('should count visible rows and clear filters when the panel closes', async () => {
    const fixture = await loadStocks({ items });
    expect(filterCount(fixture)).toContain('3 results');
    openFilters(fixture);
    setField(fixture, '.filter-text', 'alpha', 'input');
    expect(filterCount(fixture)).toContain('1 results');
    toggleFilters(fixture);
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
    toggleFilters(fixture);
    expect(filterCount(fixture)).toContain('3 results');
    vi.advanceTimersByTime(500);
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should apply the default IV rank 30-70 and IV index 30-70 ranges on load', async () => {
    const fixture = await loadWithDefaults({
      items: [
        { symbol: 'LOW', price: 100, iv_rank: 0.2, implied_volatility_index: 0.2, average_call_volume: 5000, average_put_volume: 5000 },
        { symbol: 'IN', price: 100, iv_rank: 0.6, implied_volatility_index: 0.45, average_call_volume: 5000, average_put_volume: 5000 },
        { symbol: 'HIGH', price: 100, iv_rank: 0.9, implied_volatility_index: 0.8, average_call_volume: 5000, average_put_volume: 5000 },
      ],
    });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLInputElement>('.filter-iv-min')!.value).toBe('30');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-max')!.value).toBe('70');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-index-min')!.value).toBe('30');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-index-max')!.value).toBe('70');
    expect(symbolOrder(fixture)).toEqual(['IN']);
  });

  it('should default the minimum price to 50 on load', async () => {
    const fixture = await loadWithDefaults({
      items: [
        { symbol: 'LOW', price: 49.99, iv_rank: 0.5, implied_volatility_index: 0.5, average_call_volume: 5000, average_put_volume: 5000 },
        { symbol: 'HIGH', price: 50.01, iv_rank: 0.5, implied_volatility_index: 0.5, average_call_volume: 5000, average_put_volume: 5000 },
      ],
    });
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.filter-min-price')!.value).toBe('50.00');
    expect(symbolOrder(fixture)).toEqual(['HIGH']);
  });

  it('should restore the default ranges when the filter panel reopens', async () => {
    const fixture = await loadStocks({ items });
    toggleFilters(fixture);
    toggleFilters(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLInputElement>('.filter-iv-min')!.value).toBe('30');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-max')!.value).toBe('70');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-index-min')!.value).toBe('30');
    expect(el.querySelector<HTMLInputElement>('.filter-iv-index-max')!.value).toBe('70');
  });

  it('should show all rows when the filter panel closes after loading with defaults', async () => {
    const fixture = await loadWithDefaults({
      items: [
        { symbol: 'LOW', price: 100, iv_rank: 0.2, implied_volatility_index: 0.2, average_call_volume: 5000, average_put_volume: 5000 },
        { symbol: 'IN', price: 100, iv_rank: 0.6, implied_volatility_index: 0.45, average_call_volume: 5000, average_put_volume: 5000 },
        { symbol: 'HIGH', price: 100, iv_rank: 0.9, implied_volatility_index: 0.8, average_call_volume: 5000, average_put_volume: 5000 },
      ],
    });
    expect(symbolOrder(fixture)).toEqual(['IN']);
    toggleFilters(fixture);
    expect(symbolOrder(fixture)).toEqual(['LOW', 'IN', 'HIGH']);
  });

  it('should default ADCV and ADPV to greater than 1000 on load', async () => {
    const fixture = await loadWithDefaults({
      items: [
        { symbol: 'LOW', price: 100, iv_rank: 0.6, implied_volatility_index: 0.45, average_call_volume: 1000, average_put_volume: 5000 },
        { symbol: 'HIGH', price: 100, iv_rank: 0.6, implied_volatility_index: 0.45, average_call_volume: 1001, average_put_volume: 5000 },
      ],
    });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLSelectElement>('.filter-min-adcv')!.value).toBe('1000');
    expect(el.querySelector<HTMLSelectElement>('.filter-min-adpv')!.value).toBe('1000');
    expect(symbolOrder(fixture)).toEqual(['HIGH']);
  });

  it('should list ADCV and ADPV options as greater-than thresholds', async () => {
    const fixture = await loadStocks({ items });
    const labels = (selector: string) =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(`${selector} option`)).map((o) =>
        o.textContent?.trim(),
      );
    expect(labels('.filter-min-adcv')).toEqual(['ADCV', '>10', '>100', '>1000', '>10000']);
    expect(labels('.filter-min-adpv')).toEqual(['ADPV', '>10', '>100', '>1000', '>10000']);
  });

  it('should show ADCV only when strictly above the minimum and hide missing values', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'EQ', average_call_volume: 1000 },
        { symbol: 'NONE', average_call_volume: null },
        { symbol: 'OVER', average_call_volume: 1001 },
      ],
    });
    setField(fixture, '.filter-min-adcv', '1000', 'change');
    expect(symbolOrder(fixture)).toEqual(['OVER']);
  });

  it('should combine ADCV and ADPV minimums', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'CALL', average_call_volume: 5000, average_put_volume: 500 },
        { symbol: 'PUT', average_call_volume: 500, average_put_volume: 5000 },
        { symbol: 'BOTH', average_call_volume: 5000, average_put_volume: 5000 },
      ],
    });
    setField(fixture, '.filter-min-adcv', '1000', 'change');
    setField(fixture, '.filter-min-adpv', '1000', 'change');
    expect(symbolOrder(fixture)).toEqual(['BOTH']);
  });

  it('should clear the ADCV minimum on ctrl+click', async () => {
    const fixture = await loadStocks({
      items: [
        { symbol: 'LOW', average_call_volume: 500 },
        { symbol: 'HIGH', average_call_volume: 5000 },
      ],
    });
    setField(fixture, '.filter-min-adcv', '1000', 'change');
    expect(symbolOrder(fixture)).toEqual(['HIGH']);
    ctrlClickField(fixture, '.filter-min-adcv');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('.filter-min-adcv')!.value).toBe('');
    expect(symbolOrder(fixture)).toEqual(['LOW', 'HIGH']);
  });

  it('should reset ADCV and ADPV to greater than 1000 when the filter panel reopens', async () => {
    const fixture = await loadStocks({ items });
    setField(fixture, '.filter-min-adcv', '10', 'change');
    toggleFilters(fixture);
    toggleFilters(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLSelectElement>('.filter-min-adcv')!.value).toBe('1000');
    expect(el.querySelector<HTMLSelectElement>('.filter-min-adpv')!.value).toBe('1000');
  });
});
