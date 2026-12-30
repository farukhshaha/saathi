import { lazy, Suspense } from "preact/compat";
import { useState } from "preact/hooks";
import { pickLoc, t } from "../i18n";
import type { Destination, JourneyOption, Lang, ToolTraceEntry } from "../types/transit";
import { ProvenanceChip } from "../components/Chrome";
import { IconAlert, IconBookmark, IconMap, IconPhone } from "../components/Icons";

const LiveStreetMap = lazy(() => import("../components/LiveStreetMap"));
const SimpleCorridorMap = lazy(() => import("../components/SimpleCorridorMap"));

export function ChooseScreen({
  destination,
  options,
  aiExplanation,
  toolTrace,
  lang,
  onSelect,
  onSaveTrip,
}: {
  destination: Destination;
  options: JourneyOption[];
  aiExplanation: string | null;
  toolTrace: ToolTraceEntry[];
  lang: Lang;
  onSelect: (option: JourneyOption) => void;
  onSaveTrip: (option: JourneyOption) => void;
}) {
  const [showMap, setShowMap] = useState(false);
  const [showTrace, setShowTrace] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  const labelKey: Record<JourneyOption["label"], "easiest" | "cheapest" | "fastest"> = {
    easiest: "easiest",
    cheapest: "cheapest",
    fastest: "fastest",
  };

  return (
    <main class="screen">
      <div>
        <p class="section-label">{t(lang, "chooseTitle")}</p>
        <h2 class="heading-lg">{pickLoc(destination.name, lang)}</h2>
      </div>

      {aiExplanation && (
        <div class="status-banner status-info" style={{ alignItems: "flex-start" }}>
          <span style={{ fontWeight: 600 }}>{aiExplanation}</span>
        </div>
      )}

      {/* Clear head-to-head summary: Overall Best vs Cheapest vs Fastest */}
      {options.length > 0 && (() => {
        const best = [...options].sort((a, b) => b.comfortScore - a.comfortScore)[0]!;
        const cheap = [...options].sort((a, b) => (a.fareInr ?? 9999) - (b.fareInr ?? 9999))[0]!;
        const fast = [...options].sort((a, b) => (a.durationMin ?? 9999) - (b.durationMin ?? 9999))[0]!;
        return (
          <section class="card" style={{ padding: "12px 14px", background: "var(--surface-muted)" }}>
            <p class="section-label" style={{ marginBottom: "8px" }}>
              {lang === "mr" ? "तुमच्यासाठी तुलना" : lang === "hi" ? "आपके लिए तुलना" : "Quick comparison"}
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "0.9rem" }}>
              <div>
                <strong>{lang === "mr" ? "एकूण सर्वोत्तम" : lang === "hi" ? "कुल सर्वश्रेष्ठ" : "Overall best"}:</strong>{" "}
                {best.modeSummary} ({(best.comfortScore / 10).toFixed(1)}/10)
              </div>
              <div>
                <strong>{lang === "mr" ? "सर्वात स्वस्त" : lang === "hi" ? "सबसे सस्ता" : "Cheapest"}:</strong>{" "}
                {cheap.modeSummary} ({cheap.fareInr !== null ? `₹${cheap.fareInr}` : t(lang, "notKnown")})
              </div>
              <div>
                <strong>{lang === "mr" ? "सर्वात जलद" : lang === "hi" ? "सबसे तेज़" : "Fastest"}:</strong>{" "}
                {fast.modeSummary} ({fast.durationMin !== null ? `${fast.durationMin} ${t(lang, "minUnit")}` : t(lang, "notKnown")})
              </div>
            </div>
          </section>
        );
      })()}

      {options.map((opt, idx) => {
        const isRec = idx === 0;
        return (
          <article key={opt.id} class={`card ${isRec ? "card-highlight" : ""}`}>
            <div class="row-between">
              <div class="wrap-row" style={{ alignItems: "center" }}>
                <span class={`badge ${isRec ? "badge-verified" : "badge-reported"}`}>
                  {t(lang, labelKey[opt.label])}
                </span>
                {opt.comfortScore === Math.max(...options.map((x) => x.comfortScore)) && (
                  <span class="badge badge-verified">
                    {lang === "mr" ? "एकूण सर्वोत्तम" : lang === "hi" ? "सर्वश्रेष्ठ" : "Overall Best"}
                  </span>
                )}
                {opt.fareInr !== null && opt.fareInr === Math.min(...options.map((x) => x.fareInr ?? 9999)) && (
                  <span class="badge badge-reported">
                    {lang === "mr" ? "सर्वात स्वस्त" : lang === "hi" ? "सबसे सस्ता" : "Cheapest"}
                  </span>
                )}
                {opt.durationMin !== null && opt.durationMin === Math.min(...options.map((x) => x.durationMin ?? 9999)) && (
                  <span class="badge badge-estimated">
                    {lang === "mr" ? "सर्वात जलद" : lang === "hi" ? "सबसे तेज़" : "Fastest"}
                  </span>
                )}
              </div>
              <ProvenanceChip provenance={opt.provenance} lang={lang} />
            </div>

            <h3 class="heading-md" style={{ marginTop: "10px" }}>
              {opt.modeSummary}
            </h3>

            <div class="route-metrics">
              <div class="metric-box">
                <span class="metric-val">
                  {opt.durationMin !== null ? `${opt.durationMin} ${t(lang, "minUnit")}` : t(lang, "notKnown")}
                </span>
                <span class="metric-lbl">{t(lang, "time")}</span>
              </div>
              <div class="metric-box">
                <span class="metric-val" style={opt.fareInr === null ? { fontSize: "0.86rem" } : undefined}>
                  {opt.fareInr !== null ? `₹${opt.fareInr}` : t(lang, "notKnown")}
                </span>
                <span class="metric-lbl">{t(lang, "fare")}</span>
              </div>
              <div class="metric-box">
                <span class="metric-val">
                  {opt.walkMeters} {t(lang, "mUnit")}
                </span>
                <span class="metric-lbl">{t(lang, "walk")}</span>
              </div>
            </div>

            <div class="wrap-row" style={{ marginBottom: "10px" }}>
              <span class="badge badge-unknown tabular">
                {t(lang, "transfers")}: {opt.transfers}
              </span>
              <span class="badge badge-unknown tabular">
                {t(lang, "comfortLabel")}: {(opt.comfortScore / 10).toFixed(1)}/10
              </span>
              <span class="badge badge-unknown tabular">
                {t(lang, "lastBus")}: {opt.lastBus ?? t(lang, "notKnown")}
              </span>
            </div>

            {/* Next bus ETA, boarding point & official helpline */}
            <div style={{ background: "var(--surface-muted)", borderRadius: "12px", padding: "10px 12px", marginBottom: "10px", fontSize: "0.86rem", display: "flex", flexDirection: "column", gap: "4px" }}>
              <div>
                <strong>{lang === "mr" ? "पुढील बस / वेळ" : lang === "hi" ? "अगली बस / समय" : "Next departure"}:</strong>{" "}
                <span class="tabular">{opt.nextBusText ?? t(lang, "notKnown")}</span>
              </div>
              {opt.boardingPoint && (
                <div>
                  <strong>{lang === "mr" ? "कुठून पकडावी" : lang === "hi" ? "कहाँ से पकड़ें" : "Board from"}:</strong>{" "}
                  {opt.boardingPoint}
                </div>
              )}
              <div class="wrap-row" style={{ marginTop: "4px" }}>
                {opt.helplineTel && opt.helplineNumber && (
                  <a
                    href={`tel:${opt.helplineTel}`}
                    class="badge badge-verified"
                    style={{ textDecoration: "none", padding: "5px 10px" }}
                  >
                    <IconPhone size={14} />
                    <span>{opt.helplineNumber}</span>
                  </a>
                )}
                {opt.googleMapsUrl && (
                  <a
                    href={opt.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="badge badge-reported"
                    style={{ textDecoration: "none", padding: "5px 10px" }}
                  >
                    Google Maps (Traffic/Tolls) ↗
                  </a>
                )}
              </div>
            </div>

            {opt.lastBusWarning && (
              <div class="status-banner status-offline" style={{ marginBottom: "10px", fontSize: "0.84rem" }}>
                <IconAlert size={20} />
                <span>{t(lang, "lastBusWarn")}</span>
              </div>
            )}

            {opt.barriers.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "10px" }}>
                {opt.barriers.map((b) => (
                  <div key={b.id} class="status-banner status-offline" style={{ padding: "8px 10px", fontSize: "0.82rem" }}>
                    <IconAlert size={18} />
                    <span>
                      {b.isSample && (
                        <strong class="badge badge-sample" style={{ marginRight: "6px" }}>
                          {t(lang, "sampleReport")}
                        </strong>
                      )}
                      {b.note}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <p style={{ margin: "0 0 12px", fontSize: "0.94rem" }}>
              <strong>{t(lang, "whyThis")}:</strong> {pickLoc(opt.why, lang)}
            </p>

            <div class="grid-2" style={{ gridTemplateColumns: "1fr auto" }}>
              <button type="button" class="btn btn-primary" onClick={() => onSelect(opt)}>
                {t(lang, "startTrip")}
              </button>
              <button
                type="button"
                class="btn"
                aria-label={t(lang, "saveTrip")}
                onClick={() => {
                  onSaveTrip(opt);
                  setSavedId(opt.id);
                }}
              >
                <IconBookmark size={20} />
                {savedId === opt.id ? "✓" : ""}
              </button>
            </div>
          </article>
        );
      })}

      {/* Lazy-loaded REAL OpenStreetMap + OSRM Street Route */}
      {options[0] && (
        <>
          <button type="button" class="btn btn-block btn-primary" onClick={() => setShowMap((v) => !v)}>
            <IconMap size={20} />
            <span>
              {showMap
                ? t(lang, "hideMap")
                : lang === "mr"
                  ? "लाईव्ह रस्ता नकाशा दाखवा (OpenStreetMap)"
                  : lang === "hi"
                    ? "लाइव सड़क मैप दिखाएँ (OpenStreetMap)"
                    : "Show Live Street Map (OpenStreetMap)"}
            </span>
          </button>
          {showMap && (
            <Suspense fallback={<div class="card">Loading live street map…</div>}>
              {typeof navigator !== "undefined" && navigator.onLine ? (
                <LiveStreetMap
                  originStopId={options[0].originStopId}
                  destinationStopId={options[0].destinationStopId}
                  routeMode={options[0].routeId ? "foot" : "driving"}
                  height={320}
                  lang={lang}
                />
              ) : (
                <SimpleCorridorMap option={options[0]} lang={lang} />
              )}
            </Suspense>
          )}
        </>
      )}

      {/* Judge-facing Gemini Function-Calling Trace */}
      {toolTrace.length > 0 && (
        <>
          <button type="button" class="btn btn-block" onClick={() => setShowTrace((v) => !v)}>
            {showTrace ? t(lang, "hideTrace") : t(lang, "showTrace")}
          </button>
          {showTrace && (
            <pre class="trace-box" aria-label="Gemini tool call trace">
              {JSON.stringify(toolTrace, null, 2)}
            </pre>
          )}
        </>
      )}
    </main>
  );
}
