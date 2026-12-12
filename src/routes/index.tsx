import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import logoUrl from "@/assets/casa-hanas-logo-v3.png";
import { getWeather, getCalendar, getWarnings } from "@/lib/vreme.functions";

export const Route = createFileRoute("/")({
  component: Index,
  validateSearch: (s: Record<string, unknown>) => ({
    images: typeof s.images === "string" ? s.images : undefined,
    folder: typeof s.folder === "string" ? s.folder : undefined,
    interval: typeof s.interval === "string" ? Number(s.interval) : typeof s.interval === "number" ? s.interval : undefined,
    fit: (s.fit === "contain" || s.fit === "cover") ? s.fit : undefined,
    shuffle: toBool(s.shuffle, false),
    clock: toBool(s.clock, false),
    kenburns: toBool(s.kenburns, true),
    refresh: typeof s.refresh === "string" ? Number(s.refresh) : typeof s.refresh === "number" ? s.refresh : undefined,
    start: typeof s.start === "string" ? Number(s.start) : typeof s.start === "number" ? s.start : undefined,
    end: typeof s.end === "string" ? Number(s.end) : typeof s.end === "number" ? s.end : undefined,
    vreme: toBool(s.vreme, false),
    city: typeof s.city === "string" ? s.city : undefined,
  }),
});

function toBool(v: unknown, def: boolean): boolean {
  if (v === undefined || v === null || v === "") return def;
  if (v === true || v === 1 || v === "1" || v === "true") return true;
  if (v === false || v === 0 || v === "0" || v === "false") return false;
  return def;
}

function Index() {
  const search = Route.useSearch();
  if (search.vreme) {
    return <VremePage city={search.city ?? "Oradea"} />;
  }
  return <ScreensaverPage search={search} />;
}

