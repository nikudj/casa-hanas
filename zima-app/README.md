# Casa HANAS on ZimaOS

This deployment turns the screensaver into a single ZimaOS Docker app. It serves the existing slideshow and weather/calendar page and refreshes their JSON files itself. Node-RED is not required after migration. The Lovable preview remains unchanged; the local refresh service runs only inside the ZimaOS container.

## What stays on the NAS

| Content | ZimaOS host folder | Container folder |
| --- | --- | --- |
| Existing photos | `/DATA/AppData/screensaver/dist/images` | `/app/images` (read-only) |
| Generated JSON files | `/DATA/AppData/screensaver/data` | `/app/data` |

The Windows share `\\192.168.5.50\ZimaOS-HD\AppData\screensaver\dist\images` corresponds to the photo folder above. Docker uses `/DATA`, not the Windows share name. App updates do not copy over or delete either mounted folder. Do not delete them when replacing the app.

## First publication on GitHub

1. Ensure this project's updated code has reached your repository [nikudj/Casa-hanas](https://github.com/nikudj/Casa-hanas). If it is not linked, connect it in Lovable's Project settings → Git.
2. In that repository, open **Actions → Publish Casa HANAS app → Run workflow**. Select the branch containing these files.
3. Wait for a successful run. Its summary should show `ghcr.io/nikudj/casa-hanas:latest`. The image is not available until this succeeds.
4. In your GitHub profile or organization, open **Packages**, select this app's package, and make the package **Public** for installation without a registry login. Your repository can stay private, but anyone can download the compiled app image. Do not put personal photos, private keys, or private information in the source; local NAS photos and JSON files are not included in the image.

GitHub uses its workflow token to publish; no token needs to be copied into Lovable. Actions and Packages must be permitted by your account. Private repositories may use billable Actions minutes depending on your plan.

## Install in ZimaOS

1. Create `/DATA/AppData/screensaver/data`. Leave your current photo folder untouched.
2. Optional but recommended: copy your working `calendar.json`, `weather.json`, and `warnings.json` from Node-RED's data folder into the new data folder. This gives the app a previous successful copy if a source is temporarily unavailable.
3. Download the updated root `zimaos-compose.yml` from GitHub using **Download raw file**. It already uses `ghcr.io/nikudj/casa-hanas:latest`; confirm that the workflow summary shows that address before installation.
4. Import that file through ZimaOS's custom app installation / Docker Compose import. Names of these controls vary by ZimaOS version. Check that host port **8090** is free; change the host side if needed, keeping container port **8080**.
   The file identifies `casa-hanas` as the main app and sets its dashboard icon to the existing `casa-hanas-logo-v3.png` in the public GitHub repository. ZimaOS needs internet access to load that icon.
5. Install and open:
   - Slideshow: `http://192.168.5.50:8090/`
   - Calendar and weather: `http://192.168.5.50:8090/vreme`
   - Existing parameter form also works: `http://192.168.5.50:8090/?vreme=true`
   - Data checks: `/calendar.json`, `/weather.json`, `/warnings.json`
6. Check that pictures and fresh JSON data appear. Then disable the old Node-RED flows and update the tablets' WallPanel addresses. Existing slideshow URL parameters are unchanged. No manifest is necessary: the app provides directory listings for `/images/`.

You may leave the old Nginx app running during testing. If you use Nginx Proxy Manager, point it to the new app's host port when ready. Keep this app on your home network: it has no sign-in, and its photographs are accessible to anyone who can reach it. Do not port-forward it to the public internet.

If installation fails with `lookup ghcr.1panel.live: no such host`, the failing address is a ZimaOS registry proxy, not the image address in this Compose file. Changing the icon or re-importing the YAML does not fix that download failure. On the ZimaOS terminal, run `sudo docker pull ghcr.io/nikudj/casa-hanas:latest` to check the direct download; if it succeeds, retry the import. Otherwise use that command's error to diagnose registry access or image publication. Keep the existing NAS folders intact.

