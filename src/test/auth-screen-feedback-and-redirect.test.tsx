import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AuthPage } from "@/components/auth/AuthPage";
import App from "@/App";

type TestSession = {
  access_token: string;
  user: {
    id: string;
    email: string;
    app_metadata: Record<string, unknown>;
    user_metadata: Record<string, unknown>;
  };
};

const mocks = vi.hoisted(() => ({
  session: null as TestSession | null,
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  isSupabaseClientConfigured: true,
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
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
  user: {
    id: "user-1",
    email: "test@mugla.gov.tr",
    app_metadata: {},
    user_metadata: {},
  },
});

const fillForm = async (email: string, password: string) => {
  await fireEvent.change(screen.getByPlaceholderText("ornek@email.com"), {
    target: { value: email },
  });
  await fireEvent.change(screen.getByPlaceholderText("••••••••"), {
    target: { value: password },
  });
};

const submitForm = (mode: "login" | "register") => {
  const form = screen.getByRole("form", {
    name: mode === "login" ? "Giriş formu" : "Kayıt formu",
  });
  return fireEvent.submit(form);
};

const switchMode = (mode: "login" | "register") => {
  fireEvent.click(screen.getByRole("button", { name: mode === "login" ? "GİRİŞ YAP" : "KAYIT OL" }));
};

describe("AuthPage satır içi geri bildirim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = null;
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
  });

  it("yanlş şifrede form içinde kırmızı role=alert hatası gösterir", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: "Invalid login credentials" },
    });
    const onAuthenticated = vi.fn();

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={onAuthenticated} />);

    await fillForm("user@mugla.gov.tr", "yanlis-sifre");
    await submitForm("login");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("E-posta veya şifre hatalı");
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("doğrulanmamış e-posta hatasını Türkçe satır içi bannerda gösterir", async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: "Email not confirmed" },
    });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fillForm("user@mugla.gov.tr", "guvenli123");
    await submitForm("login");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/henüz doğrulanmamış/i);
    expect(alert).toHaveTextContent(/doğrulama bağlantısına tıkla/i);
  });

  it("kayıt sonucu session döndürmezse tam Türkçe onay bandını gösterir ve otomatik giriş yapmaz", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });
    const onAuthenticated = vi.fn();

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={onAuthenticated} />);

    switchMode("register");
    await fillForm("yeni@mugla.gov.tr", "guvenli123");
    await submitForm("register");

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "Doğrulama bağlantısı gönderildi. Bu e-postayla zaten bir hesabın varsa Giriş Yap sekmesini kullan."
    );
    expect(status).not.toHaveTextContent("Kayıt oluşturuldu");
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(mocks.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "yeni@mugla.gov.tr",
        password: "guvenli123",
      })
    );
  });

  it("kayıt sonucu session döndürürse onAuthenticated'i çağırır (otomatik yönlendirme)", async () => {
    const session = makeSession();
    mocks.signUp.mockResolvedValue({
      data: { user: { id: "user-1" }, session },
      error: null,
    });
    const onAuthenticated = vi.fn();

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={onAuthenticated} />);

    switchMode("register");
    await fillForm("yeni@mugla.gov.tr", "guvenli123");
    await submitForm("register");

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(session));
  });

  it("giriş sırasında yükleme durumunda butonu kapatır ve yükleme metnini gösterir", async () => {
    let resolveSignIn!: (value: unknown) => void;
    mocks.signInWithPassword.mockImplementation(
      () => new Promise((resolve) => { resolveSignIn = resolve; })
    );

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    await fillForm("user@mugla.gov.tr", "guvenli123");
    const form = screen.getByRole("form", { name: "Giriş formu" });
    fireEvent.submit(form);

    const loadingButton = await within(form).findByRole("button", {
      name: "Giriş yapılıyor...",
    });
    expect(loadingButton).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Giriş yapılıyor..." })).toBeDisabled();

    resolveSignIn({ data: { session: makeSession() }, error: null });

    await waitFor(() =>
      expect(within(form).getByRole("button", { name: "GİRİŞ YAP" })).toBeEnabled()
    );
    expect(screen.queryByRole("button", { name: "Giriş yapılıyor..." })).not.toBeInTheDocument();
  });

  it("zaten kayıtlı e-posta hatasını satır içi bannerda gösterir", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered" },
    });

    render(<AuthPage onAuth={vi.fn()} onAuthenticated={vi.fn()} />);

    switchMode("register");
    await fillForm("var@mugla.gov.tr", "guvenli123");
    await submitForm("register");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Bu e-posta adresiyle bir hesap zaten var. Giriş yapmayı deneyin.");
  });
});

describe("App auth akışı ve yönlendirme", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session = null;
    window.history.replaceState({}, "", "/auth");
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
  });

  const renderApp = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    );
  };

  it("giriş başarılıysa /auth'tan dashboard'a dönüp oturumu uygular", async () => {
    const session = makeSession();
    mocks.signInWithPassword.mockResolvedValue({ data: { session }, error: null });

    renderApp();

    await screen.findByRole("form", { name: "Giriş formu" });
    await fillForm("test@mugla.gov.tr", "guvenli123");
    fireEvent.submit(screen.getByRole("form", { name: "Giriş formu" }));

    await waitFor(() => expect(screen.getByTestId("public-index-stub")).toBeInTheDocument());
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.queryByRole("button", { name: "Giriş yapılıyor..." })).not.toBeInTheDocument();
  });

  it("redirect parametresi doluysa giriş sonrası orijinal alana döner", async () => {
    const session = makeSession();
    window.history.replaceState({}, "", "/auth?redirect=%2Fvatandas");
    expect(window.location.search).toBe("?redirect=%2Fvatandas");
    mocks.signInWithPassword.mockResolvedValue({ data: { session }, error: null });

    renderApp();

    await screen.findByRole("form", { name: "Giriş formu" });
    await fillForm("test@mugla.gov.tr", "guvenli123");
    fireEvent.submit(screen.getByRole("form", { name: "Giriş formu" }));

    await waitFor(() => expect(screen.getByTestId("public-index-stub")).toBeInTheDocument());
    await waitFor(() => expect(window.location.pathname).toBe("/vatandas"));
  });

  it("açık redirect (//evil) parametresini reddeder ve dashboard'a döner", async () => {
    const session = makeSession();
    window.history.replaceState({}, "", "/auth?redirect=%2F%2Fevil.example");
    mocks.signInWithPassword.mockResolvedValue({ data: { session }, error: null });

    renderApp();

    await screen.findByRole("form", { name: "Giriş formu" });
    await fillForm("test@mugla.gov.tr", "guvenli123");
    fireEvent.submit(screen.getByRole("form", { name: "Giriş formu" }));

    await waitFor(() => expect(screen.getByTestId("public-index-stub")).toBeInTheDocument());
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("oturumu geçerli olan kullanıcı /auth'a gelince giriş ekranında takılı kalmaz", async () => {
    const session = makeSession();
    mocks.session = session;
    mocks.getSession.mockResolvedValue({ data: { session }, error: null });
    window.history.replaceState({}, "", "/auth");

    renderApp();

    await waitFor(() => expect(screen.getByTestId("public-index-stub")).toBeInTheDocument());
    expect(window.location.pathname).toBe("/");
    expect(screen.queryByRole("button", { name: "GİRİŞ YAP" })).not.toBeInTheDocument();
  });
});