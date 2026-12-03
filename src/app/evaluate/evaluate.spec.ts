import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ApiService, EvaluateMessage, EvaluateParams } from '../api.service';
import { Evaluate, annualize, minViablePrice } from './evaluate';

const spread = {
  short_strike: 95,
  long_strike: 85,
  short_delta: -0.3,
  short_iv: 0.25,
  long_iv: 0.27,
  credit: 1.5,
  max_loss: 8.5,
  expected_pnl: 0.4,
  pnl_standard_error: 0.1,
  win_rate: 0.62,
  pct_closed_at_profit_target: 0.5,
  pct_closed_at_stop_loss: null,
  pct_closed_at_close_dte: 0.2,
  avg_days_held: 12.34,
};

async function setup(selected: Record<string, unknown>) {
  history.replaceState({ selected }, '');
  await TestBed.configureTestingModule({ imports: [Evaluate] }).compileComponents();
  const fixture = TestBed.createComponent(Evaluate);
  fixture.detectChanges();
  return fixture;
}

function submit(fixture: { nativeElement: HTMLElement; detectChanges(): void }): void {
  fixture.nativeElement.querySelector('form')?.dispatchEvent(new Event('submit'));
  fixture.detectChanges();
}

function fakeStream() {
  const messages = new Subject<EvaluateMessage>();
  const calls: { symbols: string[]; params: EvaluateParams }[] = [];
  const service = {
    evaluateStream: (symbols: string[], params: EvaluateParams) => {
      calls.push({ symbols, params });
      return messages;
    },
  };
  return { messages, calls, service };
}

function headerToggle(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
  return mainTable(fixture).tHead!.querySelector<HTMLButtonElement>('button.expander')!;
}

function subTableCount(fixture: { nativeElement: HTMLElement }): number {
  return fixture.nativeElement.querySelectorAll('table.spreads').length;
}

function spreadsWithPnl(rows: [number, number][]) {
  return rows.map(([short, pnl]) => ({ ...spread, short_strike: short, long_strike: short - 10, expected_pnl: pnl }));
}

function subTable(fixture: { nativeElement: HTMLElement }): HTMLTableElement {
  return fixture.nativeElement.querySelector('table.spreads') as HTMLTableElement;
}

function spreadsWith(shorts: number[]) {
  return shorts.map((short) => ({ ...spread, short_strike: short, long_strike: short - 10 }));
}

function header(table: HTMLTableElement, label: string): HTMLButtonElement {
  const button = Array.from(table.tHead!.querySelectorAll<HTMLButtonElement>('button.sort')).find((b) =>
    b.textContent?.includes(label),
  );
  if (!button) throw new Error(`No ${label} header`);
  return button;
}

function ariaOf(button: HTMLElement): string | null {
  return button.closest('th')?.getAttribute('aria-sort') ?? null;
}

function mainTable(fixture: { nativeElement: HTMLElement }): HTMLTableElement {
  return fixture.nativeElement.querySelector('table') as HTMLTableElement;
}

function symbolOrder(fixture: { nativeElement: HTMLElement }): string[] {
  return Array.from(fixture.nativeElement.querySelectorAll('td.symbol'), (td) => (td as HTMLElement).textContent?.trim() ?? '');
}

function shortStrikes(table: HTMLTableElement): string[] {
  return Array.from(table.tBodies[0].rows, (tr) => tr.cells[0].textContent?.trim() ?? '');
}

function click(fixture: { detectChanges(): void }, button: HTMLElement): void {
  button.click();
  fixture.detectChanges();
}

