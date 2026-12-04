/** @jest-environment jsdom */
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";

import { Api } from "fetch-run";
import { createApiStore } from "./api";

import { createQuery } from "./query";
import { createListQuery, createReadQuery, createSearchQuery } from "./resource";
import { invalidateQueries, invalidateQuery, resetQueries, store } from "./store";

const apiStore = createApiStore(Api.create("query-test"));

afterEach(() => {
  cleanup();
  resetQueries("query-test");
  resetQueries("other-query-test");
});

test.each(["targeted", "all", "reset"])(
  "%s invalidation restarts a pending initial fetch",
  async (kind) => {
    let resolveOld!: (value: { name: string }) => void;
    const old = new Promise<{ name: string }>((resolve) => {
      resolveOld = resolve;
    });
    const execute = jest
      .fn()
      .mockReturnValueOnce(old)
      .mockResolvedValue({ name: "new" });
    const useSearch = createSearchQuery<"users", { name: string }>(
      "query-test",
      "users",
      execute,
    );
    const { result } = renderHook(() =>
      useSearch(new URLSearchParams({ name: "alice" })),
    );
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    act(() => {
      if (kind === "targeted") invalidateQuery("query-test", "users");
      else if (kind === "all") invalidateQueries("query-test");
      else resetQueries("query-test");
    });
    await waitFor(() => expect(result.current.data).toEqual({ name: "new" }));
    await act(async () => {
      resolveOld({ name: "old" });
      await old;
    });
    expect(result.current.data).toEqual({ name: "new" });
    expect(result.current.isFetching).toBe(false);
    expect(execute).toHaveBeenCalledTimes(2);
  },
);

test("a successful undefined response stays fresh across remounts", async () => {
  const execute = jest.fn(async () => undefined);
  const useSearch = createSearchQuery("query-test", "users", execute);
  const first = renderHook(() => useSearch());
  await waitFor(() => expect(first.result.current.isFetching).toBe(false));
  first.unmount();
  renderHook(() => useSearch());
  expect(execute).toHaveBeenCalledTimes(1);
});

test("captures automatic-fetch failures in query state", async () => {
  const useSearch = createSearchQuery("query-test", "users", async () => {
    throw new Error("offline");
  });

  function Probe() {
    const { error } = useSearch();

    return <output>{error?.message}</output>;
  }

  const { getByText } = render(<Probe />);
  await waitFor(() => expect(getByText("offline")).toBeTruthy());
});

test("keeps search results isolated by their full request URL", async () => {
  const useSearch = createSearchQuery("query-test", "users", async (url) => ({
    url,
  }));

  function Probe({ name }: { name: string }) {
    const { data } = useSearch(new URLSearchParams({ name }));

    return <output data-testid={name}>{data?.url}</output>;
  }

  const { getByTestId } = render(
    <>
      <Probe name="alice" />
      <Probe name="bob" />
    </>,
  );

  await waitFor(() => {
    expect(getByTestId("alice").textContent).toBe("users?name=alice");
    expect(getByTestId("bob").textContent).toBe("users?name=bob");
  });
});

test("normalizes empty search parameters to the route cache key", async () => {
  const execute = jest.fn(async (url: string) => ({ url }));
  const useSearch = createSearchQuery("query-test", "users", execute);

  function Probe({ searchParams }: { searchParams?: URLSearchParams }) {
    const { data } = useSearch(searchParams);

    return (
      <output data-testid={searchParams ? "explicit" : "default"}>
        {data?.url}
      </output>
    );
  }

  const { getByTestId } = render(
    <>
      <Probe />
      <Probe searchParams={new URLSearchParams()} />
    </>,
  );

  await waitFor(() => {
    expect(getByTestId("default").textContent).toBe("users");
    expect(getByTestId("explicit").textContent).toBe("users");
  });
  expect(execute).toHaveBeenCalledTimes(1);
});

test("builds parameterized search URLs before using them as cache keys", async () => {
  const useSearch = createSearchQuery(
    "query-test",
    "organizations/:organizationId/users",
    async (url) => ({ url }),
  );

  function Probe() {
    const { data } = useSearch(new URLSearchParams({ name: "Ada" }), {
      organizationId: "acme",
    });

    return <output>{data?.url}</output>;
  }

  const { getByText } = render(<Probe />);
  await waitFor(() =>
    expect(getByText("organizations/acme/users?name=Ada")).toBeTruthy(),
  );
});

