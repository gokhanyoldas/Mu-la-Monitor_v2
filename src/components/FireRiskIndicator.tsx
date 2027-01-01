// M11: EFFIS Yangın Riski Göstergesi
// Kaynak: Open-Meteo API (ücretsiz) + Hesaplanan FWI (Fire Weather Index)
// React Query v5 (`openMeteoFireRiskQueryOptions`) ile tekilleştirilmiş ve önbellekli okuma.

import { Flame, Wind, Droplets, Thermometer, Info } from "lucide-react";
import { DashboardPanel } from "@/components/dashboard/DashboardPanel";
import { DataSourceBadge } from "@/components/DataSourceBadge";
import { useTranslation } from "@/hooks/useTranslation";
import {
  useOpenMeteoFireRiskQuery,
  type FireRiskData,
} from "@/queries/dashboardQueries";

const LEVEL_CONFIG = {
  "çok düşük": { color: "text-blue-400", bg: "bg-blue-500/20", bar: "bg-blue-400", emoji: "🟦" },
  "düşük":     { color: "text-green-400", bg: "bg-green-500/20", bar: "bg-green-400", emoji: "🟢" },
  "orta":      { color: "text-yellow-400", bg: "bg-yellow-500/20", bar: "bg-yellow-400", emoji: "🟡" },
  "yüksek":    { color: "text-orange-400", bg: "bg-orange-500/20", bar: "bg-orange-400", emoji: "🟠" },
  "çok yüksek":{ color: "text-red-400", bg: "bg-red-500/20", bar: "bg-red-400", emoji: "🔴" },
  "aşırı":     { color: "text-red-300", bg: "bg-red-700/40", bar: "bg-red-500", emoji: "🔥" },
};

export const FireRiskIndicator = () => {
  const { t, translate } = useTranslation();
  const { data = null, isLoading, refetch } = useOpenMeteoFireRiskQuery();

  const normalizedDangerLevel = String(data?.danger_level ?? "")
    .trim()
    .toLocaleLowerCase("tr-TR") as FireRiskData["danger_level"];
  const level = data ? (LEVEL_CONFIG[normalizedDangerLevel] ?? LEVEL_CONFIG["orta"]) : null;

  // Veri yok ve yükleme yoksa: boş kart çerçevesi ÇIKMAZ.
  // "Veri bekleniyor / Son ölçüm bulunamadı" durum + yenile butonu gösterilir.
  if (!data && !isLoading) {
    return (
      <div
        data-testid="fire-risk-no-data"
        className="rounded border border-border/40 bg-muted/10 px-3 py-2.5 text-center space-y-1.5"
      >
        <div className="flex items-center justify-center gap-1.5 text-[11px] font-mono font-semibold text-foreground/85">
          <Flame size={13} className="text-muted-foreground" aria-hidden="true" />
          <span>{t("Orman Yangın Risk Göstergesi")}</span>
        </div>
        <p className="text-[10px] font-mono text-muted-foreground">
          Veri bekleniyor / Son ölçüm bulunamadı
        </p>
        <p className="text-[8px] font-mono text-muted-foreground">
          Son kontrol: yok
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="text-[9px] font-mono px-2 py-1 rounded border border-border text-primary hover:bg-muted/40"
        >
          Yenile
        </button>
      </div>
    );
  }

  return (
    <DashboardPanel
      title="Orman Yangın Risk Göstergesi"
      icon={<Flame size={14} className={level ? level.color : "text-muted-foreground"} />}
      badge={data?.danger_level ? t(data.danger_level.toUpperCase()) : ""}
      badgeVariant={
        data
          ? data.fwi_score >= 65 ? "live"
          : data.fwi_score >= 25 ? "warning"
          : "active"
        : "info"
      }
    >
      {isLoading ? (
        <div className="space-y-1.5">
          {[1,2,3].map(i => <div key={i} className="h-6 rounded bg-muted/20 animate-pulse" />)}
        </div>
      ) : data && level ? (
        <>
          {/* Risk bar */}
          <div className="mb-3">
            <div className="flex items-center justify-between mb-1">
              <span className={`text-xl font-mono font-bold ${level.color}`}>
                {level.emoji} {t(data.danger_level.toUpperCase())}
              </span>
              <span className={`text-xs font-mono font-bold ${level.color}`}>
                FWI {data.fwi_score}/100
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-muted/30 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${level.bar}`}
                style={{ width: `${data.fwi_score}%` }}
              />
            </div>
            {/* Scale labels */}
            <div className="flex justify-between mt-0.5 text-[7px] font-mono text-muted-foreground">
              <span>{t("ÇOK DÜŞÜK", "Çok Düşük")}</span>
              <span>{t("ORTA", "Orta")}</span>
              <span>{t("YÜKSEK", "Yüksek")}</span>
              <span>{t("AŞIRI", "Aşırı")}</span>
            </div>
          </div>

          {/* Metrics grid */}
          <div className="grid grid-cols-2 gap-2 mb-2">
            {[
              { icon: <Thermometer size={10} />, label: t("Sıcaklık"), value: `${data.temperature}°C` },
              { icon: <Droplets size={10} />,    label: t("Nem (FWI modeli)"), value: `${data.relative_humidity}%` },
              { icon: <Wind size={10} />,        label: t("Rüzgar"),    value: `${data.wind_speed} km/h` },
              { icon: <Droplets size={10} />,    label: t("Yağış"),     value: `${data.precipitation} mm` },
            ].map(m => (
              <div key={m.label} className="flex items-center gap-1.5 px-2 py-1 rounded bg-muted/20">
                <span className="text-muted-foreground">{m.icon}</span>
                <div>
                  <div className="text-[8px] font-mono text-muted-foreground">{m.label}</div>
                  <div className="text-[10px] font-mono font-bold">{m.value}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Seasonal warning */}
          {new Date().getMonth() >= 5 && new Date().getMonth() <= 8 && (
            <div className="flex items-start gap-1.5 p-2 rounded bg-orange-500/10 border border-orange-500/20">
              <Info size={10} className="text-orange-400 flex-shrink-0 mt-0.5" />
              <p className="text-[9px] font-mono text-orange-300/80">
                {translate("Haziran–Eylül arasında Muğla'da yangın riski yüksektir. AFAD uyarılarını takip edin.")}
              </p>
            </div>
          )}

          <div className="tech-meta-only flex items-center justify-between mt-2">
            <DataSourceBadge type="estimate" lastUpdated={data.lastUpdated} />
            <span className="text-[8px] font-mono text-muted-foreground">
              {t("source", "Kaynak")}: {translate(data.source.replace("FWI Modeli", t("FWI Modeli", "FWI Model")))}
            </span>
          </div>
        </>
      ) : null}
    </DashboardPanel>
  );
};
