import { createQuery, Query } from "./query";
import {
  ExtractRouteParams,
  ResourceId,
  IdWithOptionalRouteParams,
} from "./types";
import { assertValidResourceRoute } from "./utils";

//
// CRUDL
//

// READ
export function createReadQuery<
  R extends string,
  Res extends object,
  Data = Res,
>(
  ns: string,
  route: R,
  execute: (url: string) => Promise<Res | undefined>,
  transform?: (response: Res) => Data,
) {
  assertValidResourceRoute(route);
  type _RouteWithId = `${R}/:id`;
  type _AllParams = ExtractRouteParams<_RouteWithId>;
  type _RouteParams = Omit<_AllParams, "id">;

  const fullRoute = `${route}/:id` as _RouteWithId;

  const useQuery = createQuery<_RouteWithId, Res, Data>(
    ns,
    fullRoute,
    execute,
    transform,
  );

  const useReadQuery = (
    id: ResourceId,
    routeParams: _RouteParams = {} as _RouteParams,
  ) => {
    return useQuery({ ...routeParams, id } as _AllParams);
  };

  return useReadQuery as IdWithOptionalRouteParams<_RouteParams, Query<Data>>;
}

// LIST
export function createListQuery<
  R extends string,
  Res extends object,
  Data = Res,
>(
  ns: string,
  route: R,
  execute: (url: string) => Promise<Res | undefined>,
  transform?: (response: Res) => Data,
) {
  const useQuery = createQuery<R, Res, Data>(ns, route, execute, transform);

  type _RouteParams = ExtractRouteParams<R>;

  function useListQuery(routeParams: _RouteParams = {} as _RouteParams) {
    return useQuery(routeParams);
  }
  type UseListQuery = [keyof _RouteParams] extends [never]
    ? () => Query<Data>
    : (routeParams: _RouteParams) => Query<Data>;
  return useListQuery as UseListQuery;
}

// SEARCH
/**
 * Nonempty search parameters are part of the request URL and cache key. Callers
 * control subsequent searches (for example, by debouncing input and calling
 * refetch).
 */
export function createSearchQuery<
  R extends string,
  Res extends object,
  Data = Res,
>(
  ns: string,
  route: R,
  execute: (url: string) => Promise<Res | undefined>,
  transform?: (response: Res) => Data,
) {
  const useQuery = createQuery<R, Res, Data>(ns, route, execute, transform);

  type _RouteParams = ExtractRouteParams<R>;

  function useSearchQuery(
    searchParams: URLSearchParams = new URLSearchParams(),
    routeParams: _RouteParams = {} as _RouteParams,
  ) {
    return useQuery(routeParams, searchParams);
  }
  type UseSearchQuery = [keyof _RouteParams] extends [never]
    ? (
        searchParams?: URLSearchParams,
        routeParams?: _RouteParams,
      ) => Query<Data>
    : (
        searchParams: URLSearchParams | undefined,
        routeParams: _RouteParams,
      ) => Query<Data>;
  return useSearchQuery as UseSearchQuery;
}
