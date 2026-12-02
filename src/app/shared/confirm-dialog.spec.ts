import { TestBed } from '@angular/core/testing';
import { Confirmation, ConfirmOptions } from './confirm-dialog';

const DANGER: ConfirmOptions = {
  title: 'Dar de baja al entrenador',
  message: '¿Dar de baja a Carlos Pérez? Conservará su historial.',
  confirmText: 'Dar de baja',
  tone: 'danger',
};
const PRIMARY: ConfirmOptions = {
  title: 'Registrar pago',
  message: '¿Registrar el pago por $100?',
  confirmText: 'Registrar pago',
  tone: 'primary',
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const dialog = () => document.querySelector<HTMLDialogElement>('dialog.confirm-dialog')!;
const button = (which: 'accept' | 'cancel') =>
  dialog().querySelector<HTMLButtonElement>(`button[data-confirm=${which}]`)!;
const isOpen = () => dialog().hasAttribute('open');

describe('Confirmation (in-app confirm dialog)', () => {
  let trigger: HTMLButtonElement;
  beforeEach(() => {
    trigger = document.body.appendChild(document.createElement('button'));
    trigger.textContent = 'Acción';
    trigger.focus();
  });
  afterEach(() => trigger.remove());

  it('destructive: alertdialog with the question, a named action, «Volver», and the focus on the way out', async () => {
    const answer = TestBed.inject(Confirmation).ask(DANGER);
    await tick();
    expect(isOpen()).toBe(true);
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(dialog().querySelector('h2')!.textContent).toContain(DANGER.title);
    expect(dialog().querySelector('.dialog-desc')!.textContent).toContain(DANGER.message);
    expect(dialog().getAttribute('aria-describedby')).toBe(
      dialog().querySelector('.dialog-desc')!.id,
    );
    expect(button('accept').textContent!.trim()).toBe('Dar de baja');
    expect(button('accept').classList.contains('danger')).toBe(true);
    expect(button('cancel').textContent!.trim()).toBe('Volver');
    expect(document.activeElement).toBe(button('cancel'));
    button('accept').click();
    await expect(answer).resolves.toBe(true);
    expect(isOpen()).toBe(false);
    await tick();
    expect(document.activeElement).toBe(trigger);
  });

  it('reversible: no alert role, primary button, focus on the action; «Volver» answers false', async () => {
    const answer = TestBed.inject(Confirmation).ask(PRIMARY);
    await tick();
    expect(dialog().getAttribute('role')).toBeNull();
    expect(button('accept').classList.contains('danger')).toBe(false);
    expect(document.activeElement).toBe(button('accept'));
    button('cancel').click();
    await expect(answer).resolves.toBe(false);
    expect(isOpen()).toBe(false);
  });

  it('Escape (the dialog cancel event) and a click on the backdrop answer false, never the action', async () => {
    const confirmation = TestBed.inject(Confirmation);
    const escaped = confirmation.ask(DANGER);
    await tick();
    const cancel = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(cancel);
    await expect(escaped).resolves.toBe(false);
    expect(cancel.defaultPrevented).toBe(true);

    const outside = confirmation.ask(DANGER);
    await tick();
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect(outside).resolves.toBe(false);
  });

  it('answers once: a double click resolves a single true and locks both buttons', async () => {
    const answer = TestBed.inject(Confirmation).ask(DANGER);
    await tick();
    const results: boolean[] = [];
    void answer.then((ok) => results.push(ok));
    button('accept').click();
    button('accept').click();
    button('cancel').click();
    await tick();
    expect(results).toEqual([true]);
    TestBed.tick();
    expect(button('accept').disabled).toBe(true);
    expect(button('cancel').disabled).toBe(true);
  });

  it('a second question answers the first one false; the new one starts unlocked', async () => {
    const confirmation = TestBed.inject(Confirmation);
    const first = confirmation.ask(DANGER);
    const second = confirmation.ask(PRIMARY);
    await expect(first).resolves.toBe(false);
    await tick();
    TestBed.tick();
    expect(dialog().querySelector('h2')!.textContent).toContain(PRIMARY.title);
    expect(button('accept').disabled).toBe(false);
    button('accept').click();
    await expect(second).resolves.toBe(true);
    expect(document.querySelectorAll('dialog.confirm-dialog').length).toBe(1);
  });
});
