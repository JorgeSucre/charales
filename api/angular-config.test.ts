/**
 * angular.json build configurations compose (src/app/core/config/app-environment.ts). Angular merges configurations by
 * replacing each option whole: two configurations that both set `define` (or both `fileReplacements`) lose one of
 * them when combined — `production,servidor,demo` used to lose the API URL. So each axis owns one option:
 * environment → `define` (only CHARALES_ENV), deployment → `fileReplacements` (only src/app/core/config/deployment.ts).
 * Repository configuration, not the API: it lives here because this is the Node suite the CI runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

interface BuildConfiguration {
  define?: Record<string, string>;
  fileReplacements?: { replace: string; with: string }[];
}
const angular = JSON.parse(readFileSync('angular.json', 'utf8')) as {
  projects: Record<
    string,
    { architect: { build: { configurations: Record<string, BuildConfiguration> } } }
  >;
};
const configurations = Object.entries(
  Object.values(angular.projects)[0]!.architect.build.configurations,
);
const DEPLOYMENT = 'src/app/core/config/deployment.ts';

test('no configuration sets both axes: define (environment) and fileReplacements (deployment)', () => {
  for (const [name, c] of configurations)
    assert.ok(!(c.define && c.fileReplacements), `${name} usa define y fileReplacements a la vez`);
});

test('define only sets CHARALES_ENV, to its own name (production, demo, development)', () => {
  const environments = configurations.filter(([, c]) => c.define);
  assert.deepEqual(environments.map(([name]) => name).sort(), [
    'demo',
    'development',
    'production',
  ]);
  for (const [name, c] of environments) {
    assert.deepEqual(Object.keys(c.define!), ['CHARALES_ENV'], name);
    assert.equal(c.define!['CHARALES_ENV'], `'${name}'`, name);
  }
});

test('fileReplacements only swap the deployment file, for one that exists', () => {
  const deployments = configurations.filter(([, c]) => c.fileReplacements);
  assert.deepEqual(
    deployments.map(([name]) => name),
    ['servidor'],
  );
  for (const [name, c] of deployments)
    for (const r of c.fileReplacements!) {
      assert.equal(r.replace, DEPLOYMENT, name);
      assert.match(r.with, /^src\/app\/core\/config\/deployment\.[a-z]+\.ts$/, name);
      assert.ok(existsSync(r.with), `${name}: no existe ${r.with}`);
    }
});

test('the npm build scripts name configurations that exist', () => {
  const scripts = (
    JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
  ).scripts;
  const names = new Set(configurations.map(([name]) => name));
  for (const [script, command] of Object.entries(scripts)) {
    const used = /ng build --configuration (\S+)/.exec(command)?.[1];
    if (used) for (const c of used.split(',')) assert.ok(names.has(c), `${script}: ${c}`);
  }
});
