// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from "vitest";
import {
  createSession,
  getSession,
  deleteSession,
  verifySession,
} from "../auth";

vi.mock("server-only", () => ({}));

const { mockCookieStore } = vi.hoisted(() => ({
  mockCookieStore: {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mockCookieStore),
}));

const COOKIE_NAME = "auth-token";

function makeRequest(token?: string) {
  return {
    cookies: {
      get: vi.fn((name: string) =>
        token && name === COOKIE_NAME ? { value: token } : undefined
      ),
    },
  } as any;
}

async function issueToken(userId = "user-1", email = "user@example.com") {
  await createSession(userId, email);
  return mockCookieStore.set.mock.calls.at(-1)![1] as string;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createSession", () => {
  test("stores a signed token in the auth cookie", async () => {
    await createSession("user-1", "user@example.com");

    expect(mockCookieStore.set).toHaveBeenCalledTimes(1);
    const [name, token, options] = mockCookieStore.set.mock.calls[0];
    expect(name).toBe(COOKIE_NAME);
    expect(typeof token).toBe("string");
    expect(token.split(".")).toHaveLength(3);
    expect(options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  });

  test("sets an expiry roughly 7 days out", async () => {
    const before = Date.now();
    await createSession("user-1", "user@example.com");

    const { expires } = mockCookieStore.set.mock.calls[0][2];
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const delta = (expires as Date).getTime() - before;
    expect(delta).toBeGreaterThan(sevenDays - 5000);
    expect(delta).toBeLessThanOrEqual(sevenDays + 5000);
  });

  test("issues a token whose payload round-trips through getSession", async () => {
    const token = await issueToken("user-42", "round@trip.com");
    mockCookieStore.get.mockReturnValue({ value: token });

    const session = await getSession();
    expect(session).toMatchObject({
      userId: "user-42",
      email: "round@trip.com",
    });
  });
});

describe("getSession", () => {
  test("returns null when no cookie is present", async () => {
    mockCookieStore.get.mockReturnValue(undefined);
    expect(await getSession()).toBeNull();
  });

  test("returns the payload for a valid token", async () => {
    const token = await issueToken("user-7", "valid@example.com");
    mockCookieStore.get.mockReturnValue({ value: token });

    const session = await getSession();
    expect(session?.userId).toBe("user-7");
    expect(session?.email).toBe("valid@example.com");
  });

  test("returns null for a malformed or tampered token", async () => {
    mockCookieStore.get.mockReturnValue({ value: "not.a.jwt" });
    expect(await getSession()).toBeNull();
  });
});

describe("deleteSession", () => {
  test("deletes the auth cookie", async () => {
    await deleteSession();
    expect(mockCookieStore.delete).toHaveBeenCalledWith(COOKIE_NAME);
  });
});

describe("verifySession", () => {
  test("returns null when the request has no auth cookie", async () => {
    expect(await verifySession(makeRequest())).toBeNull();
  });

  test("returns the payload for a request with a valid token", async () => {
    const token = await issueToken("req-user", "req@example.com");

    const session = await verifySession(makeRequest(token));
    expect(session?.userId).toBe("req-user");
    expect(session?.email).toBe("req@example.com");
  });

  test("returns null for a request with an invalid token", async () => {
    expect(await verifySession(makeRequest("garbage.token.value"))).toBeNull();
  });
});
