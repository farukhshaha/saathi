import { findAndRankRoutes } from "../src/engine/routeFinder";
import { replanAfterMissedBus } from "../src/engine/replanner";
import {
  createShareEntry,
  getApiStatus,
  getReports,
  getShareEntry,
  handleListVoices,
  handleTts,
  handleUnderstand,
} from "./handlers";

async function main() {
  const routes = findAndRankRoutes({
    originStopId: "stop-cbs",
    destinationStopId: "stop-ghati",
    profile: "senior",
  });
  console.log(
    "ROUTES:",
    routes.map((r) => `${r.label}:${r.modeSummary}(comfort=${r.comfortScore},fare=${r.fareInr},time=${r.durationMin})`)
  );
  if (routes.length < 2) throw new Error(`Expected >= 2 options, got ${routes.length}`);

  const replan = replanAfterMissedBus(routes[0]!, "senior", getReports());
  if (!replan) throw new Error("Expected replan option after missed bus");
  console.log("REPLAN:", replan.modeSummary);

  const u = await handleUnderstand({
    text: "Ghati hospital jaychay",
    originStopId: "stop-cbs",
    profile: "senior",
    lang: "mr",
  });
  console.log("UNDERSTAND:", u.mode, u.destinationId, "trace:", u.toolTrace.length);
  if (u.destinationId !== "dest-ghati") throw new Error("Expected dest-ghati match");

  const share = createShareEntry({
    routeSummary: routes[0]!.modeSummary,
    destinationName: "Ghati Hospital",
    currentStep: "Board bus",
    arrived: false,
  });
  if (!getShareEntry(share.token)) throw new Error("Share entry lookup failed");
  console.log("SHARE_OK:", share.token);

  const status = getApiStatus();
  console.log("STATUS:", status.models, "configured=", status.geminiConfigured);
  const voices = await handleListVoices("mr");
  console.log("VOICES:", voices.mode, voices.voices.map((v) => v.name).slice(0, 4));
  const tts = await handleTts({ text: "नमस्कार, मी साथी आहे.", lang: "mr" });
  console.log("TTS:", tts.mode);

  console.log("ALL SMOKE CHECKS PASSED");
}

main().catch((err) => {
  console.error("SMOKE FAIL:", err);
  process.exit(1);
});
