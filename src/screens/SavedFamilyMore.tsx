import { useEffect, useState } from "preact/hooks";
import { STOP_BY_ID } from "../data";
import directoryRaw from "../data/directory.json";
import { pickLoc, t } from "../i18n";
import {
  createShareLink,
  fetchAnalytics,
  fetchVoices,
  type AnalyticsSummary,
  type VoiceOption,
} from "../lib/api";
import { clearAudioCache, countCachedAudio } from "../lib/offlineDb";
import { prefetchSpeech, speak } from "../lib/speech";
import type {
  BarrierReport,
  JourneyOption,
  Lang,
  RiderProfile,
  SavedTrip,
  TextSize,
  UserPrefs,
} from "../types/transit";
import { IconPhone, IconVolume } from "../components/Icons";

export function SavedScreen({
  trips,
  lang,
  onOpenTrip,
  onDeleteTrip,
}: {
  trips: SavedTrip[];
  lang: Lang;
  onOpenTrip: (trip: SavedTrip) => void;
  onDeleteTrip: (id: string) => void;
}) {
  return (
    <main class="screen">
      <h2 class="heading-lg">{t(lang, "savedTitle")}</h2>
      {trips.length === 0 ? (
        <div class="card">
          <p class="muted">{t(lang, "savedEmpty")}</p>
        </div>
      ) : (
        trips.map((trip) => (
          <article key={trip.id} class="card">
            <h3 class="heading-md">{pickLoc(trip.destinationName, lang)}</h3>
            <p class="muted" style={{ margin: "6px 0 12px" }}>
              {trip.option.modeSummary} · {trip.option.durationMin ?? t(lang, "notKnown")} {t(lang, "minUnit")} ·{" "}
              {trip.option.fareInr !== null ? `₹${trip.option.fareInr}` : t(lang, "notKnown")}
            </p>
            <div class="grid-2" style={{ gridTemplateColumns: "1fr auto" }}>
              <button type="button" class="btn btn-primary" onClick={() => onOpenTrip(trip)}>
                {t(lang, "startTrip")}
              </button>
              <button type="button" class="btn" onClick={() => onDeleteTrip(trip.id)}>
                ✕
              </button>
            </div>
          </article>
        ))
      )}
    </main>
  );
}

