import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { baseProviders } from '../../app.config';
import { AuthService } from '../../core/auth/auth.service';
import { MockDb } from '../../core/data/mock-db';
import { PortalService } from './portal.service';

/** ROB-010 (docs/auditoria-robustez): the profile is reloaded after saving; what is typed meanwhile is the user's. */
describe('portal profile', () => {
  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [...baseProviders, provideHttpClientTesting()] });
  });
  afterEach(() => vi.restoreAllMocks());

  it('ROB-010: typing while a save and its reload are on their way is not overwritten', async () => {
    await TestBed.inject(AuthService).login('tutor@example.com', 'demo1234');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/portal/profile');
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 600)); // mock latency
      harness.detectChanges();
    };
    await settle();
    const el = harness.routeNativeElement as HTMLElement;
    const type = (value: string) => {
      const address = el.querySelector<HTMLInputElement>('[formcontrolname=address]')!;
      address.value = value;
      address.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const reload = vi.spyOn(TestBed.inject(PortalService), 'profile');
    type('Guardada 1');
    el.querySelector<HTMLButtonElement>('form button[type=submit]')!.click();
    type('Escrita después');
    await settle();
    await settle();
    expect(reload).toHaveBeenCalled();
    expect(TestBed.inject(MockDb).tutors.some((t) => t.address === 'Guardada 1')).toBe(true);
    expect(el.querySelector<HTMLInputElement>('[formcontrolname=address]')!.value).toBe(
      'Escrita después',
    );
  }, 20_000);
});
