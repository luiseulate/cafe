import type { APIRoute } from 'astro'
import { LASTFM_USERNAME } from 'astro:env/server'

export const prerender = false

export interface NowListeningData {
  isPlaying: boolean
  track: string
  artist: string
  playedAt: string | null
}

interface LastFmTrack {
  '@attr'?: { nowplaying?: 'true' }
  album: { '#text': string }
  artist: { '#text': string }
  name: string
  date?: { uts: string; '#text': string }
  image: Array<{ '#text': string; size: string }>
}

interface LastFmResponse {
  track: LastFmTrack
}

const CACHE_TTL_MS = 30_000 // 30 seconds

interface CacheEntry {
  data: NowListeningData
  timestamp: number
}

let cache: CacheEntry | null = null

function isCacheValid(): boolean {
  return cache !== null && Date.now() - cache.timestamp < CACHE_TTL_MS
}

async function fetchFromLastFm(): Promise<NowListeningData> {
  const response = await fetch(
    `https://lastfm-last-played.biancarosa.com.br/${LASTFM_USERNAME}/latest-song`,
    {
      headers: { 'User-Agent': 'astro-cafe' },
      signal: AbortSignal.timeout(5_000),
    },
  )

  if (!response.ok) {
    throw new Error(`Last.fm HTTP ${response.status}: ${response.statusText}`)
  }

  const data: LastFmResponse = await response.json()
  const track = data.track

  if (!track?.name) {
    return { isPlaying: false, track: '', artist: '', playedAt: null }
  }

  const isPlaying = track['@attr']?.nowplaying === 'true'
  const playedAt =
    isPlaying || !track.date?.uts
      ? null
      : new Date(Number(track.date.uts) * 1000).toISOString()

  return {
    isPlaying,
    track: track.name,
    artist: track.artist['#text'],
    playedAt,
  }
}

function jsonResponse(
  body: NowListeningData | { error: string },
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  })
}

export const GET: APIRoute = async () => {
  if (isCacheValid()) {
    return jsonResponse(cache!.data, 200, {
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      'X-Cache': 'HIT',
    })
  }

  try {
    const data = await fetchFromLastFm()
    cache = { data, timestamp: Date.now() }

    return jsonResponse(data, 200, {
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      'X-Cache': 'MISS',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('[now-listening]', message)

    if (cache) {
      return jsonResponse(cache.data, 200, {
        'Cache-Control': 'public, max-age=10',
        'X-Cache': 'STALE',
      })
    }

    return jsonResponse({ error: 'Failed to fetch now listening data' }, 502)
  }
}
