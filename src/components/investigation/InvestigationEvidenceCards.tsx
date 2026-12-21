// src/components/investigation/InvestigationEvidenceCards.tsx
// "Canlı Kayıt & Protokol İlişki Ağı"nın yerine geçen, taramak kolay Kanıt
// Kartları görünümü. Yalnızca gerçek Supabase/store kayıtlarını gösterir;
// kurgu/demo düğüm üretmez.
//
// Kurallar:
// - Tam başlık, tarih/ilçe rozeti ve kaynak sayısı görünür.
// - Yalnızca http/https linkleri tıklanabilir; javascript:/data: render edilmez.
// - Bir kayıt, protokol üyesini YALNIZCA metinde ad veya tam unvan açıkça
//   geçiyorsa eşler. Aksi halde "Doğrudan kişi/makam eşleşmesi yok" gösterilir.
// - Veri yoksa uydurma kart yerine dürüst boş durum gösterilir.
// - 390px genişlikte yatay taşma yok (min-w-0 / break-words / sabit genişlik yok).

import React, { useMemo } from "react";
import { ExternalLink, Info, ShieldCheck, Users } from "lucide-react";
import type { LiveAlertRecord, LiveDiagramEvent } from "@/services/liveDiagramBuilder";
import type {
  MonitorProtocolMemberRecord,
  MonitorSocialItem,
} from "@/store/useMonitorStore";
import { hasExplicitPersonOrRoleMatch } from "@/lib/verificationMatching";
import { formatRelativeTime } from "@/lib/time-utils";
import { useTranslation } from "@/hooks/useTranslation";
import { Badge } from "@/components/ui/badge";

type EvidenceKind = "post" | "alert" | "event" | "protocol";

interface EvidenceRecord {
  key: string;
  kind: EvidenceKind;
  title: string;
  summary: string;
  source: string;
  districtName?: string | null;
  date: string;
  url?: string | null;
  matchedOfficials: MonitorProtocolMemberRecord[];
  isProtocol: boolean;
}

function isSafeHttpUrl(url?: string | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatEvidenceDate(value: string, lang: "tr" | "en"): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatRelativeTime(date, lang);
}

function buildRecords(
  posts: MonitorSocialItem[],
  alerts: LiveAlertRecord[],
  protocolMembers: MonitorProtocolMemberRecord[],
  diagramEvents: LiveDiagramEvent[],
  lang: "tr" | "en"
): EvidenceRecord[] {
  const records: EvidenceRecord[] = [];

  for (const post of posts) {
    const text = `${post.content} ${post.author ?? ""} ${post.platform}`;
    records.push({
      key: `post-${post.id}`,
      kind: "post",
      title: post.content.replace(/\s+/g, " ").trim() || "Başlıksız paylaşım",
      summary: post.content.replace(/\s+/g, " ").trim(),
      source: post.author || post.platform || "Yerel Akış",
      districtName: post.districtName,
      date: post.publishedAt,
      url: post.url,
      matchedOfficials: protocolMembers.filter((m) =>
        hasExplicitPersonOrRoleMatch(text, m)
      ),
      isProtocol: false,
    });
  }

  for (const alert of alerts) {
    const text = `${alert.title} ${alert.body} ${alert.source}`;
    records.push({
      key: `alert-${alert.id}`,
      kind: "alert",
      title: alert.title || "Sistem Uyarısı",
      summary: alert.body || alert.title,
      source: alert.source || "Uyarı Merkezi",
      districtName: undefined,
      date: alert.created_at,
      url: undefined,
      matchedOfficials: protocolMembers.filter((m) =>
        hasExplicitPersonOrRoleMatch(text, m)
      ),
      isProtocol: false,
    });
  }

  for (const event of diagramEvents) {
    const text = `${event.title} ${event.summary ?? ""} ${event.sourceName}`;
    records.push({
      key: `event-${event.id}`,
      kind: "event",
      title: event.title,
      summary: event.summary ?? event.title,
      source: event.sourceName,
      districtName: event.district,
      date: event.publishedAt,
      url: event.sourceUrl,
      matchedOfficials: protocolMembers.filter((m) =>
        hasExplicitPersonOrRoleMatch(text, m)
      ),
      isProtocol: false,
    });
  }

  for (const member of protocolMembers) {
    records.push({
      key: `proto-${member.id}`,
      kind: "protocol",
      title: member.isim,
      summary: `${member.unvan}${member.kategori ? ` · ${member.kategori}` : ""}${
        member.district ? ` · ${member.district}` : ""
      }`,
      source: member.unvan || "Protokol",
      districtName: member.district,
      date: member.updatedAt,
      url: undefined,
      // Protokol kartı kendi kaydına karşılık gelir; diğer kayıtlarla metin
      // düzeyinde eşleşme yoksa ayrı "kayıt" kartlarında no-match gösterilir.
      matchedOfficials: [member],
      isProtocol: true,
    });
  }

  // Tarihe göre yeniden sırala (en yeni üstte).
  return records.sort((a, b) => {
    const ta = new Date(a.date).getTime();
    const tb = new Date(b.date).getTime();
    if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
    if (Number.isNaN(ta)) return 1;
    if (Number.isNaN(tb)) return -1;
    return tb - ta;
  });
}

interface EvidenceCardProps {
  record: EvidenceRecord;
  lang: "tr" | "en";
  isEn: boolean;
}

