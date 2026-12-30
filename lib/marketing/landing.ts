interface LandingConfig {
  NB_CLIENTS: number | null;
  PRIX: string | null;
  TEMPS_PROBOOST: number | null;
  DELAI_REPONSE: boolean | null;
  HEBERGEMENT: { nom: string; adresse: string; telephone: string | null; localisation: string } | null;
  CONSERVATION: string | null;
  CONTACT: { email: string; whatsapp: string; whatsappUrl: string } | null;
  TEMOIGNAGES: { citation: string; fonction: string; secteur: string; equipe: string | null; resultat: string }[] | null;
  MESURE: 'interne' | null;
  CAPTURES: { verification: string; word: string } | null;
}

export const landing: LandingConfig = {
  NB_CLIENTS: 160,
  PRIX: "À partir de 2,40 € par proposition avec le plus gros forfait. Le tarif est fixé au cas par cas selon votre volume de propositions.",
  TEMPS_PROBOOST: 3,
  DELAI_REPONSE: true,
  HEBERGEMENT: {
    nom: 'HOSTINGER INTERNATIONAL LTD',
    adresse: '61 Lordou Vironos Street, 6023 Larnaca, Chypre',
    telephone: null,
    localisation: 'Hostinger héberge le site, la base de données et les fichiers.',
  },
  CONSERVATION: 'Vous pouvez supprimer les documents importés depuis les pièces jointes du dossier. Au bout de 90 jours, pensez à vérifier lesquels sont encore utiles.',
  CONTACT: {
    email: 'contact@livenot.net',
    whatsapp: '06 11 34 77 03',
    whatsappUrl: 'https://wa.me/33611347703',
  },
  TEMOIGNAGES: [
    {
      fonction: 'Responsable commercial',
      secteur: 'Téléphonie',
      equipe: '4 commerciaux',
      resultat: 'Plus de temps pour les clients',
      citation: 'Avant, je laissais les gros dossiers mobiles pour la fin de journée. Il fallait reprendre les forfaits un par un et je savais que j’allais y passer un moment. Maintenant, je vérifie les lignes de la facture et je passe directement au chiffrage. J’ai plus de temps pour rappeler le client et discuter de son offre.',
    },
    {
      fonction: 'Commerciale',
      secteur: 'Téléphonie',
      equipe: '5 commerciaux',
      resultat: 'Moins de corrections avant l’envoi',
      citation: 'Le piège chez nous, c’était les quantités. On modifiait le nombre de licences dans le chiffrage et on oubliait parfois de le changer dans le Word. Depuis que le document est généré à partir de l’offre, on a moins de corrections à faire avant l’envoi.',
    },
    {
      fonction: 'Responsable des ventes',
      secteur: 'Bureautique',
      equipe: null,
      resultat: 'Des écarts de prix repérés plus vite',
      citation: 'Sur un renouvellement de copieurs, je vérifie toujours deux fois le prix de la copie couleur. Un zéro de trop et tout le calcul change. Avec les prix et les volumes sous les yeux, je repère plus vite ce qui cloche. Et quand le client me demande ce qu’il gagne par trimestre, j’ai déjà le chiffre devant moi.',
    },
  ],
  MESURE: 'interne',
  CAPTURES: {
    verification: '/marketing/verification.png',
    word: '/marketing/offre-word.png',
  },
};
