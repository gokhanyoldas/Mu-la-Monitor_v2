import { useCallback, useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { DashboardTab } from "@/components/dashboard/DashboardHeader";
import { DISTRICTS } from "@/data/districts";
import { useMonitorStore } from "@/store/useMonitorStore";

export const VALID_DASHBOARD_TABS: readonly DashboardTab[] = [
  "genel",
  "diyagram",
  "ekonomi",
  "cevre",
  "turizm",
  "ulasim",
  "sosyal",
  "guvenlik",
  "enerji",
  "protokol",
] as const;

const VALID_DISTRICT_SLUGS = new Set(DISTRICTS.map((d) => d.slug.toLowerCase()));

export function parseTabFromParams(params: URLSearchParams): {
  tab: DashboardTab;
} {
  const rawTab = (params.get("tab") || "").trim().toLowerCase();

  if (rawTab === "ag_grafigi") {
    return { tab: "diyagram" };
  }

  // Eski "genel bakış" linkleri Sosyal sekmesine yönlenir (birleştirme)
  if (rawTab === "genel") {
    return { tab: "sosyal" };
  }

  if ((VALID_DASHBOARD_TABS as readonly string[]).includes(rawTab)) {
    return { tab: rawTab as DashboardTab };
  }

  return { tab: "sosyal" };
}

export function parseDistrictFromParams(params: URLSearchParams): string | null {
  const raw = (params.get("district") || "").trim().toLowerCase();
  if (!raw) return null;
  if (VALID_DISTRICT_SLUGS.has(raw)) return raw;
  return null;
}

/**
 * URLSearchParams-synchronized hook for `?tab=...&district=...`.
 * - Pushing updates (`replace: false`) lets Browser Back / Forward buttons navigate
 *   seamlessly across tabs and districts.
 * - Direct link sharing or page refresh restores the exact tab and selected district.
 * - Automatically mirrors `district` into `useMonitorStore` so subscribed cards update
 *   selectively without prop drilling.
 */
export function useMonitorUrlState() {
  const [searchParams, setSearchParams] = useSearchParams();
  const setStoreDistrict = useMonitorStore((s) => s.setActiveDistrict);

  const { tab: activeTab } = useMemo(
    () => parseTabFromParams(searchParams),
    [searchParams]
  );

  const activeDistrict = useMemo(
    () => parseDistrictFromParams(searchParams),
    [searchParams]
  );

  // Sync URL ?district=... -> Zustand store (handles initial load, refresh & Back/Forward)
  useEffect(() => {
    setStoreDistrict(activeDistrict);
  }, [activeDistrict, setStoreDistrict]);

  useEffect(() => {
    if (!searchParams.has("view")) return;
    if (searchParams.get("tab") === "diyagram" && searchParams.get("view") === "studio") return;
    const next = new URLSearchParams(searchParams);
    next.delete("view");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const setActiveTab = useCallback(
    (nextTab: DashboardTab) => {
      const next = new URLSearchParams(searchParams);
      next.delete("view");

      if (nextTab === "genel" || nextTab === "sosyal") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }

      if (next.toString() === searchParams.toString()) return;
      setSearchParams(next, { replace: false });
    },
    [searchParams, setSearchParams]
  );

  const setActiveDistrict = useCallback(
    (districtSlug: string | null) => {
      const normalized =
        districtSlug && VALID_DISTRICT_SLUGS.has(districtSlug.trim().toLowerCase())
          ? districtSlug.trim().toLowerCase()
          : null;

      const next = new URLSearchParams(searchParams);
      if (normalized) {
        next.set("district", normalized);
      } else {
        next.delete("district");
      }

      setStoreDistrict(normalized);
      if (next.toString() === searchParams.toString()) return;
      setSearchParams(next, { replace: false });
    },
    [searchParams, setSearchParams, setStoreDistrict]
  );

  return {
    activeTab,
    activeDistrict,
    setActiveTab,
    setActiveDistrict,
  };
}
