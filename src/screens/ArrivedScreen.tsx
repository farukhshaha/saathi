import { useState } from "preact/hooks";
import { t } from "../i18n";
import type { BarrierKind, BarrierReport, Lang } from "../types/transit";
import { IconFamily, IconFrown, IconMeh, IconSmile } from "../components/Icons";

const BARRIER_OPTIONS: Array<{ kind: BarrierKind; key: "barrierBrokenFootpath" | "barrierRampBlocked" | "barrierNoShelter" | "barrierBusLate" | "barrierCrowded" }> = [
  { kind: "broken_footpath", key: "barrierBrokenFootpath" },
  { kind: "ramp_blocked", key: "barrierRampBlocked" },
  { kind: "no_shelter", key: "barrierNoShelter" },
  { kind: "bus_late", key: "barrierBusLate" },
  { kind: "crowded", key: "barrierCrowded" },
];

export function ArrivedScreen({
  stopId,
  destinationName,
  lang,
  onSubmitRating,
  onSubmitBarrier,
  onTellFamily,
  onDone,
}: {
  stopId: string;
  destinationName: string;
  lang: Lang;
  onSubmitRating: (rating: "easy" | "okay" | "hard") => void;
  onSubmitBarrier: (report: BarrierReport) => Promise<"online" | "offline">;
  onTellFamily: () => void;
  onDone: () => void;
}) {
  const [rating, setRating] = useState<"easy" | "okay" | "hard" | null>(null);
  const [ratingSaved, setRatingSaved] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const pickRating = (r: "easy" | "okay" | "hard") => {
    setRating(r);
    setRatingSaved(true);
    onSubmitRating(r);
  };

  const report = async (kind: BarrierKind, label: string) => {
    setSending(true);
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `rep-${Date.now()}`;
    const mode = await onSubmitBarrier({
      id,
      stopId,
      kind,
      note: `${label} reported at ${destinationName}`,
      createdAt: new Date().toISOString(),
      isSample: false,
      syncStatus: "pending",
    });
    setStatusMsg(
      mode === "online" ? t(lang, "reportSavedOnline") : t(lang, "reportSavedOffline")
    );
    setSending(false);
  };

  return (
    <main class="screen">
      <section class="card card-highlight" style={{ textAlign: "center" }}>
        <h2 class="heading-lg">{t(lang, "arrivedTitle")}</h2>
        <p class="muted" style={{ marginTop: "4px", fontWeight: 700 }}>{destinationName}</p>
        <p style={{ marginTop: "14px", fontWeight: 700 }}>{t(lang, "wasItEasy")}</p>
        <div class="grid-3" style={{ marginTop: "10px" }}>
          <button
            type="button"
            class={`face-btn ${rating === "easy" ? "selected" : ""}`}
            aria-pressed={rating === "easy"}
            onClick={() => pickRating("easy")}
          >
            <IconSmile size={38} />
            <span>{t(lang, "faceEasy")}</span>
          </button>
          <button
            type="button"
            class={`face-btn ${rating === "okay" ? "selected" : ""}`}
            aria-pressed={rating === "okay"}
            onClick={() => pickRating("okay")}
          >
            <IconMeh size={38} />
            <span>{t(lang, "faceOkay")}</span>
          </button>
          <button
            type="button"
            class={`face-btn ${rating === "hard" ? "selected" : ""}`}
            aria-pressed={rating === "hard"}
            onClick={() => pickRating("hard")}
          >
            <IconFrown size={38} />
            <span>{t(lang, "faceHard")}</span>
          </button>
        </div>
        {ratingSaved && (
          <p class="badge badge-verified" style={{ marginTop: "12px" }} role="status">
            {lang === "mr" ? "अभिप्राय जतन झाला — धन्यवाद!" : lang === "hi" ? "फ़ीडबैक सेव हुआ — धन्यवाद!" : "Feedback saved — thank you!"}
          </p>
        )}
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "10px" }}>{t(lang, "reportTitle")}</p>
        <div class="wrap-row">
          {BARRIER_OPTIONS.map((b) => (
            <button
              key={b.kind}
              type="button"
              class="btn"
              disabled={sending}
              onClick={() => report(b.kind, t(lang, b.key))}
            >
              {t(lang, b.key)}
            </button>
          ))}
        </div>
        {statusMsg && (
          <div class="status-banner status-info" style={{ marginTop: "12px" }} role="status">
            {statusMsg}
          </div>
        )}
      </section>

      <button type="button" class="btn btn-accent btn-block" onClick={onTellFamily}>
        <IconFamily size={20} />
        <span>{t(lang, "tellFamily")}</span>
      </button>

      <button type="button" class="btn btn-primary btn-block" onClick={onDone}>
        {t(lang, "navAsk")}
      </button>
    </main>
  );
}
