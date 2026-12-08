import React, { Suspense } from "react";
import type { DashboardTab } from "@/components/dashboard/DashboardHeader";
import { SmartCard } from "@/components/intelligence/SmartCard";

// Lazy-loaded secondary tab panels — split out of the initial landing bundle.
// Each panel is wrapped in Suspense with a lightweight skeleton fallback so
// that switching tabs does not block on parsing heavy vendor code (leaflet,
// recharts, etc.) that is only needed for those panels.

const lazyPanel = (modulePath: string, exportName: string) => {
  const Panel = React.lazy(
    () =>
      import(modulePath).then((m) => ({ default: m[exportName] }))
  );
  return (props: Record<string, unknown>) => (
    <Suspense fallback={<div className="h-40 animate-pulse bg-muted/30 rounded-lg" />}>
      <Panel {...(props as any)} />
    </Suspense>
  );
};

// Relative path from /src/pages/dashboard/ to /src/components/dashboard/sections/
const SECTIONS = "../../components/dashboard/sections";
const COMPONENTS = "../../components";

// ── Economy ────────────────────────────────────────────────────────────────
const EconomyOverviewPanel = lazyPanel(
  `${SECTIONS}/EconomySection`,
  "EconomyOverviewPanel"
);
const RealEstatePanel = lazyPanel(
  `${SECTIONS}/EconomySection`,
  "RealEstatePanel"
);
const LocalGovBudgetSection = lazyPanel(
  `${SECTIONS}/LocalGovBudgetSection`,
  "LocalGovBudgetSection"
);
const AgriculturePanel = lazyPanel(
  `${SECTIONS}/CultureAgriSection`,
  "AgriculturePanel"
);

// ── Environment ────────────────────────────────────────────────────────────
const WeatherClimatePanel = lazyPanel(
  `${SECTIONS}/EnvironmentSection`,
  "WeatherClimatePanel"
);
const AirQualityPanel = lazyPanel(
  `${SECTIONS}/EnvironmentSection`,
  "AirQualityPanel"
);
const WaterDamsPanel = lazyPanel(
  `${SECTIONS}/EnvironmentSection`,
  "WaterDamsPanel"
);
const FireRiskIndicator = lazyPanel(
  `${COMPONENTS}/FireRiskIndicator`,
  "FireRiskIndicator"
);

// ── Tourism ────────────────────────────────────────────────────────────────
const TourismMovementPanel = lazyPanel(
  `${SECTIONS}/TourismSection`,
  "TourismMovementPanel"
);
const AccommodationPanel = lazyPanel(
  `${SECTIONS}/TourismSection`,
  "AccommodationPanel"
);
const VisitorProfilePanel = lazyPanel(
  `${SECTIONS}/TourismSection`,
  "VisitorProfilePanel"
);
const TourismForecastPanel = lazyPanel(
  `${COMPONENTS}/TourismForecastPanel`,
  "TourismForecastPanel"
);
const GastronomySection = lazyPanel(
  `${SECTIONS}/GastronomySection`,
  "GastronomySection"
);
const CulturalHeritagePanel = lazyPanel(
  `${SECTIONS}/CultureAgriSection`,
  "CulturalHeritagePanel"
);

// ── Transport (Ulaşım) ─────────────────────────────────────────────────────
const MultimodalRoutePlanner = lazyPanel(
  `${SECTIONS}/MultimodalRoutePlanner`,
  "MultimodalRoutePlanner"
);
const TrafficDensityMap = lazyPanel(
  `${SECTIONS}/TrafficDensityMap`,
  "TrafficDensityMap"
);
const InfrastructureProjectsPanel = lazyPanel(
  `${SECTIONS}/TransportSection`,
  "InfrastructureProjectsPanel"
);
const FlightTrackerSection = lazyPanel(
  `${SECTIONS}/FlightTrackerSection`,
  "FlightTrackerSection"
);
const BusScheduleSection = lazyPanel(
  `${SECTIONS}/BusScheduleSection`,
  "BusScheduleSection"
);

// ── Social (Sosyal) ────────────────────────────────────────────────────────
const SocialIntelSection = lazyPanel(
  `${SECTIONS}/SocialIntelSection`,
  "SocialIntelSection"
);
const TrendTopicsSection = lazyPanel(
  `${SECTIONS}/TrendTopicsSection`,
  "TrendTopicsSection"
);
const DemographicsPanel = lazyPanel(
  `${SECTIONS}/SocialSection`,
  "DemographicsPanel"
);
const EducationPanel = lazyPanel(
  `${SECTIONS}/SocialSection`,
  "EducationPanel"
);
const HealthPanel = lazyPanel(
  `${SECTIONS}/SocialSection`,
  "HealthPanel"
);
const LifeQualityPanel = lazyPanel(
  `${SECTIONS}/SocialSection`,
  "LifeQualityPanel"
);
const CultureEventsPanel = lazyPanel(
  `${SECTIONS}/CultureAgriSection`,
  "CultureEventsPanel"
);

// ── Security (Güvenlik) ────────────────────────────────────────────────────
const SecurityOverviewPanel = lazyPanel(
  `${SECTIONS}/SecuritySection`,
  "SecurityOverviewPanel"
);
const EmergencyPanel = lazyPanel(
  `${SECTIONS}/SecuritySection`,
  "EmergencyPanel"
);
const RadarTrafficMapPanel = lazyPanel(
  `${SECTIONS}/SecuritySection`,
  "RadarTrafficMapPanel"
);

// ── Energy (Enerji) ────────────────────────────────────────────────────────
const EnergyConsumptionPanel = lazyPanel(
  `${SECTIONS}/EnergySection`,
  "EnergyConsumptionPanel"
);
const RenewableEnergyPanel = lazyPanel(
  `${SECTIONS}/EnergySection`,
  "RenewableEnergyPanel"
);
const SustainabilityPanel = lazyPanel(
  `${SECTIONS}/EnergySection`,
  "SustainabilityPanel"
);

export type TwoColumnDashboardTab = Exclude<DashboardTab, "genel" | "protokol" | "diyagram">;

export interface TwoColumnTabContent {
  col1: React.ReactNode[];
  col2: React.ReactNode[];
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
        ],
      };

    case "sosyal":
      return {
        col1: [
          <React.Fragment key="soc-intel">
            <SmartCard category="social">
              <SocialIntelSection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-trend">
            <SmartCard category="social">
              <TrendTopicsSection />
            </SmartCard>
          </React.Fragment>,
          <React.Fragment key="soc-demo">
            <SmartCard category="demographics">
              <DemographicsPanel />
            </SmartCard>
          </React.Fragment>,
        ],
        col2: [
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
        ],
      };

    default:
      return { col1: [], col2: [] };
  }
}