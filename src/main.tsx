import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { inject } from "@vercel/analytics";
import App from "./App.tsx";
import "./index.css";
import { RootErrorBoundary } from "./components/RootErrorBoundary";
import { initSentry } from "./lib/sentry";
import { appQueryClient } from "./lib/query-client";
import { isVercelHostname } from "./lib/vercelAnalytics";

// ── Sentry APM (Madde 12) ────────────────────────────────────────────────
initSentry();

// ── Vercel Web Analytics (yalnızca Vercel deployment'ında) ─────────────
// inject() yalnızca Vercel platformunun sunduğu /_vercel/insights/script.js
// endpoint'ini kullanır. Vercel dışı ortamlarda (vite preview, lokal build)
// bu isteğin 404/HTML yanıt alması runtime ağ bütünlüğünü bozar; bu yüzden
// Vercel host'unda yalnızca devreye girer.
if (typeof window !== "undefined" && import.meta.env.PROD && import.meta.env.MODE !== "test") {
  if (isVercelHostname(window.location.hostname)) {
    try {
      inject();
    } catch {
      // Analytics yüklenemezse uygulama akışını kesme
    }
  }
}

// ── Service Worker / PWA (Madde 10) ───────────────────────────────────────
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    const base = import.meta.env.BASE_URL || "/";
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
  });
}

createRoot(document.getElementById("root")!).render(
  <RootErrorBoundary>
    <QueryClientProvider client={appQueryClient}>
      <App />
    </QueryClientProvider>
  </RootErrorBoundary>
);
