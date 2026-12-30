import type { ComponentChildren } from "preact";

interface IconProps {
  size?: number;
}

const base = (size: number, children: ComponentChildren) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const IconMic = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
    </>
  );

export const IconBack = ({ size = 24 }: IconProps) =>
  base(size, <path d="M15 18l-6-6 6-6M9 12h10" />);

export const IconVolume = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9.5 9.5 0 0 1 0 14" />
    </>
  );

export const IconMute = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M23 9l-6 6M17 9l6 6" />
    </>
  );

export const IconHome = ({ size = 24 }: IconProps) =>
  base(size, <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />);

export const IconHospital = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M12 8v8M8 12h8" />
    </>
  );

export const IconFamily = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M21 20v-1.5a3.5 3.5 0 0 0-3-3.4" />
    </>
  );

export const IconPhone = ({ size = 24 }: IconProps) =>
  base(
    size,
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.1 5.2 2 2 0 0 1 5.1 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9.1 11a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.6 1.9z" />
  );

export const IconCamera = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <path d="M4 7h4l2-2h4l2 2h4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  );

export const IconBookmark = ({ size = 24 }: IconProps) =>
  base(size, <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" />);

export const IconSettings = ({ size = 24 }: IconProps) =>
  base(
    size,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" />
    </>
  );

export const IconArrowUp = ({ size = 48 }: IconProps) =>
  base(size, <path d="M12 19V5M5 12l7-7 7 7" />);

export const IconAlert = ({ size = 22 }: IconProps) =>
  base(
    size,
    <>
      <path d="M12 3L2 20h20L12 3z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  );

export const IconCard = ({ size = 22 }: IconProps) =>
  base(
    size,
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 10h8M6 14h5" />
    </>
  );

export const IconRefresh = ({ size = 22 }: IconProps) =>
  base(
    size,
    <>
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
      <path d="M21 3v5h-5" />
    </>
  );

export const IconSmile = ({ size = 36 }: IconProps) =>
  base(
    size,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2M9 10h.01M15 10h.01" />
    </>
  );

export const IconMeh = ({ size = 36 }: IconProps) =>
  base(
    size,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 15h7M9 10h.01M15 10h.01" />
    </>
  );

export const IconFrown = ({ size = 36 }: IconProps) =>
  base(
    size,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 16s1.3-2 3.5-2 3.5 2 3.5 2M9 10h.01M15 10h.01" />
    </>
  );

export const IconCheck = ({ size = 22 }: IconProps) =>
  base(size, <path d="M20 6L9 17l-5-5" />);

export const IconMap = ({ size = 22 }: IconProps) =>
  base(size, <path d="M9 4l6 2 5-2v14l-5 2-6-2-5 2V6l5-2zM9 4v14M15 6v14" />);
