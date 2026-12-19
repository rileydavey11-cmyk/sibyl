"use client";

/**
 * The app frame: the one rail plus a content area, the same on every screen.
 *
 * Places are screens with their own address; the chat is special only in that
 * it stays mounted (hidden) while another screen is shown, so a voice turn, a
 * queued message or a streaming reply keeps going while you check Routines.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type ReactNode
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { InboxStartup } from "../features/personal/InboxStartup";
import { CloudWorkspace } from "./CloudWorkspace";
import { NAV_GROUPS } from "../lib/nav";
import { MobileNav } from "./MobileNav";
import { AppRail } from "./AppRail";
import { NotificationToast } from "./Inbox";
import { SignIn } from "./SignIn";
import { ChatScreen } from "../screens/chat/ChatScreen";
import { useOwnerSetup } from "../lib/useOwnerSetup";
import { useGateway } from "../lib/gateway";
import { chatPath, isChatPath, legacyRedirect, placeOf } from "../lib/routes";

const THEME_KEY = "sibyl.theme";
const darkQuery = "(prefers-color-scheme: dark)";
function watchTheme(change: () => void) {
  const query = window.matchMedia(darkQuery);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

export interface Shell {
  /** The chat's current address (/ or /c/<id>): where the Chat link goes. */
  chatPath: string;
  chatPathRef: MutableRefObject<string>;
  setChatPath(path: string): void;
  /** The chat history list (a drawer below desktop widths). */
  historyOpen: boolean;
  setHistoryOpen(open: boolean | ((open: boolean) => boolean)): void;
  themeMode: "light" | "dark";
  toggleTheme(): void;
}

const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell() needs <AppShell>.");
  return shell;
}

/** Mounted by app/layout.tsx around every page. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const gateway = useGateway();
  const place = placeOf(pathname);

  // ── chat address ──
  const chatPathRef = useRef<string>("/");
  const [chatPathState, setChatPathState] = useState("/");
  const setChatPath = useCallback((path: string) => {
    if (chatPathRef.current === path) return;
    chatPathRef.current = path;
    setChatPathState(path);
  }, []);
  const [historyOpen, setHistoryOpen] = useState(false);
  // First render: remember the chat named in the address.
  const initialised = useRef(false);
  if (!initialised.current && typeof window !== "undefined") {
    initialised.current = true;
    if (isChatPath(window.location.pathname)) chatPathRef.current = window.location.pathname;
  }
  useEffect(() => {
    setChatPathState(chatPathRef.current);
  }, []);

  // ── old ?panel= links → screens ──
  useEffect(() => {
    const redirect = () => {
      const target = legacyRedirect(window.location);
      if (!target) return;
      if (target.conversationId) setChatPath(chatPath(target.conversationId));
      if (target.openHistory) setHistoryOpen(true);
      router.replace(target.to);
    };
    redirect();
    window.addEventListener("popstate", redirect);
    return () => window.removeEventListener("popstate", redirect);
  }, [pathname, router, setChatPath]);

  // Local Worker navigation keeps the current Next document mounted.
  const previousPlace = useRef(place);
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1" || !place) return;
    const title = NAV_GROUPS.find((group) => group.place === place)?.name ?? "Notifications";
    document.title = place === "chat" ? "Zenith" : title + " · Zenith";
    if (previousPlace.current !== place) {
      document.getElementById("main")?.focus({ preventScroll: true });
      previousPlace.current = place;
    }
  }, [place]);

  // Leaving the chat closes its history drawer.
  useEffect(() => {
    if (place !== "chat") setHistoryOpen(false);
  }, [place]);

  // ── theme: system by default, the user can pin light or dark ──
  const [themePref, setThemePref] = useState<"system" | "light" | "dark">("system");
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(THEME_KEY);
      if (stored === "light" || stored === "dark") setThemePref(stored);
    } catch {
      // ignore
    }
  }, []);
  const dark = useSyncExternalStore(watchTheme, () => window.matchMedia(darkQuery).matches, () => false);
  const systemMode = dark ? "dark" : "light";
  const themeMode: "light" | "dark" = themePref === "system" ? systemMode : themePref;
  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
  }, [themeMode]);
  const toggleTheme = useCallback(() => {
    const next = themeMode === "dark" ? "light" : "dark";
    setThemePref(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  }, [themeMode]);

  // Offer owner setup once on a fresh local installation.
  useOwnerSetup(Boolean(place) && !gateway.signIn);

  const shell = useMemo<Shell>(
    () => ({
      chatPath: chatPathState,
      chatPathRef,
      setChatPath,
      historyOpen,
      setHistoryOpen,
      themeMode,
      toggleTheme
    }),
    [chatPathState, setChatPath, historyOpen, themeMode, toggleTheme]
  );

  // Not part of the frame (sign-in pages, not found): the page alone.
  if (!place) return <>{children}</>;

  if (gateway.signIn) {
    return <SignIn failed={gateway.signIn.failed} onSubmit={gateway.submitOwnerToken} />;
  }

  return (
    <ShellContext.Provider value={shell}>
      <div className="app">
        <a className="skipLink" href="#main">
          Skip to content
        </a>
        {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" && (
          <InboxStartup cacheKey={gateway.capabilities?.mailCacheKey ?? ""} />
        )}
        <AppRail place={place} />
        <ChatScreen active={place === "chat"} />
        {place !== "chat" ? <div className="screenSlot">
          {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" ? <CloudWorkspace place={place} /> : children}
        </div> : null}
        <MobileNav place={place} />
        <NotificationToast notification={gateway.notifications.toast} onDismiss={gateway.notifications.dismissToast} onOpen={(href) => router.push(href)} />
      </div>
    </ShellContext.Provider>
  );
}
