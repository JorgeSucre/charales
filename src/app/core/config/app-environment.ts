import { InjectionToken } from '@angular/core';

/**
 * Build-time configuration of the frontend, read only here. Everything is public (it ships in the bundle): no secrets.
 * Two independent axes, each set by ONE kind of angular.json option so configurations compose in any order:
 *
 *   environment (`define` CHARALES_ENV)   production · demo · development (ng serve); a build without it is production
 *   deployment  (`fileReplacements`)      where the API is: deployment.ts (same origin) · deployment.servidor.ts
 *
 * e.g. `production,demo`, `production,servidor`, `production,servidor,demo`. Angular replaces a whole `define` (or
 * `fileReplacements`) object when it merges configurations: never use the other axis' option in a configuration
 * (api/angular-config.test.ts checks it). The environment comes only from the build: never from the hostname, the URL
 * or the browser.
 */
declare const CHARALES_ENV: string | undefined;

export const APP_ENVIRONMENTS = ['production', 'demo', 'development'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

/** Anything missing or unknown is production: a typo must never show demo or development notes to real users. */
export function parseAppEnvironment(value: unknown): AppEnvironment {
  return APP_ENVIRONMENTS.find((env) => env === value) ?? 'production';
}

/**
 * Whether this bundle is a development build (false without a define: the API's esbuild bundle of the domain services).
 * To leave code OUT of production and demo bundles, test the define in the module that holds that code, with this same
 * expression: esbuild folds it there and drops the dead branch (an imported constant is only inlined after that, so its
 * branch stays in the bundle). app.routes.ts and nav.ts do so for the API lab page.
 */
export const IS_DEVELOPMENT_BUILD =
  typeof CHARALES_ENV !== 'undefined' && CHARALES_ENV === 'development';

/** The environment this bundle was built for. Components inject it (tests provide another value). */
export const APP_ENVIRONMENT = new InjectionToken<AppEnvironment>('APP_ENVIRONMENT', {
  providedIn: 'root',
  factory: () => parseAppEnvironment(typeof CHARALES_ENV === 'string' ? CHARALES_ENV : undefined),
});

/** Where the API is: '' = same origin; the `servidor` deployment points it to its own origin (deployment.*.ts). */
export { API_URL } from './deployment';
