"use client";

import Link from "./WorkspaceLink";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useRailEntries } from "./AppRail";
import { Icon } from "./Icon";
import type { Place } from "../lib/routes";

const primary: Place[] = ["chat", "mail", "calendar", "daily"];

export function MobileNav({ place }: { place: Place }) {
  const entries = useRailEntries();
  const more = entries.filter((entry) => !primary.includes(entry.place));
  const dialog = useRef<HTMLDialogElement>(null);
  const path = usePathname();

  useEffect(() => {
    dialog.current?.close();
    const phone = window.matchMedia("(max-width: 760px)");
    const close = () => dialog.current?.close();
    phone.addEventListener("change", close);
    return () => phone.removeEventListener("change", close);
  }, [path]);

  // Leave the whole screen to an active meeting.
  if (path?.startsWith("/call/")) return null;
  return (
    <>
      <nav className="mobileNav" aria-label="Zenith">
        {entries
          .filter((entry) => primary.includes(entry.place))
          .map((entry) => (
            <Link key={entry.place} href={entry.href} aria-current={place === entry.place ? "page" : undefined}>
              <Icon name={entry.icon} size={23} />
              {entry.name}
            </Link>
          ))}
        {more.length > 0 && (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-controls="morePlaces"
            data-active={more.some((entry) => entry.place === place)}
            onClick={() => dialog.current?.showModal()}
          >
            <Icon name="spaces" size={23} />
            More
          </button>
        )}
      </nav>
      <dialog
        className="moreSheet"
        id="morePlaces"
        aria-labelledby="moreTitle"
        ref={dialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div>
          <header>
            <h2 id="moreTitle">More</h2>
            <button type="button" className="iconBtn" aria-label="Close" onClick={() => dialog.current?.close()}>
              <Icon name="close" />
            </button>
          </header>
          {more.map((entry) => (
            <Link
              key={entry.place}
              href={entry.href}
              aria-current={place === entry.place ? "page" : undefined}
              onClick={() => dialog.current?.close()}
            >
              <Icon name={entry.icon} size={21} />
              {entry.name}
              <Icon name="chevronDown" className="iconRight" size={16} />
            </Link>
          ))}
        </div>
      </dialog>
    </>
  );
}
