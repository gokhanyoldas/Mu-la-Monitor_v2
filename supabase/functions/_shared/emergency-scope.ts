/** Küresel acil durum akışlarından (ör. USGS) yalnızca Muğla ile ilgili kayıtlar alınır. */
export function isInEmergencyScope(text: string, district: string | null): boolean {
  return Boolean(district) || /mu[ğg]la/iu.test(text);
}
