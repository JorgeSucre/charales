import { InjectionToken } from '@angular/core';

/**
 * Build-time configuration of the frontend: the only place that reads the constants angular.json `define` sets.
 * Everything here is public (it ships in the JavaScript bundle): never a secret.
 *
 *   CHARALES_ENV      production (default, no define) · demo (`--configuration production,demo`) · development (ng serve)
 *   CHARALES_API_URL  where the API is when it is not on the same origin (`servidor` configuration)
 *
 * The environment comes only from the build: never from the hostname, the URL or the browser.
 */
declare const CHARALES_ENV: string | undefined;
declare const CHARALES_API_URL: string | undefined;

export const APP_ENVIRONMENTS = ['production', 'demo', 'development'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

/** Anything missing or unknown is production: a typo must never show demo or development notes to real users. */
export function parseAppEnvironment(value: unknown): AppEnvironment {
  return APP_ENVIRONMENTS.find((env) => env === value) ?? 'production';
}

/** The environment this bundle was built for. Components inject it (tests provide another value). */
export const APP_ENVIRONMENT = new InjectionToken<AppEnvironment>('APP_ENVIRONMENT', {
  providedIn: 'root',
  factory: () => parseAppEnvironment(typeof CHARALES_ENV === 'string' ? CHARALES_ENV : undefined),
});

/**
 * Where the API is when the app is served apart from it (Apache + PM2, DEPLOYMENT.md): set at build time by the
 * `servidor` configuration. Empty = same origin (dev-server proxy, Apache or nginx in front of the API).
 */
export const API_URL = typeof CHARALES_API_URL === 'string' ? CHARALES_API_URL : '';
