import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { ServiceError } from '../../core/errors';

const maxBytes = 8_000_000;
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) blocked.addSubnet(network, prefix);
for (const [network, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
] as const) blocked.addSubnet(network, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function publicCalendarAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address);
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export function calendarUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^webcal:/i, 'https:'));
  } catch {
    throw new ServiceError('INVALID_FEED', 'Paste an HTTPS or webcal link to an iCalendar feed.');
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !url.hostname.includes('.') || isIP(url.hostname)) {
    throw new ServiceError('INVALID_FEED', 'Use an HTTPS calendar link on a public domain, or upload the .ics file.');
  }
  url.hash = '';
  return url;
}

interface CalendarResponse { text?: string; redirect?: string }

async function readResponse(url: URL, signal: AbortSignal): Promise<CalendarResponse> {
  const addresses = await lookup(url.hostname, { all: true });
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !publicCalendarAddress(address))) {
    throw new ServiceError('INVALID_FEED', 'The calendar source must resolve to a public internet address.');
  }
  const selected = addresses.find(({ family }) => family === 4) ?? addresses[0];
  // Pin the checked IP to the actual connection while retaining the hostname for TLS.
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false, signal,
      headers: { Accept: 'text/calendar, application/octet-stream;q=0.9, */*;q=0.1' },
      lookup: (_name, options, callback) => options.all
        ? callback(null, [selected])
        : callback(null, selected.address, selected.family)
    }, response => {
      response.once('error', reject);
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
        response.destroy();
        resolve({ redirect: response.headers.location });
        return;
      }
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new ServiceError('FEED_UNAVAILABLE', 'The calendar could not be downloaded. Check the link or upload an exported .ics file.'));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= maxBytes) chunks.push(chunk);
        else response.destroy(new ServiceError('CALENDAR_TOO_LARGE', 'Use a calendar under 8 MB.'));
      });
      response.once('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.once('error', reject);
    req.end();
  });
}

export async function fetchCalendar(raw: string) {
  const initial = calendarUrl(raw);
  const signal = AbortSignal.timeout(10_000);
  let url = initial;
  try {
    for (let count = 0; count <= 3; count++) {
      const response = await readResponse(url, signal);
      if (response.text !== undefined) return { text: response.text, url: initial.href, host: initial.hostname };
      if (response.redirect) url = calendarUrl(new URL(response.redirect, url).href);
    }
  } catch (failure) {
    if (failure instanceof ServiceError) throw failure;
    throw new ServiceError('FEED_UNAVAILABLE', 'Could not reach the calendar. Check the link or upload an .ics file.');
  }
  throw new ServiceError('FEED_UNAVAILABLE', 'The calendar link redirected too many times.');
}
