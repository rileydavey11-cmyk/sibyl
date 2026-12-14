"use client";
import { useEffect, useState } from "react";
import type { MediaItemView } from "@open-gpt-live/protocol";
import Link from "next/link";
import { ScreenFrame } from "../../components/ScreenFrame";
import { Button } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { useAppSession } from "../../lib/app-session";
import { downloadMediaFile, listMedia, mediaFileUrl, mediaItemPath } from "../media/api";
import { type DeckGroup, slidesApi, downloadDeck, editorHref } from "../slides/api";
import s from "./personal.module.css";

function Photo({ id }: { id: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let object = "";
    void mediaFileUrl(id, abort.signal)
      .then((url) => {
        if (abort.signal.aborted) return URL.revokeObjectURL(url);
        object = url;
        setSrc(url);
      })
      .catch(() => {});
    return () => {
      abort.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [id]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" /> : <Icon name="library" />;
}

export function LibraryPage() {
  const { can, currentWorkspaceId, user } = useAppSession();
  return (
    <Library
      key={JSON.stringify([currentWorkspaceId, user?.id])}
      media={can("chat.use")}
      decks={can("slides.use") || can("slides.manage")}
    />
  );
}

function Library({ media, decks }: { media: boolean; decks: boolean }) {
  const [items, setItems] = useState<MediaItemView[]>([]);
  const [files, setFiles] = useState<DeckGroup[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("All");
  useEffect(() => {
    let live = true;
    void Promise.allSettled([
      media ? listMedia() : Promise.resolve([]),
      decks ? slidesApi.status().then((status) => (status.enabled ? slidesApi.decks() : [])) : Promise.resolve([])
    ]).then(([images, slides]) => {
      if (!live) return;
      if (images.status === "fulfilled")
        setItems(images.value.filter((i) => i.status === "done" && i.outputs.length > 0));
      else setError("Could not load generated media.");
      if (slides.status === "fulfilled") setFiles(slides.value);
      else setError("Could not load presentations.");
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [media, decks]);
  const entries = [
    ...items
      .filter((m) => tab === "All" || (tab === "Photos") === (m.kind === "image"))
      .flatMap((m) =>
        m.outputs.map((file) => ({
          key: file.uploadId,
          when: m.createdAt,
          content: (
            <>
              <Link href={mediaItemPath(m.id)} className={s.cover}>
                {m.kind === "image" ? (
                  <Photo id={file.uploadId} />
                ) : (
                  <Icon name={m.kind === "video" ? "video" : "play"} size={36} />
                )}
              </Link>
              <Link href={mediaItemPath(m.id)} className={s.filename}>
                {m.prompt || m.kind}
              </Link>
              <div className={s.line}>
                <small>{new Date(m.createdAt).toLocaleDateString()}</small>
                <Button
                  iconOnly
                  variant="ghost"
                  aria-label="Download file"
                  onClick={() =>
                    void downloadMediaFile(file.uploadId, m.kind + "." + file.mime.split("/")[1]).catch(() =>
                      setError("Download failed.")
                    )
                  }
                >
                  <Icon name="download" />
                </Button>
              </div>
            </>
          )
        }))
      ),
    ...(tab === "Photos"
      ? []
      : files.map((d) => ({
          key: d.id,
          when: d.updatedAt,
          content: (
            <>
              <a className={s.cover} aria-label={d.title} href={editorHref(d.latest, d.spaceId) || "/library/slides"}>
                <Icon name="slides" size={36} />
              </a>
              <strong className={s.filename}>{d.title}</strong>
              <div className={s.actions}>
                {(["pdf", "pptx"] as const).map(
                  (format) =>
                    d.latest.downloads?.[format] && (
                      <Button
                        key={format}
                        size="sm"
                        variant="ghost"
                        onClick={() => void downloadDeck(d.latest, format).catch(() => setError("Download failed."))}
                      >
                        {format.toUpperCase()}
                      </Button>
                    )
                )}
              </div>
            </>
          )
        })))
  ].sort((a, b) => b.when - a.when);
  return (
    <ScreenFrame title="Library">
      <div className={s.page}>
        <div className={s.tabs}>
          {["All", "Files", "Photos"].map((label) => (
            <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
              {label}
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        {entries.length ? (
          <div className={s.gallery}>
            {entries.map((e) => (
              <article key={e.key}>{e.content}</article>
            ))}
          </div>
        ) : (
          <div className={s.empty}>
            <Icon name="library" size={32} />
            <h2>{loading ? "Loading…" : "No creations yet"}</h2>
            {!loading && <p>Files and photos you create in Zenith appear here.</p>}
          </div>
        )}
      </div>
    </ScreenFrame>
  );
}
