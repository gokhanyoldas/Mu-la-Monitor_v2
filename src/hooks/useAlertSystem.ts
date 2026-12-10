import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { buildTrafficAlertDedupeKey, extractAlertDistrict } from "@/utils/trafficVerification";
import { useMonitorStore, selectCitizenAlerts } from "@/store/useMonitorStore";
import { localizeUsgsLocation, localizeEarthquakeTitle } from "@/utils/usgsLocalization";

export interface AlertRule {
  id: string;
  type: "earthquake" | "air_quality" | "weather" | "social";
  condition: string;
  threshold: number;
  enabled: boolean;
  label: string;
}

export interface ActiveAlert {
  id: string;
  ruleId: string;
  message: string;
  severity: "info" | "warning" | "critical";
  timestamp: number;
  dismissed: boolean;
}

const DEFAULT_RULES: AlertRule[] = [
  { id: "eq-high", type: "earthquake", condition: "magnitude_gte", threshold: 4.0, enabled: true, label: "Deprem ≥ 4.0" },
  { id: "eq-critical", type: "earthquake", condition: "magnitude_gte", threshold: 5.0, enabled: true, label: "Deprem ≥ 5.0 (Kritik)" },
  { id: "aqi-unhealthy", type: "air_quality", condition: "aqi_gte", threshold: 100, enabled: true, label: "AQI ≥ 100 (Sağlıksız)" },
  { id: "aqi-hazardous", type: "air_quality", condition: "aqi_gte", threshold: 200, enabled: true, label: "AQI ≥ 200 (Tehlikeli)" },
  { id: "weather-hot", type: "weather", condition: "temp_gte", threshold: 40, enabled: true, label: "Sıcaklık ≥ 40°C" },
  { id: "weather-cold", type: "weather", condition: "temp_lte", threshold: 0, enabled: true, label: "Sıcaklık ≤ 0°C" },
  { id: "social-negative", type: "social", condition: "negative_ratio_gte", threshold: 0.6, enabled: true, label: "Sosyal Medya Negatif ≥ 60%" },
];

