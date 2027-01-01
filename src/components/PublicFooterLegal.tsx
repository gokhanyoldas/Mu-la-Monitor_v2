import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { resolveTelegramChannelUrl } from "@/components/dashboard/DashboardHeader";

type LegalKey = "privacy" | "terms" | "contact";

const LEGAL_LINKS: { key: LegalKey; label: string }[] = [
  { key: "privacy", label: "Gizlilik Politikası" },
  { key: "terms", label: "Kullanım Koşulları" },
  { key: "contact", label: "İletişim" },
];

type ModalContent = { title: string; body: ReactNode };

const MODAL_CONTENT: Record<LegalKey, ModalContent> = {
  privacy: {
    title: "Gizlilik Politikası",
    body: (
      <>
        <p>
          Muğla Monitör bu siteyi ziyaretçilerin gizliliği için işletir. Toplu bülten ve iletişim tercihleri yalnızca açık onay verilerek işlenir; IP adresi, tarayıcı türü ve diğer teknik kayıtlar yalnızca KVKK kapsamında saklanır.
        </p>
        <p>
          Civic veriler (deprem, hava, trafik, baraj doluluğu, enerji, turizm ve ekonomi istihbaratı) resmi ve açık kaynaklardan derlenir: AFAD, MGM, ADM Elektrik, MUSKİ, TÜİK ve OpenStreetMap. Bu veriler yalnızca bilgilendirme amaçlı kullanılır.
        </p>
      </>
    ),
  },
  terms: {
    title: "Kullanım Koşulları",
    body: (
      <>
        <p>
          Bu ürün, kişisel ve kurumsal bilgilendirme amaçlıdır. Resmi veri kaynaklarına dayanır; verilerin kesintisiz veya hatasız olacağı yönünde garanti verilmez.
        </p>
        <p>Kullanıcı tarafından paylaşılan içeriklerin yayınlanması platform kurallarına tabidir.</p>
      </>
    ),
  },
  contact: {
    title: "İletişim",
    body: (
      <>
        <p>Bülten ve duyurular için Telegram kanalı:</p>
        <p>
          <a href={resolveTelegramChannelUrl()} target="_blank" rel="noopener noreferrer">
            t.me/muglamonitor
          </a>
        </p>
        <p>Yazılım kusurları ve genel görüşler için:</p>
        <p>
          <a href="https://github.com/gokhanyoldas/Mu-la-Monitor_v2/issues">GitHub Issues</a>
        </p>
      </>
    ),
  },
};

export const PublicFooterLegal = () => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<LegalKey | null>(null);

  return (
    <>
      <div className="flex items-center gap-4" data-testid="footer-legal-links">
        {LEGAL_LINKS.map((link) => (
          <button
            key={link.key}
            type="button"
            data-testid={`footer-legal-${link.key}`}
            onClick={() => setOpen(link.key)}
            className="text-[11px] text-muted-foreground/70 hover:text-foreground underline-offset-4 hover:underline transition-colors"
          >
            {t(link.label)}
          </button>
        ))}
      </div>
      {open && (
        <Dialog open onOpenChange={(v) => { if (!v) setOpen(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{MODAL_CONTENT[open].title}</DialogTitle>
              <DialogDescription>{MODAL_CONTENT[open].title}</DialogDescription>
            </DialogHeader>
            <div
              className="max-h-[55vh] overflow-y-auto pr-1 space-y-3 text-[11px] leading-relaxed text-muted-foreground"
              tabIndex={0}
              role="region"
              aria-label={MODAL_CONTENT[open].title}
            >
              {MODAL_CONTENT[open].body}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
};
