import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

export const Route = createFileRoute("/")({
  component: Index,
  validateSearch: (s: Record<string, unknown>) => ({
    images: typeof s.images === "string" ? s.images : undefined,
    folder: typeof s.folder === "string" ? s.folder : undefined,
    interval: typeof s.interval === "string" ? Number(s.interval) : typeof s.interval === "number" ? s.interval : undefined,
    fit: (s.fit === "contain" || s.fit === "cover") ? s.fit : undefined,
    shuffle: s.shuffle === "1" || s.shuffle === "true" || s.shuffle === true ? true : false,
    clock: s.clock === "0" || s.clock === "false" || s.clock === false ? false : true,
    kenburns: s.kenburns === "0" || s.kenburns === "false" || s.kenburns === false ? false : true,
  }),
});

function Index() {
  const search = Route.useSearch();
  const folder = search.folder ?? "/images";
  const interval = Math.max(2, search.interval ?? 8) * 1000;
  const fit = search.fit ?? "cover";
  const showClock = search.clock;
  const kenburns = search.kenburns;

  const [images, setImages] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [now, setNow] = useState(new Date());
  const [error, setError] = useState<string | null>(null);

  // Load list of images
  useEffect(() => {
    let cancelled = false;
    async function load() {
      let list: string[] = [];
      if (search.images) {
        list = search.images.split(",").map((s: string) => s.trim()).filter(Boolean);
      } else {
        try {
          const res = await fetch(`${folder}/manifest.json`, { cache: "no-store" });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data)) list = data;
            else if (Array.isArray(data.images)) list = data.images;
          }
        } catch {
          // ignore
        }
      }
      list = list.map((name) =>
        name.startsWith("http") || name.startsWith("/") ? name : `${folder}/${name}`,
      );
      if (search.shuffle) {
        for (let i = list.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [list[i], list[j]] = [list[j], list[i]];
        }
      }
      if (!cancelled) {
        setImages(list);
        if (list.length === 0) {
          setError(
            `No images found. Drop files into ${folder}/ and list them in ${folder}/manifest.json, or use ?images=a.jpg,b.jpg`,
          );
        }
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [folder, search.images, search.shuffle]);

  // Advance slides
  useEffect(() => {
    if (images.length < 2) return;
    const t = window.setInterval(() => {
      setIdx((i) => (i + 1) % images.length);
    }, interval);
    return () => window.clearInterval(t);
  }, [images, interval]);

  // Clock tick
  useEffect(() => {
    if (!showClock) return;
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, [showClock]);

  // Preload next image
  useEffect(() => {
    if (images.length < 2) return;
    const next = new Image();
    next.src = images[(idx + 1) % images.length];
  }, [idx, images]);

  const timeStr = useMemo(
    () =>
      now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    [now],
  );
  const dateStr = useMemo(
    () =>
      now.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
      }),
    [now],
  );

  return (
    <div className="screensaver">
      {images.map((src, i) => (
        <div
          key={src + i}
          className={`slide ${i === idx ? "slide-active" : ""} ${kenburns ? "slide-kenburns" : ""}`}
          style={{
            backgroundImage: `url("${src}")`,
            backgroundSize: fit,
          }}
        />
      ))}

      {showClock && images.length > 0 && (
        <div className="overlay">
          <div className="time">{timeStr}</div>
          <div className="date">{dateStr}</div>
        </div>
      )}

      {error && (
        <div className="empty">
          <h1>Photo Screensaver</h1>
          <p>{error}</p>
          <pre>{`${folder}/manifest.json
{
  "images": ["photo1.jpg", "photo2.jpg"]
}`}</pre>
        </div>
      )}
    </div>
  );
}
