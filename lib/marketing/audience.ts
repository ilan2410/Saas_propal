export const audienceLabels = {
  page: 'Pages vues',
  demo: 'Ouvertures du formulaire',
  submitted: 'Demandes enregistrées',
  video: 'Vidéos lancées',
  ended: 'Vidéos terminées',
  simulator: 'Simulateur utilisé',
  telephonie: 'Comparatif télécom sélectionné',
  bureautique: 'Comparatif bureautique sélectionné',
  price: 'Tarif consulté',
  email: 'Clics e-mail',
  whatsapp: 'Clics WhatsApp',
} as const;

export type AudienceEvent = keyof typeof audienceLabels;
export type PublicEvent = Exclude<AudienceEvent, 'submitted'>;
