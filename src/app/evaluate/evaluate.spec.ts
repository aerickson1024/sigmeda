import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import { ApiService, EvaluateMessage, EvaluateParams, LiveMessage, LiveRequest } from '../api.service';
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
  // Each call gets a fresh socket subject so tests can drive several runs.
  const stream = {
    messages: new Subject<Record<string, unknown>>(),
    calls: [] as { symbols: string[]; params: EvaluateParams }[],
    liveCalls: [] as { request: LiveRequest }[],
    liveSockets: [] as Subject<Record<string, unknown>>[],
    stops: 0,
    service: {
      evaluateStream: (symbols: string[], params: EvaluateParams) => {
        stream.calls.push({ symbols, params });
        stream.messages = new Subject<Record<string, unknown>>();
        return stream.messages as unknown as Observable<EvaluateMessage>;
      },
      liveStream: (request: LiveRequest, stop$: Observable<void>) => {
        stream.liveCalls.push({ request });
        const socket = new Subject<Record<string, unknown>>();
        const stopSub = stop$.subscribe(() => stream.stops++);
        socket.subscribe({ complete: () => stopSub.unsubscribe() });
        stream.liveSockets.push(socket);
        return socket as unknown as Observable<LiveMessage>;
      },
    },
  };
  return stream;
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

function rowByStrike(table: HTMLTableElement, strike: string): HTMLTableRowElement {
  return Array.from(table.tBodies[0].rows).find((r) => r.cells[0].textContent?.trim() === strike)!;
}

function expandEverySymbol(fixture: { nativeElement: HTMLElement; detectChanges(): void }): void {
  const buttons = Array.from(fixture.nativeElement.querySelectorAll<HTMLButtonElement>('tr.symbol-row button.expander'));
  buttons.forEach((b) => click(fixture, b));
}

function click(fixture: { detectChanges(): void }, button: HTMLElement): void {
  button.click();
  fixture.detectChanges();
}

function sampleResult(symbol: string, pnl: number): Record<string, unknown> {
  return {
    type: 'result',
    symbol,
    expiration: '2026-12-18',
    dte: 45,
    spreads: spreadsWithPnl([[91, pnl]]),
    realized_vol: 0.3,
    legs: [{ strike: 91, streamer_symbol: `.${symbol}` }],
  };
}

function liveButton(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
  return fixture.nativeElement.querySelector('button.live-button') as HTMLButtonElement;
}

function sampleButton(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
  return fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
}

async function completedSample(pnlBySymbol: Record<string, number> = { AAA: 0.2, BBB: -0.1 }) {
  const stream = fakeStream();
  TestBed.overrideProvider(ApiService, { useValue: stream.service });
  const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
  submit(fixture);
  for (const [symbol, pnl] of Object.entries(pnlBySymbol)) {
    stream.messages.next(sampleResult(symbol, pnl));
  }
  stream.messages.next({ type: 'complete' });
  fixture.detectChanges();
  return { fixture, stream };
}

function expandRow(fixture: { nativeElement: HTMLElement; detectChanges(): void }, symbol: string): void {
  const row = Array.from(fixture.nativeElement.querySelectorAll<HTMLElement>('tr.symbol-row')).find(
    (r) => r.querySelector('td.symbol')?.textContent?.trim() === symbol,
  );
  click(fixture, row!.querySelector<HTMLButtonElement>('button.expander')!);
}

function firstSpreadRow(fixture: { nativeElement: HTMLElement }): HTMLTableRowElement {
  return subTable(fixture).tBodies[0].rows[0];
}

function liveSpreadResult(credit: number): Record<string, unknown> {
  return { ...sampleResult('AAA', 0.2), spreads: [{ ...spreadsWithPnl([[91, 0.2]])[0], credit }] };
}

