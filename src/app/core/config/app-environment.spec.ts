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

  it('a build without CHARALES_ENV (the default production build, and these tests) is production', () => {
    expect(TestBed.inject(APP_ENVIRONMENT)).toBe('production');
  });

  it('without CHARALES_API_URL the API is on the same origin', () => {
    expect(API_URL).toBe('');
  });
});
