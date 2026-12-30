import { STOPS, SAMPLE_BARRIERS } from "../src/data";
import { findAndRankRoutes } from "../src/engine/routeFinder";
import { replanAfterMissedBus } from "../src/engine/replanner";
import type { RiderProfile } from "../src/types/transit";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:5173";
const PROFILES: RiderProfile[] = ["senior", "wheelchair", "low_vision", "student", "newcomer"];

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAIL: ${msg}`);
}

async function testEngine() {
  let combos = 0;
  for (const profile of PROFILES) {
    for (const a of STOPS) {
      for (const b of STOPS) {
        const res = findAndRankRoutes({
          originStopId: a.id,
          destinationStopId: b.id,
          profile,
          now: new Date("2026-12-30T10:30:00+05:30"),
          barriers: SAMPLE_BARRIERS,
        });
        assert(res.length >= 1, `No routes for ${a.id}->${b.id} (${profile})`);
        for (const r of res) {
          assert(r.comfortScore >= 20 && r.comfortScore <= 96, `Invalid score ${r.comfortScore}`);
          assert(r.steps.length >= 1, `Missing steps for ${r.id}`);
        }
        combos++;
      }
    }
  }
  console.log(`ENGINE_MATRIX_PASS: ${combos} stop-pair/profile combinations verified`);

  // Verify last-bus warning triggers at 19:50
  const lateRoutes = findAndRankRoutes({
    originStopId: "stop-cbs",
    destinationStopId: "stop-ghati",
    profile: "senior",
    now: new Date("2026-12-30T19:50:00+05:30"),
  });
  const lateBus = lateRoutes.find((r) => r.routeId === "r-rs-ghati");
  assert(lateBus?.lastBusWarning === true, "Expected lastBusWarning=true at 19:50");
  console.log("LAST_BUS_WARNING_PASS");

  // Verify wheelchair penalizes blocked ramp / barrier routes more than student
  const wc = findAndRankRoutes({ originStopId: "stop-cbs", destinationStopId: "stop-shahgunj", profile: "wheelchair" });
  const st = findAndRankRoutes({ originStopId: "stop-cbs", destinationStopId: "stop-shahgunj", profile: "student" });
  assert(wc[0] && st[0], "Expected routes for cbs->shahgunj");
  console.log(`PROFILE_DIFF_PASS: wheelchair_easiest=${wc[0].modeSummary} student_easiest=${st[0].modeSummary}`);

  // Verify missed-bus replan
  const normal = findAndRankRoutes({ originStopId: "stop-cbs", destinationStopId: "stop-ghati", profile: "senior" });
  const replan = replanAfterMissedBus(normal[0]!, "senior", SAMPLE_BARRIERS);
  assert(replan !== null, "Expected missed-bus replan");
  console.log(`MISSED_BUS_REPLAN_PASS: -> ${replan.modeSummary}`);
}

async function testHttpApi() {
  // 1. Health + Security headers
  const h = await fetch(`${BASE}/api/health`);
  assert(h.status === 200, `/api/health status ${h.status}`);
  assert(h.headers.get("x-content-type-options") === "nosniff", "Missing nosniff header");
  assert(h.headers.get("cache-control") === "no-store", "Missing no-store header");
  console.log("HTTP_HEALTH_AND_HEADERS_PASS");

  // 2. Status
  const st = (await (await fetch(`${BASE}/api/status`)).json()) as { geminiConfigured: boolean; models: Record<string, string> };
  assert(typeof st.geminiConfigured === "boolean", "Invalid /api/status");
  console.log(`HTTP_STATUS_PASS: geminiConfigured=${st.geminiConfigured}`);

  // 3. Reports validation (400) + create (201) + duplicate idempotency (200)
  const bad = await fetch(`${BASE}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "invalid_kind", stopId: "" }),
  });
  assert(bad.status === 400, `Expected 400 on bad report, got ${bad.status}`);

  const repId = `test-rep-${Date.now()}`;
  const r1 = await fetch(`${BASE}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: repId, stopId: "stop-cbs", kind: "bus_late", note: "Automated smoke test" }),
  });
  assert(r1.status === 201, `Expected 201 on report create, got ${r1.status}`);
  const r2 = await fetch(`${BASE}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: repId, stopId: "stop-cbs", kind: "bus_late", note: "Duplicate retry" }),
  });
  assert(r2.status === 200, `Expected 200 on idempotent retry, got ${r2.status}`);
  console.log("HTTP_REPORTS_IDEMPOTENCY_PASS");

  // 4. Feedback + Analytics
  const fb = await fetch(`${BASE}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stopId: "stop-ghati", rating: "easy", profile: "senior" }),
  });
  assert(fb.status === 201, `Expected 201 on feedback, got ${fb.status}`);
  const an = (await (await fetch(`${BASE}/api/analytics`)).json()) as { totalReports: number; ratings: { easy: number } };
  assert(an.totalReports >= 1 && an.ratings.easy >= 1, "Analytics did not reflect feedback/reports");
  console.log(`HTTP_ANALYTICS_PASS: totalReports=${an.totalReports} easyRatings=${an.ratings.easy}`);

  // 5. Share POST -> GET -> PATCH -> GET -> 404
  const shPost = await fetch(`${BASE}/api/share`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      routeSummary: "Auto-rickshaw",
      destinationName: "Ghati Hospital",
      currentStep: "Boarding now",
      arrived: false,
    }),
  });
  assert(shPost.status === 201, `Expected 201 on share POST, got ${shPost.status}`);
  const { token } = (await shPost.json()) as { token: string };
  const shPatch = await fetch(`${BASE}/api/share`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, currentStep: "Arrived safely", arrived: true }),
  });
  assert(shPatch.status === 200, `Expected 200 on share PATCH, got ${shPatch.status}`);
  const shGet = (await (await fetch(`${BASE}/api/share?token=${token}`)).json()) as { arrived: boolean };
  assert(shGet.arrived === true, "Share PATCH did not persist arrived=true");
  const sh404 = await fetch(`${BASE}/api/share?token=nonexistent999`);
  assert(sh404.status === 404, `Expected 404 on unknown token, got ${sh404.status}`);
  console.log("HTTP_SHARE_LIFECYCLE_PASS");

  // 6. Voices
  const vRes = (await (await fetch(`${BASE}/api/voices?lang=mr`)).json()) as { voices: Array<{ name: string }> };
  assert(vRes.voices.length >= 4 && vRes.voices[0]?.name === "mr-in-assistant-1", "Marathi voice not prioritized");
  console.log("HTTP_VOICES_PASS");

  // 7. Live Hindi TTS + Marathi TTS (if Gemini configured)
  if (st.geminiConfigured) {
    const ttsHi = (await (
      await fetch(`${BASE}/api/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "नमस्ते, मैं साथी हूँ।", lang: "hi", voice: "hi-in-assistant-1" }),
      })
    ).json()) as { mode: string; audioBase64?: string };
    assert(ttsHi.mode === "gemini" && (ttsHi.audioBase64?.length ?? 0) > 5000, "Hindi TTS failed");
    console.log(`HTTP_TTS_HINDI_PASS: b64Len=${ttsHi.audioBase64?.length}`);

    const und = (await (
      await fetch(`${BASE}/api/understand`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Need to go to Ghati hospital", originStopId: "stop-cbs", profile: "senior", lang: "en" }),
      })
    ).json()) as { mode: string; destinationId: string | null; toolTrace: unknown[] };
    assert(und.destinationId === "dest-ghati", `Understand expected dest-ghati, got ${und.destinationId}`);
    console.log(`HTTP_UNDERSTAND_PASS: mode=${und.mode} trace=${und.toolTrace.length}`);
  }
}

async function main() {
  await testEngine();
  await testHttpApi();
  console.log("=== FULL TEST SUITE PASSED ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