describe('Evaluate cell flash', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  afterEach(() => {
    history.replaceState(null, '');
  });

  it('should not flash cells on first render', async () => {
    const { fixture } = await completedSample();
    expandRow(fixture, 'AAA');
    expect(fixture.nativeElement.querySelectorAll('td.flash').length).toBe(0);
  });

  it('should flash only the cell whose displayed value changed', async () => {
    const { fixture, stream } = await completedSample();
    expandRow(fixture, 'AAA');
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    stream.liveSockets[0].next(liveSpreadResult(1.9));
    fixture.detectChanges();
    const row = firstSpreadRow(fixture);
    expect(row.cells[3].classList).toContain('flash');
    expect(row.cells[0].classList).not.toContain('flash');
  });

  it('should not flash when the displayed value is unchanged', async () => {
    const { fixture, stream } = await completedSample();
    expandRow(fixture, 'AAA');
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    stream.liveSockets[0].next(liveSpreadResult(1.5));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('td.flash').length).toBe(0);
  });

  it('should clear the flash when the animation ends and flash again on the next change', async () => {
    const { fixture, stream } = await completedSample();
    expandRow(fixture, 'AAA');
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    stream.liveSockets[0].next(liveSpreadResult(1.9));
    fixture.detectChanges();
    const cell = firstSpreadRow(fixture).cells[3];
    cell.dispatchEvent(new Event('animationend'));
    fixture.detectChanges();
    expect(cell.classList).not.toContain('flash');

    stream.liveSockets[0].next(liveSpreadResult(2.1));
    fixture.detectChanges();
    expect(firstSpreadRow(fixture).cells[3].classList).toContain('flash');
  });
});

