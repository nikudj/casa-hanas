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
const CALENDAR_CACHE_KEY = "casa-hanas:calendar-cache:v1";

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
    // Use a CORS proxy since we're running fully in the browser (static SPA).
    const target = "https://doxologia.ro/calendar-ortodox";
    const res = await fetch(
      `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
    );
    const html = await res.text();

    // Date (e.g. "21 Iunie")
    const dateMatch = html.match(/Calendar ortodox<div>([^<]+)<\/div>/);
    const date = dateMatch ? dateMatch[1].trim() : "";

    const infoMatch = html.match(/<span class="ev-info">([^<]*)<\/span>/);
    let info = infoMatch ? infoMatch[1].trim() : "";
    if (/^\(?\s*h[aă]r[țt]i\s*\)?$/i.test(info)) info = "";

    // Extract titles only: <h2 class="titlu"><a class="..."> TEXT </a></h2>
    const titles: { text: string; highlight: boolean }[] = [];
    const re = /<h2[^>]*class="[^"]*titlu[^"]*"[^>]*>\s*<a[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/a>\s*<\/h2>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
      const text = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (/^h[aă]r[țt]i$/i.test(text)) continue;
      titles.push({ text, highlight: /rosu/i.test(m[1]) });
    }

    return { date, info, titles };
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
    return cached.data;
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