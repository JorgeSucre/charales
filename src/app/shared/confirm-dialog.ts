import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  DestroyRef,
  ElementRef,
  EnvironmentInjector,
  Injectable,
  OnDestroy,
  createComponent,
  inject,
  signal,
  viewChild,
} from '@angular/core';

export interface ConfirmOptions {
  /** Short name of the action, the dialog's heading («Dar de baja al entrenador»). */
  title: string;
  /** The question, exactly as the operation asks it («¿Dar de baja a …? Conservará su historial.»). */
  message: string;
  /** Text of the button that carries the action out («Dar de baja»): never a bare «Aceptar». */
  confirmText: string;
  /** Text of the way out. «Volver» by default: never «Cancelar», which reads like a cancellation. */
  cancelText?: string;
  /**
   * `danger` for what the user cannot simply undo (deactivations, unlinks, ending an assignment): red button and the
   * focus starts on the way out. `primary` for reversible confirmations: the focus starts on the action.
   */
  tone: 'danger' | 'primary';
}

let nextId = 0;

/**
 * In-app replacement for window.confirm(), on a native <dialog> (focus trap, Escape, backdrop) like PromptDialog and
 * with its styles. Escape, the backdrop and «Volver» answer false: never carrying out an action is always safe. The
 * answer is given once: the buttons lock on the first click, and opening it again answers the previous question false.
 * The focus returns to what was focused before.
 */
@Component({
  selector: 'app-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="prompt-dialog confirm-dialog"
      [class.danger]="opts().tone === 'danger'"
      [attr.role]="opts().tone === 'danger' ? 'alertdialog' : null"
      aria-modal="true"
      [attr.aria-labelledby]="titleId"
      [attr.aria-describedby]="descId"
      (cancel)="onCancel($event)"
      (click)="onBackdropClick($event)"
    >
      <div class="dialog-card">
        <div class="dialog-head">
          <h2 [id]="titleId">{{ opts().title }}</h2>
        </div>
        <p class="dialog-desc" [id]="descId">{{ opts().message }}</p>
        <div class="dialog-actions">
          <button
            #cancelButton
            type="button"
            class="secondary"
            data-confirm="cancel"
            [disabled]="answered()"
            (click)="finish(false)"
          >
            {{ opts().cancelText ?? 'Volver' }}
          </button>
          <button
            #confirmButton
            type="button"
            data-confirm="accept"
            [class.danger]="opts().tone === 'danger'"
            [disabled]="answered()"
            (click)="finish(true)"
          >
            {{ opts().confirmText }}
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class ConfirmDialog implements OnDestroy {
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly cancelRef = viewChild.required<ElementRef<HTMLButtonElement>>('cancelButton');
  private readonly confirmRef = viewChild.required<ElementRef<HTMLButtonElement>>('confirmButton');
  protected readonly titleId = `confirm-title-${++nextId}`;
  protected readonly descId = `confirm-desc-${nextId}`;
  protected readonly opts = signal<ConfirmOptions>({
    title: '',
    message: '',
    confirmText: '',
    tone: 'primary',
  });
  /** True from the first answer until the next question: a double click never answers twice. */
  protected readonly answered = signal(false);
  private pending: ((ok: boolean) => void) | null = null;
  private returnFocus: HTMLElement | null = null;

  open(options: ConfirmOptions): Promise<boolean> {
    if (this.pending) this.finish(false);
    this.returnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.opts.set(options);
    this.answered.set(false);
    const dialog = this.dialogRef().nativeElement;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute('open', '');
    setTimeout(() =>
      (options.tone === 'danger' ? this.cancelRef() : this.confirmRef()).nativeElement.focus(),
    );
    return new Promise<boolean>((resolve) => (this.pending = resolve));
  }

  ngOnDestroy(): void {
    this.pending?.(false);
    this.pending = null;
  }

  protected onCancel(event: Event): void {
    event.preventDefault(); // Escape: closed here, so the answer is given exactly once
    this.finish(false);
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialogRef().nativeElement) this.finish(false);
  }

  protected finish(ok: boolean): void {
    const resolve = this.pending;
    if (!resolve) return;
    this.pending = null;
    this.answered.set(true);
    const dialog = this.dialogRef().nativeElement;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected) setTimeout(() => back.focus());
    resolve(ok);
  }
}

/**
 * `await confirmation.ask({...})` instead of `confirm(...)`: one dialog for the whole app, created on first use and
 * attached to <body>, so pages need no template change.
 */
@Injectable({ providedIn: 'root' })
export class Confirmation {
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private ref: ComponentRef<ConfirmDialog> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.ref?.location.nativeElement.remove();
      this.ref?.destroy();
      this.ref = null;
    });
  }

  ask(options: ConfirmOptions): Promise<boolean> {
    if (!this.ref) {
      this.ref = createComponent(ConfirmDialog, { environmentInjector: this.injector });
      this.appRef.attachView(this.ref.hostView);
      document.body.appendChild(this.ref.location.nativeElement);
      this.ref.changeDetectorRef.detectChanges();
    }
    const answer = this.ref.instance.open(options);
    this.ref.changeDetectorRef.detectChanges();
    return answer;
  }
}
