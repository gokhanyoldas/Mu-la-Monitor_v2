import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, act, cleanup, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AuthPage } from "@/components/auth/AuthPage";
import { ResetPasswordPage } from "@/components/auth/ResetPasswordPage";
import App from "@/App";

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

type SessionResponse = { data: { session: TestSession | null }; error: null };

const mocks = vi.hoisted(() => ({
  session: null as TestSession | null,
  getSession: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  authStateChangeCallbacks: [] as Array<(event: string, session: TestSession | null) => void>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  isSupabaseClientConfigured: true,
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: vi.fn((callback: (event: string, session: TestSession | null) => void) => {
        mocks.authStateChangeCallbacks.push(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      resetPasswordForEmail: mocks.resetPasswordForEmail,
      updateUser: mocks.updateUser,
      signInWithPassword: mocks.signInWithPassword,
      signUp: mocks.signUp,
      signOut: vi.fn(),
    },
    from: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.in = vi.fn(() => chain);
      chain.gte = vi.fn(() => chain);
      chain.limit = vi.fn(() => chain);
      chain.order = vi.fn(async () => ({ data: [], error: null }));
      chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
      return chain;
    }),
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
  },
}));

vi.mock("@/pages/Index", () => ({
  default: () => <div data-testid="public-index-stub">Public Citizen Dashboard</div>,
}));

vi.mock("@/lib/intelligence-hub", () => ({
  intelligenceHub: { start: vi.fn(), stop: vi.fn() },
}));

vi.mock("@/hooks/useSupabaseRealtimeSync", () => ({
  useSupabaseRealtimeSync: vi.fn(),
}));

const makeSession = (): TestSession => ({
  access_token: "test-access-token",
  token_type: "bearer",
  expires_in: 3600,
  refresh_token: "test-refresh-token",
  user: {
    id: "user-1",
    email: "test@mugla.gov.tr",
    app_metadata: {},
    user_metadata: {},
  },
});

const LocationDisplay = () => {
  const location = useLocation();
  return <div data-testid="current-path">{location.pathname}</div>;
};

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const emitAuthStateChange = (event: string, session: TestSession | null) => {
  act(() => {
    mocks.authStateChangeCallbacks.forEach((callback) => callback(event, session));
  });
};

const renderResetPage = (session: TestSession | null) => {
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
  return render(
    <MemoryRouter initialEntries={["/reset-password"]}>
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/auth" element={<div>auth-route</div>} />
        <Route path="/" element={<div>dashboard-route</div>} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>
  );
};

const fillResetForm = async (password: string, confirm: string) => {
  await fireEvent.change(screen.getByLabelText("YENİ ŞİFRE"), {
    target: { value: password },
  });
  await fireEvent.change(screen.getByLabelText("YENİ ŞİFRE TEKRAR"), {
    target: { value: confirm },
  });
};

const submitResetForm = () =>
  fireEvent.submit(screen.getByRole("form", { name: "Yeni şifre formu" }));

describe("Şifremi unuttum akışı", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = null;
    mocks.authStateChangeCallbacks.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  it("Şifremi unuttum gönderimi başarılıysa tam Türkçe statü mesajını gösterir", async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "user@mugla.gov.tr" },
    });
    await fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "guvenli123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Şifremi unuttum?" }));

    await waitFor(() =>
      expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith("user@mugla.gov.tr", {
        redirectTo: `${window.location.origin}/reset-password`,
      })
    );

    const banner = await screen.findByText(
      "E-posta adresin kayıtlıysa şifre sıfırlama bağlantısı gönderildi. Gelen kutunu ve istenmeyen (spam) klasörünü kontrol et."
    );
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).not.toHaveAttribute("role", "alert");
  });

  it("e-posta boşsa sıfırlama çağrısı yapmaz ve satır içi hata gösterir", async () => {
    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Şifremi unuttum?" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Lütfen e-posta adresinizi girin.");
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("geçersiz e-posta formatında sıfırlama çağrısı yapmaz", async () => {
    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "bu-degil" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Şifremi unuttum?" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Geçerli bir e-posta adresi girin.");
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("gönderimi sırasında düğme Gönderiliyor... olur ve ana form gönderimini engeller", async () => {
    const pending = deferred<{ data: {}; error: null }>();
    mocks.resetPasswordForEmail.mockReturnValue(pending.promise);

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "user@mugla.gov.tr" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Şifremi unuttum?" }));

    const submitting = await screen.findByRole("button", { name: "Gönderiliyor..." });
    expect(submitting).toBeDisabled();
    const submitButton = within(screen.getByRole("form", { name: "Giriş formu" })).getByRole(
      "button",
      { name: "GİRİŞ YAP" }
    );
    expect(submitButton).toBeDisabled();

    await act(async () => {
      pending.resolve({ data: {}, error: null });
    });

    expect(await screen.findByText(/E-posta adresin kayıtlıysa/)).toBeInTheDocument();
  });

  it("Supabase hatası mevcut Türkçe eşlemeyle gösterilir", async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: new Error("User already registered"),
    });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "user@mugla.gov.tr" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Şifremi unuttum?" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Bu e-posta adresiyle bir hesap zaten var. Giriş yapmayı deneyin.");
  });

  it("kayıt onayı yeni hesap oluşturdu iddiasında değildir", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "KAYIT OL" }));
    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "yeni@mugla.gov.tr" },
    });
    await fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "guvenli123" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Kayıt formu" }));

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "Doğrulama bağlantısı gönderildi. Bu e-postayla zaten bir hesabın varsa Giriş Yap sekmesini kullan."
    );
    expect(status).not.toHaveTextContent("Kayıt oluşturuldu");
  });

  it("kayıt açıkça zaten kayıtlıysa nötr duyuru yerine eşleşmiş hata gösterilir", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: new Error("User already registered"),
    });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "KAYIT OL" }));
    await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
      target: { value: "mevcut@mugla.gov.tr" },
    });
    await fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "guvenli123" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Kayıt formu" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Bu e-posta adresiyle bir hesap zaten var. Giriş yapmayı deneyin.");
    expect(screen.queryByText(/Doğrulama bağlantısı gönderildi/)).not.toBeInTheDocument();
  });
});

