import { z } from 'zod';

const localized = z.object({ en: z.string(), ar: z.string() });
export const projectSchema = z.object({
  id: z.string().min(1), slug: z.string().min(1), name: localized,
  developer: z.string(), area: localized, type: localized,
  status: z.string(), salesSignal: z.string(),
  price: z.object({ display: z.string(), basis: z.string() }),
  paymentPlan: z.string(), delivery: z.string(), unitTypes: z.string(), projectArea: z.string(),
  verification: z.string(), dataState: z.string(), publishDecision: z.string(),
  source: z.object({ primary: z.string(), secondary: z.string(), date: z.string(), verifiedAt: z.string() }),
  seo: z.object({ h1: localized, title: localized, description: localized }),
  content: z.object({ intro: localized, facts: localized, availabilityNote: localized }),
  typeCategory: z.enum(['residential','vacation','mixed','commercial','other']).optional(),
  statusCode: z.enum(['selling','new-launch','under-construction','ready','resale','sold-out','unknown']).optional(),
  deliveryYear: z.number().int().nullable().optional(),
  launchDate: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).nullable().optional(),
  launchOrder: z.number().int().nullable().optional(),
  latest: z.object({ researchedAt: z.string(), officialUrl: z.string().nullable(), asOf: z.string().nullable(), fields: z.record(z.object({ value: z.string(), source: z.string(), evidence: z.string(), date: z.string().nullable().optional() })), notes: z.string().optional() }).optional(),
});
export const projectsSchema = z.array(projectSchema);
export type Project = z.infer<typeof projectSchema>;

export const redirectSchema = z.object({
  from: z.string().min(1), to: z.string(), action: z.enum(['KEEP_200','301','410']),
  status: z.number().int(), canonicalId: z.string(), reason: z.string(), keepQuery: z.boolean()
});
export const redirectsSchema = z.array(redirectSchema);
export type RedirectRule = z.infer<typeof redirectSchema>;
