// Display-only helpers. All Dates remain in the same browser-local timezone
// already used by CalendarPage and the existing appointment API.
export const HOUR_HEIGHT = 47;
export const MIN_CARD_HEIGHT = 44;
const midnight = (date) => { const d = new Date(date); d.setHours(0, 0, 0, 0); return d; };
const nextMidnight = (date) => { const d = midnight(date); d.setDate(d.getDate() + 1); return d; };
const minuteOfDay = (date) => date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;

export function daySegment(appointment, day) {
  const from = midnight(day), to = nextMidnight(day);
  const start = new Date(appointment.start), end = new Date(appointment.end);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start || end <= from || start >= to) return null;
  const startMinute = start <= from ? 0 : minuteOfDay(start);
  const endMinute = end >= to ? 1440 : minuteOfDay(end);
  // Repeated local wall-clock times on DST fall-back day can otherwise yield
  // a negative displayed duration. Preserve the appointment as a visible card.
  return { appointment, startMinute, endMinute: Math.max(startMinute + 1, endMinute) };
}

export function hourWindow(days, appointments, preferred = [8, 17]) {
  let [start, end] = preferred;
  for (const day of days) for (const a of appointments) {
    const segment = daySegment(a, day);
    if (!segment) continue;
    start = Math.min(start, Math.floor(segment.startMinute / 60));
    end = Math.max(end, Math.ceil(segment.endMinute / 60));
  }
  return { start: Math.max(0, start), end: Math.min(24, end) };
}

// Measure the real available height rather than assuming a screen resolution.
export function fitWeekHourHeight(availableHeight, headerHeight, hourCount) {
  if (!Number.isFinite(availableHeight) || availableHeight <= 0 || !Number.isFinite(headerHeight) || headerHeight <= 0 || !Number.isFinite(hourCount) || hourCount <= 0) return HOUR_HEIGHT;
  // Keep dense/extended schedules readable; they scroll inside the grid.
  return Math.max(34, Math.floor((availableHeight - headerHeight) / hourCount * 16) / 16);
}

export function dayCards(day, appointments, window, hourHeight = HOUR_HEIGHT) {
  const maxHeight = (window.end - window.start) * hourHeight;
  const cards = appointments.map(a => daySegment(a, day)).filter(Boolean).flatMap(segment => {
    const start = Math.max(window.start * 60, segment.startMinute);
    const end = Math.min(window.end * 60, segment.endMinute);
    if (end <= start) return [];
    // Compact two-line cards (like the approved layout). Short appointments
    // keep their exact printed start/end; the visual minimum is for legibility.
    const startTop = (start - window.start * 60) / 60 * hourHeight;
    const height = Math.min(maxHeight, Math.max(Math.min(MIN_CARD_HEIGHT, hourHeight), (end - start) / 60 * hourHeight));
    const top = Math.max(0, Math.min(startTop, maxHeight - height));
    return [{ ...segment, top, height, bottom: top + height }];
  }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  // Partition overlapping visual intervals into lanes, including short cards
  // with a minimum height, so they do not cover each other.
  let group = [], laneEnds = [], groupEnd = -1;
  const result = [];
  const flush = () => {
    if (group.length) result.push(...group.map(card => ({ ...card, lanes: laneEnds.length })));
    group = []; laneEnds = []; groupEnd = -1;
  };
  for (const card of cards) {
    if (card.top >= groupEnd) flush();
    let lane = laneEnds.findIndex(end => end <= card.top);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = card.bottom;
    groupEnd = Math.max(groupEnd, card.bottom);
    group.push({ ...card, lane });
  }
  flush();
  return result;
}

export function compactRangeLabel(from, toInclusive, locale) {
  const fmt = (d, options) => d.toLocaleDateString(locale, options);
  if (from.getFullYear() === toInclusive.getFullYear() && from.getMonth() === toInclusive.getMonth()) {
    // Intl.DateTimeFormat.formatRange respects local month/day ordering and
    // avoids repeating the month/year in the common single-month week.
    const formatter = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" });
    return formatter.formatRange ? formatter.formatRange(from, toInclusive) :
      `${fmt(from, { month:"short", day:"numeric" })}–${fmt(toInclusive, { day:"numeric", year:"numeric" })}`;
  }
  const formatter = new Intl.DateTimeFormat(locale, {month:"short",day:"numeric",year:"numeric"});
  return formatter.formatRange ? formatter.formatRange(from, toInclusive) : `${formatter.format(from)} – ${formatter.format(toInclusive)}`;
}
