export type WeatherDay = {
  date: string;
  tmax: number;
  tmin: number;
  code: number; // Wunderground/TWC iconCode
};

export type WeatherData = {
  city: string;
  current: {
    temp: number;
    feels: number;
    humidity: number;
    wind: number;
    code: number; // iconCode for current conditions (derived)
  };
  daily: WeatherDay[];
};

// Public Wunderground web key (same one their dashboard uses in-browser).
const WU_KEY = "e1f10a1e78da46f5b10a1e78da96f525";
const WU_STATION = "IORADE18"; // Oradea PWS requested by the user

const STATION_MAX_AGE_MS = 90 * 60 * 1000; // older station readings count as offline

const WEATHER_URL = "/weather.json";
const WEATHER_FILE_MAX_AGE_MS = 3 * 60 * 60 * 1000; // hourly file older than this is ignored
const WEATHER_TTL_MS = 60 * 60 * 1000; // 1 hour
const WEATHER_CACHE_KEY = "casa-hanas:weather-cache:v1";

type CachedWeather = { data: WeatherData; fetchedAt: number };

function readWeatherCache(): CachedWeather | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WEATHER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CachedWeather) : null;
  } catch {
    return null;
  }
}

function writeWeatherCache(entry: CachedWeather) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(entry));
  } catch {}
}

async function fetchWeatherFromServer(): Promise<WeatherData> {
  const res = await fetch(`${WEATHER_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`weather.json HTTP ${res.status}`);
  const data = (await res.json()) as WeatherData & { updated?: string };
  // The hourly job stamps the file; if it stopped running, don't present old values as current.
  if (data.updated && Date.now() - new Date(data.updated).getTime() > WEATHER_FILE_MAX_AGE_MS) {
    throw new Error("weather.json is stale");
  }
  return data;
}

async function fetchWeatherLive(city: string): Promise<WeatherData> {
  // 1) Current conditions from the personal weather station.
  const obsRes = await fetch(
    `https://api.weather.com/v2/pws/observations/current?stationId=${WU_STATION}&format=json&units=m&apiKey=${WU_KEY}`,
    { cache: "no-store" },
  );
  if (!obsRes.ok) throw new Error(`PWS HTTP ${obsRes.status}`);
  // An offline station answers with an empty body (204) or keeps repeating its last reading.
  const obsJson = (obsRes.status === 204 ? { observations: [] } : await obsRes.json()) as {
    observations: Array<{
      obsTimeUtc?: string;
      neighborhood?: string;
      lat: number;
      lon: number;
      humidity: number;
      winddir: number;
      metric: {
        temp: number;
        heatIndex: number;
        windChill: number;
        windSpeed: number;
        pressure: number;
      };
    }>;
  };
  const stationObs = obsJson.observations?.[0];
  if (!stationObs) throw new Error("PWS: no observations");
  let obs = stationObs;
  const ageMs = stationObs.obsTimeUtc ? Date.now() - new Date(stationObs.obsTimeUtc).getTime() : 0;
  if (ageMs > STATION_MAX_AGE_MS) {
    // Station stopped reporting: use the area's current conditions instead of its frozen reading.
    const curRes = await fetch(
      `https://api.weather.com/v3/wx/observations/current?geocode=${stationObs.lat.toFixed(3)},${stationObs.lon.toFixed(3)}` +
        `&format=json&units=m&language=ro-RO&apiKey=${WU_KEY}`,
      { cache: "no-store" },
    );
    if (!curRes.ok) throw new Error(`Current conditions HTTP ${curRes.status}`);
    const cur = (await curRes.json()) as {
      temperature: number;
      temperatureFeelsLike: number;
      relativeHumidity: number;
      windSpeed: number;
    };
    obs = {
      ...stationObs,
      humidity: cur.relativeHumidity,
      metric: {
        ...stationObs.metric,
        temp: cur.temperature,
        heatIndex: cur.temperatureFeelsLike,
        windChill: cur.temperatureFeelsLike,
        windSpeed: cur.windSpeed,
      },
    };
  }

  // 2) 5-day forecast (with day/night dayparts) from Wunderground using the station's coords.
  const fcRes = await fetch(
    `https://api.weather.com/v3/wx/forecast/daily/5day?geocode=${obs.lat.toFixed(3)},${obs.lon.toFixed(3)}` +
      `&format=json&units=m&language=ro-RO&apiKey=${WU_KEY}`,
    { cache: "no-store" },
  );
  if (!fcRes.ok) throw new Error(`Forecast HTTP ${fcRes.status}`);
  const fc = (await fcRes.json()) as {
    validTimeLocal: string[];
    temperatureMax: (number | null)[];
    temperatureMin: (number | null)[];
    daypart: Array<{
      iconCode: (number | null)[];
    }>;
  };

  // dayparts are interleaved [day0, night0, day1, night1, ...]; pick the daytime icon.
  const dayIcons = fc.daypart?.[0]?.iconCode ?? [];
  const dailyIcon = (i: number) => {
    const day = dayIcons[i * 2];
    const night = dayIcons[i * 2 + 1];
    return (day ?? night ?? 44) as number;
  };

  // Derive a "current" icon from today's day (or night if it's already evening).
  const hour = new Date().getHours();
  const currentIcon =
    (hour >= 6 && hour < 20 ? dayIcons[0] ?? dayIcons[1] : dayIcons[1] ?? dayIcons[0]) ?? 44;

  const daily: WeatherDay[] = (fc.validTimeLocal ?? []).slice(0, 4).map((t, i) => ({
    date: t,
    tmax: fc.temperatureMax[i] ?? obs.metric.temp,
    tmin: fc.temperatureMin[i] ?? obs.metric.temp,
    code: dailyIcon(i),
  }));

  return {
    city: obs.neighborhood || city,
    current: {
      temp: obs.metric.temp,
      feels: obs.metric.heatIndex ?? obs.metric.windChill ?? obs.metric.temp,
      humidity: obs.humidity,
      wind: obs.metric.windSpeed,
      code: currentIcon,
    },
    daily,
  };
}

