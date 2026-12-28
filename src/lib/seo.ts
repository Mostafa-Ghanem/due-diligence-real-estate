import type { Project } from './data/schema';
import type { Locale } from './routing';
import { editorial } from './editorial';

export const seoForProject = (project: Project, locale: Locale) => ({
  title: project.seo.title[locale] || (locale === 'ar' ? `${editorial(project.id, 'ar').name || project.name.en} | الأسعار وخطط السداد 2026` : project.name.en),
  description: project.seo.description[locale] || project.content.intro[locale] || `${project.name[locale]} — ${project.developer}`,
  h1: project.seo.h1[locale] || editorial(project.id, locale).name || project.name[locale] || project.name.en,
});
