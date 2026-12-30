import { t } from "../i18n";
import { speak } from "../lib/speech";
import type { Lang } from "../types/transit";
import { IconVolume } from "../components/Icons";

export function DriverCardScreen({
  routeNumber,
  destinationMarathi,
  destinationEnglish,
  lang,
  preferredVoice,
  onBack,
}: {
  routeNumber: string | null;
  destinationMarathi: string;
  destinationEnglish: string;
  lang: Lang;
  preferredVoice: string;
  onBack: () => void;
}) {
  const cardLine = `मला कृपया ${destinationMarathi} येथे उतरवा.`;

  return (
    <main class="screen screen-no-nav">
      <section class="driver-card" aria-label={t(lang, "driverTitle")}>
        <div class="driver-route-badge">{routeNumber ?? "BUS / AUTO"}</div>
        <p class="driver-marathi">{cardLine}</p>
        <p style={{ fontSize: "1.15rem", fontWeight: 700, margin: 0, color: "#222" }}>
          Please drop me at {destinationEnglish}
        </p>
        <button
          type="button"
          class="btn btn-primary btn-block"
          style={{ minHeight: "60px", fontSize: "1.1rem" }}
          onClick={() => speak(cardLine, "mr", true, preferredVoice)}
        >
          <IconVolume size={24} />
          <span>{t(lang, "repeat")} (मराठी)</span>
        </button>
      </section>
      <p class="muted" style={{ textAlign: "center", fontSize: "0.86rem" }}>
        {t(lang, "driverSub")}
      </p>
      <button type="button" class="btn btn-block" onClick={onBack}>
        {t(lang, "driverBack")}
      </button>
    </main>
  );
}
