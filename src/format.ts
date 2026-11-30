/** Short relative time: "just now", "5 min ago", "3 h ago", "12 days ago", else the date. */
export function ago(ms: number, now: number): string {
  const d = Math.max(0, now - ms);
  if (d < 45_000) return 'just now';
  const min = Math.round(d / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(d / 3_600_000);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(d / 86_400_000);
  if (days < 45) return days === 1 ? '1 day ago' : `${days} days ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

/** First and last characters of an id: "a1b2c3d4…e5f6a7b8". */
export function shorten(s: string, head = 8, tail = 6): string {
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}

/** Confirmations in words. */
export function confirmationsText(n: number): string {
  if (n <= 0) return 'Pending';
  if (n >= 100) return '100+ confirmations';
  return n === 1 ? '1 confirmation' : `${n} confirmations`;
}

/** The host of a server address, for display ("doge-electrs-demo.qed.me"). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Heading for a day of activity: "Today", "Yesterday", a weekday for the last week, else the date. Local calendar days. */
export function dayLabel(ms: number, now: number, locale?: string): string {
  const start = (t: number): number => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((start(now) - start(ms)) / 86_400_000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return new Date(ms).toLocaleDateString(locale, { weekday: 'long' });
  return new Date(ms).toLocaleDateString(locale, { year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' });
}

/** Local calendar day key (YYYY-MM-DD) used to group activity. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
