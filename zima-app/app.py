"""Local-only Casa HANAS host; never imported by the Lovable web runtime."""
import json
import logging
import math
import os
import re
import threading
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

RO = ZoneInfo('Europe/Bucharest')
DATA = Path(os.environ.get('DATA_DIR', '/app/data'))
WEB = Path(os.environ.get('WEB_DIR', '/app/web'))
IMAGES = Path(os.environ.get('IMAGES_DIR', '/app/images'))
WU_KEY = os.environ.get('WU_API_KEY', 'e1f10a1e78da46f5b10a1e78da96f525')
STATION = os.environ.get('WU_STATION', 'IORADE18')
TYPES = {'1': 'Vânt puternic', '2': 'Ninsoare/Viscol', '3': 'Furtuni', '4': 'Ceață', '5': 'Temperaturi ridicate', '6': 'Temperaturi scăzute', '7': 'Vijelie', '8': 'Ploi torențiale/Inundații', '9': 'Incendiu de vegetație', '10': 'Avalanșă', '11': 'Ploaie', '12': 'Inundații', '13': 'Ploaie înghețată'}


def now():
    return datetime.now(timezone.utc)


def fetch(url, as_json=False):
    with urlopen(Request(url, headers={'User-Agent': 'CasaHANAS/1.0', 'Cache-Control': 'no-cache'}), timeout=25) as response:
        raw = response.read().decode('utf-8')
    return json.loads(raw) if as_json else raw


