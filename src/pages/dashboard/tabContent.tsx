import React, { Suspense } from "react";
import type { ComponentType } from "react";
import type { DashboardTab } from "@/components/dashboard/DashboardHeader";
import { SmartCard } from "@/components/intelligence/SmartCard";

// Lazy-loaded secondary tab panels — split out of the initial landing bundle.
// Each panel is wrapped in Suspense with a lightweight skeleton fallback so
// that switching tabs does not block on parsing heavy vendor code (leaflet,
// recharts, etc.) that is only needed for those panels.
//
// IMPORTANT: Vite/Rollup can only statically analyze dynamic-import calls
// whose argument is a plain string literal written at the call site.
// Dynamic imports built from variables or template literals are left as
// runtime guesses, are never bundled into dist/assets/, and fail in
// production with "error loading dynamically imported module". Therefore
// lazyPanel takes an explicit loader function and every call site below
// uses a static string literal for its module.
const lazyPanel = (
  loader: () => Promise<{ default: ComponentType<any> }>,
) => {
  const Panel = React.lazy(loader);
  return (props: Record<string, unknown>) => (
    <Suspense fallback={<div className="h-40 animate-pulse bg-muted/30 rounded-lg" />}>
      <Panel {...(props as any)} />
    </Suspense>
  );
};

// ── Economy ────────────────────────────────────────────────────────────────
const EconomyOverviewPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EconomySection").then((m) => ({ default: m.EconomyOverviewPanel }))
);
const RealEstatePanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EconomySection").then((m) => ({ default: m.RealEstatePanel }))
);
const LocalGovBudgetSection = lazyPanel(() =>
  import("../../components/dashboard/sections/LocalGovBudgetSection").then((m) => ({ default: m.LocalGovBudgetSection }))
);
const AgriculturePanel = lazyPanel(() =>
  import("../../components/dashboard/sections/CultureAgriSection").then((m) => ({ default: m.AgriculturePanel }))
);

// ── Environment ────────────────────────────────────────────────────────────
const WeatherClimatePanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnvironmentSection").then((m) => ({ default: m.WeatherClimatePanel }))
);
const AirQualityPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnvironmentSection").then((m) => ({ default: m.AirQualityPanel }))
);
const WaterDamsPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnvironmentSection").then((m) => ({ default: m.WaterDamsPanel }))
);
const FireRiskIndicator = lazyPanel(() =>
  import("../../components/FireRiskIndicator").then((m) => ({ default: m.FireRiskIndicator }))
);

// ── Tourism ────────────────────────────────────────────────────────────────
const TourismMovementPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/TourismSection").then((m) => ({ default: m.TourismMovementPanel }))
);
const AccommodationPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/TourismSection").then((m) => ({ default: m.AccommodationPanel }))
);
const VisitorProfilePanel = lazyPanel(() =>
  import("../../components/dashboard/sections/TourismSection").then((m) => ({ default: m.VisitorProfilePanel }))
);
const TourismForecastPanel = lazyPanel(() =>
  import("../../components/TourismForecastPanel").then((m) => ({ default: m.TourismForecastPanel }))
);
const GastronomySection = lazyPanel(() =>
  import("../../components/dashboard/sections/GastronomySection").then((m) => ({ default: m.GastronomySection }))
);
const CulturalHeritagePanel = lazyPanel(() =>
  import("../../components/dashboard/sections/CultureAgriSection").then((m) => ({ default: m.CulturalHeritagePanel }))
);

// ── Transport (Ulaşım) ─────────────────────────────────────────────────────
const MultimodalRoutePlanner = lazyPanel(() =>
  import("../../components/dashboard/sections/MultimodalRoutePlanner").then((m) => ({ default: m.MultimodalRoutePlanner }))
);
const TrafficDensityMap = lazyPanel(() =>
  import("../../components/dashboard/sections/TrafficDensityMap").then((m) => ({ default: m.TrafficDensityMap }))
);
const InfrastructureProjectsPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/TransportSection").then((m) => ({ default: m.InfrastructureProjectsPanel }))
);
const FlightTrackerSection = lazyPanel(() =>
  import("../../components/dashboard/sections/FlightTrackerSection").then((m) => ({ default: m.FlightTrackerSection }))
);
const BusScheduleSection = lazyPanel(() =>
  import("../../components/dashboard/sections/BusScheduleSection").then((m) => ({ default: m.BusScheduleSection }))
);

// ── Social (Sosyal) ────────────────────────────────────────────────────────
const SocialIntelSection = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialIntelSection").then((m) => ({ default: m.SocialIntelSection }))
);
const TrendTopicsSection = lazyPanel(() =>
  import("../../components/dashboard/sections/TrendTopicsSection").then((m) => ({ default: m.TrendTopicsSection }))
);
const SocialPostFeed = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialPostFeed").then((m) => ({ default: m.SocialPostFeed }))
);
const SectorSocialPulseCard = lazyPanel(() =>
  import("../../components/dashboard/sections/SectorSocialPulseCard").then((m) => ({
    default: m.SectorSocialPulseCard,
  }))
);
const CivicSquarePanel = lazyPanel(() =>
  import("../../components/social/CivicSquarePanel").then((m) => ({
    default: m.CivicSquarePanel,
  }))
);
const LocalMarketsEventsPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/LocalMarketsEventsPanel").then((m) => ({
    default: m.LocalMarketsEventsPanel,
  }))
);
const DemographicsPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialSection").then((m) => ({ default: m.DemographicsPanel }))
);
const EducationPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialSection").then((m) => ({ default: m.EducationPanel }))
);
const HealthPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialSection").then((m) => ({ default: m.HealthPanel }))
);
const LifeQualityPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SocialSection").then((m) => ({ default: m.LifeQualityPanel }))
);
const CultureEventsPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/CultureAgriSection").then((m) => ({ default: m.CultureEventsPanel }))
);

