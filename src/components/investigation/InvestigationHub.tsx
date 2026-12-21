// src/components/investigation/InvestigationHub.tsx
// Muğla Haber Doğrulama Merkezi
// Yalnızca gerçek Supabase (`social_posts`, `protocol_members`, `alert_events`) ve
// merkezi store verilerini kullanır; hiçbir sahte DEMO içerik barındırmaz.
//
// Modlar: Haber Doğrulama (kanıt kartları + çapraz kontrol) ve Canlı İlişki Ağı.
// Eski "13 İlçe Bağlantı Haritası" (topology) modu ve node-box grafi kaldırıldı;
// eski URL'ler verification'a düşer (useMonitorUrlState).

import React, { useState, useEffect, useMemo } from "react";
import { InvestigationEvidenceCards } from "@/components/investigation/InvestigationEvidenceCards";
import { InterrogationRoomConsole } from "@/components/investigation/InterrogationRoomConsole";
import { LiveCivicGraph } from "@/components/investigation/LiveCivicGraph";
import { Radio, FileSearch, Share2, Sparkles } from "lucide-react";
import { ContentStudio } from "@/components/content/ContentStudio";
import { useTranslation } from "@/hooks/useTranslation";
import { PanelHelpTooltip } from "@/components/dashboard/PanelHelpTooltip";
import {
  useMonitorStore,
  selectDiagramEvents,
  selectSocialFeed,
  selectProtocolMembers,
} from "@/store/useMonitorStore";
import { formatRelativeTime } from "@/lib/time-utils";
import {
  fetchLiveDiagramSources,
  buildLiveDiagramGraph,
  type LiveAlertRecord,
} from "@/services/liveDiagramBuilder";

export type InvestigationHubView = "verification" | "civic_live" | "studio";

export interface InvestigationHubProps {
  initialView?: InvestigationHubView;
  /** Strict admin-only: the studio view/button is rendered only for admins. */
  canAccessStudio?: boolean;
  onViewChange?: (view: InvestigationHubView) => void;
}

type HubMode = "investigation" | "civic" | "studio";

const VIEW_TO_MODE: Record<InvestigationHubView, HubMode> = {
  verification: "investigation",
  civic_live: "civic",
  studio: "studio",
};

