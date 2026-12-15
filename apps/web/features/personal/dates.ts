import type { AgendaEvent } from "@open-gpt-live/protocol";

export function day(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}
const two = (value: number) => String(value).padStart(2, "0");
export const dateKey = (date: Date) => [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
export const localInput = (date: Date) => dateKey(date) + "T" + two(date.getHours()) + ":" + two(date.getMinutes());
export const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function onDate(items: AgendaEvent[], date: Date) {
  const start = +day(date);
  const end = +day(date, 1);
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return items.filter((item) => item.allDay
    ? item.start < utc + 86400000 && item.end > utc
    : item.start < end && item.end > start);
}
export function overlaps(item: AgendaEvent, others: AgendaEvent[]) {
  return (
    !item.allDay &&
    others.some((other) => !other.allDay && other.id !== item.id && item.start < other.end && item.end > other.start)
  );
}

export function weekStart(date: Date) {
  return day(date, -((date.getDay() + 6) % 7));
}

export function minutes(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

interface Block {
  item: AgendaEvent;
  start: number;
  end: number;
  lane: number;
  lanes: number;
}

// Use wall-clock minutes so neighbouring days still line up across daylight saving.
// Split events at midnight and give each overlapping group its own set of columns.
export function dayBlocks(items: AgendaEvent[], date: Date): Block[] {
  const startOfDay = +day(date);
  const endOfDay = +day(date, 1);
  const blocks = onDate(items, date)
    .filter((e) => !e.allDay)
    .map((item) => {
      const start = item.start <= startOfDay ? 0 : minutes(new Date(item.start));
      const end = item.end >= endOfDay ? 1440 : minutes(new Date(item.end));
      const duration = Math.ceil((Math.min(item.end, endOfDay) - Math.max(item.start, startOfDay)) / 60000);
      return { item, start, end: end > start ? end : Math.min(1440, start + duration), lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let lanes: number[] = [];
  let group = 0,
    until = 0;
  function finish(index: number) {
    for (let i = group; i < index; i++) blocks[i]!.lanes = lanes.length;
    group = index;
    lanes = [];
  }
  blocks.forEach((block, i) => {
    if (block.start >= until) finish(i);
    const free = lanes.findIndex((end) => end <= block.start);
    block.lane = free < 0 ? lanes.length : free;
    lanes[block.lane] = block.end;
    until = Math.max(until, block.end);
  });
  finish(blocks.length);
  return blocks;
}

const colours = ["#7844ed", "#008e82", "#3275da", "#c66528", "#bc4985"];
export const eventColour = (index: number) => colours[index % colours.length];
