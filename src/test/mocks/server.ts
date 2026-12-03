/**
 * Reusable MSW v2 Node test server for Vitest integration tests.
 *
 * Usage in a test file:
 *
 *   import { server } from "./mocks/server";
 *   import { http, HttpResponse } from "msw";
 *
 *   beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
 *   afterEach(() => server.resetHandlers());
 *   afterAll(() => server.close());
 *
 *   it("falls back on 429", () => {
 *     server.use(http.get("https://api.open-meteo.com/...", () =>
 *       new HttpResponse(null, { status: 429 })));
 *     // ... test code
 *   });
 *
 * The server uses `setupServer` from `msw/node` which intercepts Node's
 * `http`/`https` modules AND the global `fetch` (undici), so React Query
 * hooks that call `fetch(...)` are transparently mocked.
 */

import { setupServer } from "msw/node";
import {
  openMeteoWeatherHandler,
  openMeteoAirQualityHandler,
  tomtomTrafficHandler,
  airplanesLiveHandler,
  openskyHandler,
} from "./handlers";

/**
 * The shared MSW server instance.
 *
 * Import this in any test file and wire it up in beforeAll/afterEach/afterAll.
 * Each test file gets its own isolated server because Vitest runs each file
 * in a separate worker.
 */
export const server = setupServer(
  openMeteoWeatherHandler,
  openMeteoAirQualityHandler,
  tomtomTrafficHandler,
  airplanesLiveHandler,
  openskyHandler,
);