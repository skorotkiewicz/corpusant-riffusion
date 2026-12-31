import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ArrowDownToLine, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Disc3, Heart, Headphones, LoaderCircle, Music2, Pause, Play, RefreshCw, Search, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X, AudioLines, Link2, Clock3, Mic2 } from 'lucide-preact'
import { activeLyric, clock, filterLibrary, linkedSongIndex, lyricHighlights, lyricSegments, readLibrary, songLink } from './library.js'
import './app.css'

const SONGS_URL = import.meta.env.VITE_SONGS_URL?.trim()
const TIMING_URL = import.meta.env.VITE_TIMING_URL?.trim()
const PAGE_SIZE = 24
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
function dateLabel(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : dateFormat.format(date)
}

function Cover({ clip, className = '', small = false }) {
  const [failedUrl, setFailedUrl] = useState('')
  const failed = Boolean(clip?.imageUrl && failedUrl === clip.imageUrl)
  return <div class={`cover ${className}`}>
    <div class="cover-fallback"><Disc3 size={small ? 24 : 100} strokeWidth={1} />{!small && <span>{clip?.imageUrl && !failed ? 'Loading artwork…' : 'No artwork available'}</span>}</div>
    {clip?.imageUrl && !failed && <img src={clip.imageUrl} alt="" loading={small ? 'lazy' : 'eager'} onError={() => setFailedUrl(clip.imageUrl)} />}
  </div>
}

function Lyrics({ clip, time, playing }) {
  const [follow, setFollow] = useState(true)
  const scroller = useRef(null)
  const segments = useMemo(() => {
    const aligned = lyricSegments(clip)
    return clip.timingSource === 'transcription' ? lyricHighlights(aligned) : aligned
  }, [clip.id])
  const current = activeLyric(segments, time)
  const timed = segments.some((segment) => segment.time !== null)
  const wordTiming = clip.timingSource === 'transcription'
  const transcribedText = wordTiming && !clip.lyricsText
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0 }, [clip.id])
  useEffect(() => {
    if (!follow || !playing || current < 0) return
    const pane = scroller.current
    const target = pane?.querySelector('[data-current="true"]')
    if (!target) return
    const bounds = pane.getBoundingClientRect()
    const line = target.getBoundingClientRect()
    if (line.top < bounds.top + 32 || line.bottom > bounds.bottom - 32) {
      const top = pane.scrollTop + line.top - bounds.top - Math.min(80, pane.clientHeight / 4)
      pane.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }
  }, [current, follow, playing])
  return <section class="booklet" aria-labelledby="lyrics-heading">
    <div class="booklet-heading">
      <div><span class="eyebrow">02 / THE WORDS</span><h2 id="lyrics-heading">Lyrics</h2></div>
      {timed && <button class={`follow-button ${follow ? 'enabled' : ''}`} aria-pressed={follow} onClick={() => setFollow(!follow)}><span class="follow-dot" />Auto-scroll</button>}
    </div>
    <div class="lyric-status"><span>{transcribedText ? 'TRANSCRIBED LYRICS' : timed ? 'SYNCED LYRICS' : segments.length ? 'TEXT LYRICS' : 'NO LYRICS'}</span><span>{transcribedText ? 'Speech recognition may differ from the original lyrics' : wordTiming ? 'Highlights follow each line, or the paragraph when timing is limited' : timed ? 'Current lyrics are highlighted during playback' : segments.length ? 'Timing is unavailable for this song' : 'Lyrics were not included in the export'}</span></div>
    <div class="lyric-scroller" ref={scroller} tabIndex="0" role="region" aria-label={`Lyrics for ${clip.title}`}>
      {segments.length ? <div class={`lyric-text ${timed ? 'timed' : ''}`}>
        {segments.map((segment, index) => <span key={index} class={`lyric-fragment ${segment.paragraph ? 'lyric-paragraph' : ''} ${segment.paragraphBreak ? 'lyric-paragraph-break' : ''} ${current === index ? 'current' : ''}`} style={segment.paragraphBreak ? { height: `${segment.blankLines * 2}em` } : undefined} data-current={current === index && timed ? 'true' : undefined}>{segment.text}</span>)}
      </div> : <div class="no-lyrics"><Music2 size={32} strokeWidth={1.5} /><h3>No lyrics available</h3><p>This song has no lyrics in the export.</p></div>}
    </div>
    <div class="booklet-footer"><span>SONG / {clip.id.slice(0, 8).toUpperCase()}</span><span>{wordTiming ? `${segments.filter((segment) => segment.time !== null).length} timed sections` : timed ? `${segments.filter((segment) => segment.time !== null).length} timing markers` : 'Lyrics from your export'}</span></div>
  </section>
}

