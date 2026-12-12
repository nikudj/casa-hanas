# Node-RED calendar cache for Casa HANAS screensaver

This flow fetches the Orthodox daily calendar from **Doxologia** once a day and saves it as a JSON file on your NAS. The tablets then read that local JSON instead of scraping the website every time, which is much easier for low-spec devices.

## What it does

- Runs every day at **02:00** (and once when you deploy it).
- Fetches `https://doxologia.ro/calendarul-zilei`.
- Extracts the date, the sinaxar info (e.g. *glas, voscreanie*), and the saint/feast titles.
- Filters out `(Hărți)` and keeps the ✝ / Duminică markers for the existing red/blue/black colouring.
- Sorts feasts/Sundays first.
- Writes the result to `calendar.json` in your screensaver folder.

## ZimaOS setup

1. Install **Node-RED** from the ZimaOS App Store.
2. Open the Node-RED app settings and add a volume mapping:
   - **Host path:** the screensaver folder that holds `index.html`  
     e.g. `/DATA/AppData/screensaver/dist`
   - **Container path:** `/screensaver`
3. Open the Node-RED editor, go to **Menu → Import → Clipboard**, paste the contents of `node-red-calendar-flow.json`, then click **Deploy**.
4. The flow will run immediately and write `/screensaver/calendar.json`.
5. Make sure your Nginx container still serves the same `dist` folder. The file is now available at `http://<your-zima-ip>/calendar.json`.

## App side

The screensaver now reads calendar data from `/calendar.json` (the root of the screensaver site). After rebuilding the app, copy the `dist/client` contents to the NAS as usual. The `calendar.json` file will be recreated by Node-RED automatically.

If you want to force a fresh fetch, click the inject node in Node-RED or redeploy the flow.

## Alternative: one ZimaOS app, no Node-RED

For a Docker app that serves the screensaver and refreshes all three data files itself, see [the ZimaOS app instructions](../zima-app/README.md) and the root `zimaos-compose.yml`. This keeps your existing photos and supports manual updates from GitHub-prepared images. Keep the Node-RED setup until you have verified the new app on your NAS.
