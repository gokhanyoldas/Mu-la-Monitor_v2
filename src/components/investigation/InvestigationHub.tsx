import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { ContentStudio } from "@/components/content/ContentStudio";
import { formatRelativeTime } from "@/lib/time-utils";
import { useTranslation } from "@/hooks/useTranslation";
import { LiveCivicGraph } from "@/components/investigation/LiveCivicGraph";
import { selectDiagramEvents, useMonitorStore } from "@/store/useMonitorStore";
import { useAuth } from "@/hooks/useAuth";

export const InvestigationHub = () => {
  const { lang, translate } = useTranslation();
  const { isAdmin, canRunAdminActions, isLoading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const diagramEvents = useMonitorStore(selectDiagramEvents);
  const canAccessStudio = isAdmin && canRunAdminActions;
  const activeView = canAccessStudio && searchParams.get("view") === "studio" ? "studio" : "civic";

  useEffect(() => {
    if (isLoading || canAccessStudio || searchParams.get("view") !== "studio") return;
    const next = new URLSearchParams(searchParams);
    next.delete("view");
    setSearchParams(next, { replace: true });
  }, [canAccessStudio, isLoading, searchParams, setSearchParams]);

  const selectView = (view: "civic" | "studio") => {
    const next = new URLSearchParams(searchParams);
    if (view === "studio" && canAccessStudio) {
      next.set("view", "studio");
    } else {
      next.delete("view");
    }
    setSearchParams(next);
  };

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Diyagram görünümleri"
        className="flex flex-wrap items-center gap-1.5 bg-[#121624] p-1 rounded-lg border border-slate-700/80 font-mono text-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "civic"}
          onClick={() => selectView("civic")}
          className={`px-3 py-1.5 rounded-md font-bold transition-all ${
            activeView === "civic" ? "bg-sky-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          Canlı İlişki Ağı
        </button>
        {canAccessStudio && (
          <button
            type="button"
            role="tab"
            aria-selected={activeView === "studio"}
            data-testid="hub-toggle-studio"
            onClick={() => selectView("studio")}
            className={`px-3 py-1.5 rounded-md font-bold transition-all ${
              activeView === "studio" ? "bg-amber-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            İçerik Stüdyosu
          </button>
        )}
      </div>
      {diagramEvents.length > 0 && (
        <div
          data-testid="diagram-live-signals"
          className="bg-[#0b0c14] border border-emerald-500/30 p-3 rounded-xl space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-300">
              {lang === "en" ? "Verified Cross-Sector Feed" : "Doğrulanmış Canlı Gelişmeler"}
            </span>
            <span className="text-[9px] font-mono text-muted-foreground">
              {formatRelativeTime(diagramEvents[0].publishedAt, lang)}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {diagramEvents.slice(0, 4).map((event) => (
              <div
                key={event.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-muted/20 border border-border/40 text-[10px] font-mono"
              >
                <div className="min-w-0">
                  <span className="text-primary font-bold uppercase mr-1.5">[{event.district}]</span>
                  {event.sourceUrl ? (
                    <a
                      href={event.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground/90 hover:text-primary hover:underline truncate inline"
                    >
                      {translate(event.title)}
                    </a>
                  ) : (
                    <span className="text-foreground/90">{translate(event.title)}</span>
                  )}
                </div>
                <span className="shrink-0 text-[8px] text-muted-foreground">
                  {event.sourceName} · {formatRelativeTime(event.publishedAt, lang)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {activeView === "studio" && canAccessStudio ? (
        <div role="tabpanel" aria-label="İçerik Stüdyosu">
          <ContentStudio />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Canlı İlişki Ağı">
          <LiveCivicGraph />
        </div>
      )}
    </div>
  );
};