function ScreensaverPage({ search }: { search: ReturnType<typeof Route.useSearch> }) {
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
  const [nextIdx, setNextIdx] = useState<number | null>(null);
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

  // Advance slides; clamp idx if list shrinks. Wait until the next image is
  // fully decoded before swapping — prevents half-drawn frames on tablets
  // that would otherwise render a partially-downloaded background-image.
  useEffect(() => {
    if (images.length === 0) return;
    if (idx >= images.length) {
      setIdx(0);
      return;
    }
    if (images.length < 2) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      const nI = (idx + 1) % images.length;
      const img = new Image();
      img.src = images[nI];
      try {
        if (img.decode) await img.decode();
        else await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
      } catch {}
      if (cancelled) return;
      setIdx(nI);
    }, interval);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [images, interval, idx]);

  // Clock tick (always running so active-hours toggle works even with clock hidden)
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Track which neighbour to keep mounted so React unmounts the rest and
  // the browser can free decoded bitmaps between slides.
  useEffect(() => {
    if (images.length < 2) { setNextIdx(null); return; }
    setNextIdx((idx + 1) % images.length);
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
      {active && images.length > 0 && (() => {
        const visible = nextIdx !== null && nextIdx !== idx ? [idx, nextIdx] : [idx];
        return visible.map((i) => (
          <div
            key={images[i] + i}
            className={`slide ${i === idx ? "slide-active" : ""} ${kenburns ? "slide-kenburns" : ""}`}
            style={{
              backgroundImage: `url("${images[i]}")`,
              backgroundSize: fit,
            }}
          />
        ));
      })()}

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

function VremePage({ city }: { city: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const weather = useQuery({
    queryKey: ["weather", city],
    queryFn: () => getWeather(city),
    refetchInterval: 15 * 60 * 1000,
    staleTime: 10 * 60 * 1000,
  });
  const calendar = useQuery({
    queryKey: ["calendar-ortodox"],
    queryFn: () => getCalendar(),
    refetchInterval: 60 * 60 * 1000,
    staleTime: 30 * 60 * 1000,
  });
  const warnings = useQuery({
    queryKey: ["weather-warnings"],
    queryFn: () => getWarnings(),
    refetchInterval: 15 * 60 * 1000,
    staleTime: 10 * 60 * 1000,
  });

  const timeStr = now
    ? now.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" })
    : "";
  const dateStr = now
    ? now.toLocaleDateString("ro-RO", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";

  return (
    <div className="screensaver vreme-screensaver">
      <div className="brand">
        <img src={logoUrl} alt="Casa HANAS" className="brand-mark" width={80} height={80} />
        <div className="brand-text">
          <span className="brand-casa">Casa</span>
          <span className="brand-hanas">HANAS</span>
        </div>
      </div>

      <main className="vreme-main">
        <section className="vreme-weather">
          {weather.isLoading && <div className="vreme-loading">Se încarcă vremea…</div>}
          {weather.error && <div className="vreme-error">Nu s-a putut încărca vremea.</div>}
          {weather.data && <WeatherCard data={weather.data} />}
          {warnings.data && warnings.data.warnings.length > 0 && (
            <WarningsList data={warnings.data} />
          )}
        </section>
        <section className="vreme-doxo">
          {calendar.isLoading && <div className="vreme-loading">Se încarcă calendarul…</div>}
          {calendar.error && <div className="vreme-error">Calendarul nu este disponibil.</div>}
          {calendar.data && <CalendarCard data={calendar.data} />}
        </section>
      </main>

      {now && (
        <div className="overlay" suppressHydrationWarning>
          <div className="time">{timeStr}</div>
          <div className="date">{dateStr}</div>
        </div>
      )}
    </div>
  );
}

// Wunderground / TWC iconCode → emoji + Romanian label.
const WU_ICON: Record<number, { label: string; icon: string }> = {
  0: { label: "Tornadă", icon: "🌪️" },
  1: { label: "Furtună tropicală", icon: "🌀" },
  2: { label: "Uragan", icon: "🌀" },
  3: { label: "Furtună puternică", icon: "⛈️" },
  4: { label: "Furtună", icon: "⛈️" },
  5: { label: "Ploaie cu zăpadă", icon: "🌨️" },
  6: { label: "Lapoviță", icon: "🌨️" },
  7: { label: "Lapoviță", icon: "🌨️" },
  8: { label: "Burniță înghețată", icon: "🌧️" },
  9: { label: "Burniță", icon: "🌦️" },
  10: { label: "Ploaie înghețată", icon: "🌧️" },
  11: { label: "Aversă", icon: "🌦️" },
  12: { label: "Ploaie", icon: "🌧️" },
  13: { label: "Fulguială", icon: "🌨️" },
  14: { label: "Ninsoare ușoară", icon: "🌨️" },
  15: { label: "Viscol", icon: "❄️" },
  16: { label: "Ninsoare", icon: "🌨️" },
  17: { label: "Grindină", icon: "🌧️" },
  18: { label: "Lapoviță", icon: "🌨️" },
  19: { label: "Praf", icon: "🌫️" },
  20: { label: "Ceață", icon: "🌫️" },
  21: { label: "Pâclă", icon: "🌫️" },
  22: { label: "Fum", icon: "🌫️" },
  23: { label: "Vânt puternic", icon: "💨" },
  24: { label: "Vânt", icon: "💨" },
  25: { label: "Ger", icon: "❄️" },
  26: { label: "Înnorat", icon: "☁️" },
  27: { label: "Predominant înnorat (noapte)", icon: "☁️" },
  28: { label: "Predominant înnorat", icon: "☁️" },
  29: { label: "Parțial înnorat (noapte)", icon: "☁️" },
  30: { label: "Parțial înnorat", icon: "⛅" },
  31: { label: "Senin (noapte)", icon: "🌙" },
  32: { label: "Senin", icon: "☀️" },
  33: { label: "În mare parte senin (noapte)", icon: "🌙" },
  34: { label: "În mare parte senin", icon: "🌤️" },
  35: { label: "Aversă cu grindină", icon: "⛈️" },
  36: { label: "Foarte cald", icon: "🥵" },
  37: { label: "Furtuni izolate", icon: "⛈️" },
  38: { label: "Furtuni", icon: "⛈️" },
  39: { label: "Aversă", icon: "🌦️" },
  40: { label: "Ploaie torențială", icon: "🌧️" },
  41: { label: "Ninsoare", icon: "🌨️" },
  42: { label: "Aversă de zăpadă", icon: "🌨️" },
  43: { label: "Ninsoare abundentă", icon: "❄️" },
  44: { label: "—", icon: "🌡️" },
  45: { label: "Aversă (noapte)", icon: "🌦️" },
  46: { label: "Aversă de zăpadă (noapte)", icon: "🌨️" },
  47: { label: "Furtună izolată (noapte)", icon: "⛈️" },
};

function wmo(code: number) {
  return WU_ICON[code] ?? { label: "—", icon: "🌡️" };
}

function WeatherCard({ data }: { data: import("@/lib/vreme.functions").WeatherData }) {
  const c = wmo(data.current.code);
  return (
    <div className="weather-card">
      <div className="weather-city">{data.city}</div>
      <div className="weather-now">
        <span className="weather-icon">{c.icon}</span>
        <span className="weather-temp">{Math.round(data.current.temp)}°</span>
      </div>
      <div className="weather-label">{c.label}</div>
      <div className="weather-meta">
        <span>Resimțit {Math.round(data.current.feels)}°</span>
        <span>Umiditate {data.current.humidity}%</span>
        <span>Vânt {Math.round(data.current.wind)} km/h</span>
      </div>
      <div className="weather-days">
        {data.daily.slice(1).map((d) => {
          const w = wmo(d.code);
          const day = new Date(d.date).toLocaleDateString("ro-RO", { weekday: "short" });
          return (
            <div key={d.date} className="weather-day">
              <div className="weather-day-name">{day}</div>
              <div className="weather-day-icon">{w.icon}</div>
              <div className="weather-day-temps">
                <strong>{Math.round(d.tmax)}°</strong>
                <span>{Math.round(d.tmin)}°</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CalendarCard({ data }: { data: import("@/lib/vreme.functions").CalendarData }) {
  return CalendarCardInner(data);
}

function WarningsList({ data }: { data: import("@/lib/vreme.functions").WarningsData }) {
  const ICON = { yellow: "⚠️", orange: "⚠️", red: "🚨" } as const;
  return (
    <div className="weather-warnings">
      {data.warnings.map((w, i) => (
        <div key={i} className={`weather-warning level-${w.level}`}>
          <span>{ICON[w.level]}</span>
          <span>
            <span className="ww-event">{w.event}</span>
            {(w.from || w.until) && (
              <span className="ww-when">
                {" "}
                ({[w.from, w.until].filter(Boolean).join(" – ")})
              </span>
            )}
            {w.text && <span className="ww-text"> — {w.text}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function CalendarCardInner(data: import("@/lib/vreme.functions").CalendarData) {
  return (
    <div className="calendar-card">
      <div className="calendar-card-head">
        <h2>Calendar Ortodox</h2>
        <div className="calendar-card-date">{data.date}</div>
        {data.info && <div className="calendar-card-info">{data.info}</div>}
      </div>
      <ul className="calendar-card-list">
        {data.titles.map((t, i) => {
          // Prefer the colour read from the calendar website; fall back to the symbols for older files.
          const tone =
            t.color === "red" || t.color === "blue" || t.color === "black"
              ? t.color
              : /\(✝\)|duminic[aă]/i.test(t.text)
                ? "red"
                : /✝/.test(t.text)
                  ? "blue"
                  : "black";
          return (
            <li key={i} className={`calendar-title tone-${tone}`}>
              {t.text}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
