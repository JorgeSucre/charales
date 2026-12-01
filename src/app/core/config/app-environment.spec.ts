import { TestBed } from '@angular/core/testing';
import { API_URL, APP_ENVIRONMENT, parseAppEnvironment } from './app-environment';

describe('build configuration (core/config/app-environment.ts)', () => {
  it('accepts exactly production, demo and development', () => {
    expect(parseAppEnvironment('production')).toBe('production');
    expect(parseAppEnvironment('demo')).toBe('demo');
    expect(parseAppEnvironment('development')).toBe('development');
  });

  it('anything else is production: missing, empty, a typo, another case or type', () => {
    for (const value of [undefined, null, '', 'dmeo', 'Demo', ' demo', 'staging', 1, {}])
      expect(parseAppEnvironment(value), String(value)).toBe('production');
  });

  it('the token reads the define of the build: ng test builds with the development configuration', () => {
    // End to end: angular.json `define` → CHARALES_ENV → APP_ENVIRONMENT. The default production build has no
    // define, which is the `undefined` case above.
    expect(TestBed.inject(APP_ENVIRONMENT)).toBe('development');
  });

  it('without a deployment replacement the API is on the same origin', () => {
    expect(API_URL).toBe('');
  });
});
