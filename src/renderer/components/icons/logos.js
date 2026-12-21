/**
 * Real brand logos, sourced from simple-icons (CC0) at build time.
 *
 * Only the slugs we actually ship are imported, each as a raw .svg string, so
 * the renderer never fetches a logo over the network and the bundle stays small.
 * `bg`/`fg` describe the favicon-style tile: brand-coloured plate + single-colour
 * mark, which is how these logos appear in a real browser tab.
 */

import discord from 'simple-icons/icons/discord.svg?raw';
import duckduckgo from 'simple-icons/icons/duckduckgo.svg?raw';
import ecosia from 'simple-icons/icons/ecosia.svg?raw';
import figma from 'simple-icons/icons/figma.svg?raw';
import gitlab from 'simple-icons/icons/gitlab.svg?raw';
import github from 'simple-icons/icons/github.svg?raw';
import google from 'simple-icons/icons/google.svg?raw';
import instagram from 'simple-icons/icons/instagram.svg?raw';
import notion from 'simple-icons/icons/notion.svg?raw';
import reddit from 'simple-icons/icons/reddit.svg?raw';
import qwant from 'simple-icons/icons/qwant.svg?raw';
import spotify from 'simple-icons/icons/spotify.svg?raw';
import stackoverflow from 'simple-icons/icons/stackoverflow.svg?raw';
import startpage from 'simple-icons/icons/startpage.svg?raw';
import steam from 'simple-icons/icons/steam.svg?raw';
import telegram from 'simple-icons/icons/telegram.svg?raw';
import trello from 'simple-icons/icons/trello.svg?raw';
import twitch from 'simple-icons/icons/twitch.svg?raw';
import twitter from 'simple-icons/icons/x.svg?raw';
import udemy from 'simple-icons/icons/udemy.svg?raw';
import wikipedia from 'simple-icons/icons/wikipedia.svg?raw';
import xLogo from 'simple-icons/icons/x.svg?raw';
import youtube from 'simple-icons/icons/youtube.svg?raw';
import youtubemusic from 'simple-icons/icons/youtubemusic.svg?raw';
import mdn from 'simple-icons/icons/mdnwebdocs.svg?raw';
import archive from 'simple-icons/icons/internetarchive.svg?raw';
import patron from 'simple-icons/icons/patreon.svg?raw';
import netflix from 'simple-icons/icons/netflix.svg?raw';
import whatsapp from 'simple-icons/icons/whatsapp.svg?raw';
import medium from 'simple-icons/icons/medium.svg?raw';
import arxiv from 'simple-icons/icons/arxiv.svg?raw';
import epicgames from 'simple-icons/icons/epicgames.svg?raw';
import nvidia from 'simple-icons/icons/nvidia.svg?raw';
import amd from 'simple-icons/icons/amd.svg?raw';
import intel from 'simple-icons/icons/intel.svg?raw';

/** Pull the single path out of a simple-icons svg document. */
const d = (svg) => {
  const match = /<path[^>]*\sd="([^"]+)"/.exec(svg);
  return match ? match[1] : '';
};

/**
 * slug -> { title, path, bg, fg }
 * `bg` is the tile colour, `fg` the mark colour.
 */
