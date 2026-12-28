import rawProjects from '../../data/projects.json';
import { projectsSchema, type Project } from './schema';

const projects = projectsSchema.parse(rawProjects);
const bySlug = new Map(projects.map((p) => [p.slug, p]));

export const contentRepository = {
  all(): Project[] { return projects; },
  bySlug(slug: string): Project | undefined { return bySlug.get(slug); },
  byArea(area: string): Project[] { return projects.filter((p) => p.area.en === area); },
  byDeveloper(developer: string): Project[] { return projects.filter((p) => p.developer === developer); },
};
