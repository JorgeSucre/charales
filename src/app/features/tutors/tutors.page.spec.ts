import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { RouterTestingHarness } from '@angular/router/testing';
import { baseProviders } from '../../app.config';
import { AuthService } from '../../core/auth/auth.service';
import { MockDb } from '../../core/data/mock-db';
import { Confirmation } from '../../shared/confirm-dialog';
import { TutorService, TutorView } from './tutor.service';
import { TutorsPage } from './tutors.page';

/** HU-011 form: phone formats accepted as the API accepts them, and a warning before leaving a player without primary. */
describe('tutors page (HU-011)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 7, 12, 0));
    TestBed.configureTestingModule({ providers: [...baseProviders, provideHttpClientTesting()] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  let harness: RouterTestingHarness;

  async function settle(): Promise<HTMLElement> {
    await new Promise((r) => setTimeout(r, 600)); // mock latency
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  }

  async function open(): Promise<HTMLElement> {
    await TestBed.inject(AuthService).login('secretaria@example.com', 'demo1234');
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/tutors');
    return settle();
  }

  function type(el: HTMLElement, name: string, value: string): void {
    const input = el.querySelector<HTMLInputElement>(`[formcontrolname=${name}]`)!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('blur'));
  }

  async function editTeresa(el: HTMLElement): Promise<HTMLElement> {
    const row = [...el.querySelectorAll('tbody tr')].find((r) =>
      r.textContent?.includes('Teresa'),
    )!;
    row.querySelector<HTMLButtonElement>('button')!.click();
    return settle();
  }

  it('the phone field accepts separators and international numbers, and explains a wrong one', async () => {
    let el = await editTeresa(await open());
    type(el, 'phone', '+1 (555) 123-4567');
    el = await settle();
    expect(el.textContent).not.toContain('Ingresa un número de teléfono válido');
    type(el, 'phone', '123');
    el = await settle();
    expect(el.textContent).toContain('Ingresa un número de teléfono válido: de 10 a 15 dígitos');
    // Accessible: the field is marked invalid and points to the message that explains it (FieldA11y).
    const phone = el.querySelector<HTMLInputElement>('[formcontrolname=phone]')!;
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    const message = document.getElementById(phone.getAttribute('aria-describedby')!);
    expect(message?.textContent).toContain('Ingresa un número de teléfono válido');
    type(el, 'phone', '33 1234 5678');
    el = await settle();
    expect(phone.hasAttribute('aria-invalid')).toBe(false);
    expect(phone.hasAttribute('aria-describedby')).toBe(false);
  }, 20_000);

  it('unchecking a primary contact asks first; cancelling saves nothing, accepting leaves the player without one', async () => {
    const db = TestBed.inject(MockDb);
    const primaries = () => db.tutorPlayers.filter((tp) => tp.tutorId === 1 && tp.isPrimary).length;
    let el = await editTeresa(await open());
    const before = primaries();
    expect(before).toBeGreaterThan(0);
    const box = el.querySelector<HTMLInputElement>('[formcontrolname=isPrimary]')!;
    box.click();
    el = await settle();
    const confirm = vi.spyOn(TestBed.inject(Confirmation), 'ask').mockResolvedValue(false);
    el.querySelector<HTMLButtonElement>('form button[type=submit]')!.click();
    el = await settle();
    expect(confirm.mock.calls[0]![0].message).toMatch(/quedará sin contacto principal/);
    expect(primaries()).toBe(before);

    confirm.mockResolvedValue(true);
    el.querySelector<HTMLButtonElement>('form button[type=submit]')!.click();
    await settle();
    expect(primaries()).toBe(before - 1);
  }, 20_000);

  it('Phase 4B: unified editing workspace shows portal access status and keeps one form[id]', async () => {
    let el = await editTeresa(await open());
    const workspace = el.querySelector('.tutor-workspace.with-portal');
    expect(workspace).not.toBeNull();
    expect(el.querySelectorAll('form[id]').length).toBe(1);
    const portal = workspace!.querySelector('.portal-panel')!;
    expect(portal.textContent).toContain('Acceso al portal familiar');
    expect(portal.textContent).toContain('Activo');

    vi.spyOn(TestBed.inject(Confirmation), 'ask').mockResolvedValue(true);
    [...portal.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => /desvincular cuenta/i.test(b.textContent ?? ''))!
      .click();
    el = await settle();
    expect(el.querySelector('.portal-panel')?.textContent).toContain('Sin acceso');
  }, 20_000);

  it('Phase 4B: search filter shows count and Limpiar button resets the query; multiple player links can be added', async () => {
    let el = await open();
    const search = el.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'zzzz-nadie';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    el = await settle();
    expect(el.querySelector('app-load-state > p.empty')).not.toBeNull();

    const clearBtn = [...el.querySelectorAll<HTMLButtonElement>('.filters button')].find((b) =>
      /limpiar/i.test(b.textContent ?? ''),
    )!;
    clearBtn.click();
    el = await settle();
    expect(el.querySelectorAll('tbody tr').length).toBeGreaterThan(0);

    el = await editTeresa(el);
    const beforeLinks = el.querySelectorAll('.link-row').length;
    [...el.querySelectorAll<HTMLButtonElement>('#tutor-form button')]
      .find((b) => /agregar otro jugador/i.test(b.textContent ?? ''))!
      .click();
    el = await settle();
    expect(el.querySelectorAll('.link-row').length).toBe(beforeLinks + 1);
  }, 20_000);

  /** The page's own handlers, as the template calls them. */
  type Page = {
    edit(t: TutorView): void;
    cancel(): void;
    submit(): Promise<void>;
    editing(): TutorView | null;
    refresh(id: number): Promise<void>;
  };
  function deferred<T>() {
    let resolve!: (v: T) => void;
    return { promise: new Promise<T>((r) => (resolve = r)), resolve };
  }

  /**
   * ROB-001 (docs/auditoria-robustez): link()/unlink() end with refresh(A), which waits for the tutor. If the user opened
   * tutor B meanwhile, the late answer used to put A back in `editing`, and «Guardar» wrote B's form over A.
   * A: a tutor without payments; B: a secondary tutor (no primary links), the case the domain rules don't stop.
   */
  async function lateRefresh() {
    await open();
    const page = harness.fixture.debugElement.query(By.directive(TutorsPage))
      .componentInstance as unknown as Page;
    const db = TestBed.inject(MockDb);
    const service = TestBed.inject(TutorService);
    const paid = new Set(db.payments.map((p) => p.tutorId));
    let all = await service.list();
    const a0 = all.find((t) => !paid.has(t.id) && t.links.length)!;
    const b0 = all.find(
      (t) =>
        t.id !== a0.id &&
        t.links.length &&
        !t.links.some((l) => a0.links.some((m) => m.playerId === l.playerId)),
    )!;
    db.tutorPlayers = db.tutorPlayers.map((tp) =>
      tp.tutorId === b0.id ? { ...tp, isPrimary: false } : tp,
    );
    all = await service.list();
    const a = all.find((t) => t.id === a0.id)!;
    const b = all.find((t) => t.id === b0.id)!;
    const snapshot = (id: number) => ({
      tutor: { ...db.tutors.find((t) => t.id === id)! },
      links: db.tutorPlayers
        .filter((tp) => tp.tutorId === id)
        .map((tp) => `${tp.playerId}:${tp.isPrimary}`)
        .sort(),
    });
    const late = deferred<TutorView>();
    page.edit(a);
    const get = vi.spyOn(service, 'get').mockImplementationOnce(() => late.promise);
    const refresh = page.refresh(a.id);
    return { page, db, a, b, late, refresh, get, snapshot };
  }

  it('ROB-001: a late answer after linking never replaces the tutor opened meanwhile; «Guardar» only touches that one', async () => {
    const { page, a, b, late, refresh, snapshot } = await lateRefresh();
    page.edit(b);
    late.resolve(a);
    await refresh;
    expect(page.editing()?.id).toBe(b.id);

    const before = { a: snapshot(a.id), b: snapshot(b.id) };
    vi.spyOn(TestBed.inject(Confirmation), 'ask').mockResolvedValue(true);
    harness.detectChanges();
    await page.submit();
    await settle();
    expect(snapshot(a.id)).toEqual(before.a); // the other tutor: untouched, children included
    expect(snapshot(b.id).links).toEqual(before.b.links);
    expect(snapshot(b.id).tutor.firstName).toBe(b.firstName);
  }, 20_000);

  it('ROB-001: closing the form while the answer is on its way leaves it closed', async () => {
    const { page, a, late, refresh } = await lateRefresh();
    page.cancel();
    late.resolve(a);
    await refresh;
    expect(page.editing()).toBeNull();
  }, 20_000);

  it('ROB-001 regression: with the same tutor still open, the refresh shows the fresh data (e.g. the linked account)', async () => {
    const { page, a, late, refresh } = await lateRefresh();
    late.resolve({ ...a, accountEmail: 'cuenta.nueva@example.com' });
    await refresh;
    expect(page.editing()?.accountEmail).toBe('cuenta.nueva@example.com');
  }, 20_000);

  it('ROB-001: the tutor opened while another one is being saved stays open, with what was typed', async () => {
    const { page, a, b, late, refresh, db } = await lateRefresh();
    late.resolve(a);
    await refresh;
    const service = TestBed.inject(TutorService);
    const original = service.save.bind(service);
    const gate = deferred<void>();
    vi.spyOn(service, 'save').mockImplementation(async (d) => {
      await gate.promise;
      return original(d);
    });
    vi.spyOn(TestBed.inject(Confirmation), 'ask').mockResolvedValue(true);
    const saving = page.submit();
    page.edit(b);
    const form = (
      page as unknown as { form: { patchValue(v: object): void; value: { address: string } } }
    ).form;
    form.patchValue({ address: 'Escrito mientras se guardaba A' });
    gate.resolve();
    await saving;
    expect(page.editing()?.id).toBe(b.id);
    expect(form.value.address).toBe('Escrito mientras se guardaba A');
    expect(db.tutors.find((t) => t.id === b.id)!.firstName).toBe(b.firstName);
  }, 20_000);
});
