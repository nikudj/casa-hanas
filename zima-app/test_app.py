import json
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen
from http.server import ThreadingHTTPServer

import app

NOW = datetime(2026, 12, 12, 12, tzinfo=timezone.utc)


class CalendarTests(unittest.TestCase):
    def test_colors_are_read_from_source_and_feast_is_first(self):
        html = '<div class="zi-nr">12 Decembrie</div><div class="zi-infosinaxar">Glas 3</div><h2 class="titlu"><a class="">Sfânt black</a></h2><h2 class="titlu"><a class="albastru">Sfânt blue</a></h2><h2 class="titlu"><a class="rosub">Feast red</a></h2>'
        result = app.parse_calendar(html)
        self.assertEqual([item['text'] for item in result['titles']], ['Feast red', 'Sfânt black', 'Sfânt blue'])
        self.assertEqual([item['color'] for item in result['titles']], ['red', 'black', 'blue'])

    def test_harti_is_excluded(self):
        html = '<div class="zi-nr">12 Decembrie</div><h2 class="titlu"><a>Saint</a></h2><h2 class="titlu"><a>(Hărți)</a></h2><h2 class="titlu"><a>(Harți)</a></h2>'
        self.assertEqual(len(app.parse_calendar(html)['titles']), 1)

    def test_invalid_source_does_not_replace_cache(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, 'DATA', Path(folder)):
            app.save('calendar.json', {'date': 'existing'})
            with patch.object(app, 'fetch', return_value='<html>Forbidden</html>'):
                with self.assertRaises(ValueError):
                    app.update_calendar()
            self.assertEqual(json.loads((Path(folder) / 'calendar.json').read_text()), {'date': 'existing'})