export async function getWeather(city: string = "Oradea"): Promise<WeatherData> {
  const cached = readWeatherCache();
  const now = Date.now();
  if (cached && now - cached.fetchedAt < WEATHER_TTL_MS) {
    return cached.data;
  }
  // Prefer the server-built JSON (Node-RED writes it hourly). Fall back to
  // calling Wunderground directly so the tablets still work if the file is
  // missing during initial setup.
  try {
    const data = await fetchWeatherFromServer();
    writeWeatherCache({ data, fetchedAt: now });
    return data;
  } catch {
    try {
      const data = await fetchWeatherLive(city);
      writeWeatherCache({ data, fetchedAt: now });
      return data;
    } catch (err) {
      if (cached) return cached.data; // serve stale rather than break the UI
      throw err;
    }
  }
}

export type CalendarData = {
  date: string;
  info: string;
  // color: the colour the calendar website itself uses for the title (missing in older files)
  titles: { text: string; highlight: boolean; color?: "red" | "blue" | "black" }[];
};

const CALENDAR_TTL_MS = 24 * 60 * 60 * 1000;
const CALENDAR_CACHE_KEY = "casa-hanas:calendar-cache:v2";
const CALENDAR_URL = "/calendar.json";

type CachedCalendar = { data: CalendarData; fetchedAt: number; dayKey: string };

// Day key in Romania's timezone so we naturally refresh once per calendar day.
function todayKey(): string {
  return new Date().toLocaleDateString("ro-RO", { timeZone: "Europe/Bucharest" });
}

function readCache(): CachedCalendar | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CALENDAR_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CachedCalendar;
  } catch {
    return null;
  }
}

function writeCache(entry: CachedCalendar) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // storage full / disabled — ignore, we'll just refetch next time
  }
}