export const InvestigationHub: React.FC<InvestigationHubProps> = ({
  initialView = "verification",
  canAccessStudio = false,
  onViewChange,
}) => {
  const { lang, t, translate } = useTranslation();
  const isEn = lang === "en";
  const diagramEvents = useMonitorStore(selectDiagramEvents);
  const socialFeed = useMonitorStore(selectSocialFeed);
  const storeProtocol = useMonitorStore(selectProtocolMembers);

  const [viewMode, setViewMode] = useState<HubMode>(
    initialView === "civic_live"
      ? "civic"
      : initialView === "studio"
        ? "studio"
        : "investigation"
  );

  // URL → görünüm senkronu. Doğrudan ?view=studio admin değilse verification'a düşer.
  useEffect(() => {
    if (initialView === "studio" && !canAccessStudio) {
      setViewMode("investigation");
      return;
    }
    setViewMode(VIEW_TO_MODE[initialView]);
  }, [initialView, canAccessStudio]);

  const updateView = (next: InvestigationHubView) => {
    setViewMode(VIEW_TO_MODE[next]);
    onViewChange?.(next);
  };

  const storeProtocolList = useMemo(
    () => (Array.isArray(storeProtocol) ? storeProtocol : []),
    [storeProtocol]
  );
  const storePostsList = useMemo(
    () => (Array.isArray(socialFeed?.items) ? socialFeed.items : []),
    [socialFeed?.items]
  );

  const [fetchedPosts, setFetchedPosts] = useState(storePostsList);
  const [fetchedAlerts, setFetchedAlerts] = useState<LiveAlertRecord[]>([]);
  const [fetchedProtocol, setFetchedProtocol] = useState(storeProtocolList);

  useEffect(() => {
    let active = true;
    fetchLiveDiagramSources().then((res) => {
      if (!active) return;
      if (Array.isArray(res?.posts) && res.posts.length > 0) setFetchedPosts(res.posts);
      if (Array.isArray(res?.alerts) && res.alerts.length > 0) setFetchedAlerts(res.alerts);
      if (Array.isArray(res?.protocolMembers) && res.protocolMembers.length > 0) {
        setFetchedProtocol(res.protocolMembers);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const mergedPosts = useMemo(
    () => (fetchedPosts.length > 0 ? fetchedPosts : storePostsList),
    [fetchedPosts, storePostsList]
  );
  const mergedProtocol = useMemo(
    () => (fetchedProtocol.length > 0 ? fetchedProtocol : storeProtocolList),
    [fetchedProtocol, storeProtocolList]
  );

  // buildLiveDiagramGraph içindeki filtre, bu dataset'i temiz hale getirir;
  // kanıt kartları ve canlı sinyal şeridi bu filtrelenmiş veriyi kullanır.
  const liveDataset = useMemo(
    () =>
      buildLiveDiagramGraph({
        posts: mergedPosts,
        alerts: fetchedAlerts,
        protocolMembers: mergedProtocol,
        diagramEvents: Array.isArray(diagramEvents) ? diagramEvents : [],
      }),
    [mergedPosts, fetchedAlerts, mergedProtocol, diagramEvents]
  );

  return (
    <div className="space-y-4">
      {/* ── ÜST MOD SEÇİCİ & DURUM BİLGİSİ ── */}
      <div className="bg-[#0b0c14] border border-slate-800 p-3 rounded-xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Radio className="w-4 h-4 text-rose-500 animate-pulse" />
            <h2 className="text-base sm:text-lg font-bold font-mono tracking-wide text-white">
              {t("Haber Doğrulama Merkezi")}
            </h2>
            {Array.isArray(liveDataset.diagramEvents) && liveDataset.diagramEvents.length > 0 && (
              <span className="inline-flex items-center rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-mono font-bold text-emerald-300">
                {isEn
                  ? `${liveDataset.diagramEvents.length} VERIFIED SIGNALS`
                  : `${liveDataset.diagramEvents.length} DOĞRULANMIŞ GELİŞME`}
              </span>
            )}
            <PanelHelpTooltip panelTitle="Haber Doğrulama Merkezi" />
          </div>
          <p className="text-xs text-slate-400 mt-1 font-sans">
            {t(
              "Yerel haberler, sosyal medya paylaşımları, resmi uyarılar ve il protokolü kayıtları arasındaki gerçek ilişkileri gösterir. Yalnızca Muğla ile ilişkili ve doğrulanmış kayıtlar listelenir."
            )}
          </p>
        </div>

        {/* Görünüm Modu Değiştirici — topology/13 ilçe haritası modu yok */}
        <div className="flex flex-wrap items-center gap-1.5 bg-[#121624] p-1 rounded-lg border border-slate-700/80 shrink-0 font-mono text-xs">
          <button
            type="button"
            onClick={() => setViewMode("investigation")}
            data-testid="hub-toggle-verification"
            className={`px-3 py-1.5 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              viewMode === "investigation"
                ? "bg-rose-600 text-white shadow-lg shadow-rose-900/40"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <FileSearch className="w-3.5 h-3.5" />
            <span>{t("Haber Doğrulama")}</span>
          </button>

          <button
            type="button"
            data-testid="hub-toggle-civic"
            onClick={() => updateView("civic_live")}
            className={`px-3 py-1.5 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              viewMode === "civic"
                ? "bg-sky-600 text-white shadow-lg shadow-sky-900/40"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{t("Canlı İlişki Ağı")}</span>
          </button>

          {canAccessStudio && (
            <button
              type="button"
              data-testid="hub-toggle-studio"
              onClick={() => updateView("studio")}
              className={`px-3 py-1.5 rounded-md font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === "studio"
                  ? "bg-emerald-600 text-white shadow-lg shadow-emerald-900/40"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t("İçerik Stüdyosu")}</span>
            </button>
          )}
        </div>
      </div>

      {/* ── CANLI ÇAPRAZ SEKTÖR GELİŞMELERİ (filtrelenmiş canlı veri) ── */}
      {Array.isArray(liveDataset.diagramEvents) && liveDataset.diagramEvents.length > 0 && (
        <div
          data-testid="diagram-live-signals"
          className="bg-[#0b0c14] border border-emerald-500/30 p-3 rounded-xl space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-300">
              {isEn ? "Verified Cross-Sector Feed" : "Doğrulanmış Canlı Gelişmeler"}
            </span>
            <span className="text-[9px] font-mono text-muted-foreground">
              {formatRelativeTime(liveDataset.diagramEvents[0].publishedAt, lang)}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {liveDataset.diagramEvents.slice(0, 4).map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-muted/20 border border-border/40 text-[10px] font-mono"
              >
                <div className="min-w-0">
                  <span className="text-primary font-bold uppercase mr-1.5">[{ev.district}]</span>
                  {ev.sourceUrl ? (
                    <a
                      href={ev.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-foreground/90 hover:text-primary hover:underline truncate inline"
                    >
                      {translate(ev.title)}
                    </a>
                  ) : (
                    <span className="text-foreground/90">{translate(ev.title)}</span>
                  )}
                </div>
                <span className="shrink-0 text-[8px] text-muted-foreground">
                  {ev.sourceName} · {formatRelativeTime(ev.publishedAt, lang)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── MOD A: CANLI HABER DOĞRULAMA + KANIT KARTLARI ── */}
      {viewMode === "studio" && canAccessStudio ? (
        <ContentStudio />
      ) : viewMode === "investigation" ? (
        <div className="space-y-4">
          <InterrogationRoomConsole dataset={liveDataset} />
          <InvestigationEvidenceCards
            posts={liveDataset.posts}
            alerts={liveDataset.alerts}
            protocolMembers={liveDataset.protocolMembers}
            diagramEvents={liveDataset.diagramEvents}
          />
        </div>
      ) : (
        <LiveCivicGraph />
      )}
    </div>
  );
};

export default InvestigationHub;