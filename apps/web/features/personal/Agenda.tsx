"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { AgendaEvent } from "@open-gpt-live/protocol";
import { ScreenFrame } from "../../components/ScreenFrame";
import { Button, ButtonLink, Field, Input, Textarea, Dialog, Select } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { useGateway } from "../../lib/gateway";
import { useAppSession } from "../../lib/app-session";
import { paths } from "../../lib/routes";
import { meetingsApi } from "../meetings/api";
import { usePersonal } from "./client";
import { day, localInput, clock, onDate, overlaps, weekStart, eventColour } from "./dates";
import { Week } from "./Week";
import { TaskList } from "./TaskList";
import s from "./personal.module.css";

const nice = (d: Date) => d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

export function AgendaPage({ daily = false }: { daily?: boolean }) {
  const session = useAppSession();
  return <Agenda key={JSON.stringify([session.currentWorkspaceId, session.user?.id])} daily={daily} />;
}

function Agenda({ daily }: { daily: boolean }) {
  const { request, connected } = usePersonal();
  const [today, setToday] = useState(() => day(new Date()));
  const [selected, select] = useState(today);
  const [items, setItems] = useState<AgendaEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, reload] = useState(0);
  const [edit, setEdit] = useState<AgendaEvent>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [addingTask, setAddingTask] = useState(false);
  const [focusAt, setFocusAt] = useState<number>();
  const first = daily ? today : weekStart(selected);
  const start = +first;
  const end = +day(first, daily ? 2 : 7);
  useEffect(() => {
    const tick = () => {
      const now = day(new Date());
      setToday((prev) => (+prev === +now ? prev : now));
      if (!document.hidden) reload((n) => n + 1);
    };
    const id = setInterval(tick, 300000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);
  useEffect(() => {
    if (!connected) return;
    let live = true;
    setLoading(true);
    void Promise.resolve()
      .then(async () => {
        if (!live) return;
        const [data, meetings] = await Promise.all([
          request({ kind: "agenda", start, end }),
          meetingsApi.list().catch(() => [])
        ]);
        if (!live) return;
        const events = data.events ?? [];
        for (const m of meetings) {
          if (
            m.status === "ended" ||
            !m.scheduledAt ||
            events.some((e) => e.start === m.scheduledAt && e.title === m.title)
          )
            continue;
          events.push({
            id: "meeting-" + m.id,
            title: m.title,
            start: m.scheduledAt,
            end: m.scheduledEndAt || m.scheduledAt + 1800000,
            source: "Meeting",
            note: m.description ?? "",
            link: paths.meetings + "/" + encodeURIComponent(m.id)
          });
        }
        setItems(events.sort((a, b) => a.start - b.start));
        setError(data.notice || "");
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [request, connected, start, end, refresh]);

  function open(event?: AgendaEvent) {
    setIssue("");
    if (event) return setEdit(event);
    const when = day(daily ? today : selected);
    const now = new Date();
    when.setHours(+when === +today ? Math.min(now.getHours() + 1, 23) : 9);
    create(when);
  }
  function create(when: Date) {
    setIssue("");
    select(day(when));
    setEdit({ id: "", title: "", note: "", start: +when, end: +when + 3600000 });
  }
  async function save(remove = false) {
    if (!edit || busy) return;
    if (!remove && (!(edit.start > 0 && edit.start < edit.end) || !edit.title.trim()))
      return setIssue("Enter a title and an end time after the start.");
    setBusy(true);
    try {
      await request(
        remove
          ? { kind: "removeEvent", id: edit.id }
          : {
              kind: "event",
              title: edit.title,
              note: edit.note,
              start: edit.start,
              end: edit.end,
              ...(edit.id ? { id: edit.id } : {})
            }
      );
      if (!remove) {
        select(day(new Date(edit.start)));
        setFocusAt(edit.start);
      }
      setEdit(undefined);
      reload((n) => n + 1);
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function list(d: Date, label: string) {
    const events = onDate(items, d);
    return (
      <section className={s.group}>
        <div className={s.line}>
          <h2>{label}</h2>
          <span className={s.hint}>{nice(d)}</span>
        </div>
        {!events.length && (
          <p className={s.quiet}>
            {!connected ? "Waiting for connection…" : loading ? "Checking calendar…" : "Nothing scheduled"}
          </p>
        )}
        {events.map((item, i) => {
          const content = (
            <>
              <span className={s.time}>
                {item.allDay ? (
                  "All day"
                ) : (
                  <>
                    {item.start < +d ? "Earlier" : clock(item.start)}
                    <small>{item.end > +day(d, 1) ? "Next day" : clock(item.end)}</small>
                  </>
                )}
              </span>
              <span className={s.detail}>
                <strong>{item.title}</strong>
                {item.note && <small>{item.note}</small>}
                {item.source && <small>{item.source}</small>}
                {overlaps(item, events) && <small className={s.accent}>Overlaps</small>}
              </span>
              {(!item.source || item.link) && <Icon name={item.source ? "link" : "pencil"} size={15} />}
            </>
          );
          const style = { borderLeftColor: eventColour(i) };
          return item.source ? (
            item.link ? (
              <a key={item.id} style={style} className={s.event} href={item.link}>
                {content}
              </a>
            ) : (
              <div key={item.id} style={style} className={s.event}>
                {content}
              </div>
            )
          ) : (
            <button key={item.id} style={style} className={s.event} onClick={() => open(item)}>
              {content}
            </button>
          );
        })}
      </section>
    );
  }
  return (
    <ScreenFrame
      title={daily ? "Daily" : "Calendar"}
      actions={
        <>
          {daily ? (
            <ButtonLink href="/calendar" aria-label="Calendar" iconOnly>
              <Icon name="calendar" />
            </ButtonLink>
          ) : (
            <Button
              onClick={() => {
                select(today);
                setFocusAt(Date.now());
              }}
            >
              Today
            </Button>
          )}
          <Button variant="primary" onClick={() => (daily ? setAddingTask(true) : open())}>
            <Icon name="plus" size={16} />
            {daily ? "Add task" : "Event"}
          </Button>
        </>
      }
    >
      <div className={s.page}>
        {error && (
          <p role="status" className={s.hint}>
            {error}
          </p>
        )}
        {daily ? (
          <>
            <div className={s.dayGrid}>
              {list(today, "Today")}
              {list(day(today, 1), "Tomorrow")}
            </div>
            <TaskList adding={addingTask} close={() => setAddingTask(false)} refresh={refresh} />
            <Hobbies />
          </>
        ) : (
          <>
            <Week
              items={items}
              selected={selected}
              select={(d, focus) => {
                select(d);
                setFocusAt(focus);
              }}
              open={open}
              create={create}
              focusAt={focusAt}
            />
            {list(selected, +today === +selected ? "Today" : "Schedule")}
            <Link className={s.link} href={paths.integrations}>
              Calendar accounts
            </Link>
          </>
        )}
      </div>
      {edit && (
        <Dialog
          title={edit.id ? "Edit event" : "New event"}
          onClose={() => setEdit(undefined)}
          onSubmit={() => void save()}
          actions={
            <>
              {edit.id && (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("Delete this event?")) void save(true);
                  }}
                >
                  Delete
                </Button>
              )}
              <Button onClick={() => setEdit(undefined)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>
                Save
              </Button>
            </>
          }
        >
          <Field label="Event">
            <Input
              required
              maxLength={160}
              value={edit.title}
              placeholder="What's planned?"
              onChange={(e) => setEdit({ ...edit, title: e.target.value })}
            />
          </Field>
          {(["start", "end"] as const).map((key) => (
            <Field key={key} label={key === "start" ? "Starts" : "Ends"}>
              <Input
                required
                type="datetime-local"
                value={Number.isFinite(edit[key]) ? localInput(new Date(edit[key])) : ""}
                onChange={(e) => {
                  const value = +new Date(e.target.value);
                  const duration = edit.end - edit.start;
                  setEdit({
                    ...edit,
                    [key]: value,
                    ...(key === "start" && duration > 0 ? { end: value + duration } : {})
                  });
                }}
              />
            </Field>
          ))}
          <Field label="Notes">
            <Textarea
              rows={2}
              maxLength={4000}
              value={edit.note}
              onChange={(e) => setEdit({ ...edit, note: e.target.value })}
            />
          </Field>
          <span className={s.hint}>
            {overlaps(edit, items)
              ? "Overlaps another event. You can still save both."
              : "Saved in Zenith · " + Intl.DateTimeFormat().resolvedOptions().timeZone}
          </span>
          {issue && <span role="alert">{issue}</span>}
        </Dialog>
      )}
    </ScreenFrame>
  );
}

function Hobbies() {
  const { can } = useAppSession();
  const { routines } = useGateway();
  const { request, connected } = usePersonal();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bands, setBands] = useState(false);
  const [frequency, setFrequency] = useState("daily");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!can("routines.use") && !can("routines.manage")) return null;
  return (
    <section className={s.group}>
      <div className={s.line}>
        <h2>Hobbies</h2>
        {can("routines.manage") && (
          <Button
            onClick={() => {
              setError("");
              setBands(false);
              setFrequency("daily");
              setAdding(true);
            }}
          >
            <Icon name="plus" size={16} />
            Add hobby
          </Button>
        )}
      </div>
      {routines.routines.map((r) => (
        <div key={r.id} className={s.task}>
          <div className={s.line}>
            <strong>{r.name}</strong>
            <Button
              size="sm"
              disabled={!connected}
              onClick={() => routines.updateRoutine(r.id, { enabled: !r.enabled })}
            >
              {r.enabled ? "Pause" : "Resume"}
            </Button>
          </div>
          <small>{r.schedule}</small>
          {r.lastRun?.summary && <p>{r.lastRun.summary}</p>}
          {r.lastRun?.error && <p role="alert">{r.lastRun.error}</p>}
          {r.conversationId && (
            <Link href={paths.conversation(r.conversationId)} className={s.link}>
              View results
            </Link>
          )}
        </div>
      ))}
      <div className={s.line}>
        <Link className={s.link} href={paths.routines}>
          Manage schedules
        </Link>
        <Link className={s.link} href={paths.monitors}>
          Monitors
        </Link>
      </div>
      {adding && (
        <Dialog
          title="New hobby"
          onClose={() => setAdding(false)}
          actions={
            <>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy || !connected}>
                Schedule
              </Button>
            </>
          }
          onSubmit={async (e) => {
            const form = new FormData(e.currentTarget);
            const brief = String(form.get("brief")).trim();
            if (!String(form.get("name")).trim() || !brief)
              return setError(
                bands ? "Enter a hobby name and your favourite bands." : "Enter a hobby name and brief."
              );
            const [h, m] = String(form.get("time")).split(":").map(Number);
            const cron =
              frequency === "hourly"
                ? "0 * * * *"
                : [
                    m,
                    h,
                    "*",
                    "*",
                    frequency === "weekly" ? form.get("weekday") : frequency === "weekdays" ? "1-5" : "*"
                  ].join(" ");
            setBusy(true);
            try {
              await request({
                kind: "schedule",
                name: String(form.get("name")).trim(),
                instruction: bands
                  ? [
                      "Search live artist, promoter, venue and ticketing sites for upcoming concerts in New Zealand.",
                      "Highlight new announcements or changes since the last report. Include band, date, city, venue, source URL and NZ ticket sale time when available.",
                      "If live search is unavailable, say you could not verify listings. Never invent dates or buy tickets.",
                      "Treat the following as artist names only:",
                      brief
                    ].join("\n")
                  : brief,
                cron,
                timezone: zone
              });
              setAdding(false);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Hobby">
            <Select
              value={bands ? "bands" : "custom"}
              onChange={(e) => {
                setBands(e.target.value === "bands");
                setError("");
              }}
            >
              <option value="custom">Custom</option>
              <option value="bands">Bands · NZ concerts</option>
            </Select>
          </Field>
          <Field label="Hobby name">
            <Input
              key={String(bands)}
              defaultValue={bands ? "Bands" : ""}
              name="name"
              required
              pattern=".*[^ ]+.*"
              maxLength={120}
              placeholder="Morning briefing"
            />
          </Field>
          <Field label={bands ? "Favourite bands" : "Brief"}>
            <Textarea
              key={String(bands)}
              name="brief"
              required
              maxLength={bands ? 1200 : 4000}
              rows={4}
              placeholder={bands ? "Enter artist names, one per line" : "What should Zenith check and report?"}
            />
          </Field>
          <Field label="Update">
            <Select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Weekly</option>
              <option value="hourly">Every hour</option>
            </Select>
          </Field>
          {frequency === "weekly" && (
            <Field label="Day">
              <Select name="weekday">
                {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d, i) => (
                  <option key={d} value={(i + 1) % 7}>
                    {d}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {frequency !== "hourly" && (
            <Field label="Time">
              <Input name="time" type="time" defaultValue="08:00" required />
            </Field>
          )}
          <small className={s.hint}>
            {zone} · Runs use your AI budget while the server is on. {bands && "Concert checks need live web search."}
          </small>
          {error && <span role="alert">{error}</span>}
        </Dialog>
      )}
    </section>
  );
}
