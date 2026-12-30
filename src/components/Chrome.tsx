import { t } from "../i18n";
import type { Lang, Provenance } from "../types/transit";
import { IconBack, IconBookmark, IconFamily, IconMic, IconMute, IconSettings, IconVolume } from "./Icons";

export function BackBar({
  title,
  lang,
  canGoBack,
  voiceEnabled,
  onBack,
  onToggleVoice,
}: {
  title: string;
  lang: Lang;
  canGoBack: boolean;
  voiceEnabled: boolean;
  onBack: () => void;
  onToggleVoice: () => void;
}) {
  return (
    <header class="topbar">
      <button
        type="button"
        class={`icon-btn ${canGoBack ? "" : "hidden-slot"}`}
        aria-label={t(lang, "back")}
        onClick={onBack}
      >
        <IconBack size={24} />
      </button>
      <h1 class="topbar-title">{title}</h1>
      <button
        type="button"
        class="icon-btn"
        aria-label={voiceEnabled ? t(lang, "mute") : t(lang, "unmute")}
        aria-pressed={voiceEnabled}
        onClick={onToggleVoice}
      >
        {voiceEnabled ? <IconVolume size={22} /> : <IconMute size={22} />}
      </button>
    </header>
  );
}

export type TabId = "ask" | "saved" | "family" | "more";

export function BottomNav({
  activeTab,
  lang,
  onSelect,
}: {
  activeTab: TabId;
  lang: Lang;
  onSelect: (tab: TabId) => void;
}) {
  const items: Array<{ id: TabId; label: string; icon: preact.JSX.Element }> = [
    { id: "ask", label: t(lang, "navAsk"), icon: <IconMic size={22} /> },
    { id: "saved", label: t(lang, "navSaved"), icon: <IconBookmark size={22} /> },
    { id: "family", label: t(lang, "navFamily"), icon: <IconFamily size={22} /> },
    { id: "more", label: t(lang, "navMore"), icon: <IconSettings size={22} /> },
  ];

  return (
    <nav class="bottom-nav" aria-label="Primary navigation">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          class="nav-item"
          aria-current={activeTab === item.id ? "page" : undefined}
          onClick={() => onSelect(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function ProvenanceChip({
  provenance,
  lang,
}: {
  provenance: Provenance;
  lang: Lang;
}) {
  const map: Record<Provenance, { cls: string; key: "provVerified" | "provEstimated" | "provReported" | "provUnknown" }> = {
    verified: { cls: "badge-verified", key: "provVerified" },
    estimated: { cls: "badge-estimated", key: "provEstimated" },
    reported: { cls: "badge-reported", key: "provReported" },
    unknown: { cls: "badge-unknown", key: "provUnknown" },
  };
  const info = map[provenance];
  return <span class={`badge ${info.cls}`}>{t(lang, info.key)}</span>;
}