describe('Evaluate live', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  afterEach(() => {
    history.replaceState(null, '');
  });

  it('should keep Live disabled until a Sample run completes', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    expect(liveButton(fixture).disabled).toBe(true);
    submit(fixture);
    expect(liveButton(fixture).disabled).toBe(true);
    expect(sampleButton(fixture).disabled).toBe(true);
    expect(sampleButton(fixture).textContent).toContain('Sampling');
  });

  it('should enable Live only when a sampled symbol is profitable', async () => {
    const { fixture } = await completedSample();
    expect(liveButton(fixture).disabled).toBe(false);
    expect(sampleButton(fixture).disabled).toBe(false);
  });

  it('should keep Live disabled when no sampled symbol is profitable', async () => {
    const { fixture } = await completedSample({ AAA: -0.2, BBB: -0.1 });
    expect(liveButton(fixture).disabled).toBe(true);
  });

  it('should send only profitable symbols with the Sample parameters', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    expect(stream.liveCalls).toHaveLength(1);
    const request = stream.liveCalls[0].request;
    expect(request.symbols.map((s) => s.symbol)).toEqual(['AAA']);
    expect(request.symbols[0].realized_vol).toBe(0.3);
    expect(request.width).toBe(10);
    expect(request.risk_free_rate).toBeCloseTo(0.05);
    expect(request.stop_loss).toBeNull();
    expect('target_dte' in request).toBe(false);
  });

  it('should mark Live active on live_started and send stop on the next click', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    fixture.detectChanges();
    expect(liveButton(fixture).getAttribute('aria-pressed')).toBe('true');
    expect(liveButton(fixture).classList).toContain('beam');
    click(fixture, liveButton(fixture));
    click(fixture, liveButton(fixture));
    expect(stream.stops).toBe(1);
  });

  it('should show the subscription count and keep rows on live results', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'subscriptions', active: 3, sessions: [] });
    stream.liveSockets[0].next(sampleResult('AAA', -0.5));
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Active subscriptions: 3');
    expect(symbolOrder(fixture)).toEqual(expect.arrayContaining(['AAA', 'BBB']));
  });

  it('should keep a symbol and show its error when a live symbol fails', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'error', symbol: 'AAA', detail: 'no quote' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('no quote');
    expect(symbolOrder(fixture)).toContain('AAA');
  });

  it('should show a notice when the socket closes without stopped', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].complete();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Live feed disconnected');
    expect(liveButton(fixture).getAttribute('aria-pressed')).toBe('false');
    expect(liveButton(fixture).disabled).toBe(false);
  });

  it('should clear the counter and notice after stopped', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    stream.liveSockets[0].next({ type: 'subscriptions', active: 2, sessions: [] });
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'stopped' });
    stream.liveSockets[0].complete();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('Active subscriptions');
    expect(liveButton(fixture).classList).not.toContain('beam');
    expect(fixture.nativeElement.querySelector('.live-status .note')).toBeNull();
  });

  it('should show a rejection detail and keep it after the socket closes', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'error', detail: 'Live limit reached' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.live-status .note')?.textContent).toContain('Live limit reached');
    stream.liveSockets[0].complete();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.live-status .note')?.textContent).toContain('Live limit reached');
  });

  it('should stop Live before Sample starts', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    submit(fixture);
    expect(stream.stops).toBe(1);
    expect(stream.calls).toHaveLength(1);
    stream.liveSockets[0].complete();
    fixture.detectChanges();
    expect(stream.calls).toHaveLength(2);
  });

  it('should show live info beside the profitable count', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'subscriptions', active: 3, sessions: [] });
    stream.liveSockets[0].next(sampleResult('AAA', 0.2));
    fixture.detectChanges();
    const info = fixture.nativeElement.querySelector('.heading .live-info') as HTMLElement;
    expect(info.textContent).toContain('Active subscriptions: 3');
    expect(fixture.nativeElement.querySelector('.live-status')?.textContent).not.toContain('Active subscriptions');
  });

  it('should start Live again after a stop', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'stopped' });
    stream.liveSockets[0].complete();
    fixture.detectChanges();
    click(fixture, liveButton(fixture));
    expect(stream.liveCalls).toHaveLength(2);
    expect(stream.liveSockets).toHaveLength(2);
  });
});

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
    expect(cells).toEqual(['95.00', '85.00', '-0.30', '1.50', '8.50', '0.40', '62.0%', '12.3', '139.2%', '289.7%', '1.16', '4.7%']);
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

  it('should sort by best P/L ratio, defaulting to descending', async () => {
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

    const dimmed = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('tr.symbol-row'))
      .filter((tr) => tr.classList.contains('dim'))
      .map((tr) => tr.querySelector('td.symbol')?.textContent?.trim());
    expect(dimmed).toEqual(['BBB']);
  });

  it('should rank a symbol by its best P/L ratio rather than best Expected P&L', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' }, CCC: { symbol: 'CCC' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, expected_pnl: 0.9, max_loss: 9 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, expected_pnl: 0.2, max_loss: 1 }] });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA', 'CCC']);
  });

  it('should sort a symbol with no computable P/L ratio last', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, max_loss: 0 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    expect(symbolOrder(fixture)).toEqual(['BBB', 'AAA']);
  });

  it('should dim every spread row inside the unprofitable table', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[93, -0.1], [90, 0]]) });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('tr.symbol-row button.expander')!);

    const rows = Array.from(subTable(fixture).tBodies[0].rows);
    expect(shortStrikes(subTable(fixture))).toEqual(['90.00', '93.00']);
    expect(rows.every((tr) => tr.classList.contains('dim'))).toBe(true);
  });

  it('should hide spread rows not projected to be profitable in the profitable table', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: spreadsWithPnl([[91, 0.2], [93, -0.1], [90, 0]]) });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);

    expect(shortStrikes(subTable(fixture))).toEqual(['91.00']);
    expect(mainTable(fixture).querySelector('td.status')?.textContent?.trim()).toBe('1 spreads');
  });

  it('should show and hide a spread row as live updates change its profitability', async () => {
    const { fixture, stream } = await completedSample({ AAA: 0.2 });
    expandRow(fixture, 'AAA');
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });

    stream.liveSockets[0].next({ ...sampleResult('AAA', 0.2), spreads: spreadsWithPnl([[91, 0.2], [93, -0.1]]) });
    fixture.detectChanges();
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00']);

    stream.liveSockets[0].next({ ...sampleResult('AAA', 0.2), spreads: spreadsWithPnl([[91, 0.2], [93, 0.3]]) });
    fixture.detectChanges();
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '91.00']);

    stream.liveSockets[0].next({ ...sampleResult('AAA', 0.2), spreads: spreadsWithPnl([[91, 0.2], [93, -0.1]]) });
    fixture.detectChanges();
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00']);
  });

  it('should show a note when every spread is hidden from the profitable table', async () => {
    const { fixture, stream } = await completedSample({ AAA: 0.2 });
    expandRow(fixture, 'AAA');
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });

    stream.liveSockets[0].next({ ...sampleResult('AAA', 0.2), spreads: spreadsWithPnl([[91, -0.1]]) });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('table.spreads')).toBeNull();
    expect(el.querySelector('tr.detail p.note')?.textContent?.trim()).toBe('No profitable spreads');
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

  it('should default the spreads sub-table to P/L ratio descending', async () => {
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
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('descending');
  });

  it('should cycle P/L Ratio through ascending, off, and descending', async () => {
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

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '90.00', '93.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('ascending');

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '93.00', '90.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('none');

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('descending');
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
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('none');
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
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, short_strike: 91, expected_pnl: -10 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, short_strike: 93, avg_days_held: 0.5 }] });
    fixture.detectChanges();
    expandEverySymbol(fixture);

    const [profitable, unprofitable] = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table.spreads'));
    expect(rowByStrike(unprofitable, '91.00').cells[8].textContent?.trim()).toBe('BROKE');
    expect(rowByStrike(unprofitable, '91.00').cells[8].classList.contains('broke')).toBe(true);
    expect(rowByStrike(unprofitable, '91.00').cells[9].textContent?.trim()).toBe('-100.0%');
    expect(rowByStrike(profitable, '93.00').cells[8].textContent?.trim()).toBe('HIGH');
    expect(rowByStrike(profitable, '93.00').cells[8].classList.contains('high')).toBe(true);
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
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'APR'))).toBe('descending');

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
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, short_strike: 91, expected_pnl: 0 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    fixture.detectChanges();
    expandEverySymbol(fixture);

    const [profitable, unprofitable] = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table.spreads'));
    expect(rowByStrike(unprofitable, '91.00').cells[10].classList.contains('below')).toBe(true);
    expect(rowByStrike(profitable, '95.00').cells[10].classList.contains('below')).toBe(false);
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

  it('should show expected P&L as a percentage of max loss in the P/L Ratio column', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' }, BBB: { symbol: 'BBB' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, short_strike: 91, expected_pnl: -10 }] });
    stream.messages.next({ type: 'result', symbol: 'BBB', expiration: '2026-12-18', dte: 45, spreads: [{ ...spread, short_strike: 93, max_loss: 0 }, spread] });
    fixture.detectChanges();
    expandEverySymbol(fixture);

    const [profitable, unprofitable] = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table.spreads'));
    expect(rowByStrike(profitable, '95.00').cells[11].textContent?.trim()).toBe('4.7%');
    expect(rowByStrike(unprofitable, '91.00').cells[11].textContent?.trim()).toBe('-117.6%');
    expect(rowByStrike(profitable, '93.00').cells[11].textContent?.trim()).toBe('-');
  });

  it('should sort the spreads sub-table by P/L Ratio', async () => {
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

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '90.00', '93.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('ascending');

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['91.00', '93.00', '90.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('none');

    click(fixture, header(subTable(fixture), 'P/L Ratio'));
    expect(shortStrikes(subTable(fixture))).toEqual(['93.00', '90.00', '91.00']);
    expect(ariaOf(header(subTable(fixture), 'P/L Ratio'))).toBe('descending');
  });

  it('should use the target APR from the time of the run', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({ AAA: { symbol: 'AAA' } });
    submit(fixture);
    stream.messages.next({ type: 'result', symbol: 'AAA', expiration: '2026-12-18', dte: 45, spreads: [spread] });
    stream.messages.next({ type: 'complete' });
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
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();
    click(fixture, (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button.expander')!);
    expect(mvpCell()).toBe('1.25');
  });

  it('should move unprofitable symbols into their own table below the profitable one', async () => {
    const { fixture } = await completedSample();
    const tables = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table'));
    expect(tables).toHaveLength(2);
    expect(symbolsIn(tables[0])).toEqual(['AAA']);
    expect(symbolsIn(tables[1])).toEqual(['BBB']);
    expect(fixture.nativeElement.querySelector('.unprofitable-heading')?.textContent?.trim()).toBe('Unprofitable');
    expect(tables[1].querySelector('tr.symbol-row')?.classList.contains('dim')).toBe(true);
  });

  it('should hide the unprofitable table when every sampled symbol is profitable', async () => {
    const { fixture } = await completedSample({ AAA: 0.2, BBB: 0.3 });
    expect(fixture.nativeElement.querySelectorAll('table')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('.unprofitable-heading')).toBeNull();
  });

  it('should say no symbols are profitable when every row is unprofitable', async () => {
    const { fixture } = await completedSample({ AAA: -0.2, BBB: -0.1 });
    expect(mainTable(fixture).tBodies[0].textContent).toContain('No profitable symbols.');
    expect(symbolsIn(mainTable(fixture))).toEqual([]);
    expect(symbolsIn(fixture.nativeElement.querySelectorAll('table')[1])).toEqual(['BBB', 'AAA']);
  });

  it('should clear the unprofitable table when Sample runs again', async () => {
    const { fixture, stream } = await completedSample();
    submit(fixture);
    expect(fixture.nativeElement.querySelector('.unprofitable-heading')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('table')).toHaveLength(1);

    stream.messages.next(sampleResult('BBB', 0.5));
    fixture.detectChanges();
    expect(symbolsIn(mainTable(fixture))).toEqual(['BBB', 'AAA']);
    expect(fixture.nativeElement.querySelector('.unprofitable-heading')).toBeNull();
  });

  it('should leave the unprofitable table alone while Live streams', async () => {
    const { fixture, stream } = await completedSample();
    click(fixture, liveButton(fixture));
    stream.liveSockets[0].next({ type: 'live_started' });
    stream.liveSockets[0].next(sampleResult('AAA', 0.5));
    fixture.detectChanges();
    expect(symbolsIn(mainTable(fixture))).toEqual(['AAA']);
    expect(symbolsIn(fixture.nativeElement.querySelectorAll('table')[1])).toEqual(['BBB']);
  });

  it('should expand and collapse only the table whose header toggle is clicked', async () => {
    const { fixture } = await completedSample();
    const [top, lower] = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table'));
    const toggleOf = (table: HTMLTableElement) => table.tHead!.querySelector<HTMLButtonElement>('button.expander')!;

    click(fixture, toggleOf(lower));
    expect(lower.querySelectorAll('table.spreads')).toHaveLength(1);
    expect(top.querySelectorAll('table.spreads')).toHaveLength(0);

    click(fixture, toggleOf(top));
    expect(top.querySelectorAll('table.spreads')).toHaveLength(1);
    expect(lower.querySelectorAll('table.spreads')).toHaveLength(1);

    click(fixture, toggleOf(lower));
    expect(lower.querySelectorAll('table.spreads')).toHaveLength(0);
    expect(top.querySelectorAll('table.spreads')).toHaveLength(1);
  });

  it('should sort the profitable and unprofitable tables independently', async () => {
    const stream = fakeStream();
    TestBed.overrideProvider(ApiService, { useValue: stream.service });
    const fixture = await setup({
      AAA: { symbol: 'AAA' },
      BBB: { symbol: 'BBB' },
      CCC: { symbol: 'CCC' },
      DDD: { symbol: 'DDD' },
    });
    submit(fixture);
    stream.messages.next(sampleResult('AAA', 0.2));
    stream.messages.next(sampleResult('DDD', 0.3));
    stream.messages.next(sampleResult('BBB', -0.1));
    stream.messages.next(sampleResult('CCC', -0.3));
    stream.messages.next({ type: 'complete' });
    fixture.detectChanges();

    const tables = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLTableElement>('table'));
    expect(symbolsIn(tables()[0])).toEqual(['DDD', 'AAA']);
    expect(symbolsIn(tables()[1])).toEqual(['BBB', 'CCC']);

    click(fixture, header(tables()[0], 'Symbol'));
    click(fixture, header(tables()[0], 'Symbol'));
    expect(symbolsIn(tables()[0])).toEqual(['AAA', 'DDD']);
    expect(symbolsIn(tables()[1])).toEqual(['BBB', 'CCC']);

    click(fixture, header(tables()[1], 'Symbol'));
    expect(symbolsIn(tables()[0])).toEqual(['AAA', 'DDD']);
    expect(symbolsIn(tables()[1])).toEqual(['CCC', 'BBB']);
  });
});

function symbolsIn(table: HTMLElement): string[] {
  return Array.from(table.querySelectorAll('td.symbol'), (td) => (td as HTMLElement).textContent?.trim() ?? '');
}
