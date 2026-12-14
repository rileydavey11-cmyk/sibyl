"use client";
import Link from "next/link";
import { useState } from "react";
import type { RoutineView } from "@open-gpt-live/protocol";
import { Button, Field, Input, Textarea, Dialog, Select } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { useGateway } from "../../lib/gateway";
import { useAppSession } from "../../lib/app-session";
import { paths } from "../../lib/routes";
import { usePersonal } from "./client";
import { artistDivider, hobbyNotes, hobbySchedule, hobbyCron, concertBrief } from "./hobby";
import s from "./personal.module.css";

export function HobbySections({ adding, close }: { adding: boolean; close: () => void }) {
  const { can, user } = useAppSession();
  const { routines, connected } = useGateway();
  const [editing, setEditing] = useState<RoutineView>();
  const manage = can("routines.manage");
  if (!can("routines.use") && !manage) return null;
  return (
    <>
      {routines.routines.map((r) => {
        const editable = manage || (!!user && user.id === r.createdBy);
        return (
          <section key={r.id} aria-label={r.name} className={s.hobby}>
            <div className={s.line}>
              <h2>{r.name}</h2>
              {editable && (
                <Button iconOnly aria-label={r.name + " settings"} onClick={() => setEditing(r)}>
                  <Icon name="sliders" />
                </Button>
              )}
            </div>
            <small>
              {!r.enabled && "Paused · "}
              {r.schedule}
            </small>
            {r.lastRun?.summary && <p>{r.lastRun.summary}</p>}
            {r.lastRun?.error && <p role="alert">{r.lastRun.error}</p>}
            <div className={s.line}>
              {r.conversationId ? (
                <Link href={paths.conversation(r.conversationId)} className={s.link}>
                  View results
                </Link>
              ) : (
                <span className={s.hint}>
                  {r.enabled && r.nextRunAt
                    ? "Next update · " +
                      new Date(r.nextRunAt).toLocaleString([], {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit"
                      })
                    : ""}
                </span>
              )}
              {editable && (
                <Button
                  size="sm"
                  disabled={!connected}
                  onClick={() => routines.updateRoutine(r.id, { enabled: !r.enabled })}
                >
                  {r.enabled ? "Pause" : "Resume"}
                </Button>
              )}
            </div>
          </section>
        );
      })}
      <div className={s.line}>
        <Link className={s.link} href={paths.routines}>
          Manage schedules
        </Link>
        <Link className={s.link} href={paths.monitors}>
          Monitors
        </Link>
      </div>
      {(adding || editing) && (
        <HobbyEditor
          item={editing}
          close={() => {
            setEditing(undefined);
            close();
          }}
        />
      )}
    </>
  );
}

function HobbyEditor({ item, close }: { item: RoutineView | undefined; close: () => void }) {
  const { request, connected } = usePersonal();
  const original = item?.cron ?? "0 8 * * *";
  const initial = hobbySchedule(original);
  const zone = item?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [frequency, setFrequency] = useState(initial.frequency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Keep all previous instructions editable, including the original concert preset.
  const fields = hobbyNotes(item?.instruction ?? "");
  const [bands, setBands] = useState(!!fields.artists);
  const [notes, setNotes] = useState(fields.notes);
  const [artists, setArtists] = useState(fields.artists);
  const [name, setName] = useState(item?.name ?? "");
  return (
    <Dialog
      title={item ? "Hobby settings" : "New hobby"}
      onClose={() => {
        if (!busy) close();
      }}
      actions={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !connected}>
            {item ? "Save" : "Schedule"}
          </Button>
        </>
      }
      onSubmit={async (e) => {
        if (busy) return;
        const form = new FormData(e.currentTarget);
        if (!name.trim() || !notes.trim() || (bands && !artists.trim()))
          return setError("Enter a name, AI notes and any required artists.");
        const instruction = notes.trim() + (bands ? artistDivider + artists.trim() : "");
        if (instruction.length > 4000) return setError("Shorten your AI notes and artist list to 4,000 characters.");
        setBusy(true);
        try {
          await request({
            kind: "schedule",
            ...(item ? { id: item.id } : {}),
            name: name.trim(),
            instruction,
            cron: hobbyCron(frequency, String(form.get("time")), String(form.get("weekday")), original),
            timezone: zone
          });
          close();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {!item && (
        <Field label="Hobby">
          <Select
            value={bands ? "bands" : "custom"}
            onChange={(e) => {
              const preset = e.target.value === "bands";
              setBands(preset);
              setError("");
              if (!name || name === "Bands") setName(preset ? "Bands" : "");
              if (!notes || notes === concertBrief) setNotes(preset ? concertBrief : "");
            }}
          >
            <option value="custom">Custom</option>
            <option value="bands">Bands · NZ concerts</option>
          </Select>
        </Field>
      )}
      <Field label="Hobby name">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
          placeholder="Morning briefing"
        />
      </Field>
      {bands && (
        <Field label="Favourite bands">
          <Textarea
            value={artists}
            onChange={(e) => setArtists(e.target.value)}
            required
            rows={2}
            maxLength={4000}
            placeholder="One artist per line"
          />
        </Field>
      )}
      <Field label="AI notes">
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          required
          rows={4}
          maxLength={4000}
          placeholder="What should Zenith check and report?"
        />
      </Field>
      <Field label="Update">
        <Select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
          {initial.frequency === "custom" && <option value="custom">{item?.schedule}</option>}
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekly">Weekly</option>
          <option value="hourly">Every hour</option>
        </Select>
      </Field>
      {frequency === "weekly" && (
        <Field label="Day">
          <Select name="weekday" defaultValue={initial.weekday}>
            {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d, i) => (
              <option key={d} value={(i + 1) % 7}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {frequency !== "hourly" && frequency !== "custom" && (
        <Field label="Time">
          <Input name="time" type="time" defaultValue={initial.time} required />
        </Field>
      )}
      <small className={s.hint}>
        {zone} · Runs use your AI budget while the server is on. {bands && "Concert checks need live web search."}
      </small>
      {error && <span role="alert">{error}</span>}
    </Dialog>
  );
}