describe('Evaluate', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  afterEach(() => {
    history.replaceState(null, '');
  });

  it('should create', async () => {
    await TestBed.configureTestingModule({ imports: [Evaluate] }).compileComponents();
    const fixture = TestBed.createComponent(Evaluate);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should read the selected stocks from the history state', async () => {
    const selected = { BBB: { symbol: 'BBB' } };
    history.replaceState({ selected }, '');
    await TestBed.configureTestingModule({ imports: [Evaluate] }).compileComponents();
    const fixture = TestBed.createComponent(Evaluate);
    expect((fixture.componentInstance as unknown as { selected: unknown }).selected).toEqual(selected);
    history.replaceState(null, '');
  });

  it('should render a row per selected stock', async () => {
    history.replaceState(
      {
        selected: {
          BBB: { symbol: 'BBB', description: 'Beta Corp' },
          AAA: { symbol: 'AAA', description: null },
        },
      },
      '',
    );
    await TestBed.configureTestingModule({ imports: [Evaluate] }).compileComponents();
    const fixture = TestBed.createComponent(Evaluate);
    fixture.detectChanges();
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td'), (td) => td.textContent?.trim()),
    );
    expect(rows).toEqual([
      ['\u25B8', 'BBB', 'Beta Corp', 'Not run'],
      ['\u25B8', 'AAA', '-', 'Not run'],
    ]);
    history.replaceState(null, '');
  });

  it('should show an empty message when no stocks were selected', async () => {
    history.replaceState(null, '');
    await TestBed.configureTestingModule({ imports: [Evaluate] }).compileComponents();
    const fixture = TestBed.createComponent(Evaluate);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No stocks selected.');
  });

  it('should send one batch request and show per-symbol progress from the stream', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);

    expect(stream.calls).toHaveLength(1);
    expect(stream.calls[0].symbols).toEqual(['AAA', 'BBB']);
    expect(fixture.nativeElement.textContent).toContain('Pending');

    stream.messages.next({ type: 'status', symbol: 'AAA', status: 'loading' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Running');

    stream.messages.next({ type: 'status', symbol: 'AAA', status: 'simulating' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Simulating');

    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('No strikes in range');
    expect(fixture.nativeElement.textContent).toContain('1 spreads');
    expect(fixture.nativeElement.textContent).toContain("1 symbol wasn't able to be processed");
  });

  it('should isolate a failing symbol and show its spreads when expanded', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);

    stream.messages.next({ type: 'error', symbol: 'AAA', detail: 'boom' });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('boom');

    const symbols = Array.from(fixture.nativeElement.querySelectorAll('td.symbol'), (td) =>
      (td as HTMLElement).textContent?.trim(),
    );
    expect(symbols).toEqual(['BBB']);

    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander');
    expect(toggle?.disabled).toBe(false);
    toggle?.click();
    fixture.detectChanges();

    const cells = Array.from(fixture.nativeElement.querySelectorAll('table.spreads tbody td'), (td) =>
      (td as HTMLElement).textContent?.trim(),
    );
    expect(cells).toEqual(['95.00', '85.00', '-0.30', '1.50', '8.50', '0.40', '62.0%', '12.3', '139.2%', '289.7%', '1.16']);
  });

  it('should keep unfinished symbols when the socket closes early', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);

    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [] });
    stream.messages.complete();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('AAA');
    expect(fixture.nativeElement.textContent).toContain('BBB');
    expect(fixture.nativeElement.textContent).toContain('Connection closed');
    expect(fixture.nativeElement.textContent).toContain("1 symbol wasn't able to be processed");
  });

  it('should send only the remaining symbols on the next run', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'error', symbol: 'AAA', detail: 'boom' });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();

    submit(fixture);
    expect(stream.calls).toHaveLength(2);
    expect(stream.calls[1].symbols).toEqual(['BBB']);
  });

  it('should say all symbols were dropped and disable Run when nothing is left', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'error', symbol: 'AAA', detail: 'boom' });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [] });
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('All symbols were dropped.');
    expect(fixture.nativeElement.textContent).toContain("2 symbols weren't able to be processed");
    const button = fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('should sort by spread count and keep unfinished rows last', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ CCC: { symbol: 'CCC' }, AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([95]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([91, 93, 90]) });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['AAA', 'BBB', 'CCC']);

    click(fixture, header(mainTable(fixture), 'Status'));
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    expect(ariaOf(header(mainTable(fixture), 'Status'))).toBe('descending');

    click(fixture, header(mainTable(fixture), 'Status'));
    expect(symbolOrder(fixture)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(ariaOf(header(mainTable(fixture), 'Status'))).toBe('ascending');

    click(fixture, header(mainTable(fixture), 'Status'));
    expect(symbolOrder(fixture)).toEqual(['CCC', 'AAA', 'BBB']);
    expect(ariaOf(header(mainTable(fixture), 'Status'))).toBe('none');
  });

  it('should sort by best APR, defaulting to descending', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ CCC: { symbol: 'CCC' }, AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[93, 0.1], [90, 0.9]]) });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
    expect(ariaOf(header(mainTable(fixture), 'Description'))).toBe('descending');

    click(fixture, header(mainTable(fixture), 'Description'));
    expect(symbolOrder(fixture)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(ariaOf(header(mainTable(fixture), 'Description'))).toBe('ascending');

    click(fixture, header(mainTable(fixture), 'Description'));
    expect(symbolOrder(fixture)).toEqual(['CCC', 'AAA', 'BBB']);
    expect(ariaOf(header(mainTable(fixture), 'Description'))).toBe('none');

    click(fixture, header(mainTable(fixture), 'Description'));
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should replace the default sort when Symbol is clicked', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ CCC: { symbol: 'CCC' }, AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    fixture.detectChanges();

    click(fixture, header(mainTable(fixture), 'Symbol'));
    expect(symbolOrder(fixture)).toEqual(['CCC', 'BBB', 'AAA']);
    expect(ariaOf(header(mainTable(fixture), 'Description'))).toBe('none');
  });

  it('should reorder live as a symbol finishes with a higher APR', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, CCC: { symbol: 'CCC' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['AAA', 'CCC']);

    stream.messages.next({ type: 'result', symbol: 'CCC', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[95, 1.0]]) });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['CCC', 'AAA']);
  });

  it('should hide the profitable count before a run', async () => {
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.profitable-count')).toBeNull();
  });

  it('should hide the profitable count while a symbol is still running', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.profitable-count')).toBeNull();
  });

  it('should show how many rows have a positive best Expected P&L once the run finishes', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' }, CCC: { symbol: 'CCC' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[93, -0.1], [90, 0]]) });
    stream.messages.next({ type: 'result', symbol: 'CCC', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[95, 0.3], [85, -0.2]]) });
    fixture.detectChanges();
    const count = fixture.nativeElement.querySelector('.profitable-count') as HTMLElement;
    expect(count.textContent?.trim()).toBe('2 profitable');
  });

  it('should dim symbol rows with no positive Expected P&L', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' }, CCC: { symbol: 'CCC' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2]]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[93, -0.1], [90, 0]]) });
    fixture.detectChanges();

    const dimmed = Array.from(mainTable(fixture).tBodies[0].querySelectorAll('tr.symbol-row'))
      .filter((tr) => tr.classList.contains('dim'))
      .map((tr) => tr.querySelector('td.symbol')?.textContent?.trim());
    expect(dimmed).toEqual(['BBB']);
  });

  it('should rank a symbol by its best APR rather than best Expected P&L', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' }, CCC: { symbol: 'CCC' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, expected_pnl: 0.9, avg_days_held: 40 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, expected_pnl: 0.2, avg_days_held: 2 }] });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should sort a symbol with no computable APR last', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, avg_days_held: 0 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA']);
  });

  it('should dim spread rows with no positive Expected P&L inside the expiration table', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2], [93, -0.1], [90, 0]]) });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    const dimmed = Array.from(subTable(fixture).querySelectorAll('tbody tr'))
      .filter((tr) => tr.classList.contains('dim'))
      .map((tr) => tr.querySelector('td')?.textContent?.trim());
    expect(dimmed).toEqual(['90.00', '93.00']);
  });

  it('should sort the spreads sub-table and share the sort across expanded symbols', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    const spreads = spreadsWith([91, 93, 90]);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads });
    fixture.detectChanges();

    const rowExpanders = mainTable(fixture).tBodies[0].querySelectorAll<HTMLButtonElement>('button.expander');
    click(fixture, rowExpanders[0]);
    click(fixture, rowExpanders[1]);
    const subTables = () =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table.spreads'));
    expect(subTables().map((t) => shortStrikes(t))).toEqual([
      ['91.00', '93.00', '90.00'],
      ['91.00', '93.00', '90.00'],
    ]);

    click(fixture, header(subTables()[0], 'Short Strike'));
    expect(subTables().map((t) => shortStrikes(t))).toEqual([
      ['93.00', '91.00', '90.00'],
      ['93.00', '91.00', '90.00'],
    ]);
    expect(ariaOf(header(subTables()[1], 'Short Strike'))).toBe('descending');

    click(fixture, header(subTables()[0], 'Short Strike'));
    expect(subTables().map((t) => shortStrikes(t))).toEqual([
      ['90.00', '91.00', '93.00'],
      ['90.00', '91.00', '93.00'],
    ]);

    click(fixture, header(subTables()[0], 'Short Strike'));
    expect(subTables().map((t) => shortStrikes(t))).toEqual([
      ['91.00', '93.00', '90.00'],
      ['91.00', '93.00', '90.00'],
    ]);
  });

  it('should default the spreads sub-table to APR descending', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: spreadsWithPnl([
        [91, 0.2],
        [93, 0.9],
        [90, 0.5],
      ]),
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('descending');
  });

  it('should cycle APR through ascending, off, and descending', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: spreadsWithPnl([
        [91, 0.2],
        [93, 0.9],
        [90, 0.5],
      ]),
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    click(fixture, header(subTable(fixture), 'APR'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '90.00', '93.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('ascending');

    click(fixture, header(subTable(fixture), 'APR'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '93.00', '90.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('none');

    click(fixture, header(subTable(fixture), 'APR'));
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('descending');
  });

  it('should replace the default spreads sort when another header is clicked', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: spreadsWithPnl([
        [91, 0.2],
        [93, 0.9],
        [90, 0.5],
      ]),
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    click(fixture, header(subTable(fixture), 'Short Strike'));
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '91.00', '90.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('none');
  });

  it('should expand and collapse every finished row from the header toggle', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([95]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([91]) });
    fixture.detectChanges();
    expect(headerToggle(fixture).disabled).toBe(false);

    click(fixture, headerToggle(fixture));
    expect(subTableCount(fixture)).toBe(2);
    expect(headerToggle(fixture).getAttribute('aria-expanded')).toBe('true');

    click(fixture, headerToggle(fixture));
    expect(subTableCount(fixture)).toBe(0);
    expect(headerToggle(fixture).getAttribute('aria-expanded')).toBe('false');
  });

  it('should leave unfinished rows collapsed when expanding all', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([95]) });
    fixture.detectChanges();

    click(fixture, headerToggle(fixture));
    expect(subTableCount(fixture)).toBe(1);
  });

  it('should expand all rows when only some are already expanded', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([95]) });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWith([91]) });
    fixture.detectChanges();
    click(fixture, mainTable(fixture).tBodies[0].querySelectorAll<HTMLButtonElement>('button.expander')[0]);
    expect(subTableCount(fixture)).toBe(1);

    click(fixture, headerToggle(fixture));
    expect(subTableCount(fixture)).toBe(2);

    click(fixture, headerToggle(fixture));
    expect(subTableCount(fixture)).toBe(0);
  });

  it('should disable Run when the parameters are invalid', async () => {
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    const target = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    target.value = '10';
    target.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('should compute APR and CAGR from expected P&L over width minus credit', () => {
    const result = annualize(spread, 10);
    const ror = 0.4 / 8.5;
    const tradesPerYear = 365 / 12.34;
    expect(result.apr).toBeCloseTo(ror * tradesPerYear, 10);
    expect(result.cagr).toBeCloseTo((1 + ror) ** tradesPerYear - 1, 10);
  });

  it('should show HIGH above 999% and BROKE below -100%', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: [
        { ...spread, short_strike: 91, expected_pnl: -10 },
        { ...spread, short_strike: 93, avg_days_held: 0.5 },
      ],
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    const rows = Array.from(subTable(fixture).tBodies[0].rows);
    const byStrike = (strike: string) => rows.find((r) => r.cells[0].textContent?.trim() === strike)!;
    expect(byStrike('91.00').cells[8].textContent?.trim()).toBe('BROKE');
    expect(byStrike('91.00').cells[8].classList.contains('broke')).toBe(true);
    expect(byStrike('91.00').cells[9].textContent?.trim()).toBe('-100.0%');
    expect(byStrike('93.00').cells[8].textContent?.trim()).toBe('HIGH');
    expect(byStrike('93.00').cells[8].classList.contains('high')).toBe(true);
  });

  it('should sort the spreads sub-table by APR', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: spreadsWithPnl([
        [91, 0.2],
        [93, 0.9],
        [90, 0.5],
      ]),
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    click(fixture, header(subTable(fixture), 'APR'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '90.00', '93.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('ascending');

    click(fixture, header(subTable(fixture), 'APR'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '93.00', '90.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('none');
  });

  it('should keep APR values from the width used when the run started', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);
    const expected = `${((0.4 / 8.5) * (365 / 12.34) * 100).toFixed(1)}%`;
    expect(shortStrikes(subTable(fixture))).toEqual(['95.00']);
    expect(subTable(fixture).tBodies[0].rows[0].cells[8].textContent?.trim()).toBe(expected);

    const width = fixture.nativeElement.querySelectorAll('form input')[3] as HTMLInputElement;
    width.value = '20';
    width.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(subTable(fixture).tBodies[0].rows[0].cells[8].textContent?.trim()).toBe(expected);
  });

  it('should make a row reach the target APR at its minimum viable price', () => {
    const mvp = minViablePrice(spread, 10, 20)!;
    const shifted = { ...spread, credit: mvp, expected_pnl: spread.expected_pnl + mvp - spread.credit };
    expect(annualize(shifted, 10).apr).toBeCloseTo(0.2, 10);
  });

  it('should return null for MVP when the target cannot be reached and clamp at zero', () => {
    expect(minViablePrice({ ...spread, avg_days_held: 0 }, 10, 20)).toBeNull();
    expect(minViablePrice({ ...spread, expected_pnl: -10 }, 10, 20)).toBeNull();
    expect(minViablePrice({ ...spread, expected_pnl: 5 }, 10, 20)).toBe(0);
  });

  it('should highlight MVP cells whose credit is below the minimum', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: [{ ...spread, short_strike: 91, expected_pnl: 0 }, spread],
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    const rows = Array.from(subTable(fixture).tBodies[0].rows);
    const byStrike = (strike: string) => rows.find((r) => r.cells[0].textContent?.trim() === strike)!;
    expect(byStrike('91.00').cells[10].classList.contains('below')).toBe(true);
    expect(byStrike('95.00').cells[10].classList.contains('below')).toBe(false);
  });

  it('should sort the spreads sub-table by MVP', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({
      type: 'result',
      symbol: 'AAA',
      expiration: '2026-12-18',
      dte: 45,
      spreads: spreadsWithPnl([
        [91, 0.2],
        [93, 0.9],
        [90, 0.5],
      ]),
    });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    click(fixture, header(subTable(fixture), 'MVP'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '90.00', '93.00']);
    expect(ariaOf(header(subTable(fixture), 'MVP'))).toBe('descending');

    click(fixture, header(subTable(fixture), 'MVP'));
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'MVP'))).toBe('ascending');
  });

  it('should use the target APR from the time of the run', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);
    const mvpCell = () => subTable(fixture).tBodies[0].rows[0].cells[10].textContent?.trim();
    expect(mvpCell()).toBe('1.16');

    const target = fixture.nativeElement.querySelectorAll('form input')[10] as HTMLInputElement;
    target.value = '50';
    target.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(mvpCell()).toBe('1.16');

    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);
    expect(mvpCell()).toBe('1.25');
  });
});