def save(name, data):
    DATA.mkdir(parents=True, exist_ok=True)
    temporary = DATA / (name + '.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(DATA / name)


def clean(text):
    return re.sub(r'\s+', ' ', text).strip()


class CalendarParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.date = ''
        self.info = ''
        self.titles = []
        self.title = None
        self.capture = None
        self.parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get('class', '').lower()
        if tag in ('br', 'img', 'hr', 'input', 'meta', 'link', 'wbr', 'source'):
            if tag == 'br' and self.capture:
                self.parts.append(' ')
            return
        self.stack.append(tag)
        if 'zi-nr' in classes.split():
            self.capture = ('date', len(self.stack))
            self.parts = []
        elif 'zi-infosinaxar' in classes.split():
            self.capture = ('info', len(self.stack))
            self.parts = []
        elif tag == 'h2' and 'titlu' in classes.split():
            self.capture = ('title', len(self.stack))
            self.parts = []
            self.title = {'color': 'black'}
        if self.capture and self.capture[0] == 'title':
            if 'rosu' in classes:
                self.title['color'] = 'red'
            elif 'albastru' in classes and self.title['color'] != 'red':
                self.title['color'] = 'blue'

    def handle_data(self, text):
        if self.capture:
            self.parts.append(text)

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        depth = len(self.stack) - self.stack[::-1].index(tag)
        if self.capture and depth == self.capture[1]:
            kind = self.capture[0]
            text = clean(''.join(self.parts))
            if kind == 'title' and text and not re.search(r'h[ăa]rți', text, re.I):
                color = self.title['color']
                self.titles.append({'text': text, 'color': color, 'highlight': color == 'red' or '(✝)' in text or bool(re.search(r'duminic[ăa]', text, re.I))})
            elif kind == 'date':
                self.date = text
            elif kind == 'info':
                self.info = '' if text.lower() == 'ev-peste' else text
            self.capture = None
        self.stack = self.stack[:depth - 1]


def parse_calendar(html):
    parser = CalendarParser()
    parser.feed(html)
    if not parser.date or not parser.titles:
        raise ValueError('Calendar page has no date or titles')
    return {'date': parser.date, 'info': parser.info, 'titles': sorted(parser.titles, key=lambda title: not title['highlight'])}


def timestamp(value):
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def fresh(value, current):
    observed = timestamp(value)
    return observed is not None and 0 <= (current - observed).total_seconds() <= 5400


def number(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value)


def first(*values):
    return next((value for value in values if value is not None), None)


def build_weather(station, area, forecast, current_time):
    metric = station.get('metric', {}) if station else {}
    use_station = bool(station and fresh(station.get('obsTimeUtc'), current_time) and all(number(metric.get(k)) for k in ('temp', 'windSpeed')) and number(station.get('humidity')))
    if use_station:
        current = {'temp': metric['temp'], 'feels': first(metric.get('heatIndex'), metric.get('windChill'), metric['temp']), 'humidity': station['humidity'], 'wind': metric['windSpeed']}
        observed = station['obsTimeUtc']
    else:
        if not area or not all(number(area.get(k)) for k in ('temperature', 'relativeHumidity', 'windSpeed')):
            raise ValueError('No usable current weather')
        area_time = area.get('validTimeUtc')
        observed = datetime.fromtimestamp(area_time, timezone.utc).isoformat() if number(area_time) else None
        if not fresh(observed, current_time):
            raise ValueError('Area weather is stale')
        current = {'temp': area['temperature'], 'feels': first(area.get('temperatureFeelsLike'), area['temperature']), 'humidity': area['relativeHumidity'], 'wind': area['windSpeed']}
    icons = ((forecast.get('daypart') or [{}])[0].get('iconCode') or [])
    def at(values, index):
        return values[index] if index < len(values) else None
    hour = current_time.astimezone(RO).hour
    order = (0, 1) if 6 <= hour < 20 else (1, 0)
    current['code'] = first((area or {}).get('iconCode'), at(icons, order[0]), at(icons, order[1]), 44)
    daily = [{'date': date, 'tmax': first(at(forecast.get('temperatureMax') or [], i), current['temp']), 'tmin': first(at(forecast.get('temperatureMin') or [], i), current['temp']), 'code': first(at(icons, 2*i), at(icons, 2*i+1), 44)} for i, date in enumerate((forecast.get('validTimeLocal') or [])[:4])]
    return {'city': station.get('neighborhood') or 'Oradea' if use_station else 'Oradea', 'updated': current_time.isoformat(), 'observedAt': observed, 'stationLastReport': (station or {}).get('obsTimeUtc'), 'source': 'station ' + STATION if use_station else 'area conditions (station offline)', 'current': current, 'daily': daily}


def weather_url(path, **params):
    return 'https://api.weather.com/' + path + '?' + urlencode({**params, 'format': 'json', 'units': 'm', 'apiKey': WU_KEY})


def optional_weather(url):
    try:
        result = fetch(url, True)
        return result if isinstance(result, dict) else {}
    except Exception:
        return {}


def open_meteo_url():
    return 'https://api.open-meteo.com/v1/forecast?' + urlencode({
        'latitude': 47.047, 'longitude': 21.919,
        'current': 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
        'daily': 'weather_code,temperature_2m_max,temperature_2m_min',
        'timezone': 'Europe/Bucharest', 'timeformat': 'unixtime', 'forecast_days': 4,
        'wind_speed_unit': 'kmh', 'temperature_unit': 'celsius',
    })


def weather_icon(code, is_day=True):
    # Convert WMO codes to the TWC codes already understood by the tablets.
    return {0: 32 if is_day else 31, 1: 34 if is_day else 33,
            2: 30 if is_day else 29, 3: 26, 45: 20, 48: 20,
            51: 9, 53: 9, 55: 9, 56: 8, 57: 8,
            61: 12, 63: 12, 65: 40, 66: 10, 67: 10,
            71: 14, 73: 16, 75: 43, 77: 13, 80: 11, 81: 11,
            82: 40, 85: 42, 86: 42, 95: 4, 96: 35, 99: 35}.get(code, 44)


def build_open_meteo(data, current_time):
    current = data.get('current') or {}
    required = ('time', 'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'wind_speed_10m', 'weather_code')
    if not all(number(current.get(key)) for key in required):
        raise ValueError('No usable Open-Meteo current weather')
    observed = datetime.fromtimestamp(current['time'], timezone.utc).isoformat()
    if not fresh(observed, current_time):
        raise ValueError('Open-Meteo weather is stale')
    daily = data.get('daily') or {}
    times = daily.get('time') or []
    maximum = daily.get('temperature_2m_max') or []
    minimum = daily.get('temperature_2m_min') or []
    codes = daily.get('weather_code') or []
    if len(times) < 4 or any(len(values) < 4 for values in (maximum, minimum, codes)):
        raise ValueError('Open-Meteo forecast is incomplete')
    days = []
    for i in range(4):
        if not all(number(value) for value in (times[i], maximum[i], minimum[i], codes[i])):
            raise ValueError('Open-Meteo forecast is invalid')
        days.append({'date': datetime.fromtimestamp(times[i], RO).isoformat(),
                     'tmax': maximum[i], 'tmin': minimum[i], 'code': weather_icon(codes[i])})
    return {'city': 'Oradea', 'updated': current_time.isoformat(), 'observedAt': observed,
            'source': 'Open-Meteo (Weather Underground unavailable)',
            'attribution': 'Weather data by Open-Meteo.com (CC BY 4.0)',
            'current': {'temp': current['temperature_2m'], 'feels': current['apparent_temperature'],
                        'humidity': current['relative_humidity_2m'], 'wind': current['wind_speed_10m'],
                        'code': weather_icon(current['weather_code'], current.get('is_day') == 1)},
            'daily': days}


def update_weather():
    observations = optional_weather(weather_url('v2/pws/observations/current', stationId=STATION)).get('observations') or []
    station = observations[0] if observations else None
    lat = (station or {}).get('lat', 47.047)
    lon = (station or {}).get('lon', 21.919)
    geocode = f'{lat:.3f},{lon:.3f}' if number(lat) and number(lon) else '47.047,21.919'
    area = optional_weather(weather_url('v3/wx/observations/current', geocode=geocode, language='ro-RO'))
    forecast = optional_weather(weather_url('v3/wx/forecast/daily/5day', geocode=geocode, language='ro-RO'))
    current_time = now()
    try:
        result = build_weather(station, area, forecast, current_time)
    except ValueError:
        result = build_open_meteo(fetch(open_meteo_url(), True), current_time)
    else:
        if len(result['daily']) < 4:
            try:
                backup = build_open_meteo(fetch(open_meteo_url(), True), current_time)
                result['daily'] = backup['daily']
                result['forecastSource'] = 'Open-Meteo'
                result['attribution'] = backup['attribution']
            except Exception:
                # Valid primary observations remain usable if only forecast fails.
                pass
    save('weather.json', result)
    logging.info('weather source: %s', result['source'])


def parse_warnings(xml, current_time):
    root = ET.fromstring(xml)
    if root.tag.split('}')[-1] != 'feed':
        raise ValueError('Not an Atom feed')
    warnings = []
    local = lambda element: element.tag.split('}')[-1]
    for entry in root:
        if local(entry) != 'entry' or not re.search(r'bihor', ET.tostring(entry, encoding='unicode'), re.I):
            continue
        fields = {local(element): element.text or '' for element in entry.iter()}
        for parameter in entry.iter():
            if local(parameter) == 'parameter':
                values = {local(child): child.text or '' for child in parameter}
                fields[values.get('valueName', '')] = values.get('value', '')
        def awareness(key):
            direct = fields.get(key, '')
            if not direct:
                match = re.search(key + r'\s*[:=]?\s*([\d]+)', ' '.join(fields.values()), re.I)
                direct = match[1] if match else ''
            return re.split(r'[\s;]+', direct.strip())[0].lower()
        level = {'2': 'yellow', '3': 'orange', '4': 'red', 'yellow': 'yellow', 'orange': 'orange', 'red': 'red'}.get(awareness('awareness_level'))
        if not level:
            continue
        until = timestamp(fields.get('expires'))
        if until and until <= current_time:
            continue
        start = timestamp(fields.get('onset')) or timestamp(fields.get('effective'))
        warning = {'level': level, 'event': TYPES.get(awareness('awareness_type'), 'Avertizare meteo')}
        for key, value in [('from', start), ('until', until)]:
            if value:
                warning[key] = value.astimezone(RO).strftime('%d.%m, %H:%M')
        if warning not in warnings:
            warnings.append(warning)
    warnings.sort(key=lambda warning: {'red': 0, 'orange': 1, 'yellow': 2}[warning['level']])
    return {'area': 'Bihor', 'warnings': warnings, 'updatedAt': current_time.isoformat()}


def update_calendar():
    result = parse_calendar(fetch('https://doxologia.ro/calendarul-zilei?t=' + str(int(time.time()))))
    result['updatedAt'] = now().isoformat()
    save('calendar.json', result)


def update_warnings():
    save('warnings.json', parse_warnings(fetch('https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-romania?t=' + str(int(time.time()))), now()))


def schedule_keys(current_time):
    local = current_time.astimezone(RO)
    # Calendar changes at 02:00 Romanian time, plus every process startup.
    calendar = datetime.fromtimestamp(local.timestamp() - 7200, RO).date().isoformat()
    return {'calendar': calendar, 'weather': int(current_time.timestamp()) // 3600, 'warnings': int(current_time.timestamp()) // 900}


def scheduler(stop):
    completed = {}
    retry_after = {}
    jobs = {'calendar': update_calendar, 'weather': update_weather, 'warnings': update_warnings}
    while not stop.is_set():
        current_time = now()
        for name, key in schedule_keys(current_time).items():
            if completed.get(name) == key or time.monotonic() < retry_after.get(name, 0):
                continue
            try:
                jobs[name]()
                completed[name] = key
                logging.info('%s updated', name)
            except Exception as error:
                # Do not log URLs, which can contain API credentials.
                logging.warning('%s refresh failed (%s); keeping previous file, retrying in 5 minutes', name, type(error).__name__)
                retry_after[name] = time.monotonic() + 300
        stop.wait(15)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def translate_path(self, path):
        relative = unquote(urlsplit(path).path)
        if relative in ('/calendar.json', '/weather.json', '/warnings.json'):
            return str(DATA / relative.lstrip('/'))
        if relative.startswith('/images/') or relative == '/images':
            root = IMAGES.resolve()
            target = (root / relative.removeprefix('/images').lstrip('/')).resolve()
            return str(target) if target.is_relative_to(root) else str(WEB / '__missing__')
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def do_GET(self):
        path = urlsplit(self.path)
        if path.path == '/vreme':
            self.send_response(302)
            self.send_header('Location', '/?' + (path.query + '&' if path.query else '') + 'vreme=true')
            self.end_headers()
            return
        if path.path == '/healthz':
            body = b'{"status":"ok"}'
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.path not in ('/', '/index.html', '/images', '/favicon.ico') and not path.path.startswith(('/assets/', '/images/')) and path.path not in ('/calendar.json', '/weather.json', '/warnings.json'):
            self.send_error(404)
            return
        super().do_GET()


def main():
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')
    DATA.mkdir(parents=True, exist_ok=True)
    IMAGES.mkdir(parents=True, exist_ok=True)
    stop = threading.Event()
    threading.Thread(target=scheduler, args=(stop,), daemon=True).start()
    server = ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT', '8080'))), Handler)
    try:
        server.serve_forever()
    finally:
        stop.set()
        server.server_close()


if __name__ == '__main__':
    main()