test("setData notifies subscribers and lets the in-flight server response win", async () => {
  let resolve!: (value: { count: number }) => void;
  const request = new Promise<{ count: number }>(res => { resolve = res; });
  const execute = jest.fn(() => request);
  const useQuery = createQuery("query-test", "users/:id", execute);
  const { result } = renderHook(() => useQuery({ id: "a/b" }));
  const peer = renderHook(() => useQuery({ id: "a/b" }));
  const before = store.getState().namespaces["query-test"];
  act(() => apiStore.setData("users/a%2Fb", { count: 2 }));
  expect(peer.result.current.data).toEqual({ count: 2 });
  expect(result.current).not.toHaveProperty("setData");
  expect(result.current.data).toEqual({ count: 2 });
  const after = store.getState().namespaces["query-test"];
  expect(after.errors).toBe(before.errors);
  expect(after.fresh["users/a%2Fb"]).toBe(true);
  expect(after.fetching).toBe(before.fetching);
  expect(after.revision).toBe(before.revision);
  expect(execute).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ count: 10 }); await request; });
  expect(result.current.data).toEqual({ count: 10 });
  expect(result.current.isFetching).toBe(false);
});

test("setData clears existing errors and marks the entry fresh without fetching", async () => {
  const error = new Error("offline");
  const execute = jest.fn(async (): Promise<{ name: string }> => { throw error; });
  const useQuery = createQuery("query-test", "users", execute);
  const first = renderHook(() => useQuery());
  await waitFor(() => expect(first.result.current.error).toBe(error));
  const before = store.getState().namespaces["query-test"];
  act(() => apiStore.setData("users", { name: "local" }));
  expect(first.result.current.data).toEqual({ name: "local" });
  expect(first.result.current.error).toBeNull();
  const after = store.getState().namespaces["query-test"];
  expect(after.fresh.users).toBe(true);
  expect(after.errors.users).toBeNull();
  expect(after.fetching).toBe(before.fetching);
  expect(after.revision).toBe(before.revision);
  expect(execute).toHaveBeenCalledTimes(1);
  first.unmount();
  const second = renderHook(() => useQuery());
  expect(second.result.current.data).toEqual({ name: "local" });
  expect(second.result.current.error).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});

test("setData follows exact search keys and parents without changing fresh sibling entries", async () => {
  const route = "organizations/:organizationId/users";
  const execute = jest.fn(async () => [{ name: "server" }]);
  const useSearch = createSearchQuery("query-test", route, execute);
  const useList = createListQuery("query-test", route, execute);
  const useOtherNamespace = createSearchQuery("other-query-test", route, execute);
  const { result, rerender } = renderHook(
    ({ organizationId, name }) => ({
      search: useSearch(new URLSearchParams({ name }), { organizationId }),
      list: useList({ organizationId: "a/b" }),
      other: useOtherNamespace(new URLSearchParams({ name: "Ada" }), { organizationId: "a/b" }),
    }),
    { initialProps: { organizationId: "a/b", name: "Ada" } },
  );
  await waitFor(() => expect(result.current.search.isFetching).toBe(false));
  act(() => apiStore.setData("organizations/a%2Fb/users?name=Ada", [{ name: "local" }]));
  expect(result.current.search.data).toEqual([{ name: "local" }]);
  expect(result.current.list.data).toEqual([{ name: "server" }]);
  expect(result.current.other.data).toEqual([{ name: "server" }]);
  expect(store.getState().namespaces["query-test"].fresh["organizations/a%2Fb/users?name=Ada"]).toBe(true);
  for (const props of [{ organizationId: "a/b", name: "Grace" }, { organizationId: "second", name: "Grace" }]) {
    rerender(props);
    await waitFor(() => expect(result.current.search.isFetching).toBe(false));
    act(() => apiStore.setData(`organizations/${encodeURIComponent(props.organizationId)}/users?name=${props.name}`, [{ name: props.name }]));
  }
  const data = store.getState().namespaces["query-test"].data;
  expect(data["organizations/a%2Fb/users?name=Ada"]).toEqual([{ name: "local" }]);
  expect(data["organizations/a%2Fb/users?name=Grace"]).toEqual([{ name: "Grace" }]);
  expect(data["organizations/second/users?name=Grace"]).toEqual([{ name: "Grace" }]);
  act(() => apiStore.setData("organizations/a%2Fb/users?name=Ada", [{ name: "original key" }]));
  expect(result.current.search.data).toEqual([{ name: "Grace" }]);
  expect(store.getState().namespaces["query-test"].data["organizations/a%2Fb/users?name=Ada"]).toEqual([{ name: "original key" }]);
});

