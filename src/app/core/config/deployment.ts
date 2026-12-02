/**
 * Where this build is deployed. Default: the API on the same origin as the app (Apache or nginx in front of it, or
 * the dev-server proxy). A deployment where the API has its own origin swaps this file for its own with angular.json
 * `fileReplacements` (deployment.servidor.ts): deployment configurations use fileReplacements and environment
 * configurations use `define`, so `production,servidor,demo` keeps both, in any order.
 */
export const API_URL = '';
