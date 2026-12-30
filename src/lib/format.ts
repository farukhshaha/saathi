/**
 * Smart human-readable units:
 * - Distances: meters under 1 km ("320 m"), km at 1 km+ ("1.4 km", "12 km")
 * - Durations: minutes under 1 hr ("25 min"), hr + min at 60 min+ ("1 hr", "1 hr 20 min")
 */
export function formatDistance(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m < 1000) return `${m} m`;
  const km = m / 1000;
  const formatted = km >= 10 ? Math.round(km).toString() : km.toFixed(1).replace(/\.0$/, "");
  return `${formatted} km`;
}

export function formatDuration(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  return mins === 0 ? `${hrs} hr` : `${hrs} hr ${mins} min`;
}

export function formatAgeShort(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 15) return "Live";
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h`;
}
