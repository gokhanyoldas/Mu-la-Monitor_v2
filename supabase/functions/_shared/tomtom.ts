// TomTom Traffic Flow "Segment Data" helper.
// Bu modül Deno.global imports içermediği için test ortamından da güvenle içe aktarılabilir.
import { logError } from "./log.ts";

export interface TomTomSegment {
  speed: number;
  freeFlow: number;
  density: number;
  frc?: string;
  confidence?: number;
}

// TomTom Traffic Flow "Segment Data": tek noktaya en yakın yol parçasının gerçek
// anlık hızını döndürür. Tıkanıklık yüzdesi = 1 - current/freeflow.
// API anahtarı URL içinde taşıdığından URL asla loglanmaz; yalnızca HTTP status
// ve hata gövdesi (anahtarsız) kaydedilir.
export async function fetchTomTomSegment(apiKey: string, lat: number, lon: number): Promise<TomTomSegment> {
  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json?point=${lat},${lon}&unit=kmph&key=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    const status = res.status;
    let bodyPreview = "";
    try {
      bodyPreview = await res.text();
    } catch {
      // body okunamazsa boş bırak
    }
    logError("reference-data", new Error(`TomTom HTTP ${status}`), {
      phase: "traffic",
      status,
      body: bodyPreview.slice(0, 200),
      // API anahtarı URL içinde olduğundan URL asla loglanmaz.
    });
    throw new Error(`TomTom ${status}`);
  }
  const body = await res.json();
  const seg = body?.flowSegmentData;
  if (!seg) throw new Error('TomTom bos yanit');
  const speed = Number(seg.currentSpeed ?? 0);
  const freeFlow = Number(seg.freeFlowSpeed) || speed || 1;
  // yol kapali ise anlik hiz 0 olur → tam tikali kabul et
  let density = seg.roadClosure ? 100 : Math.round((1 - speed / freeFlow) * 100);
  density = Math.min(100, Math.max(0, density));
  return { speed: Math.round(speed), freeFlow: Math.round(freeFlow), density, frc: seg.frc, confidence: seg.confidence };
}