export function FamilyScreen({
  prefs,
  activeOption,
  destinationName,
  currentStep,
  arrived,
  activeShareToken,
  onShareCreated,
  onUpdatePhone,
}: {
  prefs: UserPrefs;
  activeOption: JourneyOption | null;
  destinationName: string;
  currentStep: string;
  arrived: boolean;
  activeShareToken: string | null;
  onShareCreated: (token: string) => void;
  onUpdatePhone: (phone: string) => void;
}) {
  const [shareUrl, setShareUrl] = useState<string | null>(
    activeShareToken ? `${window.location.origin}/?share=${activeShareToken}` : null
  );
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const makeLink = async () => {
    setErr(null);
    setCopied(false);
    try {
      const res = await createShareLink({
        routeSummary: activeOption?.modeSummary ?? "Planned trip",
        destinationName,
        currentStep: arrived ? "Arrived safely" : currentStep,
        arrived,
      });
      onShareCreated(res.token);
      setShareUrl(`${window.location.origin}${res.shareUrl}`);
    } catch {
      setErr("Offline — share link needs internet. Call or SMS directly below.");
    }
  };

  const copy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main class="screen">
      <h2 class="heading-lg">{t(prefs.lang, "familyTitle")}</h2>
      <div class="card">
        <p style={{ margin: "0 0 12px" }}>{t(prefs.lang, "familyDesc")}</p>
        <label for="fam-phone" class="section-label" style={{ display: "block", marginBottom: "6px" }}>
          {t(prefs.lang, "familyPhoneLabel")}
        </label>
        <input
          id="fam-phone"
          class="input"
          type="tel"
          placeholder="e.g. 98XXXXXXXX"
          value={prefs.familyPhone}
          onInput={(e) => onUpdatePhone((e.target as HTMLInputElement).value)}
        />
        {prefs.familyPhone.trim() && (
          <a
            href={`tel:${prefs.familyPhone.trim()}`}
            class="btn btn-accent btn-block"
            style={{ marginTop: "12px" }}
            role="button"
          >
            <IconPhone size={20} />
            <span>{t(prefs.lang, "familyCall")}</span>
          </a>
        )}
      </div>

      <div class="card">
        <button type="button" class="btn btn-primary btn-block" onClick={makeLink}>
          {t(prefs.lang, "familyCreateLink")}
        </button>
        {err && (
          <div class="status-banner status-offline" style={{ marginTop: "10px" }}>
            {err}
          </div>
        )}
        {shareUrl && (
          <div style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
            <input class="input" readonly value={shareUrl} aria-label="Share URL" />
            <button type="button" class="btn" onClick={copy}>
              {copied ? t(prefs.lang, "familyCopied") : t(prefs.lang, "familyCopy")}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

export function MoreScreen({
  prefs,
  pendingReports,
  onUpdatePrefs,
}: {
  prefs: UserPrefs;
  pendingReports: BarrierReport[];
  onUpdatePrefs: (patch: Partial<UserPrefs>) => void;
}) {
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceMode, setVoiceMode] = useState<"gemini" | "fallback">("fallback");
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [cachedCount, setCachedCount] = useState<number>(0);
  const [packStatus, setPackStatus] = useState<string | null>(null);

  useEffect(() => {
    fetchVoices(prefs.lang).then((res) => {
      setVoiceMode(res.mode);
      setVoices(res.voices);
    });
    fetchAnalytics().then(setAnalytics);
    countCachedAudio().then(setCachedCount);
  }, [prefs.lang]);

  const downloadOfflinePack = async () => {
    const phrases =
      prefs.lang === "mr"
        ? [
            "नमस्कार! मी साथी आहे.",
            "रस्ता ओलांडण्यापूर्वी वाहतूक तपासा.",
            "मला कृपया घाटी रुग्णालय (GMCH) येथे उतरवा.",
            "बस चुकली — तुमचा नवीन सोपा पर्याय येथे आहे.",
          ]
        : prefs.lang === "hi"
          ? [
              "नमस्ते! मैं साथी हूँ।",
              "सड़क पार करने से पहले ट्रैफ़िक देखें।",
              "कृपया मुझे घाटी अस्पताल पर उतार दें।",
              "बस छूट गई — यह आपका नया सबसे आसान विकल्प है।",
            ]
          : [
              "Namaste! I am Saathi.",
              "Check traffic before crossing.",
              "Please drop me at Ghati Hospital.",
              "Bus missed — here is your updated easiest option.",
            ];
    setPackStatus(prefs.lang === "mr" ? "आवाज डाउनलोड होत आहे…" : "Caching voice pack…");
    for (const p of phrases) {
      prefetchSpeech(p, prefs.lang, prefs.preferredVoice);
    }
    setTimeout(async () => {
      const n = await countCachedAudio();
      setCachedCount(n);
      setPackStatus(
        prefs.lang === "mr"
          ? "ऑफलाइन आवाज तयार! आता इंटरनेटशिवाय ऐकू शकता."
          : prefs.lang === "hi"
            ? "ऑफ़लाइन आवाज़ तैयार! अब बिना इंटरनेट सुन सकते हैं।"
            : "Offline voice phrases queued into IndexedDB cache."
      );
    }, 3500);
  };

  const samplePhrase: Record<Lang, string> = {
    mr: "नमस्कार! मी साथी आहे. मी तुम्हाला घाटी रुग्णालयापर्यंत सुरक्षितपणे नेण्यात मदत करेन.",
    hi: "नमस्ते! मैं साथी हूँ। मैं आपको घाटी अस्पताल तक सुरक्षित पहुँचाने में मदद करूँगा।",
    en: "Namaste! I am Saathi. I will guide you safely to Ghati Hospital, one step at a time.",
  };

  const profiles: Array<{ id: RiderProfile; key: "profileSenior" | "profileWheelchair" | "profileLowVision" | "profileStudent" | "profileNewcomer" }> = [
    { id: "senior", key: "profileSenior" },
    { id: "wheelchair", key: "profileWheelchair" },
    { id: "low_vision", key: "profileLowVision" },
    { id: "student", key: "profileStudent" },
    { id: "newcomer", key: "profileNewcomer" },
  ];

  return (
    <main class="screen">
      <h2 class="heading-lg">{t(prefs.lang, "moreTitle")}</h2>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "10px" }}>{t(prefs.lang, "profileLabel")}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              class={`btn btn-block ${prefs.profile === p.id ? "btn-primary" : ""}`}
              style={{ justifyContent: "flex-start" }}
              aria-pressed={prefs.profile === p.id}
              onClick={() => onUpdatePrefs({ profile: p.id })}
            >
              {t(prefs.lang, p.key)}
            </button>
          ))}
        </div>
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "10px" }}>{t(prefs.lang, "textSizeLabel")}</p>
        <div class="grid-3">
          {(["normal", "large", "xl"] as TextSize[]).map((sz) => (
            <button
              key={sz}
              type="button"
              class={`btn ${prefs.textSize === sz ? "btn-primary" : ""}`}
              aria-pressed={prefs.textSize === sz}
              onClick={() => onUpdatePrefs({ textSize: sz })}
            >
              {sz === "normal" ? "A" : sz === "large" ? "A+" : "A++"}
            </button>
          ))}
        </div>
        <button
          type="button"
          class={`btn btn-block ${prefs.highContrast ? "btn-primary" : ""}`}
          style={{ marginTop: "12px" }}
          aria-pressed={prefs.highContrast}
          onClick={() => onUpdatePrefs({ highContrast: !prefs.highContrast })}
        >
          {t(prefs.lang, "highContrastLabel")}: {prefs.highContrast ? "ON" : "OFF"}
        </button>
      </section>

      <section class="card">
        <div class="row-between" style={{ marginBottom: "8px" }}>
          <p class="section-label">
            {prefs.lang === "mr"
              ? "नैसर्गिक भारतीय आवाज"
              : prefs.lang === "hi"
                ? "प्राकृतिक भारतीय आवाज़"
                : "Natural Indian Voice"}
          </p>
          <span class={`badge ${voiceMode === "gemini" ? "badge-verified" : "badge-estimated"}`}>
            {voiceMode === "gemini" ? "Gemini 3.8 TTS" : "Device Fallback"}
          </span>
        </div>
        <select
          class="input"
          aria-label="Choose voice"
          value={prefs.preferredVoice}
          onChange={(e) => onUpdatePrefs({ preferredVoice: (e.target as HTMLSelectElement).value })}
        >
          {(voices.length > 0
            ? voices
            : [{ name: "mr-in-assistant-1", label: "Aai / Tai (Marathi · Maharashtra)", languageCode: "mr-IN", persona: "Warm, reassuring (default)" }]
          ).map((v) => (
            <option key={v.name} value={v.name}>
              {v.label ?? `${v.name} · ${v.languageCode}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="btn btn-accent btn-block"
          style={{ marginTop: "10px" }}
          onClick={() => speak(samplePhrase[prefs.lang], prefs.lang, true, prefs.preferredVoice)}
        >
          <IconVolume size={20} />
          <span>
            {prefs.lang === "mr"
              ? "आवाज ऐका"
              : prefs.lang === "hi"
                ? "आवाज़ सुनें"
                : "Test voice"}
          </span>
        </button>
        <div class="grid-2" style={{ marginTop: "8px" }}>
          <button type="button" class="btn" onClick={downloadOfflinePack}>
            {prefs.lang === "mr" ? "ऑफलाइन आवाज सेव्ह करा" : "Cache offline voice"}
          </button>
          <button
            type="button"
            class="btn"
            onClick={async () => {
              await clearAudioCache();
              setCachedCount(0);
              setPackStatus(null);
            }}
          >
            Clear ({cachedCount})
          </button>
        </div>
        {packStatus && (
          <p class="badge badge-verified" style={{ marginTop: "8px" }} role="status">
            {packStatus}
          </p>
        )}
      </section>

      {analytics && (
        <section class="card">
          <p class="section-label" style={{ marginBottom: "8px" }}>
            {prefs.lang === "mr"
              ? "शहर अडचण नोंदी (Barrier Insights)"
              : prefs.lang === "hi"
                ? "शहर समस्या रिपोर्ट (Barrier Insights)"
                : "City Accessibility Insights"}
          </p>
          <div class="route-metrics" style={{ margin: "6px 0 10px" }}>
            <div class="metric-box">
              <span class="metric-val">{analytics.sampleReports}</span>
              <span class="metric-lbl">Sample</span>
            </div>
            <div class="metric-box">
              <span class="metric-val">{analytics.liveReports}</span>
              <span class="metric-lbl">Live Rider</span>
            </div>
            <div class="metric-box">
              <span class="metric-val">{analytics.ratings.easy}</span>
              <span class="metric-lbl">Easy Trips</span>
            </div>
          </div>
          {Object.entries(analytics.byStop).slice(0, 4).map(([stopId, info]) => {
            const stop = STOP_BY_ID[stopId];
            return (
              <div key={stopId} class="row-between" style={{ padding: "6px 0", borderTop: "1px solid var(--border)", fontSize: "0.88rem" }}>
                <strong>{stop ? pickLoc(stop.name, prefs.lang) : stopId}</strong>
                <span class="badge badge-estimated tabular">
                  {info.total} report(s) ({info.sampleCount} sample)
                </span>
              </div>
            );
          })}
        </section>
      )}

      <section class="card">
        <p class="section-label" style={{ marginBottom: "10px" }}>{t(prefs.lang, "maxWalkLabel")}</p>
        <div class="grid-3">
          {[200, 500, 1000].map((m) => (
            <button
              key={m}
              type="button"
              class={`btn ${prefs.maxWalkMeters === m ? "btn-primary" : ""}`}
              aria-pressed={prefs.maxWalkMeters === m}
              onClick={() => onUpdatePrefs({ maxWalkMeters: m })}
            >
              {m}m
            </button>
          ))}
        </div>
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "8px" }}>
          {prefs.lang === "mr"
            ? "अधिकृत हेल्पलाइन नंबर"
            : prefs.lang === "hi"
              ? "आधिकारिक हेल्पलाइन नंबर"
              : "Official Transit Helplines"}
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {directoryRaw.helplines.map((h) => (
            <div key={h.id} class="row-between" style={{ borderTop: "1px solid var(--border)", paddingTop: "8px", gap: "8px" }}>
              <div style={{ fontSize: "0.86rem" }}>
                <strong>{h.name}</strong>
                <div class="muted" style={{ fontSize: "0.78rem" }}>{h.note}</div>
              </div>
              <a
                href={`tel:${h.tel}`}
                class="btn btn-accent"
                style={{ minHeight: "42px", padding: "6px 12px", fontSize: "0.85rem", whiteSpace: "nowrap" }}
              >
                <IconPhone size={16} />
                <span>{h.number}</span>
              </a>
            </div>
          ))}
        </div>
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "8px" }}>
          {prefs.lang === "mr"
            ? "रेल्वे वेळापत्रक (AWB — संभाजीनगर)"
            : prefs.lang === "hi"
              ? "रेलवे समय-सारणी (AWB — संभाजीनगर)"
              : "Major Trains (Station Code: AWB)"}
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {directoryRaw.trains.map((tr) => (
            <div key={tr.number} style={{ borderTop: "1px solid var(--border)", paddingTop: "8px", fontSize: "0.86rem" }}>
              <div class="row-between">
                <strong>{tr.number} · {tr.name}</strong>
                <span class={`badge ${tr.provenance === "verified" ? "badge-verified" : "badge-estimated"} tabular`}>
                  {tr.arrival}–{tr.departure}
                </span>
              </div>
              <div class="muted" style={{ fontSize: "0.78rem" }}>
                {tr.from} → {tr.to} ({tr.halt})
              </div>
            </div>
          ))}
        </div>
        <a
          href="https://enquiry.indianrail.gov.in/"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-block"
          style={{ marginTop: "10px" }}
        >
          Live Train Status (NTES) ↗
        </a>
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "8px" }}>
          {prefs.lang === "mr"
            ? "महामार्ग, टोल व खाजगी बस"
            : prefs.lang === "hi"
              ? "हाईवे, टोल व प्राइवेट बस"
              : "Highways, Tolls & Private Buses"}
        </p>
        {directoryRaw.highwaysAndTolls.map((hw) => (
          <div key={hw.name} style={{ borderTop: "1px solid var(--border)", paddingTop: "8px", marginTop: "6px", fontSize: "0.86rem" }}>
            <strong>{hw.name}</strong>
            <div class="muted" style={{ fontSize: "0.8rem" }}>{hw.nodes}</div>
            <div style={{ fontSize: "0.8rem", margin: "4px 0 8px" }}>{hw.tollInfo}</div>
            <a href={hw.mapsUrl} target="_blank" rel="noopener noreferrer" class="badge badge-reported" style={{ textDecoration: "none", padding: "5px 10px" }}>
              Open in Google Maps ↗
            </a>
          </div>
        ))}
        <a
          href="https://chalo.com/"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-primary btn-block"
          style={{ marginTop: "10px" }}
        >
          Live City Bus GPS (Chalo App) ↗
        </a>
      </section>

      <section class="card">
        <p class="section-label" style={{ marginBottom: "8px" }}>{t(prefs.lang, "sourcesTitle")}</p>
        <p style={{ margin: 0, fontSize: "0.9rem" }}>{t(prefs.lang, "sourcesNote")}</p>
        {pendingReports.length > 0 && (
          <p class="badge badge-estimated" style={{ marginTop: "10px" }}>
            Offline outbox: {pendingReports.length} report(s) waiting to sync
          </p>
        )}
      </section>
    </main>
  );
}