## Manual updates

1. Make changes in Lovable and wait for GitHub sync.
2. The workflow publishes a new `latest` image when code changes reach `main` or `master`. For another branch, run the workflow manually on that branch.
3. Wait for a successful publication, then use ZimaOS's app update/recreate controls to **download the new image** and recreate the app. Merely restarting the old container does not download an update.
4. Keep the same photo and data folder mappings. Reopen or refresh the tablets after an app update so they load the new page code.

Terminal alternative, in the folder containing your completed Compose file:

```sh
docker compose -f zimaos-compose.yml pull
docker compose -f zimaos-compose.yml up -d
```

Every publication also has a tag matching its GitHub commit ID. To roll back, replace `latest` with a previously successful commit tag and update/recreate the app again. The image tag changes; your folders do not.

## Refresh schedules and errors

- Calendar: once on app startup and every day at **02:00 Europe/Bucharest**.
- Weather: once on startup and at the start of every hour.
- Bihor warnings: once on startup and every 15 minutes.
- Failed jobs retry after five minutes; other jobs continue. Jobs run sequentially with request timeouts.
- Successful results replace files atomically, so tablets never read half-written JSON. Failures retain the last successful file and do not give it a new timestamp. First-time files appear only after a successful source request, unless you copied previous files.
- The weather station is `IORADE18`. Station observations older than 90 minutes fall back to fresh Weather Underground area conditions. If both are unavailable or stale, Open-Meteo supplies current weather and four forecast days for Oradea (47.047, 21.919). Missing primary forecasts can also use Open-Meteo without replacing valid station observations. The backup runs on the server, not the tablets, and uses the existing JSON format and icon codes. `weather.json` includes its source, observation time and Open-Meteo attribution when applicable.
- Calendar colours come from Doxologia's red/blue classes, unmarked titles remain black, Hărți/Harți entries are excluded, and highlighted feasts/Sundays come first.
- Warnings come from the Meteoalarm Romania Atom feed, filtered to Bihor and sorted red/orange/yellow, excluding expired entries at each successful refresh.

The existing browser refresh intervals and offline cache behaviour remain unchanged. Data-file refreshes are independent of application updates. A failed warnings request preserves the previous file, so previously cached alerts can remain visible until a successful refresh; verify the JSON `updatedAt` if a source outage lasts.

The Weather Underground web key already used by this project remains the default. If that service rejects or throttles it, the container tries [Open-Meteo](https://open-meteo.com/en/docs), which needs no key for this personal-use setup. If both sources fail validation, the previous file remains unchanged and the job retries after five minutes. You can configure `WU_API_KEY` in the app environment with a working key; never commit private keys. Inspect app logs for the chosen weather source or failed refresh; credential-bearing request URLs are not logged. Doxologia may also reject requests from some hosts; verify it on ZimaOS before removing Node-RED.

## Checks

```sh
python3 -m unittest discover -s zima-app -p 'test_*.py' -v
```

The GitHub workflow runs these tests before building the image. Local tests use simulated calendar/weather inputs and an actual temporary HTTP server. They cover schedules, stale observations, calendar colours/order/filtering, warning filtering, preservation of previous files, directory listings, encoded photo names and blocked path escapes.

A Docker runtime is not available in the Lovable workspace, so the image build/start and the user's actual ZimaOS installation must be confirmed by the successful workflow and local installation. The static frontend can be built independently with the existing `bun run build` command outside Lovable.

## Workspace verification

The earlier static frontend and local-host checks passed, including the slideshow, calendar and warnings. The weather-backup update passed all 20 Python tests, including source priority, backup creation, forecast-only fallback and preservation of files on failure. A live refresh created `weather.json` using Open-Meteo while Weather Underground rejected requests. A browser check displayed that real generated weather file through intercepted JSON requests without the weather error. These checks do not confirm Docker image publication or the updated app on ZimaOS; download the new image, then check `/weather.json` and `/vreme` on the NAS.
