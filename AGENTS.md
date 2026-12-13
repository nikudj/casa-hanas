# Project architecture

- Keep the Lovable TanStack preview and existing local static Vite entry unchanged; local deployment packages the static output rather than introducing a second web framework.
- Keep the ZimaOS-only host and refresh jobs in zima-app/app.py, outside src; Python filesystem hosting and scheduling must not enter the Cloudflare runtime.
- Store generated JSON under the mounted data directory and mount NAS photos read-only; image replacement must never overwrite the user's media or cached files.
- Publish multi-platform app images through GitHub Actions, deriving the image name from github.repository; ZimaOS imports an image-only Compose file and updates manually.
- Set ZimaOS dashboard branding in the root Compose x-casaos metadata using the existing public logo URL, so import needs no running app to fetch its icon.
- Replace JSON files atomically only after successful parsing and validation; failed source requests preserve previous files and retry without logging credential-bearing URLs.
- Cover local refresh rules and parsers with Python unittest tests in zima-app, executed by the publication workflow before packaging.
- Keep weather provider fallback in the ZimaOS refresh job, converting WMO icons to the existing TWC schema so tablets only read the same local JSON.
