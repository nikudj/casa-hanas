import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import logoUrl from "@/assets/casa-hanas-logo-v3.png";
import { getWeather, getCalendar } from "@/lib/vreme.functions";

export const Route = createFileRoute("/")({
  component: Index,
  validateSearch: (s: Record<string, unknown>) => ({
    images: typeof s.images === "string" ? s.images : undefined,
    folder: typeof s.folder === "string" ? s.folder : undefined,
    interval: typeof s.interval === "string" ? Number(s.interval) : typeof s.interval === "number" ? s.interval : undefined,
    fit: (s.fit === "contain" || s.fit === "cover") ? s.fit : undefined,
    shuffle: s.shuffle === "1" || s.shuffle === "true" || s.shuffle === true ? true : false,
    clock: s.clock === "1" || s.clock === "true" || s.clock === true ? true : false,
    kenburns: s.kenburns === "0" || s.kenburns === "false" || s.kenburns === false ? false : true,
    refresh: typeof s.refresh === "string" ? Number(s.refresh) : typeof s.refresh === "number" ? s.refresh : undefined,
    start: typeof s.start === "string" ? Number(s.start) : typeof s.start === "number" ? s.start : undefined,
    end: typeof s.end === "string" ? Number(s.end) : typeof s.end === "number" ? s.end : undefined,
    vreme: s.vreme === "" || s.vreme === "1" || s.vreme === "true" || s.vreme === true ? true : false,
    city: typeof s.city === "string" ? s.city : undefined,
  }),
});

function Index() {
  const search = Route.useSearch();
  if (search.vreme) {
    return <VremePage city={search.city ?? "Oradea"} />;
  }
  const folder = search.folder ?? "/images";
  const interval = Math.max(2, search.interval ?? 8) * 1000;
  const fit = search.fit ?? "contain";
  const showClock = search.clock === true ? true : false;
  // Ken Burns zooms past 1.0, which crops the image. Only allow it with cover.
  const kenburns = search.kenburns && fit === "cover";
  const refreshMs = Math.max(5, search.refresh ?? 30) * 1000;
  const startHour = search.start ?? 7;   // active from 07:00
  const endHour = search.end ?? 22;      // until 22:00

  const [images, setImages] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [now, setNow] = useState(new Date());
  const [error, setError] = useState<string | null>(null);

  const hour = now.getHours() + now.getMinutes() / 60;
  const active =
    startHour === endHour
      ? true
      : startHour < endHour
        ? hour >= startHour && hour < endHour
        : hour >= startHour || hour < endHour;

  // Load list of images (initial load + periodic refresh)
  useEffect(() => {
    let cancelled = false;
    const IMG_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
    async function fetchList(): Promise<string[]> {
      let list: string[] = [];
      if (search.images) {
        list = search.images.split(",").map((s: string) => s.trim()).filter(Boolean);
      } else {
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
        } catch {}
        if (list.length === 0) {
          try {
            const res = await fetch(`${folder}/manifest.json?t=${Date.now()}`, { cache: "no-store" });
            if (res.ok) {
              const data = await res.json();
              if (Array.isArray(data)) list = data;
              else if (Array.isArray(data.images)) list = data.images;
            }
          } catch {}
        }
      }
      list = list.map((name) =>
        name.startsWith("http") || name.startsWith("/") ? name : `${folder}/${name}`,
      );
      return list;
    }

    function shuffleInPlace(arr: string[]) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    }

    async function loadAndApply(initial: boolean) {
      const list = await fetchList();
      if (cancelled) return;
      setImages((prev) => {
        // Compare ignoring order to detect real changes
        const sameSet =
          prev.length === list.length &&
          [...prev].sort().join("|") === [...list].sort().join("|");
        if (!initial && sameSet) return prev;
        const next = list.slice();
        if (search.shuffle) shuffleInPlace(next);
        return next;
      });
      if (list.length === 0) {
        setError(
          `No images found in ${folder}/. If your web server has directory listing disabled (Home Assistant does), list files in ${folder}/manifest.json, or pass ?images=a.jpg,b.jpg`,
        );
      } else {
        setError(null);
      }
    }

    loadAndApply(true);
    const poll = window.setInterval(() => loadAndApply(false), refreshMs);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [folder, search.images, search.shuffle, refreshMs]);

  // Advance slides; clamp idx if list shrinks
  useEffect(() => {
    if (idx >= images.length && images.length > 0) {
      setIdx(0);
      return;
    }
    if (images.length < 2) return;
    const t = window.setInterval(() => {
      setIdx((i) => (i + 1) % images.length);
    }, interval);
    return () => window.clearInterval(t);
  }, [images, interval, idx]);

  // Clock tick (always running so active-hours toggle works even with clock hidden)
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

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
      {active && images.map((src, i) => (
        <div
          key={src + i}
          className={`slide ${i === idx ? "slide-active" : ""} ${kenburns ? "slide-kenburns" : ""}`}
          style={{
            backgroundImage: `url("${src}")`,
            backgroundSize: fit,
          }}
        />
      ))}

      {<div className="brand">
        <img src={logoUrl} alt="Casa HANAS" className="brand-mark" width={80} height={80} />
        <div className="brand-text">
          <span className="brand-casa">Casa</span>
          <span className="brand-hanas">HANAS</span>
        </div>
      </div>}

      {active && showClock && images.length > 0 && (
        <div className="overlay">
          <div className="time">{timeStr}</div>
          <div className="date">{dateStr}</div>
        </div>
      )}

      {active && error && (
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

function VremePage({ city }: { city: string }) {
  const [now, setNow] = useState(new Date());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  // Refresh weather image every 15 minutes
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 15 * 60 * 1000);
    return () => window.clearInterval(t);
  }, []);

  const timeStr = now.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
  const dateStr = now.toLocaleDateString("ro-RO", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // wttr.in: 0=current only, m=metric, lang=ro
  const wttr = `https://wttr.in/${encodeURIComponent(city)}_0pq_lang=ro.png?m&_=${tick}`;
  const doxoUrl = "https://doxologia.ro/voadox/calendar-ortodox";

  return (
    <div className="vreme-page">
      <header className="vreme-header">
        <div className="vreme-brand">
          <img src={logoUrl} alt="Casa HANAS" width={56} height={56} />
          <span>CASA HANAS</span>
        </div>
        <div className="vreme-clock">
          <div className="vreme-time">{timeStr}</div>
          <div className="vreme-date">{dateStr}</div>
        </div>
      </header>
      <main className="vreme-main">
        <section className="vreme-weather">
          <img src={wttr} alt={`Vremea în ${city}`} />
        </section>
        <section className="vreme-doxo">
          <iframe
            src={doxoUrl}
            title="Calendar ortodox"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        </section>
      </main>
    </div>
  );
}