test("setData targets encoded resource IDs and shares the empty-search key", async () => {
  const execute = async () => ({ name: "server" });
  const useRead = createReadQuery("query-test", "teams/:teamId/users", execute);
  const read = renderHook(({ id }) => useRead(id, { teamId: "a/b" }), { initialProps: { id: "1/2" } });
  await waitFor(() => expect(read.result.current.isFetching).toBe(false));
  act(() => apiStore.setData("teams/a%2Fb/users/1%2F2", { name: "first" }));
  read.rerender({ id: "3?4" });
  await waitFor(() => expect(read.result.current.isFetching).toBe(false));
  act(() => apiStore.setData("teams/a%2Fb/users/3%3F4", { name: "second" }));
  expect(store.getState().namespaces["query-test"].data["teams/a%2Fb/users/1%2F2"]).toEqual({ name: "first" });
  expect(store.getState().namespaces["query-test"].data["teams/a%2Fb/users/3%3F4"]).toEqual({ name: "second" });
  const useList = createListQuery("query-test", "users", async () => [] as { name: string }[]);
  const useSearch = createSearchQuery("query-test", "users", async () => [] as { name: string }[]);
  const queries = renderHook(() => ({ list: useList(), search: useSearch(new URLSearchParams()) }));
  await waitFor(() => expect(queries.result.current.list.isFetching).toBe(false));
  act(() => apiStore.setData("users", [{ name: "local" }]));
  expect(queries.result.current.search.data).toEqual([{ name: "local" }]);
});

test("a seeded entry stays fresh on mount until invalidated or refetched", async () => {
  apiStore.setData("seeded", { name: "local" });
  const execute = jest
    .fn<Promise<{ name: string }>, [string]>()
    .mockResolvedValueOnce({ name: "refetched" })
    .mockResolvedValueOnce({ name: "invalidated" });
  const useQuery = apiStore.createQuery("seeded", execute);
  const first = renderHook(() => useQuery());
  expect(first.result.current.data).toEqual({ name: "local" });
  expect(first.result.current.isFetching).toBe(false);
  expect(first.result.current.isLoading).toBe(false);
  expect(first.result.current.error).toBeNull();
  expect(execute).not.toHaveBeenCalled();

  first.unmount();
  const second = renderHook(() => useQuery());
  expect(second.result.current.data).toEqual({ name: "local" });
  expect(second.result.current.isFetching).toBe(false);
  expect(execute).not.toHaveBeenCalled();

  await act(async () => {
    await second.result.current.refetch();
  });
  expect(second.result.current.data).toEqual({ name: "refetched" });
  expect(execute).toHaveBeenCalledTimes(1);

  act(() => apiStore.invalidate("seeded"));
  await waitFor(() =>
    expect(second.result.current.data).toEqual({ name: "invalidated" }),
  );
  expect(execute).toHaveBeenCalledTimes(2);
});

test("setData(key, undefined) marks the entry fresh until invalidated or refetched", async () => {
  apiStore.setData("seeded-empty", undefined);
  const execute = jest.fn(async () => ({ name: "server" }));
  const useQuery = apiStore.createQuery("seeded-empty", execute);
  const first = renderHook(() => useQuery());
  expect(first.result.current.data).toBeUndefined();
  expect(first.result.current.error).toBeNull();
  expect(first.result.current.isFetching).toBe(false);
  expect(first.result.current.isLoading).toBe(false);
  expect(execute).not.toHaveBeenCalled();

  first.unmount();
  const second = renderHook(() => useQuery());
  expect(second.result.current.data).toBeUndefined();
  expect(execute).not.toHaveBeenCalled();

  act(() => second.result.current.invalidate());
  await waitFor(() =>
    expect(second.result.current.data).toEqual({ name: "server" }),
  );
  expect(execute).toHaveBeenCalledTimes(1);
});

test("setData marks a previously invalidated entry fresh again before mount", async () => {
  const execute = jest.fn(async () => ({ name: "server" }));
  const useQuery = apiStore.createQuery("reseeded", execute);
  const first = renderHook(() => useQuery());
  await waitFor(() => expect(first.result.current.data).toEqual({ name: "server" }));
  first.unmount();

  apiStore.invalidate("reseeded");
  apiStore.setData("reseeded", { name: "fresh-local" });

  const second = renderHook(() => useQuery());
  expect(second.result.current.data).toEqual({ name: "fresh-local" });
  expect(second.result.current.isFetching).toBe(false);
  expect(execute).toHaveBeenCalledTimes(1);
});

