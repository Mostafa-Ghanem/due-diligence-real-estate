export type Locale = 'en' | 'ar';
export const localePrefix = (locale: Locale) => locale === 'ar' ? '/ar' : '';
export const projectPath = (slug: string, locale: Locale = 'en') => `${localePrefix(locale)}/projects/${slug}/`;
export const projectsPath = (locale: Locale = 'en') => `${localePrefix(locale)}/projects/`;
export const alternateForPath = (pathname: string, locale: Locale) => {
  const clean = pathname.replace(/^\/ar(?=\/|$)/, '') || '/';
  return locale === 'ar' ? `/ar${clean}`.replace(/\/+/g,'/') : clean;
};
