"use client";

import Link from "next/link";
import type { AnchorHTMLAttributes } from "react";
import { isChatPath, paths } from "../lib/routes";

// These screens are already part of the signed-in Worker shell. Next's native
// history integration updates usePathname and Back/Forward without an RSC fetch.
// Keep nested routes and the full gateway on normal Next navigation.
const localScreens = new Set([
  paths.mail, paths.calendar, paths.daily, paths.meetings, paths.agents,
  paths.library, paths.settings(), paths.inbox, paths.integrations
]);

export function openWorkspace(href: string): boolean {
  if (process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1" || (!isChatPath(href) && !localScreens.has(href))) return false;
  if (location.pathname + location.search + location.hash !== href) {
    window.history.pushState(null, "", href);
  }
  return true;
}

export default function WorkspaceLink({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  if (process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1") return <Link href={href} onClick={onClick} {...props} />;
  return (
    <Link {...props} href={href} prefetch={false} onClick={(event) => {
      onClick?.(event);
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
          event.shiftKey || event.altKey || props.target || props.download != null) return;
      if (openWorkspace(href)) event.preventDefault();
    }} />
  );
}
