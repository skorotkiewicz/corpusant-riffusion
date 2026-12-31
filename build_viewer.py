#!/usr/bin/env python3
"""Static site generator for the viewer: one HTML file per song + index."""
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote

SCRIPT_DIR = Path(__file__).parent
# Check multiple locations for songs.json
SONGS_JSON = None
for candidate in [
    SCRIPT_DIR / "songs.json",           # repo root
    SCRIPT_DIR / "viewer" / "public" / "songs.json",  # viewer/public (Vite default)
    Path(os.environ.get("SONGS_JSON", "")),
]:
    if candidate and candidate.exists():
        SONGS_JSON = candidate
        break
if SONGS_JSON is None:
    SONGS_JSON = SCRIPT_DIR / "songs.json"  # default for error message
DIST = SCRIPT_DIR / "viewer" / "dist"
PAGE_SIZE = 24

HTML_HEAD = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{title} – Sleeve Notes</title>
<meta name="description" content="{desc}" />
<meta property="og:title" content="{og_title}" />
<meta property="og:description" content="{og_desc}" />
<meta property="og:type" content="music.song" />
<meta property="og:image" content="{og_image}" />
<meta property="og:url" content="{og_url}" />
<meta property="music:duration" content="{duration}" />
<meta property="music:release_date" content="{release_date}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{og_title}" />
<meta name="twitter:description" content="{og_desc}" />
<meta name="twitter:image" content="{og_image}" />
<link rel="preload" as="style" href="{base_path}{css_file}" />
<link rel="stylesheet" href="{base_path}{css_file}" />
<script type="module" src="{base_path}{js_file}" defer></script>
<script id="song-data" type="application/json">{clip_json}</script>
</head>
<body>
<div id="app"></div>
</body>
</html>"""

INDEX_HEAD = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Sleeve Notes – Your Music Archive</title>
<meta name="description" content="{count} songs in your personal collection." />
<meta property="og:title" content="Sleeve Notes – Your Music Archive" />
<meta property="og:description" content="{count} songs in your personal collection." />
<meta property="og:type" content="website" />
<link rel="preload" as="style" href="{base_path}{css_file}" />
<link rel="stylesheet" href="{base_path}{css_file}" />
<script type="module" src="{base_path}{js_file}" defer></script>
</head>
<body>
<div id="app"></div>
</body>
</html>"""

def sanitize(text):
    return re.sub(r'[\x00-\x1f\x7f]', '', text).replace('\n', ' ').strip()

def truncate(text, limit):
    if len(text) <= limit:
        return text
    return text[:limit-1] + '…'

def date_label(value):
    if not value:
        return ''
    try:
        return value.split('T')[0]
    except Exception:
        return value[:10]

def build_song_page(clip, base_url, js_file, css_file, base_path):
    title = clip.get('title', 'Untitled song')
    prompt = clip.get('prompt') or clip.get('operation', {}).get('sound_prompt', '')
    lyrics = clip.get('lyrics', {}).get('value', {}).get('text', '')
    created = clip.get('created_at', '')
    duration = int(float(clip.get('duration', {}).get('value', 0) or 0))
    audio_url = clip.get('audio_url', '')
    image_url = clip.get('image_url', '')
    clip_id = clip['id']

    desc = sanitize(truncate(prompt or lyrics or title, 160))
    og_title = f"{title} – Sleeve Notes"
    og_desc = desc
    og_image = image_url or f"{base_url}/assets/default-cover.jpg"
    og_url = f"{base_url}/{clip_id}.html"
    release_date = date_label(created)

    # Include full metadata as JSON
    import json
    clip_json = json.dumps(clip, ensure_ascii=False)

    og_url_full = f"{base_url}/{clip_id}.html" if base_url else f"/{clip_id}.html"
    html = HTML_HEAD.format(
        title=title,
        desc=desc,
        og_title=og_title,
        og_desc=og_desc,
        og_image=og_image,
        og_url=og_url_full,
        duration=duration,
        release_date=release_date,
        js_file=js_file,
        css_file=css_file,
        clip_json=clip_json,
        base_path=base_path,
    )
    (DIST / f"{clip_id}.html").write_text(html)

def build_index(clips, base_url, js_file, css_file, base_path):
    count = len(clips)
    html = INDEX_HEAD.format(count=count, js_file=js_file, css_file=css_file, base_path=base_path)
    (DIST / "index.html").write_text(html)

def main():
    # Allow override via env or use auto-detected SONGS_JSON
    env_path = os.environ.get('SONGS_JSON', '').strip()
    songs_path = Path(env_path) if env_path else None
    if songs_path and songs_path.exists():
        pass
    elif SONGS_JSON and SONGS_JSON.exists():
        songs_path = SONGS_JSON
    else:
        sys.exit(f"songs.json not found. Checked repo root and viewer/public. Run save_songs.py first or set SONGS_JSON.")
    data = json.loads(songs_path.read_text())
    clips = data.get('clips', [])
    if not clips:
        sys.exit("No clips in songs.json")

    manifest_path = DIST / '.vite' / 'manifest.json'
    if not manifest_path.exists():
        sys.exit(f"Manifest not found at {manifest_path}. Run 'bun run build' in viewer/ first.")
    manifest = json.loads(manifest_path.read_text())
    entry = manifest.get('index.html')
    if not entry:
        sys.exit("No index.html entry in manifest")
    js_file = entry['file']
    css_file = entry['css'][0] if entry.get('css') else ''

    base_url = os.environ.get('BASE_URL', '').rstrip('/')
    dev_mode = os.environ.get('DEV', '').lower() in ('1', 'true', 'yes')
    # Extract base path from BASE_URL for GitHub Pages subdirectory deployments
    from urllib.parse import urlparse
    parsed = urlparse(base_url) if base_url else None
    base_path = '' if dev_mode else (parsed.path if parsed and parsed.path else '/')
    if base_path and not base_path.endswith('/'):
        base_path += '/'
    DIST.mkdir(parents=True, exist_ok=True)

    print(f"Building {len(clips)} song pages…")
    for clip in clips:
        build_song_page(clip, base_url, js_file, css_file, base_path)
    build_index(clips, base_url, js_file, css_file, base_path)
    print(f"Done. Output in {DIST}/")

if __name__ == "__main__":
    main()