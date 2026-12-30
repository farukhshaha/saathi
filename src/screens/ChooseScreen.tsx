import { lazy, Suspense } from "preact/compat";
import { useState } from "preact/hooks";
import { pickLoc, t } from "../i18n";
import type { Destination, JourneyOption, Lang, ToolTraceEntry } from "../types/transit";
import { ProvenanceChip } from "../components/Chrome";
import { IconAlert, IconBookmark, IconMap } from "../components/Icons";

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

      {options.map((opt, idx) => {
        const isRec = idx === 0;
        return (
          <article key={opt.id} class={`card ${isRec ? "card-highlight" : ""}`}>
            <div class="row-between">
              <div class="wrap-row" style={{ alignItems: "center" }}>
                <span class={`badge ${isRec ? "badge-verified" : "badge-reported"}`}>
                  {t(lang, labelKey[opt.label])}
                </span>
                {isRec && (
                  <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--accent)" }}>
                    {t(lang, "recommended")}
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
                <span class="metric-val">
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
                {t(lang, "comfortLabel")}: {opt.comfortScore}/100
              </span>
              <span class="badge badge-unknown tabular">
                {t(lang, "lastBus")}: {opt.lastBus ?? t(lang, "notKnown")}
              </span>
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

      {/* Lazy-loaded simple offline map */}
      {options[0] && (
        <>
          <button type="button" class="btn btn-block" onClick={() => setShowMap((v) => !v)}>
            <IconMap size={20} />
            <span>{showMap ? t(lang, "hideMap") : t(lang, "showMap")}</span>
          </button>
          {showMap && (
            <Suspense fallback={<div class="card">Loading map…</div>}>
              <SimpleCorridorMap option={options[0]} lang={lang} />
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