class WeatherTests(unittest.TestCase):
    def backup(self):
        return {'current': {'time': NOW.timestamp(), 'temperature_2m': 3,
                'apparent_temperature': -1, 'relative_humidity_2m': 81,
                'wind_speed_10m': 15, 'weather_code': 3, 'is_day': 1},
                'daily': {'time': [(NOW + timedelta(days=i)).timestamp() for i in range(4)],
                          'temperature_2m_max': [6]*4, 'temperature_2m_min': [-2]*4,
                          'weather_code': [3, 61, 71, 95]}}

    def test_backup_creates_file_when_weather_underground_rejects_requests(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, 'DATA', Path(folder)), patch.object(app, 'now', return_value=NOW), patch.object(app, 'optional_weather', return_value={}), patch.object(app, 'fetch', return_value=self.backup()):
            app.update_weather()
            result = json.loads((Path(folder) / 'weather.json').read_text())
            self.assertEqual(result['current'], {'temp': 3, 'feels': -1, 'humidity': 81, 'wind': 15, 'code': 26})
            self.assertEqual(result['source'], 'Open-Meteo (Weather Underground unavailable)')
            self.assertEqual([d['code'] for d in result['daily']], [26, 12, 14, 4])
            self.assertEqual(len(result['daily']), 4)

    def test_primary_weather_does_not_call_backup_when_complete(self):
        forecast = {'validTimeLocal': ['day0', 'day1', 'day2', 'day3']}
        with patch.object(app, 'now', return_value=NOW), patch.object(app, 'optional_weather', side_effect=[{'observations': [self.station(10)]}, self.area(), forecast]), patch.object(app, 'fetch') as fetch, patch.object(app, 'save') as save:
            app.update_weather()
            fetch.assert_not_called()
            self.assertEqual(save.call_args.args[1]['current']['temp'], 8)

    def test_backup_forecast_keeps_primary_observation(self):
        with patch.object(app, 'now', return_value=NOW), patch.object(app, 'optional_weather', side_effect=[{'observations': [self.station(10)]}, self.area(), {}]), patch.object(app, 'fetch', return_value=self.backup()), patch.object(app, 'save') as save:
            app.update_weather()
            result = save.call_args.args[1]
            self.assertEqual(result['current']['temp'], 8)
            self.assertEqual(result['forecastSource'], 'Open-Meteo')
            self.assertEqual(len(result['daily']), 4)

    def test_failed_backup_preserves_existing_file(self):
        for mode in ('stale', 'missing', 'request_failure'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as folder, patch.object(app, 'DATA', Path(folder)), patch.object(app, 'now', return_value=NOW), patch.object(app, 'optional_weather', return_value={}):
                app.save('weather.json', {'updated': 'previous'})
                backup = self.backup()
                if mode == 'stale':
                    backup['current']['time'] -= 5401
                if mode == 'missing':
                    backup['daily']['temperature_2m_max'] = []
                with patch.object(app, 'fetch', side_effect=ValueError('unavailable') if mode == 'request_failure' else None, return_value=backup):
                    with self.assertRaises(ValueError):
                        app.update_weather()
                self.assertEqual(json.loads((Path(folder) / 'weather.json').read_text()), {'updated': 'previous'})

    def test_backup_icons_use_existing_day_and_night_codes(self):
        self.assertEqual(app.weather_icon(0, True), 32)
        self.assertEqual(app.weather_icon(0, False), 31)
        self.assertEqual(app.weather_icon(2, False), 29)
        self.assertEqual(app.weather_icon(99), 35)
        self.assertEqual(app.weather_icon(999), 44)

    def station(self, age):
        return {'obsTimeUtc': (NOW - timedelta(minutes=age)).isoformat(), 'neighborhood': 'Oradea PWS', 'humidity': 70, 'metric': {'temp': 8, 'windSpeed': 5, 'heatIndex': 7}}

    def area(self, age=10):
        return {'temperature': 11, 'temperatureFeelsLike': 10, 'relativeHumidity': 60, 'windSpeed': 6, 'iconCode': 26, 'validTimeUtc': (NOW - timedelta(minutes=age)).timestamp()}

    def test_fresh_station_has_priority(self):
        result = app.build_weather(self.station(90), self.area(), {}, NOW)
        self.assertEqual(result['current']['temp'], 8)
        self.assertEqual(result['source'], 'station IORADE18')

    def test_stale_station_uses_area(self):
        result = app.build_weather(self.station(91), self.area(), {}, NOW)
        self.assertEqual(result['current']['temp'], 11)
        self.assertEqual(result['observedAt'], (NOW - timedelta(minutes=10)).isoformat())

    def test_absent_station_uses_area(self):
        self.assertEqual(app.build_weather(None, self.area(), {}, NOW)['current']['temp'], 11)

    def test_stale_area_is_not_relabelled_as_fresh(self):
        with self.assertRaises(ValueError):
            app.build_weather(self.station(200), self.area(200), {}, NOW)

    def test_four_forecast_days_and_night_icon_fallback(self):
        forecast = {'validTimeLocal': ['day0', 'day1', 'day2', 'day3', 'day4'], 'temperatureMax': [15]*5, 'temperatureMin': [3]*5, 'daypart': [{'iconCode': [None, 27, 30, 29, 32, 31, 26, 27]}]}
        result = app.build_weather(self.station(10), self.area(), forecast, NOW)
        self.assertEqual(len(result['daily']), 4)
        self.assertEqual(result['daily'][0], {'date': 'day0', 'tmax': 15, 'tmin': 3, 'code': 27})


class WarningTests(unittest.TestCase):
    def entry(self, area, level, expires='2026-12-13T12:00:00Z'):
        return f'<entry><cap:areaDesc>{area}</cap:areaDesc><cap:event>awareness_type=1, awareness_level={level}</cap:event><cap:expires>{expires}</cap:expires><cap:onset>2026-12-12T10:00:00Z</cap:onset></entry>'

    def feed(self, content):
        return '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">' + content + '</feed>'

    def test_only_bihor_and_most_severe_first(self):
        content = self.entry('Bihor', 2) + self.entry('Cluj', 4) + self.entry('Bihor', 4) + self.entry('Bihor', 3)
        warnings = app.parse_warnings(self.feed(content), NOW)['warnings']
        self.assertEqual([warning['level'] for warning in warnings], ['red', 'orange', 'yellow'])
        self.assertEqual(warnings[0]['event'], 'Vânt puternic')

    def test_expired_warnings_are_excluded(self):
        self.assertEqual(app.parse_warnings(self.feed(self.entry('Bihor', 4, '2026-12-12T11:00:00Z')), NOW)['warnings'], [])

    def test_cap_parameter_fields(self):
        entry = '<entry><cap:areaDesc>Bihor</cap:areaDesc><cap:parameter><cap:valueName>awareness_level</cap:valueName><cap:value>3; orange</cap:value></cap:parameter><cap:parameter><cap:valueName>awareness_type</cap:valueName><cap:value>2; snow</cap:value></cap:parameter></entry>'
        result = app.parse_warnings(self.feed(entry), NOW)['warnings'][0]
        self.assertEqual(result, {'level': 'orange', 'event': 'Ninsoare/Viscol'})

    def test_invalid_feed_preserves_previous_file(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(app, 'DATA', Path(folder)):
            app.save('warnings.json', {'warnings': [{'level': 'red'}]})
            with patch.object(app, 'fetch', return_value='<html>Unavailable</html>'):
                with self.assertRaises(ValueError):
                    app.update_warnings()
            self.assertEqual(json.loads((Path(folder) / 'warnings.json').read_text())['warnings'][0]['level'], 'red')


class ScheduleTests(unittest.TestCase):
    def test_calendar_changes_at_two_am_in_romania(self):
        before = app.schedule_keys(datetime(2026, 12, 11, 23, 59, tzinfo=timezone.utc))
        after = app.schedule_keys(datetime(2026, 12, 12, 0, 0, tzinfo=timezone.utc))
        self.assertEqual(before['calendar'], '2026-12-11')
        self.assertEqual(after['calendar'], '2026-12-12')

    def test_weather_hourly_and_warnings_every_fifteen_minutes(self):
        start = app.schedule_keys(NOW)
        quarter = app.schedule_keys(NOW + timedelta(minutes=15))
        hour = app.schedule_keys(NOW + timedelta(hours=1))
        self.assertEqual(start['weather'], quarter['weather'])
        self.assertNotEqual(start['warnings'], quarter['warnings'])
        self.assertNotEqual(start['weather'], hour['weather'])


class HostTests(unittest.TestCase):
    def test_serves_data_images_health_and_vreme_without_exposing_private_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            web, data, images = [root / name for name in ('web', 'data', 'images')]
            for directory in (web, data, images):
                directory.mkdir()
            (web / 'index.html').write_text('screensaver')
            (data / 'calendar.json').write_text('{"date":"today"}')
            (images / 'photo.webp').write_bytes(b'photo fixture')
            (images / 'family photo.webp').write_bytes(b'spaced filename')
            (root / 'private.txt').write_text('private')
            (images / 'escape.webp').symlink_to(root / 'private.txt')
            with patch.object(app, 'WEB', web), patch.object(app, 'DATA', data), patch.object(app, 'IMAGES', images):
                server = ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f'http://127.0.0.1:{server.server_port}'
                try:
                    with urlopen(base + '/calendar.json') as response:
                        self.assertEqual(json.load(response)['date'], 'today')
                        self.assertEqual(response.headers['Cache-Control'], 'no-store')
                    with urlopen(base + '/images/') as response:
                        self.assertIn('photo.webp', response.read().decode())
                    with urlopen(base + '/images/photo.webp') as response:
                        self.assertEqual(response.read(), b'photo fixture')
                    with urlopen(base + '/images/family%20photo.webp') as response:
                        self.assertEqual(response.read(), b'spaced filename')
                    with urlopen(base + '/healthz') as response:
                        self.assertEqual(json.load(response)['status'], 'ok')
                    with urlopen(base + '/vreme?clock=false') as response:
                        self.assertTrue(response.url.endswith('/?clock=false&vreme=true'))
                    for path in ('/private.txt', '/images/escape.webp', '/images/%2e%2e/private.txt'):
                        with self.assertRaises(HTTPError) as error:
                            urlopen(base + path)
                        self.assertEqual(error.exception.code, 404)
                finally:
                    server.shutdown()
                    server.server_close()
                    thread.join()


if __name__ == '__main__':
    unittest.main()