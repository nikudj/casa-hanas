Drop your image files (.jpg, .png, .webp) into this folder.

Then edit manifest.json and list the filenames, e.g.:
{
  "images": ["sunset.jpg", "family.png", "vacation.webp"]
}

Or pass ?images=a.jpg,b.jpg in the URL.

When served from Home Assistant, place this whole built site in /config/www/screensaver/
and point your Wallpanel screensaver URL to it.
