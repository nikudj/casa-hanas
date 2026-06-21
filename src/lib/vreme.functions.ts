import { createServerFn } from "@tanstack/react-start";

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

export const getWeather = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => {
    const d = (data ?? {}) as { city?: unknown };
    return { city: typeof d.city === "string" && d.city ? d.city : "Oradea" };
  })
  .handler(async ({ data }): Promise<WeatherData> => {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(data.city)}&count=1&language=ro`,
    );
    const geo = (await geoRes.json()) as {
      results?: Array<{ latitude: number; longitude: number; name: string }>;
    };
    const place = geo.results?.[0];
    if (!place) throw new Error(`City not found: ${data.city}`);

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
  });

export type CalendarData = {
  date: string;
  info: string;
  saintsHtml: string;
};

function absolutize(html: string): string {
  // Make relative URLs absolute so images load
  return html
    .replace(/(src|href)="\/(?!\/)/g, '$1="https://doxologia.ro/')
    .replace(/(srcset)="([^"]+)"/g, (_m, attr, val) => {
      const fixed = val
        .split(",")
        .map((s: string) => s.trim().replace(/^\/(?!\/)/, "https://doxologia.ro/"))
        .join(", ");
      return `${attr}="${fixed}"`;
    });
}

function extractBlock(html: string, marker: string): string | null {
  const start = html.indexOf(marker);
  if (start === -1) return null;
  // Find the opening <div containing this marker
  const divStart = html.lastIndexOf("<div", start);
  if (divStart === -1) return null;
  // Walk forward counting div nesting
  let depth = 0;
  let i = divStart;
  const re = /<\/?div\b[^>]*>/gi;
  re.lastIndex = i;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].startsWith("</")) {
      depth--;
      if (depth === 0) return html.slice(divStart, m.index + m[0].length);
    } else {
      depth++;
    }
  }
  return null;
}

export const getCalendar = createServerFn({ method: "GET" }).handler(
  async (): Promise<CalendarData> => {
    const res = await fetch("https://doxologia.ro/calendar-ortodox", {
      headers: { "user-agent": "Mozilla/5.0 CasaHanas/1.0" },
    });
    const html = await res.text();

    // Date (e.g. "21 Iunie")
    const dateMatch = html.match(/Calendar ortodox<div>([^<]+)<\/div>/);
    const date = dateMatch ? dateMatch[1].trim() : "";

    const infoMatch = html.match(/<span class="ev-info">([^<]*)<\/span>/);
    const info = infoMatch ? infoMatch[1].trim() : "";

    const block = extractBlock(html, 'class="calendar-sfinti"') ?? "";
    // Strip scripts/styles/forms for safety
    const cleaned = block
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<form[\s\S]*?<\/form>/gi, "")
      .replace(/<img\b[^>]*>/gi, "")
      .replace(/<picture[\s\S]*?<\/picture>/gi, "")
      .replace(/<source\b[^>]*>/gi, "")
      .replace(/\son\w+="[^"]*"/gi, "");

    return {
      date,
      info,
      saintsHtml: absolutize(cleaned),
    };
  },
);