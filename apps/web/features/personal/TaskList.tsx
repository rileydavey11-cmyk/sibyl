"use client";

import { useEffect, useRef, useState } from "react";
import type { DailyTask, TaskAction } from "@open-gpt-live/protocol";
import { Button, Dialog, Field, Input, Textarea } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { usePersonal } from "./client";
import { clock, day, localInput } from "./dates";
import s from "./personal.module.css";

function deadline(due: number) {
  const date = new Date(due);
  const now = new Date();
  const label =
    +day(date) === +day(now)
      ? "Today"
      : +day(date) === +day(now, 1)
        ? "Tomorrow"
        : date.toLocaleDateString([], {
            day: "numeric",
            month: "short",
            year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined
          });
  return label + " · " + clock(due);
}

interface Props {
  adding: boolean;
  close: () => void;
  refresh: number;
}
export function TaskList({ adding, close, refresh }: Props) {
  const { request, connected } = usePersonal();
  const [tasks, setTasks] = useState<DailyTask[]>();
  const [edit, setEdit] = useState<DailyTask>();
  const [error, setError] = useState("");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const saving = useRef(false);

  useEffect(() => {
    if (!connected || saving.current) return;
    const id = ++generation.current;
    void request({ kind: "tasks" })
      .then((data) => {
        if (id !== generation.current) return;
        setTasks(data.tasks ?? []);
        setError("");
      })
      .catch((e) => {
        if (id === generation.current) setError(e.message);
      });
    return () => {
      generation.current++;
    };
  }, [request, connected, refresh]);

  function dismiss() {
    setEdit(undefined);
    setIssue("");
    close();
  }
  async function change(action: Exclude<TaskAction, { kind: "tasks" }>) {
    if (saving.current) return;
    saving.current = true;
    setError("");
    generation.current++;
    setBusy(true);
    setIssue("");
    try {
      const data = await request(action);
      setTasks(data.tasks ?? []);
      dismiss();
    } catch (e) {
      if (action.kind === "completeTask") setError((e as Error).message);
      else setIssue((e as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const active = (tasks ?? []).filter((t) => !t.done).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
  const done = (tasks ?? []).filter((t) => t.done);
  function row(task: DailyTask) {
    const late = !task.done && task.due !== null && task.due < Date.now();
    return (
      <div key={task.id} className={s.todo}>
        <label>
          <input
            type="checkbox"
            checked={task.done}
            disabled={busy || !connected}
            aria-label={(task.done ? "Reopen " : "Complete ") + task.title}
            onChange={() => void change({ kind: "completeTask", id: task.id, done: !task.done })}
          />
        </label>
        <button onClick={() => setEdit(task)} aria-label={"Edit " + task.title}>
          <span className={s.detail}>
            <strong>{task.title}</strong>
            {task.due !== null && (
              <small className={late ? s.overdue : undefined}>
                {late ? "Overdue · " : "Due "}
                {deadline(task.due)}
              </small>
            )}
            {task.note && <small>{task.note}</small>}
          </span>
          <Icon name="pencil" size={15} />
        </button>
      </div>
    );
  }
  return (
    <section className={s.group}>
      <div className={s.line}>
        <h2>Tasks</h2>
        {active.length > 0 && <span className={s.hint}>{active.length} open</span>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!active.length && !error && (
        <p className={s.quiet}>
          {!connected
            ? "Waiting for connection…"
            : !tasks
              ? "Loading tasks…"
              : done.length
                ? "All tasks complete"
                : "No tasks"}
        </p>
      )}
      {active.map(row)}
      {done.length > 0 && (
        <details className={s.completed}>
          <summary>Completed ({done.length})</summary>
          {done.map(row)}
        </details>
      )}
      {(adding || edit) && (
        <Dialog
          title={edit ? "Edit task" : "Add task"}
          onClose={() => {
            if (!busy) dismiss();
          }}
          onSubmit={(e) => {
            const form = new FormData(e.currentTarget);
            const title = String(form.get("title")).trim();
            const value = String(form.get("due"));
            const due = value ? +new Date(value) : null;
            if (!title) return setIssue("Enter a task name.");
            if (due !== null && !(due > 0)) return setIssue("Enter a valid deadline.");
            void change({
              kind: "task",
              ...(edit ? { id: edit.id } : {}),
              title,
              due,
              note: String(form.get("note"))
            });
          }}
          actions={
            <>
              {edit && (
                <Button
                  variant="danger"
                  disabled={busy || !connected}
                  onClick={() => {
                    if (confirm("Delete this task?")) void change({ kind: "removeTask", id: edit.id });
                  }}
                >
                  Delete
                </Button>
              )}
              <Button disabled={busy} onClick={dismiss}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !connected}>
                Save
              </Button>
            </>
          }
        >
          <Field label="Task">
            <Input name="title" required maxLength={160} defaultValue={edit?.title} placeholder="Finish report" />
          </Field>
          <Field label="Deadline">
            <Input name="due" type="datetime-local" defaultValue={edit?.due ? localInput(new Date(edit.due)) : ""} />
          </Field>
          <Field label="Notes">
            <Textarea name="note" rows={3} maxLength={4000} defaultValue={edit?.note} />
          </Field>
          {issue && <span role="alert">{issue}</span>}
        </Dialog>
      )}
    </section>
  );
}