test.each(["custom", "read", "list", "search"] as const)(
  "%s transforms the response before caching and leaves setData as a direct write",
  async (kind) => {
    const api = Api.create("query-test");
    const raw = { items: [{ league_id: 7 }], rawOnly: true };
    jest.spyOn(api, "get").mockResolvedValue(raw);
    const apiStore = createApiStore(api);
    const transform = jest.fn((response: typeof raw) => ({
      id: response.items[0].league_id,
    }));
    const route = apiStore.route("teams/:teamId/leagues");
    const useCustom = apiStore.createQuery(
      "teams/:teamId/leagues",
      async () => raw,
      transform,
    );
    const useRead = route.read(transform);
    const useList = route.list(transform);
    const useSearch = route.search(transform);
    const { result } = renderHook(() => {
      const params = { teamId: "a/b" };
      switch (kind) {
        case "custom":
          return useCustom(params);
        case "read":
          return useRead(7, params);
        case "list":
          return useList(params);
        case "search":
          return useSearch(new URLSearchParams({ name: "Premier" }), params);
      }
    });
    const key = `teams/a%2Fb/leagues${kind === "read" ? "/7" : kind === "search" ? "?name=Premier" : ""}`;
    await waitFor(() => expect(result.current.data).toEqual({ id: 7 }));
    expect(store.getState().namespaces["query-test"].data[key]).toEqual({
      id: 7,
    });
    expect(transform).toHaveBeenCalledTimes(1);
    expect(transform).toHaveBeenCalledWith(raw);
    act(() => apiStore.setData(key, { id: 9 }));
    expect(result.current.data).toEqual({ id: 9 });
    expect(transform).toHaveBeenCalledTimes(1);
  },
);

test("empty query responses bypass the transformer and stay fresh", async () => {
  const transform = jest.fn((response: { league_id: number }) => ({
    id: response.league_id,
  }));
  const execute = jest.fn(async () => undefined);
  const useQuery = apiStore.createQuery("empty-leagues", execute, transform);
  const first = renderHook(() => useQuery());
  await waitFor(() => expect(first.result.current.isFetching).toBe(false));
  expect(first.result.current.error).toBeNull();
  expect(first.result.current.data).toBeUndefined();
  expect(store.getState().namespaces["query-test"].data).toHaveProperty(
    "empty-leagues",
    undefined,
  );
  first.unmount();
  const second = renderHook(() => useQuery());
  expect(second.result.current.data).toBeUndefined();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(transform).not.toHaveBeenCalled();
});

test("isLoading stays false during a refetch when cached data is falsy", async () => {
  let resolveRefetch!: (value: unknown) => void;
  const refetchPromise = new Promise((resolve) => {
    resolveRefetch = resolve;
  });
  const execute = jest
    .fn()
    .mockResolvedValueOnce(null)
    .mockReturnValueOnce(refetchPromise);
  const useQuery = apiStore.createQuery("falsy", execute as () => Promise<object>);
  const { result } = renderHook(() => useQuery());
  await waitFor(() => expect(result.current.isFetching).toBe(false));
  expect(result.current.data).toBeNull();
  expect(result.current.isLoading).toBe(false);

  act(() => apiStore.invalidate("falsy"));
  await waitFor(() => expect(result.current.isFetching).toBe(true));
  expect(result.current.isLoading).toBe(false);

  await act(async () => {
    resolveRefetch(0);
    await refetchPromise;
  });
  expect(result.current.data).toBe(0);
  expect(result.current.isLoading).toBe(false);
});

test("useRead prefers explicit id over an extra id property on routeParams", async () => {
  const execute = jest.fn(async (url: string) => ({ url }));
  const useRead = createReadQuery(
    "query-test",
    "organizations/:organizationId/users",
    execute,
  );
  const extraParams = { organizationId: "acme", id: 999 } as {
    organizationId: string;
  };
  const { result } = renderHook(() => useRead(42, extraParams));
  await waitFor(() =>
    expect(result.current.data).toEqual({
      url: "organizations/acme/users/42",
    }),
  );
  expect(execute).toHaveBeenCalledWith("organizations/acme/users/42");
});

test("setData with a new Date instance updates subscribed hooks", async () => {
  const firstDate = new Date("2026-01-01T00:00:00.000Z");
  const secondDate = new Date("2026-02-01T00:00:00.000Z");
  apiStore.setData("clock", firstDate);
  const useClock = apiStore.createQuery("clock", async () => firstDate);
  const { result } = renderHook(() => useClock());
  expect(result.current.data).toBe(firstDate);

  act(() => apiStore.setData("clock", secondDate));
  expect(result.current.data).toBe(secondDate);
});
