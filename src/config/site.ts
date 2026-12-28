// Contact channels and canonical domain for D.U.E Diligence Real Estate.
// Leave whatsapp/phone empty until the real numbers are confirmed:
// empty values make WhatsApp/Call buttons fall back to the request-details form.
export const site = {
  name: 'D.U.E Diligence Real Estate',
  shortName: 'D.U.E Diligence',
  nameAr: 'D.U.E Diligence العقارية',
  url: 'https://duediligence-re.com',
  whatsapp: '', // international format without "+", e.g. 2010XXXXXXXX
  phone: '', // e.g. +2010XXXXXXXX
  leadEndpoint: '', // POST endpoint for the lead form (CRM / webhook)
};

export const whatsappHref = (text: string) => (site.whatsapp ? `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(text)}` : '#request');
export const phoneHref = () => (site.phone ? `tel:${site.phone}` : '#request');
