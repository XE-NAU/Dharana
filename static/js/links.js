export function asUrl(text) {
  let raw = String(text ?? '').trim();
  if (!raw || /\s/.test(raw)) return null;
  if (raw.startsWith('//')) raw = `https:${raw}`;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(full);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.')) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseTime(text) {
  const raw = String(text ?? '').trim().toLowerCase();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);

  const clock = raw.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (clock) {
    const parts = clock.slice(1).filter((part) => part !== undefined).map(Number);
    return parts.reduce((total, part) => total * 60 + part, 0);
  }

  const units = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (units && (units[1] || units[2] || units[3])) {
    return Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
  }
  return null;
}

export function formatTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  if (hours) return `${hours}:${String(minutes).padStart(2, '0')}:${rest}`;
  return `${minutes}:${rest}`;
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function parseVideo(address) {
  const url = new URL(address);
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    const other = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/);
    if (other) id = other[1];
  }
  if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
  const start = parseTime(url.searchParams.get('t') || url.searchParams.get('start'));
  return { id, start: start || 0 };
}

const VIDEO_SITE = /(^|\.)(vimeo\.com|dailymotion\.com|dai\.ly|twitch\.tv|tiktok\.com|fb\.watch|bilibili\.com|streamable\.com|loom\.com|rumble\.com)$/;
const VIDEO_FILE = /\.(mp4|webm|mov|mkv|m4v|m3u8)$/i;

// True when an address is clearly a video: a known video site or a video file.
export function isVideo(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  const host = url.hostname;
  if (parseVideo(address) || VIDEO_SITE.test(host) || VIDEO_FILE.test(url.pathname)) return true;
  if (/(^|\.)facebook\.com$/.test(host)) return /\/(watch|reel|videos)(\/|$)/.test(url.pathname);
  if (/(^|\.)instagram\.com$/.test(host)) return /\/(reel|reels|tv)\//.test(url.pathname);
  return false;
}

export function videoUrl(data) {
  const start = data.start ? `&t=${data.start}s` : '';
  return `https://www.youtube.com/watch?v=${data.video}${start}`;
}

export function thumbUrl(data) {
  return `https://i.ytimg.com/vi/${data.video}/mqdefault.jpg`;
}

export async function videoTitle(id) {
  const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
  try {
    const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${watch}`);
    if (!response.ok) return 'YouTube video';
    return (await response.json()).title || 'YouTube video';
  } catch {
    return 'YouTube video';
  }
}

export function hostName(address) {
  try {
    return new URL(address).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function shortUrl(address) {
  try {
    const url = new URL(address);
    const path = url.pathname === '/' ? '' : url.pathname;
    return url.hostname.replace(/^www\./, '') + path;
  } catch {
    return address;
  }
}