describe("/reset-password", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authStateChangeCallbacks.length = 0;
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, "", "/reset-password");
  });

  it("uyuşmayan şifrelerde updateUser çağırmaz ve satır içi hata gösterir", async () => {
    renderResetPage(makeSession());

    const form = await screen.findByRole("form", { name: "Yeni şifre formu" });
    await fillResetForm("guvenli123", "eski4567");
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Şifreler eşleşmiyor.");
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("6 karakterden kısa şifrede updateUser çağırmaz ve satır içi hata gösterir", async () => {
    renderResetPage(makeSession());

    const form = await screen.findByRole("form", { name: "Yeni şifre formu" });
    await fillResetForm("abc", "abc");
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Şifre en az 6 karakter olmalıdır.");
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("Supabase zayıf şifre hatasını Türkçe eşlemeyle gösterir", async () => {
    mocks.updateUser.mockResolvedValue({
      data: null,
      error: new Error("Auth weak password"),
    });

    renderResetPage(makeSession());

    const form = await screen.findByRole("form", { name: "Yeni şifre formu" });
    await fillResetForm("yeni123", "yeni123");
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Şifre en az 6 karakter olmalıdır.");
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "yeni123" });
  });

  it("geçerli yeni şifrede updateUser çağırır, tam başarı mesajını gösterir ve /auth'a yönlendirir", async () => {
    mocks.updateUser.mockResolvedValue({ data: {}, error: null });

    renderResetPage(makeSession());

    const form = await screen.findByRole("form", { name: "Yeni şifre formu" });
    await fillResetForm("yeni12345", "yeni12345");
    fireEvent.submit(form);

    await waitFor(() =>
      expect(mocks.updateUser).toHaveBeenCalledWith({ password: "yeni12345" })
    );
    expect(
      await screen.findByText("Şifren güncellendi. Artık yeni şifrenle giriş yapabilirsin.")
    ).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByTestId("current-path")).toHaveTextContent("/auth"),
      { timeout: 4000 }
    );
  });

  it("PASSWORD_RECOVERY oturumu gelene kadar form kaymaz ve oturum gelince formu gösterir", async () => {
    const pending = deferred<SessionResponse>();
    mocks.getSession.mockImplementation(() => pending.promise);
    window.history.replaceState({}, "", "/reset-password#access_token=recovery-token");

    render(
      <MemoryRouter initialEntries={["/reset-password"]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/auth" element={<div>auth-route</div>} />
          <Route path="/" element={<div>dashboard-route</div>} />
        </Routes>
        <LocationDisplay />
      </MemoryRouter>
    );

    // İlk getSession yanıtı gelmeden recovery olayı oturumu kurar.
    await act(async () => {
      emitAuthStateChange("PASSWORD_RECOVERY", makeSession());
    });

    // Gecikmiş boş getSession yanıtı recovery oturumunu ezmemeli.
    await act(async () => {
      pending.resolve({ data: { session: null }, error: null });
    });

    expect(await screen.findByRole("form", { name: "Yeni şifre formu" })).toBeInTheDocument();
    expect(screen.queryByText("dashboard-route")).not.toBeInTheDocument();
    expect(screen.queryByText(/Bağlantı geçersiz/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("current-path")).toHaveTextContent("/reset-password");
  });

  it("oturum yoksa geçersiz bağlantı paneli gösterir ve form vermez", async () => {
    renderResetPage(null);

    expect(
      await screen.findByText(/Bağlantı geçersiz veya süresi dolmuş/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Yeni şifre formu" })
    ).not.toBeInTheDocument();
  });
});

describe("App /reset-password rotası", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = null;
    mocks.authStateChangeCallbacks.length = 0;
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    window.history.replaceState({}, "", "/reset-password");
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, "", "/");
  });

  const renderApp = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    );
  };

  it("oturumlu recovery kullanıcısı için sıfırlama formunu gösterir", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: makeSession() }, error: null });

    renderApp();

    expect(
      await screen.findByRole("form", { name: "Yeni şifre formu" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Giriş formu" })
    ).not.toBeInTheDocument();
  });

  it("oturum yoksa giriş formu yerine geçersiz bağlantı panelini gösterir", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });

    renderApp();

    expect(
      await screen.findByText(/Bağlantı geçersiz veya süresi dolmuş/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Yeni şifre formu" })
    ).not.toBeInTheDocument();
  });

  it("recovery oturumuyla /reset-password /auth'a atlamaz", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: makeSession() }, error: null });
    window.history.replaceState({}, "", "/reset-password#access_token=recovery-token");

    renderApp();

    expect(
      await screen.findByRole("form", { name: "Yeni şifre formu" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Giriş formu" })
    ).not.toBeInTheDocument();
    expect(window.location.pathname).toBe("/reset-password");
  });
});