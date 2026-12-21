import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, act, waitFor, cleanup } from "@testing-library/react";

import { AuthProvider, useAuth } from "@/hooks/useAuth";

type TestSession = {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  user: {
    id: string;
    email: string;
    app_metadata: Record<string, unknown>;
    user_metadata: Record<string, unknown>;
  };
};

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  callbacks: [] as Array<(event: string, session: TestSession | null) => void>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: vi.fn((callback: (event: string, session: TestSession | null) => void) => {
        mocks.callbacks.push(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(),
    },
  },
}));

const makeSession = (role: string): TestSession => ({
  access_token: "test-access-token",
  token_type: "bearer",
  expires_in: 3600,
  refresh_token: "test-refresh-token",
  user: {
    id: "user-1",
    email: "test@mugla.gov.tr",
    app_metadata: { role },
    user_metadata: {},
  },
});

const Probe = () => {
  const { role, canManageData, canRunAdminActions, isAuthenticated, isGuest } = useAuth();
  return (
    <>
      <span data-testid="role">{role}</span>
      <span data-testid="can-manage">{String(canManageData)}</span>
      <span data-testid="can-admin">{String(canRunAdminActions)}</span>
      <span data-testid="auth">{String(isAuthenticated)}</span>
      <span data-testid="guest">{String(isGuest)}</span>
    </>
  );
};

const emit = (event: string, session: TestSession | null) => {
  act(() => {
    mocks.callbacks.forEach((callback) => callback(event, session));
  });
};

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe("AuthProvider role/session güncellemeleri", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.callbacks.length = 0;
    localStorage.clear();
    mocks.getSession.mockResolvedValue({ data: { session: makeSession("user") }, error: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("SIGNED_IN, TOKEN_REFRESHED ve USER_UPDATED ile role ve yetki güncellenir", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("user"));
    expect(screen.getByTestId("can-manage")).toHaveTextContent("false");
    expect(screen.getByTestId("can-admin")).toHaveTextContent("false");

    emit("SIGNED_IN", makeSession("admin"));
    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("admin"));
    expect(screen.getByTestId("can-manage")).toHaveTextContent("true");
    expect(screen.getByTestId("can-admin")).toHaveTextContent("true");

    emit("TOKEN_REFRESHED", makeSession("analyst"));
    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("analyst"));
    expect(screen.getByTestId("can-manage")).toHaveTextContent("true");
    expect(screen.getByTestId("can-admin")).toHaveTextContent("false");

    emit("USER_UPDATED", makeSession("user"));
    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("user"));
    expect(screen.getByTestId("can-manage")).toHaveTextContent("false");
    expect(screen.getByTestId("can-admin")).toHaveTextContent("false");
  });

  it("PASSWORD_RECOVERY oturumu sonrası gecikmiş boş getSession oturumu silmez", async () => {
    const pending = deferred<{ data: { session: TestSession | null }; error: null }>();
    mocks.getSession.mockImplementation(() => pending.promise);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await act(async () => {
      emit("PASSWORD_RECOVERY", makeSession("admin"));
    });
    await act(async () => {
      pending.resolve({ data: { session: null }, error: null });
    });

    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("admin"));
    expect(screen.getByTestId("auth")).toHaveTextContent("true");
  });

  it("misafir modunda yönetici yetkileri yok", async () => {
    localStorage.setItem("mugla-guest", "true");
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId("role")).toHaveTextContent("guest"));
    expect(screen.getByTestId("can-manage")).toHaveTextContent("false");
    expect(screen.getByTestId("can-admin")).toHaveTextContent("false");
    expect(screen.getByTestId("auth")).toHaveTextContent("false");
  });
});