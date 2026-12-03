import { workKey } from './client.js';

export const CATEGORIES = [
  { id: 'movie', label: '电影' },
  { id: 'series', label: '电视剧' },
  { id: 'variety', label: '综艺' },
  { id: 'animation', label: '动漫' },
  { id: 'documentary', label: '纪录片' },
];

export function categoryOf(type) {
  const value = String(type || '');
  if (/纪录|记录片|documentary/i.test(value)) return 'documentary';
  if (/动漫|动画|animation|anime/i.test(value)) return 'animation';
  if (/综艺|真人秀|脱口秀|晚会|variety/i.test(value)) return 'variety';
  if (/剧集|电视剧|电视连续剧|短剧|连续剧|剧$|series|drama$/i.test(value) && !/喜剧$|悲剧$|戏剧$/.test(value)) return 'series';
  if (/电影|影片|片$|喜剧|悲剧|movie|film/i.test(value)) return 'movie';
  return 'other';
}

export function matchesCategory(video, category = 'all') {
  return category === 'all' || categoryOf(video.type) === category;
}

export function newestFirst(videos) {
  return [...videos].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export function toggleFavorite(items, video) {
  const entry = { title: video.stableTitle || video.title, year: video.stableYear || video.year, poster: video.poster, type: video.type, area: video.area, remark: video.remark, updatedAt: video.updatedAt };
  const key = workKey(entry);
  if (items.some(item => workKey(item) === key)) return items.filter(item => workKey(item) !== key);
  return [{ ...entry, key }, ...items];
}
