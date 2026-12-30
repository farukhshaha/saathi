import { pickLoc, t } from "../i18n";
import type { Destination, Lang, RiderProfile } from "../types/transit";
import { IconCheck, IconRefresh } from "../components/Icons";
import { ProvenanceChip } from "../components/Chrome";

const PROFILE_KEYS: Record<
  RiderProfile,
  "profileSenior" | "profileWheelchair" | "profileLowVision" | "profileStudent" | "profileNewcomer"
> = {
  senior: "profileSenior",
  wheelchair: "profileWheelchair",
  low_vision: "profileLowVision",
  student: "profileStudent",
  newcomer: "profileNewcomer",
};

export function ConfirmScreen({
  destination,
  profile,
  transcript,
  lang,
  onConfirm,
  onReject,
}: {
  destination: Destination;
  profile: RiderProfile;
  transcript: string | null;
  lang: Lang;
  onConfirm: () => void;
  onReject: () => void;
}) {
  return (
    <main class="screen" style={{ justifyContent: "center" }}>
      <section class="card" style={{ textAlign: "center", padding: "28px 20px", gap: "16px", display: "flex", flexDirection: "column" }}>
        <p class="section-label">{t(lang, "confirmQuestion")}</p>
        <h2 class="heading-lg" style={{ fontSize: "1.8rem" }}>
          {pickLoc(destination.name, lang)}
        </h2>
        <div class="wrap-row" style={{ justifyContent: "center" }}>
          <span class="badge badge-reported">{t(lang, PROFILE_KEYS[profile])}</span>
          <ProvenanceChip provenance={destination.provenance} lang={lang} />
        </div>
        {transcript && (
          <p class="muted" style={{ fontSize: "0.9rem", background: "var(--surface-muted)", padding: "8px 12px", borderRadius: "10px" }}>
            “{transcript}”
          </p>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "8px" }}>
          <button type="button" class="btn btn-accent btn-block" style={{ minHeight: "62px", fontSize: "1.15rem" }} onClick={onConfirm}>
            <IconCheck size={24} />
            <span>{t(lang, "confirmYes")}</span>
          </button>
          <button type="button" class="btn btn-block" style={{ minHeight: "56px" }} onClick={onReject}>
            <IconRefresh size={22} />
            <span>{t(lang, "confirmNo")}</span>
          </button>
        </div>
      </section>
    </main>
  );
}