export function App() {
  const [clips, setClips] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [timingError, setTimingError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('newest')
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [copiedId, setCopiedId] = useState('')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [ready, setReady] = useState(false)
  const [audioError, setAudioError] = useState('')
  const audio = useRef(null)
  const playOnSelect = useRef(false)
  const searchInput = useRef(null)
  const crateScroll = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    setTimingError('')
    const timing = fetch(TIMING_URL || `${import.meta.env.BASE_URL}timing.json`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 404 && !TIMING_URL) return null
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        // Development servers may serve the HTML fallback for a missing optional file.
        if (!TIMING_URL && response.headers.get('content-type')?.includes('text/html')) return null
        const data = await response.json()
        if (data?.version !== 1 || !data.songs || typeof data.songs !== 'object' || Array.isArray(data.songs)) throw new Error('Invalid timing file')
        return data
      })
      .catch((error) => {
        if (error.name === 'AbortError') throw error
        if (!controller.signal.aborted) setTimingError('Extra lyric timing could not be loaded. Songs can still play.')
        return null
      })
    const songs = fetch(SONGS_URL || `${import.meta.env.BASE_URL}songs.json`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load songs.json (HTTP ${response.status}).`)
        return response.json()
      })
    Promise.all([songs, timing])
      .then(([data, timingData]) => {
        const library = readLibrary(data, timingData)
        const ordered = filterLibrary(library, '', 'all', 'newest')
        const index = linkedSongIndex(ordered, window.location.search, window.location.pathname)
        setClips(library)
        setSelectedId(ordered[index]?.id ?? '')
        setPage(Math.floor(index / PAGE_SIZE))
        setLoading(false)
      })
      .catch((error) => {
        if (error.name !== 'AbortError') { setLoadError(error.message); setLoading(false) }
      })
    return () => controller.abort()
  }, [attempt])

  const results = useMemo(() => filterLibrary(clips, query, filter, sort), [clips, query, filter, sort])
  const selected = clips.find((clip) => clip.id === selectedId)
  const pages = Math.ceil(results.length / PAGE_SIZE)
  const visible = results.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const { totalSeconds, favorites, timedCount } = useMemo(() => clips.reduce((totals, clip) => ({
    totalSeconds: totals.totalSeconds + clip.durationSeconds,
    favorites: totals.favorites + Number(Boolean(clip.is_favorite)),
    timedCount: totals.timedCount + Number(clip.hasTiming),
  }), { totalSeconds: 0, favorites: 0, timedCount: 0 }), [clips])

  const isInitialMount = useRef(true)

  useEffect(() => setPage(0), [query, filter, sort])
  useEffect(() => { if (crateScroll.current) crateScroll.current.scrollTop = 0 }, [page, query, filter, sort])
  useEffect(() => {
    document.title = selected ? `${selected.title} – Sleeve Notes` : 'Sleeve Notes – Your Music Archive'
  }, [selected])
  useEffect(() => {
    const element = audio.current
    if (!element || !selected) return
    const basePath = window.location.pathname.replace(new RegExp('/[^/]*$'), '/')
    if (isInitialMount.current) {
      isInitialMount.current = false
    } else {
      window.history.replaceState(window.history.state, '', songLink(selectedId, window.location.href, basePath))
    }
    element.pause()
    element.load()
    setTime(0)
    setDuration(selected.durationSeconds)
    setReady(false)
    setAudioError('')
    if (playOnSelect.current && selected.audioUrl) startPlayback()
    playOnSelect.current = false
  }, [selectedId])
  useEffect(() => { if (audio.current) audio.current.volume = volume }, [volume])

  function startPlayback() {
    const element = audio.current
    if (!element?.src) return
    const source = element.src
    setAudioError('')
    element.play().catch((error) => {
      if (error.name !== 'AbortError' && element.src === source) setAudioError('Playback could not start. Try again or open the M4A link.')
    })
  }
  function choose(clip, start = true) {
    if (clip.id === selectedId) {
      if (start) playing ? audio.current.pause() : startPlayback()
      return
    }
    playOnSelect.current = start
    setSelectedId(clip.id)
  }
  function step(direction, start = playing) {
    const playable = results.filter((clip) => clip.audioUrl)
    if (!playable.length) return
    const current = playable.findIndex((clip) => clip.id === selectedId)
    const index = current < 0 ? 0 : (current + direction + playable.length) % playable.length
    if (playable[index].id === selectedId) {
      if (start && audio.current?.ended) { audio.current.currentTime = 0; startPlayback() }
      return
    }
    choose(playable[index], start)
  }
  function surprise() {
    const playable = results.filter((clip) => clip.audioUrl && clip.id !== selectedId)
    if (playable.length) choose(playable[Math.floor(Math.random() * playable.length)])
    else if (selected?.audioUrl) startPlayback()
  }
  function seek(value) {
    if (!audio.current || !ready) return
    audio.current.currentTime = Number(value)
    setTime(Number(value))
  }
  async function copySongLink() {
    const basePath = window.location.pathname.replace(new RegExp('/[^/]*$'), '/')
    const url = songLink(selected.id, window.location.href, basePath)
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(selected.id)
    } catch {
      window.prompt('Copy this song link:', url)
    }
  }

  return <>
    <a class="skip-link" href="#collection">Skip to song library</a>
    <header class="masthead">
      <a class="wordmark" href={import.meta.env.BASE_URL} aria-label="Sleeve Notes home"><span class="brand-icon"><Disc3 size={24} strokeWidth={1.6} /></span><span>Sleeve<span class="brand-space"> </span>Notes<small>THE MUSIC ARCHIVE</small></span></a>
      <div class="masthead-center"><i /> PERSONAL COLLECTION</div>
      <button class="surprise-button" onClick={surprise} disabled={loading || !results.some((clip) => clip.audioUrl)}><Shuffle size={16} /><span>Surprise me</span></button>
    </header>

    <main class="listening-room">
      <section class="intro" aria-labelledby="page-heading">
        <div><div class="eyebrow intro-label"><span /> OPEN THE ARCHIVE</div><h1 id="page-heading">The listening <em>room.</em></h1><p>Your songs, cover art, and the words behind them.</p>{!loading && !loadError && clips.length > 0 && <a class="browse-jump" href="#collection">Browse songs <ChevronDown size={14} /></a>}</div>
        <dl class="archive-note" aria-label="Archive statistics">
          <div><dt><Disc3 size={14} /> Songs</dt><dd>{loading ? '—' : clips.length.toLocaleString()}</dd></div>
          <div><dt><Mic2 size={14} /> Synced</dt><dd>{loading ? '—' : timedCount.toLocaleString()}</dd></div>
          <div><dt><Clock3 size={14} /> Runtime</dt><dd>{loading ? '—' : <>{Math.floor(totalSeconds / 3600)}<small>h</small> {Math.floor((totalSeconds % 3600) / 60)}<small>m</small></>}</dd></div>
        </dl>
      </section>

      {timingError && <p class="audio-error" role="status">{timingError}</p>}
      {loadError ? <section class="library-state" role="alert"><Disc3 size={40} /><h2>Could not load your library</h2><p>{loadError}</p><p>{SONGS_URL ? 'Check VITE_SONGS_URL and make sure its server allows cross-origin requests.' : <>Place your full export at <code>viewer/public/songs.json</code>.</>}</p><button class="text-button" onClick={() => setAttempt(attempt + 1)}><RefreshCw size={16} />Try again</button></section>
        : loading ? <section class="loading-layout" aria-busy="true" aria-label="Loading your music archive"><div class="loading-caption"><LoaderCircle class="loading-spinner" size={20} />Loading your songs…</div><div class="loading-columns"><div class="skeleton" /><div class="skeleton" /><div class="skeleton" /></div></section>
          : !clips.length ? <section class="library-state"><Disc3 size={48} strokeWidth={1} /><h2>Your library is empty</h2><p>No songs were found in the export. Export your songs, then refresh.</p></section>
            : <div class="room-grid">
              <section class="collection" id="collection" tabIndex="-1" aria-labelledby="collection-heading">
                <div class="section-heading"><div><span class="eyebrow">THE CRATE</span><h2 id="collection-heading">Song library</h2></div><Headphones size={22} strokeWidth={1.5} /></div>
                <label class="search-field"><Search size={18} /><span class="sr-only">Search titles, lyrics, or generation prompts</span><input ref={searchInput} type="search" value={query} placeholder="Search titles, lyrics, prompts…" onInput={(event) => setQuery(event.currentTarget.value)} />{query && <button aria-label="Clear search" onClick={() => { setQuery(''); searchInput.current.focus() }}><X size={16} /></button>}</label>
                <div class="crate-filters" aria-label="Filter songs">
                  {[['all', 'All songs', clips.length], ['favorites', 'Favorites', favorites], ['timed', 'Synced lyrics', timedCount]].map(([value, label, count]) => <button key={value} class={filter === value ? 'selected' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'favorites' && <Heart size={12} />} {label}<span>{count}</span></button>)}
                </div>
                <div class="crate-tools"><span aria-live="polite">{results.length} {results.length === 1 ? 'song' : 'songs'}</span><label class="sort-control"><span class="sr-only">Sort songs</span><select value={sort} onChange={(event) => setSort(event.currentTarget.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A to Z</option><option value="longest">Longest first</option></select><ChevronDown size={13} /></label></div>
                <div class="crate-scroll" ref={crateScroll}>
                  {results.length ? <ol class="track-list" start={page * PAGE_SIZE + 1}>
                    {visible.map((clip, index) => <li key={clip.id}><button class={`track-row ${selectedId === clip.id ? 'current' : ''}`} aria-label={`${selectedId === clip.id && playing ? 'Pause' : 'Play'} ${clip.title}, ${clock(clip.durationSeconds)}`} aria-pressed={selectedId === clip.id} onClick={() => choose(clip)}>
                      <span class="track-number">{selectedId === clip.id ? (playing ? <span class="playing-bars" aria-hidden="true"><i /><i /><i /></span> : <Play size={13} fill="currentColor" />) : String(page * PAGE_SIZE + index + 1).padStart(2, '0')}</span>
                      <Cover clip={clip} small /><span class="track-copy"><span class="track-title">{clip.title}</span><span class="track-subtitle">{dateLabel(clip.created_at)}{clip.is_favorite && <Heart size={10} fill="currentColor" />}</span></span><span class="track-duration">{clock(clip.durationSeconds)}</span>
                    </button></li>)}
                  </ol> : <div class="empty-crate"><Search size={26} strokeWidth={1.5} /><h3>No matching songs</h3><p>Try a different search or choose another filter.</p><button class="text-button" onClick={() => { setQuery(''); setFilter('all') }}>Show all songs<ArrowRight size={15} /></button></div>}
                </div>
                <div class="crate-pagination"><span>{results.length ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, results.length)} of ${results.length}` : 'No matches'}</span><div><button aria-label="Previous page" disabled={page <= 0} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button><span>{pages ? page + 1 : 0} / {pages}</span><button aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button></div></div>
              </section>

              {selected && <div class="open-sleeve" aria-label="Selected song">
                <section class={`sleeve ${playing ? 'spinning' : ''}`} aria-labelledby="pressing-title">
                  <div class="feature-copy">
                    <div class="sleeve-topline"><span class="eyebrow feature-label"><AudioLines size={16} /> {playing ? 'NOW PLAYING' : '01 / ON THE DECK'}</span>{selected.is_favorite && <span class="favorite-stamp" title="Favorite in your Flow export"><Heart size={13} fill="currentColor" /><span class="sr-only">Favorite in your Flow export</span></span>}</div>
                    <h2 id="pressing-title">{selected.title}</h2>
                    <div class="pressing-meta"><span>{dateLabel(selected.created_at)}</span><span>{clock(selected.durationSeconds)}</span>{selected.hasTiming && <span>Synced lyrics</span>}</div>
                    <div class="sleeve-actions"><button class="pressing-play" disabled={!selected.audioUrl} onClick={() => playing ? audio.current.pause() : startPlayback()}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}<span>{playing ? 'Pause song' : 'Play song'}</span></button><button type="button" class="link-button" aria-label="Copy song link" title={copiedId === selected.id ? 'Song link copied' : 'Copy song link'} onClick={copySongLink}>{copiedId === selected.id ? <Check size={17} /> : <Link2 size={17} />}</button><span class="sr-only" role="status">{copiedId === selected.id ? 'Song link copied.' : ''}</span></div>
                    {audioError && <p class="audio-error" role="alert">{audioError}</p>}
                  </div>
                  <div class="sleeve-art"><div class="record" aria-hidden="true"><div class="record-label"><i /></div></div><Cover clip={selected} /><span class="art-label" aria-hidden="true">SLEEVE / {selected.id.slice(0, 6).toUpperCase()}</span></div>
                </section>
                <div class="liner-grid">
                  <Lyrics clip={selected} time={time} playing={playing} />
                  <section class="liner-notes" aria-labelledby="notes-heading">
                    <span class="eyebrow">03 / THE RECORD</span><h2 id="notes-heading">Liner notes</h2>
                    <div class="file-links">{selected.audioUrl && <a href={selected.audioUrl} target="_blank" rel="noopener noreferrer"><ArrowDownToLine size={14} /> M4A</a>}{selected.wavUrl && <a href={selected.wavUrl} target="_blank" rel="noopener noreferrer"><ArrowDownToLine size={14} /> WAV</a>}{!selected.audioUrl && !selected.wavUrl && <p>No audio links in this export.</p>}</div>
                    <details class="generation-notes" key={`notes-${selected.id}`}><summary><span>Song details</span><ChevronDown size={16} /></summary><p>{selected.prompt || 'No generation prompt was included in the export.'}</p><dl><div><dt>Created</dt><dd>{dateLabel(selected.created_at)}</dd></div><div><dt>Visibility</dt><dd>{selected.privacy || 'Not specified'}</dd></div><div><dt>Generation type</dt><dd>{selected.operation?.op_type || selected.op_type || 'Not provided'}</dd></div><div><dt>Plays in export</dt><dd>{selected.play_count ?? 'Not provided'}</dd></div><div><dt>Public use</dt><dd>{typeof selected.allow_public_use === 'boolean' ? selected.allow_public_use ? 'Allowed' : 'Not allowed' : 'Not specified'}</dd></div><div><dt>Song ID</dt><dd>{selected.id}</dd></div></dl></details>
                    <details class="raw-data" key={`raw-${selected.id}`}><summary>Full metadata<ChevronDown size={14} /></summary><pre>{JSON.stringify(selected.raw, null, 2)}</pre></details>
                  </section>
                </div>
              </div>}
            </div>}
      <footer class="room-footer"><span>SLEEVE NOTES</span><span>Your personal music library</span><span>Loaded from your export<Check size={12} /></span></footer>
    </main>

    <audio ref={audio} src={selected?.audioUrl || undefined} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)} onLoadedMetadata={(event) => { const value = event.currentTarget.duration; setDuration(Number.isFinite(value) ? value : selected?.durationSeconds || 0); setReady(true) }} onEnded={() => step(1, true)} onError={() => { if (selected?.audioUrl) { setPlaying(false); setAudioError('This audio could not be loaded. Try the M4A link or another song.') } }} />
    {selected && !loading && !loadError && <section class={`player ${playing ? 'is-playing' : ''}`} aria-label="Music player"><div class="player-inner">
      <div class="player-track"><Cover clip={selected} small /><div><strong>{selected.title}</strong><span><span class="player-status-dot" />{playing ? 'Playing' : 'Ready to play'}</span></div></div>
      <div class="player-main"><div class="transport"><button aria-label="Previous track" onClick={() => step(-1)} disabled={!results.some((clip) => clip.audioUrl)}><SkipBack size={18} fill="currentColor" /></button><button class="player-play" aria-label={playing ? 'Pause' : 'Play'} disabled={!selected.audioUrl} onClick={() => playing ? audio.current.pause() : startPlayback()}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button><button aria-label="Next track" onClick={() => step(1)} disabled={!results.some((clip) => clip.audioUrl)}><SkipForward size={18} fill="currentColor" /></button></div><div class="seek-bar"><span>{clock(time)}</span><label><span class="sr-only">Seek audio</span><input type="range" min="0" max={duration || 1} step="0.1" value={Math.min(time, duration || 0)} disabled={!ready} onInput={(event) => seek(event.currentTarget.value)} style={{ '--range-fill': `${duration ? Math.min(100, time / duration * 100) : 0}%` }} aria-valuetext={`${clock(time)} of ${clock(duration)}`} /></label><span>{clock(duration)}</span></div></div>
      <div class="player-extras"><button class="volume-toggle" aria-label={volume ? 'Mute' : 'Unmute'} onClick={() => setVolume(volume ? 0 : 0.8)}>{volume ? <Volume2 size={18} /> : <VolumeX size={18} />}</button><label class="volume-range"><span class="sr-only">Volume</span><input type="range" min="0" max="1" step="0.01" value={volume} onInput={(event) => setVolume(Number(event.currentTarget.value))} style={{ '--range-fill': `${volume * 100}%` }} /></label><span class="player-format">M4A<br /><small>ORIGINAL AUDIO</small></span></div>
    </div></section>}
  </>
}
