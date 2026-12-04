# Changelog

## Unreleased

- Add `apiStore.getData(key: string): unknown` to read a single cache entry directly.
- Replace query hook setters with `apiStore.setData(key: string, data: unknown): void`.
  Writes accept direct values, create missing entries, mark entries fresh,
  clear existing errors for that key, and notify subscribers while preserving
  pending requests. Compute optimistic values before writing; functional updaters
  are no longer supported.
- Query and mutation hooks expose no cache setters; mutation results are unchanged.
- Clear per-key `revision` entries on `invalidateAll()` and `resetAll()` using a
  namespace-level `version` counter.
- Reject trailing slashes and reserved `:id` parameters in `route()` and CRUDL
  resource factories (`read`, `update`, `delete`).
- Fix `useQuery` `isLoading` for falsy cached values (`data === undefined`) and
  compare `data` by reference in the store selector.
- Remove unused `searchParams` from `createMutation`, default `Req` to `void` on
  `route().create()` / `route().update()`, and export `ApiStore`, `Query`,
  `Mutation`, `ResourceId`, `RouteParams`, and `ExtractRouteParams` types.

## 0.1.0

Initial public release:

- Typed React query and mutation hooks for fetch-run 3, including CRUDL helpers.
- Cache identity includes resolved route and nonempty search parameters.
- Explicit route-wide, exact-search, API-wide invalidation and cache reset.
- Shared caches and in-flight requests by API base URL,
  and protection against obsolete responses after invalidation.
- Required route parameters for list, search, read, and mutation hooks.
- Normalized errors and accurate loading state for overlapping mutations.
- React 18/19 support, CommonJS output, declarations, and source maps.

During 0.x development, compatible fixes use patch versions and breaking API
changes use minor versions. Version 1.0.0 will mark the stable API contract.
