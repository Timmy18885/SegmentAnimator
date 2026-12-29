'use strict';
const { messageError } = require('./localization.cjs');


// The releases of this project's own repository, the one its updates come from (package.json, build.publish).
const ENDPOINT = 'https://api.github.com/repos/Timmy18885/SegmentAnimator/releases?per_page=20';
const LIMIT = 512 * 1024;

// Fixed public endpoint, bounded response and one shared request per process.
function createReleaseHistory({fetcher = fetch, now = Date.now} = {}) {
  let cached, expires = 0, pending;
  return async () => {
    if (cached && now() < expires) return cached;
    if (pending) return pending;
    pending = (async () => {
      const response = await fetcher(ENDPOINT, {headers: {Accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(8000), redirect: 'error'});
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > LIMIT) throw messageError(new Error(''), 'desktop.releaseHistory.errors.releaseHistoryUnavailable', {});
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let bytes = 0, text = '';
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > LIMIT) throw messageError(new Error(''), 'desktop.releaseHistory.errors.releaseHistoryIsTooLarge', {});
          text += decoder.decode(part.value, {stream: true});
        }
        text += decoder.decode();
      } finally { await reader.cancel().catch(() => {}); }
      const value = JSON.parse(text);
      if (!Array.isArray(value)) throw messageError(new Error(''), 'desktop.releaseHistory.errors.invalidReleaseHistory', {});
      const seen = new Set();
      const releases = value.slice(0, 20).map(item => ({version: /^v(\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(item?.tag_name)?.[1], item})).filter(({version, item}) => {
        if (!version || item.draft !== false || item.prerelease !== false || typeof item.body !== 'string' || seen.has(version)) return false;
        seen.add(version); return true;
      }).map(({version, item}) => ({version, markdown: item.body.slice(0, 16000)}));
      releases.sort((a,b) => { const x=a.version.split('.').map(Number),y=b.version.split('.').map(Number);return y[0]-x[0]||y[1]-x[1]||y[2]-x[2]; });
      // No release yet is an answer, not a failure: the window keeps showing the installed version's notes.
      cached = releases; expires = now() + 300000;
      return releases;
    })();
    try { return await pending; } finally { pending = null; }
  };
}
module.exports = {createReleaseHistory};