const EvidenceCard: React.FC<EvidenceCardProps> = ({ record, lang, isEn }) => {
  const safeUrl = isSafeHttpUrl(record.url) ? record.url : null;
  const sourceCount = 1 + (safeUrl ? 1 : 0);

  const kindLabel =
    record.kind === "post"
      ? isEn
        ? "Post"
        : "Paylaşım"
      : record.kind === "alert"
        ? isEn
          ? "Alert"
          : "Uyarı"
        : record.kind === "event"
          ? isEn
            ? "Live Signal"
            : "Canlı Gelişme"
          : isEn
            ? "Protocol Official"
            : "Protokol Üyesi";

  return (
    <article
      data-testid={`evidence-card-${record.key}`}
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-rose-950/70 bg-[#0a0710] p-3 shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge className="border-rose-500/40 bg-rose-500/15 text-[10px] font-mono font-bold text-rose-200">
          {kindLabel}
        </Badge>
        {record.districtName && (
          <Badge variant="outline" className="border-slate-700 bg-slate-900/60 text-[10px] font-mono text-slate-300">
            {record.districtName}
          </Badge>
        )}
        <Badge variant="outline" className="border-slate-700 bg-slate-900/60 text-[10px] font-mono text-slate-400">
          {formatEvidenceDate(record.date, lang)}
        </Badge>
        <Badge variant="outline" className="ml-auto border-slate-700 bg-slate-900/60 text-[10px] font-mono text-slate-400">
          {sourceCount} {isEn ? "sources" : "kaynak"}
        </Badge>
      </div>

      <h4 className="text-sm font-bold leading-snug text-white break-words" data-testid={`evidence-title-${record.key}`}>
        {record.title}
      </h4>

      <p className="text-[11px] leading-relaxed text-slate-300 break-words line-clamp-4">
        {record.summary}
      </p>

      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
        <span className="min-w-0 truncate">
          {isEn ? "Source:" : "Kaynak:"} {record.source}
        </span>
        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid={`evidence-link-${record.key}`}
            aria-label={isEn ? "Open source link" : "Kaynağı aç"}
            className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            <span className="max-w-[12rem] truncate">
              {isEn ? "Source link" : "Kaynak linki"}
            </span>
          </a>
        )}
      </div>

      <div
        className="mt-1 rounded-lg border p-2"
        data-testid={record.matchedOfficials.length > 0 ? `evidence-match-${record.key}` : `evidence-no-match-${record.key}`}
        data-matched-officials={record.matchedOfficials.length}
      >
        {record.matchedOfficials.length > 0 ? (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-300">
              <ShieldCheck className="w-3 h-3" />
              {isEn ? "Direct person/official match" : "Doğrudan kişi/makam eşleşmesi"}
            </div>
            <ul className="space-y-0.5">
              {record.matchedOfficials.map((official) => (
                <li key={official.id} className="text-[11px] text-emerald-200/90 break-words">
                  <span className="font-bold">{official.isim}</span>
                  <span className="text-slate-400"> — {official.unvan}</span>
                  {official.district && (
                    <span className="text-slate-400"> · {official.district}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="flex items-start gap-1.5 text-[11px] text-slate-400">
            <Info className="w-3 h-3 mt-0.5 shrink-0" />
            <span>{isEn ? "No direct person/official match." : "Doğrudan kişi/makam eşleşmesi yok"}</span>
          </div>
        )}
      </div>
    </article>
  );
};

export interface InvestigationEvidenceCardsProps {
  posts: MonitorSocialItem[];
  alerts: LiveAlertRecord[];
  protocolMembers: MonitorProtocolMemberRecord[];
  diagramEvents?: LiveDiagramEvent[];
  className?: string;
}

export const InvestigationEvidenceCards: React.FC<InvestigationEvidenceCardsProps> = ({
  posts,
  alerts,
  protocolMembers,
  diagramEvents = [],
  className = "",
}) => {
  const { lang } = useTranslation();
  const isEn = lang === "en";

  const records = useMemo(
    () => buildRecords(posts, alerts, protocolMembers, diagramEvents, lang === "en" ? "en" : "tr"),
    [posts, alerts, protocolMembers, diagramEvents, lang]
  );

  if (records.length === 0) {
    return (
      <div
        data-testid="evidence-empty"
        className={`rounded-xl border border-dashed border-slate-700 bg-black/40 p-6 text-center ${className}`}
      >
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/60">
          <Users className="h-5 w-5 text-slate-400" />
        </div>
        <p className="mt-3 text-sm font-bold text-slate-200">
          {isEn ? "No verified records yet" : "Henüz doğrulanmış kayıt yok"}
        </p>
        <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
          {isEn
            ? "Only records linked to Muğla and verified from live sources appear here. No synthetic cards are shown."
            : "Yalnızca Muğla ile ilişkili ve canlı kaynaklardan doğrulanmış kayıtlar bu alanda görünür. Kurgu kart gösterilmez."}
        </p>
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold font-mono tracking-wide text-rose-100">
          {isEn ? "Evidence Cards" : "Kanıt Kartları"}
        </h3>
        <span className="text-[10px] font-mono text-slate-400">
          {records.length} {isEn ? "records" : "kayıt"}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {records.map((record) => (
          <EvidenceCard key={record.key} record={record} lang={lang === "en" ? "en" : "tr"} isEn={isEn} />
        ))}
      </div>
    </div>
  );
};

export default InvestigationEvidenceCards;