// ── Security (Güvenlik) ────────────────────────────────────────────────────
const SecurityOverviewPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SecuritySection").then((m) => ({ default: m.SecurityOverviewPanel }))
);
const EmergencyPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SecuritySection").then((m) => ({ default: m.EmergencyPanel }))
);
const RadarTrafficMapPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/SecuritySection").then((m) => ({ default: m.RadarTrafficMapPanel }))
);

// ── Energy (Enerji) ────────────────────────────────────────────────────────
const EnergyConsumptionPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnergySection").then((m) => ({ default: m.EnergyConsumptionPanel }))
);
const RenewableEnergyPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnergySection").then((m) => ({ default: m.RenewableEnergyPanel }))
);
const SustainabilityPanel = lazyPanel(() =>
  import("../../components/dashboard/sections/EnergySection").then((m) => ({ default: m.SustainabilityPanel }))
);

export type TwoColumnDashboardTab = Exclude<DashboardTab, "genel" | "protokol" | "diyagram">;

export interface TwoColumnTabContent {
  col1: React.ReactNode[];
  col2: React.ReactNode[];
  more?: React.ReactNode[];
}

export function getTwoColumnTabContent(tab: TwoColumnDashboardTab): TwoColumnTabContent {
  switch (tab) {
    case "ekonomi":
      return {
        col1: [
          <React.Fragment key="eco-main">
            <SmartCard category="economy">
              <EconomyOverviewPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="eco-agri">
            <SmartCard category="culture">
              <AgriculturePanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="eco-re">
            <SmartCard category="economy">
              <RealEstatePanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="eco-budget">
            <SmartCard category="economy">
              <LocalGovBudgetSection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="eco-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="ekonomi" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "cevre":
      return {
        col1: [
          <React.Fragment key="env-weather">
            <SmartCard category="weather">
              <WeatherClimatePanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="env-aq">
            <SmartCard category="air_quality">
              <AirQualityPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="env-dams">
            <SmartCard category="dams">
              <WaterDamsPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="env-fire">
            <SmartCard category="environment">
              <FireRiskIndicator />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="env-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="cevre" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "turizm":
      return {
        col1: [
          <React.Fragment key="tour-main">
            <SmartCard category="tourism">
              <TourismMovementPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="tour-acc">
            <SmartCard category="tourism">
              <AccommodationPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="tour-forecast">
            <SmartCard category="tourism">
              <TourismForecastPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="tour-visitor">
            <SmartCard category="tourism">
              <VisitorProfilePanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="tour-gastro">
            <SmartCard category="tourism">
              <GastronomySection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="tour-heritage">
            <SmartCard category="culture">
              <CulturalHeritagePanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="tour-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="turizm" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "ulasim":
      return {
        col1: [
          <React.Fragment key="trans-planner">
            <SmartCard category="transport">
              <MultimodalRoutePlanner />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="trans-traffic">
            <SmartCard category="transport">
              <TrafficDensityMap />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="trans-works">
            <SmartCard category="transport">
              <InfrastructureProjectsPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="trans-flight">
            <SmartCard category="transport">
              <FlightTrackerSection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="trans-bus">
            <SmartCard category="transport">
              <BusScheduleSection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="trans-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="ulasim" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "sosyal":
      return {
        col1: [
          <React.Fragment key="soc-feed">
            <SmartCard category="social">
              <SocialPostFeed />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-civic-square">
            <SmartCard category="social">
              <CivicSquarePanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="soc-agenda">
            <SmartCard category="social">
              <TrendTopicsSection maxTopics={3} title="Gündem" />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-intel">
            <SmartCard category="social">
              <SocialIntelSection />
            </SmartCard>
          </React.Fragment>,
        ],
        more: [
          <React.Fragment key="soc-demo">
            <SmartCard category="demographics">
              <DemographicsPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-edu">
            <SmartCard category="demographics">
              <EducationPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-health">
            <SmartCard category="demographics">
              <HealthPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-life">
            <SmartCard category="demographics">
              <LifeQualityPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-markets">
            <SmartCard category="culture">
              <LocalMarketsEventsPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-events">
            <SmartCard category="culture">
              <CultureEventsPanel />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "guvenlik":
      return {
        col1: [
          <React.Fragment key="sec-overview">
            <SmartCard category="security">
              <SecurityOverviewPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="sec-emergency">
            <SmartCard category="security">
              <EmergencyPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="sec-radar">
            <SmartCard category="security">
              <RadarTrafficMapPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="sec-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="guvenlik" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    case "enerji":
      return {
        col1: [
          <React.Fragment key="en-consumption">
            <SmartCard category="energy">
              <EnergyConsumptionPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="en-sust">
            <SmartCard category="energy">
              <SustainabilityPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
          <React.Fragment key="en-renew">
            <SmartCard category="energy">
              <RenewableEnergyPanel />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="en-social">
            <SmartCard category="social">
              <SectorSocialPulseCard sector="enerji" />
            </SmartCard>
          </React.Fragment>,
        ],
      };

    default:
      return { col1: [], col2: [] };
  }
}
