import { executeQuery, invalidateQuery, resetQueries, setQueryData, store } from "./store";

function deferred<T>() {
  let reject!: (reason?: unknown) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}

afterEach(() => resetQueries("store-test"));

test("route invalidation ignores obsolete search responses without touching siblings", async () => {
  const old = deferred<object>();
  const stale = executeQuery(
    "store-test",
    "users?name=alice",
    () => old.promise,
  );
  await executeQuery("store-test", "usersettings", async () => ({ ok: true }));
  await executeQuery("store-test", "users/1", async () => ({ ok: true }));
  invalidateQuery("store-test", "users");
  await executeQuery("store-test", "users?name=alice", async () => ({
    current: true,
  }));
  old.resolve({ current: false });
  await stale;
  const state = store.getState().namespaces["store-test"];
  expect(state.data["users?name=alice"]).toEqual({ current: true });
  expect(state.fresh.usersettings).toBe(true);
  expect(state.fresh["users/1"]).toBe(true);
});

test("shares one in-flight promise for a namespace and cache key", async () => {
  const request = deferred<{ id: number }>();
  const run = jest.fn(() => request.promise);

  const first = executeQuery("store-test", "users", run);
  const second = executeQuery("store-test", "users", run);

  expect(second).toBe(first);
  expect(run).toHaveBeenCalledTimes(1);
  request.resolve({ id: 1 });
  await expect(first).resolves.toBeUndefined();
  expect(store.getState().namespaces["store-test"].data.users).toEqual({
    id: 1,
  });
});

test("stores a normalized Error and shares request failure", async () => {
  const request = deferred<never>();
  const first = executeQuery("store-test", "users", () => request.promise);
  const second = executeQuery("store-test", "users", () => request.promise);

  request.reject("offline");
  await expect(first).rejects.toThrow("offline");
  await expect(second).rejects.toThrow("offline");
  expect(store.getState().namespaces["store-test"].errors.users).toBeInstanceOf(
    Error,
  );
});

test("ignores a completion that predates targeted invalidation", async () => {
  const oldRequest = deferred<{ id: string }>();
  const newRequest = deferred<{ id: string }>();
  const run = jest
    .fn()
    .mockReturnValueOnce(oldRequest.promise)
    .mockReturnValueOnce(newRequest.promise);

  const oldFlight = executeQuery("store-test", "users", run);
  invalidateQuery("store-test", "users");
  const newFlight = executeQuery("store-test", "users", run);

  expect(run).toHaveBeenCalledTimes(2);
  oldRequest.resolve({ id: "old" });
  await oldFlight;
  expect(store.getState().namespaces["store-test"].data.users).toBeUndefined();

  newRequest.resolve({ id: "new" });
  await newFlight;
  expect(store.getState().namespaces["store-test"].data.users).toEqual({
    id: "new",
  });
});

test("ignores a completion that predates reset", async () => {
  const oldRequest = deferred<{ id: string }>();
  const newRequest = deferred<{ id: string }>();
  const run = jest
    .fn()
    .mockReturnValueOnce(oldRequest.promise)
    .mockReturnValueOnce(newRequest.promise);

  const oldFlight = executeQuery("store-test", "users", run);
  resetQueries("store-test");
  const newFlight = executeQuery("store-test", "users", run);

  expect(run).toHaveBeenCalledTimes(2);
  oldRequest.resolve({ id: "old" });
  await oldFlight;
  expect(store.getState().namespaces["store-test"].data.users).toBeUndefined();

  newRequest.resolve({ id: "new" });
  await newFlight;
  expect(store.getState().namespaces["store-test"].data.users).toEqual({
    id: "new",
  });
});

test.each(["resolve", "reject"] as const)(
  "optimistic writes preserve pending requests and their %s outcome",
  async (outcome) => {
    const request = deferred<{ id: string }>();
    const run = jest.fn(() => request.promise);
    const flight = executeQuery("store-test", "users", run);
    const before = store.getState().namespaces["store-test"];
    setQueryData("store-test", "users", { id: "optimistic" });
    const optimistic = store.getState().namespaces["store-test"];
    expect(optimistic.data.users).toEqual({ id: "optimistic" });
    expect(optimistic.fetching.users).toBe(true);
    expect(optimistic.fetching).toBe(before.fetching);
    expect(optimistic.errors).toBe(before.errors);
    expect(optimistic.fresh.users).toBe(true);
    expect(optimistic.revision).toBe(before.revision);
    expect(executeQuery("store-test", "users", run)).toBe(flight);
    expect(run).toHaveBeenCalledTimes(1);

    if (outcome === "resolve") {
      request.resolve({ id: "server" });
      await flight;
    } else {
      request.reject(new Error("server failure"));
      await expect(flight).rejects.toThrow("server failure");
    }
    const state = store.getState().namespaces["store-test"];
    expect(state.data.users).toEqual({
      id: outcome === "resolve" ? "server" : "optimistic",
    });
    expect(state.errors.users).toEqual(
      outcome === "resolve" ? null : new Error("server failure"),
    );
    expect(state.fetching.users).toBe(false);
  },
);

test("resetQueries clears revision keys and increments namespace version", async () => {
  await executeQuery("store-test", "users/42", async () => ({ id: 42 }));
  invalidateQuery("store-test", "users/42");
  const versionBefore = store.getState().namespaces["store-test"].version;
  expect(store.getState().namespaces["store-test"].revision).toEqual({
    "users/42": 1,
  });

  resetQueries("store-test");

  const state = store.getState().namespaces["store-test"];
  expect(state.data).toEqual({});
  expect(state.revision).toEqual({});
  expect(state.version).toBe(versionBefore + 1);
});
