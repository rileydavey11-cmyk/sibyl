"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { AgendaEvent } from "@open-gpt-live/protocol";
import { Button } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { clock, dateKey, day, dayBlocks, minutes, onDate, weekStart, eventColour } from "./dates";
import s from "./week.module.css";

const hours = Array.from({ length: 24 }, (_, i) => i);
function range(first: Date, last: Date) {
  const month = (d: Date) => d.toLocaleDateString([], { month: "short" });
  const crossYear = first.getFullYear() !== last.getFullYear();
  const from =
    first.getDate() +
    (first.getMonth() === last.getMonth() ? "" : " " + month(first)) +
    (crossYear ? " " + first.getFullYear() : "");
  return from + " – " + last.getDate() + " " + month(last) + " " + last.getFullYear();
}
interface Props {
  items: AgendaEvent[];
  selected: Date;
  select: (d: Date, focus?: number) => void;
  open: (item: AgendaEvent) => void;
  create: (d: Date) => void;
  focusAt: number | undefined;
}
export function Week({ items, selected, select, open, create, focusAt }: Props) {
  const first = weekStart(selected);
  const start = +first;
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => day(new Date(start), i)), [start]);
  const [now, setNow] = useState(() => new Date());
  const scroller = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number }>();
  const { byDay, allDay, blocks } = useMemo(() => {
    const byDay = days.map((d) => onDate(items, d));
    return {
      byDay,
      allDay: byDay.map((list) => list.filter((e) => e.allDay)),
      blocks: byDay.map((list, i) => dayBlocks(list, days[i]!))
    };
  }, [days, items]);
  const scrollTo = (minute: number) => {
    const area = scroller.current;
    if (area) area.scrollTop = (Math.max(0, minute) * area.scrollHeight) / 1440;
  };
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    scrollTo(focusAt === undefined ? 7 * 60 : minutes(new Date(focusAt)) - 90);
  }, [start, focusAt]);

  function pickDate(d: Date, index: number) {
    const firstEvent = blocks[index]?.[0];
    if (+d === +selected) scrollTo(firstEvent ? firstEvent.start - 60 : 7 * 60);
    select(d, firstEvent ? Math.max(+d, firstEvent.item.start) : undefined);
  }
  function eventBlock(item: AgendaEvent, index: number, style?: CSSProperties, label?: string) {
    const time = item.allDay ? "All day" : clock(item.start) + " – " + clock(item.end);
    const common = {
      className: s.block,
      style: { "--tone": eventColour(index), ...style } as CSSProperties,
      title: item.title + " · " + time,
      "aria-label": item.title + " · " + time
    };
    const text = (
      <>
        <strong>{item.title}</strong>
        {label && <span>{label}</span>}
      </>
    );
    if (item.source && item.link)
      return (
        <a key={item.id} {...common} href={item.link}>
          {text}
        </a>
      );
    if (item.source)
      return (
        <div key={item.id} {...common}>
          {text}
        </div>
      );
    return (
      <button key={item.id} {...common} onClick={() => open(item)}>
        {text}
      </button>
    );
  }
  return (
    <section
      className={s.week}
      aria-label="Weekly calendar"
      style={
        {
          "--days": days.map((d) => (+d === +selected ? "minmax(0,2fr)" : "minmax(0,1fr)")).join(" ")
        } as CSSProperties
      }
    >
      <div className={s.bar}>
        <label className={s.range}>
          {range(first, days[6]!)} <Icon name="chevronDown" size={15} />
          <input
            aria-label="Jump to date"
            type="date"
            value={dateKey(selected)}
            onChange={(e) => {
              if (e.target.value) select(new Date(e.target.value + "T00:00"));
            }}
          />
        </label>
        {[-1, 1].map((n) => (
          <Button
            key={n}
            iconOnly
            aria-label={n === 1 ? "Next week" : "Previous week"}
            onClick={() => select(day(selected, 7 * n))}
          >
            <Icon name="chevronDown" className={n === 1 ? "iconRight" : "iconLeft"} />
          </Button>
        ))}
      </div>
      <div className={s.dates}>
        <span />
        {days.map((d, index) => (
          <button
            key={+d}
            aria-label={d.toLocaleDateString([], { dateStyle: "full" })}
            aria-pressed={+selected === +d}
            data-today={+day(now) === +d}
            onClick={() => pickDate(d, index)}
          >
            <span>{d.toLocaleDateString([], { weekday: "short" })}</span>
            <b>{d.getDate()}</b>
          </button>
        ))}
      </div>
      {allDay.some((a) => a.length > 0) && (
        <div className={s.allDay}>
          <span>All day</span>
          {allDay.map((list, i) => (
            <div key={i}>{list.map((item) => eventBlock(item, byDay[i]!.indexOf(item)))}</div>
          ))}
        </div>
      )}
      <div
        className={s.scroll}
        ref={scroller}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touch.current = t && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : undefined;
        }}
        onTouchCancel={() => {
          touch.current = undefined;
        }}
        onTouchEnd={(e) => {
          const from = touch.current,
            end = e.changedTouches[0];
          touch.current = undefined;
          if (!from || !end) return;
          const dx = end.clientX - from.x;
          if (Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(end.clientY - from.y) * 2)
            select(day(selected, dx < 0 ? 7 : -7));
        }}
      >
        <div className={s.grid}>
          <div className={s.hours}>
            {hours.map((h) => (
              <span key={h}>{String(h).padStart(2, "0")}:00</span>
            ))}
          </div>
          {days.map((d, i) => (
            <div className={s.column} key={+d} data-selected={+d === +selected}>
              {hours.map((h) => (
                <button
                  key={h}
                  tabIndex={-1}
                  className={s.hour}
                  aria-label={"New event " + dateKey(d) + " " + h + ":00"}
                  onClick={(e) => {
                    const bounds = e.currentTarget.getBoundingClientRect();
                    const when = day(d);
                    when.setHours(h, e.detail && e.clientY - bounds.top >= bounds.height / 2 ? 30 : 0);
                    create(when);
                  }}
                />
              ))}
              {blocks[i]!.map(({ item, start, end, lane, lanes }) =>
                eventBlock(
                  item,
                  byDay[i]!.indexOf(item),
                  {
                    top: start / 14.4 + "%",
                    height: "calc(" + (end - start) / 14.4 + "% - 1px)",
                    left: (lane * 100) / lanes + "%",
                    width: "calc(" + 100 / lanes + "% - 1px)"
                  },
                  end - start >= 45 && lanes === 1
                    ? String(Math.floor(start / 60)).padStart(2, "0") + ":" + String(start % 60).padStart(2, "0")
                    : undefined
                )
              )}
              {+day(now) === +d && <div className={s.now} style={{ top: minutes(now) / 14.4 + "%" }} />}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
