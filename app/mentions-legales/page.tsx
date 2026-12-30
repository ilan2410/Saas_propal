import { LegalLayout, LegalSection } from '@/components/legal/LegalLayout';
import { landing } from '@/lib/marketing/landing';

export const metadata = { title: 'Mentions légales | Proboost' };

export default function MentionsLegales() {
  const { CONTACT, HEBERGEMENT } = landing;
  return (
    <LegalLayout title="Mentions légales" updatedAt="30 décembre 2026">
      <LegalSection title="Éditeur">
        <p>
          Livenot — Entrepreneur individuel
          <br />
          SIREN : 749 849 881
          <br />
          SIRET : 749 849 881 00026
          <br />
          Code APE : 6202B
          <br />
          Adresse : 14 rue Pelleport, 75020 Paris, France
          <br />
          TVA non applicable, article 293 B du Code général des impôts
          <br />
          {CONTACT && <>
            <a href={'mailto:' + CONTACT.email}>{CONTACT.email}</a>
            <br />
            <a href={CONTACT.whatsappUrl}>{CONTACT.whatsapp} · WhatsApp uniquement</a>
          </>}
        </p>
      </LegalSection>
      {HEBERGEMENT && <LegalSection title="Hébergement du site">
        <p>{HEBERGEMENT.nom}<br />{HEBERGEMENT.adresse}
          {HEBERGEMENT.telephone && <><br />{HEBERGEMENT.telephone}</>}
          <br /><a href="https://www.hostinger.com/fr/contact">Contacter Hostinger</a>
        </p>
      </LegalSection>}
    </LegalLayout>
  );
}