export const BRAND_LOGOS = {
  youtube: { title: 'YouTube', bg: '#ff0033', fg: '#ffffff', path: d(youtube) },
  'youtube-music': { title: 'YouTube Music', bg: '#ff0033', fg: '#ffffff', path: d(youtubemusic) },
  github: { title: 'GitHub', bg: '#f0f6fc', fg: '#0b0d10', path: d(github) },
  stackoverflow: { title: 'Stack Overflow', bg: '#f48024', fg: '#ffffff', path: d(stackoverflow) },
  wikipedia: { title: 'Wikipedia', bg: '#ffffff', fg: '#111111', path: d(wikipedia) },
  discord: { title: 'Discord', bg: '#5865f2', fg: '#ffffff', path: d(discord) },
  google: { title: 'Google', bg: '#ffffff', fg: '#1a73e8', path: d(google) },
  duckduckgo: { title: 'DuckDuckGo', bg: '#de5833', fg: '#ffffff', path: d(duckduckgo) },
  startpage: { title: 'Startpage', bg: '#1a2b6b', fg: '#ffffff', path: d(startpage) },
  ecosia: { title: 'Ecosia', bg: '#1e9e5a', fg: '#ffffff', path: d(ecosia) },
  qwant: { title: 'Qwant', bg: '#5c97eb', fg: '#ffffff', path: d(qwant) },
  mdn: { title: 'MDN', bg: '#000000', fg: '#ffffff', path: d(mdn) },
  archive: { title: 'Internet Archive', bg: '#222222', fg: '#ffffff', path: d(archive) },
  reddit: { title: 'Reddit', bg: '#ff4500', fg: '#ffffff', path: d(reddit) },
  x: { title: 'X', bg: '#000000', fg: '#ffffff', path: d(xLogo) },
  twitter: { title: 'X', bg: '#000000', fg: '#ffffff', path: d(twitter) },
  instagram: { title: 'Instagram', bg: '#c13584', fg: '#ffffff', path: d(instagram) },
  whatsapp: { title: 'WhatsApp', bg: '#25d366', fg: '#ffffff', path: d(whatsapp) },
  telegram: { title: 'Telegram', bg: '#26a5e4', fg: '#ffffff', path: d(telegram) },
  spotify: { title: 'Spotify', bg: '#1db954', fg: '#07110a', path: d(spotify) },
  twitch: { title: 'Twitch', bg: '#9146ff', fg: '#ffffff', path: d(twitch) },
  steam: { title: 'Steam', bg: '#1b2838', fg: '#ffffff', path: d(steam) },
  epicgames: { title: 'Epic Games', bg: '#2a2a2a', fg: '#ffffff', path: d(epicgames) },
  netflix: { title: 'Netflix', bg: '#e50914', fg: '#ffffff', path: d(netflix) },
  notion: { title: 'Notion', bg: '#ffffff', fg: '#111111', path: d(notion) },
  trello: { title: 'Trello', bg: '#0079bf', fg: '#ffffff', path: d(trello) },
  figma: { title: 'Figma', bg: '#ffffff', fg: '#111111', path: d(figma) },
  gitlab: { title: 'GitLab', bg: '#fc6d26', fg: '#ffffff', path: d(gitlab) },
  medium: { title: 'Medium', bg: '#000000', fg: '#ffffff', path: d(medium) },
  udemy: { title: 'Udemy', bg: '#a435f0', fg: '#ffffff', path: d(udemy) },
  arxiv: { title: 'arXiv', bg: '#b31b1b', fg: '#ffffff', path: d(arxiv) },
  patreon: { title: 'Patreon', bg: '#f96854', fg: '#ffffff', path: d(patron) },
  nvidia: { title: 'NVIDIA', bg: '#76b900', fg: '#0b0f14', path: d(nvidia) },
  amd: { title: 'AMD', bg: '#ed1c24', fg: '#ffffff', path: d(amd) },
  intel: { title: 'Intel', bg: '#0068b5', fg: '#ffffff', path: d(intel) },
};

/**
 * hostname -> slug. Matched on the registrable-ish tail so subdomains work
 * (www.youtube.com, tr.wikipedia.org, gist.github.com ...).
 */
export const HOST_BRANDS = {
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'music.youtube.com': 'youtube-music',
  'github.com': 'github',
  'gist.github.com': 'github',
  'stackoverflow.com': 'stackoverflow',
  'stackexchange.com': 'stackoverflow',
  'wikipedia.org': 'wikipedia',
  'wikimedia.org': 'wikipedia',
  'discord.com': 'discord',
  'discord.gg': 'discord',
  'google.com': 'google',
  'duckduckgo.com': 'duckduckgo',
  'startpage.com': 'startpage',
  'ecosia.org': 'ecosia',
  'qwant.com': 'qwant',
  'developer.mozilla.org': 'mdn',
  'mozilla.org': 'mdn',
  'archive.org': 'archive',
  'reddit.com': 'reddit',
  'x.com': 'x',
  'twitter.com': 'twitter',
  'instagram.com': 'instagram',
  'whatsapp.com': 'whatsapp',
  'telegram.org': 'telegram',
  't.me': 'telegram',
  'spotify.com': 'spotify',
  'twitch.tv': 'twitch',
  'steampowered.com': 'steam',
  'store.steampowered.com': 'steam',
  'epicgames.com': 'epicgames',
  'netflix.com': 'netflix',
  'notion.so': 'notion',
  'notion.site': 'notion',
  'trello.com': 'trello',
  'figma.com': 'figma',
  'gitlab.com': 'gitlab',
  'medium.com': 'medium',
  'udemy.com': 'udemy',
  'arxiv.org': 'arxiv',
  'patreon.com': 'patreon',
};

/** Search-engine id (src/main/engines.js) -> brand slug. */
export const ENGINE_BRANDS = {
  google: 'google',
  duckduckgo: 'duckduckgo',
  bing: null,
  startpage: 'startpage',
  ecosia: 'ecosia',
  qwant: 'qwant',
  brave: null,
  yandex: null,
  arxiv: 'arxiv',
  mdn: 'mdn',
  youtube: 'youtube',
  github: 'github',
  reddit: 'reddit',
  wikipedia: 'wikipedia',
  stackoverflow: 'stackoverflow',
};

/** Browser id (src/main/browsers.js) -> full colour mark name. */
export const BROWSER_MARKS = {
  chrome: 'chrome',
  chromium: 'chromium',
  edge: 'edge',
  opera: 'opera',
  iexplore: 'ie',
  firefox: 'firefox',
  brave: 'brave',
};

/** Resolve a hostname (with or without www) to a brand slug, or null. */
export function brandForHost(host) {
  if (!host) return null;
  const clean = String(host).toLowerCase().replace(/^www\./, '');
  if (HOST_BRANDS[clean]) return HOST_BRANDS[clean];
  const parts = clean.split('.');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const tail = parts.slice(i).join('.');
    if (HOST_BRANDS[tail]) return HOST_BRANDS[tail];
  }
  return null;
}
