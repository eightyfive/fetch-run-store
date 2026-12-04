import { RouteParams, TransformedResponse } from "./types";

export function assertValidResourceRoute(route: string): void {
  if (route.endsWith("/")) {
    throw new Error(`Invalid route "${route}": trailing slash is not allowed`);
  }
  if (/(?:^|\/):id(?:\/|$)/.test(route)) {
    throw new Error(
      `Invalid route "${route}": ":id" is a reserved route parameter`,
    );
  }
}

export function buildRoute(route: string, routeParams: RouteParams) {
  return route.replace(/:([^/]+)/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(routeParams, name)
      ? encodeURIComponent(String(routeParams[name]))
      : placeholder,
  );
}

export function transformResponse<Res, Data = Res>(
  response: Res,
  transform?: (response: Exclude<Res, void>) => Data,
): TransformedResponse<Res, Data> {
  if (response !== undefined && transform) {
    return transform(response as Exclude<Res, void>);
  }
  // Without a transformer Data defaults to Res; empty bodies pass through.
  return response as TransformedResponse<Res, Data>;
}
