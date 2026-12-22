import { formatRelativeTime } from "@/lib/time-utils";
import { useTranslation } from "@/hooks/useTranslation";
import { LiveCivicGraph } from "@/components/investigation/LiveCivicGraph";
import { selectDiagramEvents, useMonitorStore } from "@/store/useMonitorStore";

export const InvestigationHub = () => {
  const { lang, translate } = useTranslation();
  const diagramEvents = useMonitorStore(selectDiagramEvents);

  return (
    <div className="space-y-4">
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
      <LiveCivicGraph />
    </div>
  );
};
