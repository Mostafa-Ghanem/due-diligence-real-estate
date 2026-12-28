import manifest from '../../media/manifest.json';
import curation from '../../data/media/curation.json';

export interface MediaAsset { file: string; source: string; width: number | null; height: number | null; sourceType: string; stored?: string; category: string; url: string }

type Manifest = Record<string, Record<string, Omit<MediaAsset, 'category' | 'url'>[]>>;
const m = manifest as unknown as Manifest;
const cur = (curation as { projects: Record<string, { cover?: string | null; exclude?: string[] }> }).projects;

const IMAGE_ORDER = ['hero', 'exterior', 'gallery', 'amenities', 'interior', 'masterplan', 'floorplans'];
// media/manifest.json stores paths as "projects/<slug>/..."; public/media links to media/projects.
const toUrl = (file: string) => '/media/' + file.replace(/^projects\//, '');

export function projectMedia(id: string) {
  const entry = m[id] ?? {};
  const exclude = new Set(cur[id]?.exclude ?? []);
  const all: MediaAsset[] = Object.entries(entry).flatMap(([category, list]) =>
    list.filter((a) => a.stored !== 'external' && !exclude.has(a.file)).map((a) => ({ ...a, category, url: toUrl(a.file) } as MediaAsset)));
  const images = all.filter((a) => a.category !== 'brochure')
    .sort((a, b) => IMAGE_ORDER.indexOf(a.category) - IMAGE_ORDER.indexOf(b.category) || (b.width ?? 0) - (a.width ?? 0));
  const landscape = images.filter((a) => (a.width ?? 0) >= (a.height ?? 0) && !['masterplan', 'floorplans'].includes(a.category));
  const coverFile = cur[id]?.cover;
  // cover: null in curation means no image is good enough to lead with yet.
  const cover = coverFile === null ? null : images.find((a) => a.file === coverFile) ?? landscape[0] ?? images[0] ?? null;
  const brochures = Object.values(entry.brochure ?? []).map((a) => ({ ...a, category: 'brochure', url: a.stored === 'external' ? a.source : toUrl(a.file) } as MediaAsset));
  return {
    cover,
    gallery: [cover ?? images[0], ...images.filter((a) => a !== (cover ?? images[0]) && !['masterplan', 'floorplans'].includes(a.category))].filter(Boolean) as MediaAsset[],
    masterplan: images.filter((a) => a.category === 'masterplan'),
    floorplans: images.filter((a) => a.category === 'floorplans'),
    brochures,
    count: images.length,
  };
}