export function useAlertSystem() {
  const [rules, setRules] = useState<AlertRule[]>(() => {
    const saved = localStorage.getItem("mugla-alert-rules");
    return saved ? JSON.parse(saved) : DEFAULT_RULES;
  });
  const [activeAlerts, setActiveAlerts] = useState<ActiveAlert[]>([]);
  const [lastCheck, setLastCheck] = useState<number>(0);
  const shownAlertKeysRef = useRef<Set<string>>(new Set());
  const { addCitizenAlert } = useMonitorStore(selectCitizenAlerts);

  // Save rules to localStorage
  useEffect(() => {
    localStorage.setItem("mugla-alert-rules", JSON.stringify(rules));
  }, [rules]);

  const humanizeEarthquakeMessage = useCallback((mag: number, place: string, depthKm?: number): string => {
    const localized = localizeUsgsLocation(place, depthKm);
    if (localized && localized !== place) {
      return `Deprem: M${mag.toFixed(1)} - ${localized}`;
    }
    return `Deprem: M${mag.toFixed(1)} - ${place}`;
  }, []);

  const checkAlerts = useCallback(async () => {
    const enabledRules = rules.filter(r => r.enabled);
    const newAlerts: ActiveAlert[] = [];

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const hasSession = Boolean(session?.access_token);

      const getTypePayload = async (dataType: "earthquakes" | "air_quality" | "weather") => {
        if (hasSession) {
          const { data } = await supabase.functions.invoke("data-scrape", {
            body: { type: dataType },
          });
          if (data?.data) return data.data;
        }
        const { data: cacheRow } = await supabase
          .from("live_data_cache")
          .select("data")
          .eq("data_type", dataType)
          .maybeSingle();
        return cacheRow?.data ?? null;
      };

      // Check earthquakes
      const eqRules = enabledRules.filter(r => r.type === "earthquake");
      if (eqRules.length > 0) {
        const eqData = await getTypePayload("earthquakes");
        const earthquakes = eqData?.earthquakes || [];
        
        for (const rule of eqRules) {
          // Guard: USGS can return features with null/undefined properties
          const recent = earthquakes.filter((eq: any) => {
            if (!eq?.properties?.time || eq.properties.mag == null) return false;
            const age = Date.now() - eq.properties.time;
            return age < 60 * 60 * 1000 && eq.properties.mag >= rule.threshold;
          });

          if (recent.length > 0) {
            const biggest = recent.sort((a: any, b: any) =>
              (b.properties?.mag ?? 0) - (a.properties?.mag ?? 0)
            )[0];
            const mag = biggest.properties?.mag ?? 0;
            const place = biggest.properties?.place ?? "Bilinmeyen konum";
            const depth = biggest.properties?.depth ?? biggest.geometry?.coordinates?.[2];
            
            const humanizedMessage = humanizeEarthquakeMessage(mag, place, depth);
            const severity = mag >= 5 ? "critical" : "warning";
            
            newAlerts.push({
              id: `${rule.id}-${Date.now()}`,
              ruleId: rule.id,
              message: humanizedMessage,
              severity,
              timestamp: Date.now(),
              dismissed: false,
            });
            
            // Push to Notification Center
            addCitizenAlert({
              message: humanizedMessage,
              severity,
              timestamp: Date.now(),
              sourceLabel: "USGS / AFAD",
              sourceUrl: biggest.properties?.url,
            });
          }
        }
      }

      // Check air quality
      const aqRules = enabledRules.filter(r => r.type === "air_quality");
      if (aqRules.length > 0) {
        const aqData = await getTypePayload("air_quality");
        const aqi = aqData?.european_aqi;

        if (aqi) {
          for (const rule of aqRules) {
            if (rule.condition === "aqi_gte" && aqi >= rule.threshold) {
              const aqiLabel = aqi >= 200 ? "TEHLİKELİ" : "SAĞLIKSIZ";
              const message = `Hava Kalitesi: AQI ${aqi} (${aqiLabel})`;
              const severity = aqi >= 200 ? "critical" : "warning";
              
              newAlerts.push({
                id: `${rule.id}-${Date.now()}`,
                ruleId: rule.id,
                message,
                severity,
                timestamp: Date.now(),
                dismissed: false,
              });
              
              // Push to Notification Center
              addCitizenAlert({
                message,
                severity,
                timestamp: Date.now(),
                sourceLabel: "Open-Meteo / CAMS",
              });
            }
          }
        }
      }

      // Check weather
      const wxRules = enabledRules.filter(r => r.type === "weather");
      if (wxRules.length > 0) {
        const wxData = await getTypePayload("weather");
        const temp = wxData?.temperature;

        if (temp !== undefined) {
          for (const rule of wxRules) {
            if (rule.condition === "temp_gte" && temp >= rule.threshold) {
              const message = `Yüksek Sıcaklık Uyarısı: ${temp}°C`;
              const severity = temp >= 45 ? "critical" : "warning";
              
              newAlerts.push({
                id: `${rule.id}-${Date.now()}`,
                ruleId: rule.id,
                message,
                severity,
                timestamp: Date.now(),
                dismissed: false,
              });
              
              // Push to Notification Center
              addCitizenAlert({
                message,
                severity,
                timestamp: Date.now(),
                sourceLabel: "Open-Meteo",
              });
            }
            if (rule.condition === "temp_lte" && temp <= rule.threshold) {
              const message = `Düşük Sıcaklık Uyarısı: ${temp}°C`;
              const severity = "warning";
              
              newAlerts.push({
                id: `${rule.id}-${Date.now()}`,
                ruleId: rule.id,
                message,
                severity,
                timestamp: Date.now(),
                dismissed: false,
              });
              
              // Push to Notification Center
              addCitizenAlert({
                message,
                severity,
                timestamp: Date.now(),
                sourceLabel: "Open-Meteo",
              });
            }
          }
        }
      }
    } catch (e) {
      console.error("Alert check failed:", e);
    }

    // Deduplicate by normalized (district + title + sourceUrl) so identical alerts never repeat
    const uniqueNewAlerts: ActiveAlert[] = [];
    const batchKeys = new Set<string>();
    for (const alert of newAlerts) {
      const key = buildTrafficAlertDedupeKey({
        district: extractAlertDistrict({ title: alert.message }),
        title: alert.message,
        sourceUrl: "",
      });
      if (batchKeys.has(key) || shownAlertKeysRef.current.has(key)) continue;
      batchKeys.add(key);
      shownAlertKeysRef.current.add(key);
      uniqueNewAlerts.push(alert);
    }

    if (uniqueNewAlerts.length > 0) {
      setActiveAlerts((prev) => {
        const seen = new Set(
          uniqueNewAlerts.map((a) =>
            buildTrafficAlertDedupeKey({
              district: extractAlertDistrict({ title: a.message }),
              title: a.message,
              sourceUrl: "",
            }),
          ),
        );
        const filteredPrev = prev.filter(
          (a) =>
            !seen.has(
              buildTrafficAlertDedupeKey({
                district: extractAlertDistrict({ title: a.message }),
                title: a.message,
                sourceUrl: "",
              }),
            ),
        );
        return [...uniqueNewAlerts, ...filteredPrev].slice(0, 50);
      });
    }
    setLastCheck(Date.now());
  }, [rules, addCitizenAlert, humanizeEarthquakeMessage]);

  // Auto-check every 15 minutes, skip when tab is hidden (quota protection)
  useEffect(() => {
    checkAlerts();
    const interval = setInterval(() => {
      if (document.hidden) return;
      void checkAlerts();
    }, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [checkAlerts]);

  const dismissAlert = (alertId: string) => {
    setActiveAlerts(prev =>
      prev.map(a => a.id === alertId ? { ...a, dismissed: true } : a)
    );
  };

  const toggleRule = (ruleId: string) => {
    setRules(prev =>
      prev.map(r => r.id === ruleId ? { ...r, enabled: !r.enabled } : r)
    );
  };

  const updateThreshold = (ruleId: string, threshold: number) => {
    setRules(prev =>
      prev.map(r => r.id === ruleId ? { ...r, threshold } : r)
    );
  };

  return {
    rules,
    activeAlerts: activeAlerts.filter(a => !a.dismissed),
    allAlerts: activeAlerts,
    lastCheck,
    dismissAlert,
    toggleRule,
    updateThreshold,
    checkNow: checkAlerts,
  };
}