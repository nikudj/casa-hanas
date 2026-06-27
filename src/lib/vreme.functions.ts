export type WeatherDay = {
  date: string;
  tmax: number;
  tmin: number;
  code: number;
};

export type WeatherData = {
  city: string;
  current: {
    temp: number;
    feels: number;
    humidity: number;
    wind: number;
    code: number;
  };
  daily: WeatherDay[];
};

export async function getWeather(city: string = "Oradea"): Promise<WeatherData> {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ro`,
    );
    const geo = (await geoRes.json()) as {
      results?: Array<{ latitude: number; longitude: number; name: string }>;
    };
    const place = geo.results?.[0];
    if (!place) throw new Error(`City not found: ${city}`);

    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
        `&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto&forecast_days=4`,
    );
    const w = (await wRes.json()) as {
      current: {
        temperature_2m: number;
        apparent_temperature: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
        weather_code: number;
      };
      daily: {
        time: string[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        weather_code: number[];
      };
    };
    return {
      city: place.name,
      current: {
        temp: w.current.temperature_2m,
        feels: w.current.apparent_temperature,
        humidity: w.current.relative_humidity_2m,
        wind: w.current.wind_speed_10m,
        code: w.current.weather_code,
      },
      daily: w.daily.time.map((t, i) => ({
        date: t,
        tmax: w.daily.temperature_2m_max[i],
        tmin: w.daily.temperature_2m_min[i],
        code: w.daily.weather_code[i],
      })),
    };
}

export type CalendarData = {
  date: string;
  info: string;
  titles: { text: string; highlight: boolean }[];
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
  if (
    cached &&
    cached.dayKey === today &&
    now - cached.fetchedAt < CALENDAR_TTL_MS
  ) {
    const titles = cached.data.titles.slice().sort(
      (a, b) => (b.highlight ? 1 : 0) - (a.highlight ? 1 : 0),
    );
    return { ...cached.data, titles };
  }
  try {
    const data = await fetchCalendarFromSource();
    writeCache({ data, fetchedAt: now, dayKey: today });
    return data;
  } catch (err) {
    // Network failed — serve stale cache rather than break the UI.
    if (cached) return cached.data;
    throw err;
  }
}