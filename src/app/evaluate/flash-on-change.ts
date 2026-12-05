import { Directive, ElementRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';

@Directive({
  selector: '[flashOnChange]',
  host: { '(animationend)': 'stopFlash()' },
})
export class FlashOnChange implements OnChanges {
  @Input({ required: true }) flashOnChange!: string | null;

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['flashOnChange'].firstChange) return;
    this.stopFlash();
    // Reading offsetWidth forces a reflow so a repeated change restarts the animation.
    void this.element.offsetWidth;
    this.element.classList.add('flash');
  }

  private stopFlash(): void {
    this.element.classList.remove('flash');
  }
}
