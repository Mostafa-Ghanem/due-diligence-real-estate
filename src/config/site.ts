// Contact channels and canonical domain for D.U.E Diligence Real Estate.
// Leave whatsapp/phone empty until the real numbers are confirmed:
// empty values make WhatsApp/Call buttons fall back to the request-details form.
export const site = {
  name: 'D.U.E Diligence Real Estate',
  shortName: 'D.U.E Diligence',
  nameAr: 'D.U.E Diligence العقارية',
  url: 'https://due-diligence-real-estate.pages.dev',
  whatsapp: '201110146344', // international format without "+", e.g. 2010XXXXXXXX
  phone: '+201110146344', // e.g. +2010XXXXXXXX
  leadEndpoint: '', // POST endpoint for the lead form (CRM / webhook)
  ga4Id: import.meta.env.PUBLIC_GA4_ID || '', // e.g. G-XXXXXXXXXX
  metaPixelId: import.meta.env.PUBLIC_META_PIXEL_ID || '', // e.g. 1234567890123456
};

export const whatsappHref = (text: string) => (site.whatsapp ? `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(text)}` : '#request');
export const phoneHref = () => (site.phone ? `tel:${site.phone}` : '#request');
