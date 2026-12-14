/** Locale-aware sizes and durations, for the CLI and the UI. */

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/** 1,234,567 → "1.2 MB" (decimal units, as Finder shows them). */
export function formatBytes(bytes: number, locale = 'en'): string {
  let unit = 0;
  let value = bytes;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: BYTE_UNITS[unit],
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

/** 3725 → "1 hr, 2 min, 5 sec"; under a minute keeps one decimal place. */
export function formatDuration(seconds: number, locale = 'en'): string {
  const s = Math.max(0, seconds);
  if (s < 60) {
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'short',
      maximumFractionDigits: 1,
    }).format(s);
  }
  const whole = Math.round(s);
  return new Intl.DurationFormat(locale, { style: 'short' }).format({
    hours: Math.floor(whole / 3600),
    minutes: Math.floor((whole % 3600) / 60),
    seconds: whole % 60,
  });
}
