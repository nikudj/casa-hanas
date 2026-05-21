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
    const IMG_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
    async function load() {
      let list: string[] = [];
      if (search.images) {
        list = search.images.split(",").map((s: string) => s.trim()).filter(Boolean);
      } else {
        // 1) Try directory listing (works when the web server has autoindex on,
        //    e.g. nginx, Apache, `python -m http.server`). Home Assistant's
        //    /local/ does NOT autoindex — for that case use manifest.json.
        try {
          const res = await fetch(`${folder}/`, { cache: "no-store" });
          if (res.ok) {
            const ct = res.headers.get("content-type") || "";
            if (ct.includes("html")) {
              const html = await res.text();
              const hrefs = Array.from(
                html.matchAll(/href\s*=\s*["']([^"']+)["']/gi),
              ).map((m) => m[1]);
              list = hrefs
                .filter((h) => IMG_RE.test(h))
                .map((h) => {
                  try {
                    return decodeURIComponent(h.split("/").pop() || h);
                  } catch {
                    return h.split("/").pop() || h;
                  }
                });
            }
          }
        } catch {
          // ignore
        }

        // 2) Fall back to manifest.json
        if (list.length === 0) {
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
            `No images found in ${folder}/. If your web server has directory listing disabled (Home Assistant does), list files in ${folder}/manifest.json, or pass ?images=a.jpg,b.jpg`,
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

      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
          <path
            d="M32 3 L58 12 V31 C58 46 47 56 32 61 C17 56 6 46 6 31 V12 Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path
            d="M19 34 L32 22 L45 34 V46 H37 V37 H27 V46 H19 Z"
            fill="currentColor"
          />
          <rect x="29" y="14" width="6" height="8" fill="currentColor" opacity="0.85" />
        </svg>
        <div className="brand-text">
          <span className="brand-casa">Casa</span>
          <span className="brand-hanas">HANAS</span>
        </div>
      </div>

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
