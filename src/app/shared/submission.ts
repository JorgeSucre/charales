import { signal } from '@angular/core';
import { UNEXPECTED_MESSAGE } from './validate';

/**
 * Busy + result state for a form submit or action. Errors thrown by services become the message.
 *
 * One operation at a time: a call while another is running is ignored (returns false, changes nothing). The
 * `[disabled]="submission.busy()"` of a button only applies at the next change detection, so a double click (or
 * Enter + click) reached the API twice and created duplicates (docs/pruebas-integracion, INT-039).
 */
export class Submission {
  readonly busy = signal(false);
  readonly result = signal<{ ok: boolean; text: string } | null>(null);

  async run<T>(
    action: () => Promise<T>,
    success: string | ((result: T) => string),
  ): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.result.set(null);
    try {
      const result = await action();
      // It happened: a text that can't be built from an unexpected answer must not turn it into an error (ROB-008).
      let text = 'Operación realizada.';
      try {
        text = typeof success === 'string' ? success : success(result);
      } catch (e) {
        console.error(e);
      }
      this.result.set({ ok: true, text });
      return true;
    } catch (e) {
      this.result.set({ ok: false, text: e instanceof Error ? e.message : UNEXPECTED_MESSAGE });
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
