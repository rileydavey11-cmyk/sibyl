import type { AgendaEvent } from "@open-gpt-live/protocol";

export function day(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}
const two = (value: number) => String(value).padStart(2, "0");
export const dateKey = (date: Date) => [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
export const localInput = (date: Date) => dateKey(date) + "T" + two(date.getHours()) + ":" + two(date.getMinutes());
export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function onDate(items: AgendaEvent[], date: Date) {
  return items.filter((item) => {
    const start = item.allDay ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) : +day(date);
    const end = item.allDay ? start + 86400000 : +day(date, 1);
    return item.start < end && item.end > start;
  });
}
export function overlaps(item: AgendaEvent, others: AgendaEvent[]) {
  return (
    !item.allDay &&
    others.some((other) => !other.allDay && other.id !== item.id && item.start < other.end && item.end > other.start)
  );
}
