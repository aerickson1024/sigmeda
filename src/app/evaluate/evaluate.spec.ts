import { TestBed } from '@angular/core/testing';
import { Evaluate } from './evaluate';

describe('Evaluate', () => {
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
      ['BBB', 'Beta Corp'],
      ['AAA', '-'],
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
});
