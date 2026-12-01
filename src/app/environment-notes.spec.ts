import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { baseProviders } from './app.config';
import { AuthService } from './core/auth/auth.service';
import { APP_ENVIRONMENT, APP_ENVIRONMENTS, AppEnvironment } from './core/config/app-environment';

/**
 * What each build shows about where it runs. The header never carries an environment badge (a product look in
 * presentations); a demo build says so discreetly on the login screen; production says nothing; the development
 * note about the reset link only appears in development.
 */
const DEMO_NOTE = 'Instalación de demostración con datos ficticios.';
const DEV_NOTE = 'Desarrollo: con MAIL_CONSOLE=true, la API imprime el enlace en su consola.';

for (const env of APP_ENVIRONMENTS)
  describe(`environment notes: ${env} build`, () => {
    beforeEach(() => {
      sessionStorage.clear();
      TestBed.configureTestingModule({
        providers: [
          ...baseProviders,
          provideHttpClientTesting(),
          { provide: APP_ENVIRONMENT, useValue: env satisfies AppEnvironment },
        ],
      });
    });

    async function page(url: string): Promise<HTMLElement> {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(url);
      await new Promise((r) => setTimeout(r, 600)); // mock latency
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();
      return harness.fixture.nativeElement as HTMLElement;
    }

    it(`login screen: the demo note ${env === 'demo' ? 'is there' : 'is not there'}`, async () => {
      const text = (await page('/login')).textContent!;
      expect(text.includes(DEMO_NOTE)).toBe(env === 'demo');
      expect(text).not.toContain('Entorno demo');
    });

    it(`forgot password: the development note ${env === 'development' ? 'is there' : 'is not there'}`, async () => {
      const text = (await page('/forgot-password')).textContent!;
      expect(text.includes(DEV_NOTE)).toBe(env === 'development');
      expect(text).not.toContain('consola del navegador');
    });

    it(`the API lab page (/admin/api) ${env === 'development' ? 'exists' : 'does not exist'}: route and menu`, async () => {
      await TestBed.inject(AuthService).login('admin@example.com', 'demo1234');
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/admin/api');
      await new Promise((r) => setTimeout(r, 600)); // mock latency
      harness.detectChanges();
      const el = harness.fixture.nativeElement as HTMLElement;
      const url = TestBed.inject(Router).url;
      const menu = [...el.querySelectorAll('#nav-links a')].map((a) => a.textContent!.trim());
      if (env === 'development') {
        expect(url).toBe('/admin/api');
        expect(menu).toContain('Datos desde la API');
      } else {
        // The route does not match in this build: '**' sends to the start page, which sends to the role's home.
        expect(url).not.toBe('/admin/api');
        expect(el.textContent).not.toContain('Datos desde la API');
        expect(menu).not.toContain('Datos desde la API');
      }
    });

    it('the header has no environment badge, and the rest of it is unchanged', async () => {
      await TestBed.inject(AuthService).login('admin@example.com', 'demo1234');
      const el = await page('/admin');
      const header = el.querySelector<HTMLElement>('header.topbar')!;
      expect(header).not.toBeNull();
      expect(header.textContent).not.toMatch(/entorno|demo/i);
      expect(header.querySelector('.env-indicator')).toBeNull();
      expect(header.querySelector('img[src="brand/CHCH23logo.webp"]')).not.toBeNull();
      expect(header.querySelector('.user-menu')).not.toBeNull();
    });
  });