async function fetchCalendarFromSource(): Promise<CalendarData> {
    // The JSON is pre-built on the server once a day (cron + nginx).
    const res = await fetch(`${CALENDAR_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`calendar.json HTTP ${res.status}`);
    const data = (await res.json()) as CalendarData;
    const titles = (data.titles ?? []).slice().sort(
      (a, b) => (b.highlight ? 1 : 0) - (a.highlight ? 1 : 0),
    );
    return { date: data.date ?? "", info: data.info ?? "", titles };
}

export async function getCalendar(): Promise<CalendarData> {
  const cached = readCache();
  const now = Date.now();
  const today = todayKey();
  // Network-first: the server rebuilds calendar.json daily, so we always
  // try to grab the freshest copy and only fall back to the cache when the
  // fetch actually fails. Otherwise a tablet can get "stuck" on yesterday's
  // JSON for up to 24h even though the server already has today's data.
  try {
    const data = await fetchCalendarFromSource();
    writeCache({ data, fetchedAt: now, dayKey: today });
    return data;
  } catch (err) {
    if (cached) {
      const titles = cached.data.titles.slice().sort(
        (a, b) => (b.highlight ? 1 : 0) - (a.highlight ? 1 : 0),
      );
      return { ...cached.data, titles };
    }
    throw err;
  }
}
/* ------------------------------------------------------------------ */
/* Avertizări meteo (ANM / Meteoalarm) pentru Bihor–Oradea             */
/* ------------------------------------------------------------------ */

export type WeatherWarningLevel = "yellow" | "orange" | "red";

export type WeatherWarning = {
  level: WeatherWarningLevel;
  event: string;   // ex: "Vânt puternic"
  from?: string;   // interval, text liber
  until?: string;
  text?: string;   // descriere scurtă
};

export type WarningsData = {
  area: string;
  warnings: WeatherWarning[];
};

const WARNINGS_URL = "/warnings.json";
const WARNINGS_TTL_MS = 30 * 60 * 1000; // 30 min
const WARNINGS_CACHE_KEY = "casa-hanas:warnings-cache:v1";

type CachedWarnings = { data: WarningsData; fetchedAt: number };

function readWarningsCache(): CachedWarnings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WARNINGS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CachedWarnings) : null;
  } catch {
    return null;
  }
}

function writeWarningsCache(entry: CachedWarnings) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WARNINGS_CACHE_KEY, JSON.stringify(entry));
  } catch {}
}

function normalizeLevel(v: unknown): WeatherWarningLevel | null {
  const s = String(v ?? "").toLowerCase();
  if (s.includes("red") || s.includes("roșu") || s.includes("rosu")) return "red";
  if (s.includes("orange") || s.includes("portocal")) return "orange";
  if (s.includes("yellow") || s.includes("galben")) return "yellow";
  return null;
}

async function fetchWarningsFromServer(): Promise<WarningsData> {
  const res = await fetch(`${WARNINGS_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`warnings.json HTTP ${res.status}`);
  const raw = (await res.json()) as Partial<WarningsData> & { warnings?: unknown[] };
  const warnings: WeatherWarning[] = (raw.warnings ?? [])
    .map((w) => {
      const o = w as Record<string, unknown>;
      const level = normalizeLevel(o.level ?? o.severity ?? o.color);
      if (!level) return null;
      return {
        level,
        event: String(o.event ?? o.title ?? "Avertizare meteo"),
        from: o.from ? String(o.from) : undefined,
        until: o.until ? String(o.until) : undefined,
        text: o.text ? String(o.text) : undefined,
      } as WeatherWarning;
    })
    .filter(Boolean) as WeatherWarning[];
  // cel mai sever primul
  const rank = { red: 0, orange: 1, yellow: 2 } as const;
  warnings.sort((a, b) => rank[a.level] - rank[b.level]);
  return { area: raw.area ?? "Bihor", warnings };
}

export async function getWarnings(): Promise<WarningsData> {
  const cached = readWarningsCache();
  const now = Date.now();
  if (cached && now - cached.fetchedAt < WARNINGS_TTL_MS) return cached.data;
  try {
    const data = await fetchWarningsFromServer();
    writeWarningsCache({ data, fetchedAt: now });
    return data;
  } catch (err) {
    if (cached) return cached.data;
    // fără fișier pe server: nicio avertizare (nu blocăm pagina)
    return { area: "Bihor", warnings: [] };
  }
}
