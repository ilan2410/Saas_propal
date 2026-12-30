import Image from 'next/image';
import Link from 'next/link';
import { CalendarCheck, Check, ChevronDown, FileCheck2, Files, Users } from 'lucide-react';
import { BrandLogo } from '@/components/shared/BrandLogo';
import { DemoButton, LandingActions, VideoButton } from './LandingActions';
import { ProposalPreview } from './ProposalPreview';
import { TimeCalculator } from './TimeCalculator';
import s from './LandingPage.module.css';

import { Audience } from './Audience';
import { Comparison } from './Comparison';
import { landing } from '@/lib/marketing/landing';
import { PUBLIC_SITE_URL } from '@/lib/marketing/site';

const { CONTACT, CAPTURES, TEMOIGNAGES, NB_CLIENTS } = landing;
const security = [
  'Vous choisissez les droits de chaque utilisateur pour consulter les dossiers et télécharger les offres.',
  'La connexion à Proboost est chiffrée en HTTPS.',
  landing.HEBERGEMENT?.localisation,
  landing.CONSERVATION,
  CONTACT && `Pour demander la suppression de documents, écrivez à ${CONTACT.email}.`,
].filter(Boolean).join(' ');

const features = [
  [Files, 'Variantes', 'Comparez plusieurs scénarios pour un même client, sans recommencer son dossier.'],
  [Users, 'Accès par équipe', 'Choisissez qui peut consulter les dossiers, gérer le catalogue ou télécharger les offres.'],
  [CalendarCheck, 'Relances', 'Retrouvez vos notes et rappels. Synchronisez vos échéances avec Google ou Microsoft si vous connectez votre agenda.'],
  [FileCheck2, 'Signature', 'Activez DocuSeal ou DocuSign pour envoyer vos propositions à signer et récupérer les documents signés.'],
] as const;

const questions = [
  ['Peut-on travailler en télécom et en bureautique ?', 'Oui. Une organisation peut gérer les deux activités. Pour chaque dossier, choisissez le modèle et le catalogue qui correspondent au métier concerné.'],
  ['Comment reprendre nos modèles Word et Excel ?', 'Vous nous transmettez les fichiers que vous utilisez. Nous configurons les champs et les tableaux à remplir avec les données du client et votre offre. Si votre modèle est en PDF, nous le convertissons d’abord en Word.'],
  ['Quels documents peut-on analyser ?', 'Importez les factures opérateurs, contrats de location ou relevés de consommation en PDF ou en image (JPEG, PNG, GIF ou WebP). Une photo nette suffit. Vous vérifiez toutes les données avant de générer l’offre.'],
  ['Et si une donnée est mal lue ?', 'Vous pouvez vérifier et corriger les valeurs extraites avant de préparer l’offre. Votre équipe garde la main sur les quantités, les produits et les tarifs proposés.'],
  ['Comment utilisons-nous nos propres tarifs ?', 'Votre catalogue regroupe vos produits, services et prix par activité. Selon la configuration du modèle, le commercial construit sa solution en saisie directe ou à l’aide d’un questionnaire.'],
  ['Qui peut consulter les dossiers clients ?', 'Vous gérez les droits des membres de votre organisation. La politique de confidentialité détaille également le traitement des documents importés et les prestataires qui interviennent dans leur analyse.'],
  ['Que deviennent les documents de nos clients ?', security],
  ['Combien coûte Proboost ?', landing.PRIX ?? 'Vous achetez des crédits, utilisés à chaque proposition générée. Nous vous donnons le tarif exact pendant la démo.'],
  ['Comment se passe la mise en route ?', 'Nous examinons ensemble vos documents et vos méthodes de chiffrage, puis nous configurons votre espace et vos modèles. Le délai dépend du nombre de fichiers et de la complexité des tableaux à reprendre.'],
];

const description = 'Le logiciel de propositions commerciales pour les intégrateurs télécom et bureautique. Importez la facture du client, vérifiez, chiffrez : l’offre sort dans votre modèle Word ou Excel.';
const schema = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'SoftwareApplication', name: 'Proboost', url: PUBLIC_SITE_URL, description, applicationCategory: 'BusinessApplication' },
    {
      '@type': 'FAQPage',
      mainEntity: questions.map(([name, text]) => ({
        '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
      })),
    },
  ],
};

export function LandingPage() {
  return (
    <div className={s.page}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replaceAll('<', '\\u003c') }} />
      <LandingActions>
        <Audience />
        <a href="#contenu" className={s.skip}>Aller au contenu</a>
        <header className={s.header}>
          <nav className={s.wrap} aria-label="Navigation principale">
            <a href="#contenu" aria-label="Accueil Proboost"><BrandLogo className={s.logo} priority /></a>
            <a href="#fonctionnement">La plateforme</a>
            <a href="#modeles">Vos modèles</a>
            <a href="#simulateur">Simulateur</a>
            <a href="#faq">FAQ</a>
            <Link href="/login">Se connecter</Link>
            <DemoButton><span>Demander une </span>démo</DemoButton>
          </nav>
        </header>

        <main id="contenu">
          <section className={s.hero} aria-labelledby="hero-title">
            <div className={s.wrap}>
              <div className={s.copy}>
                <p className={s.eyebrow}>Télécom &amp; bureautique</p>
                <h1 id="hero-title">De la facture<br />à l’offre client,<br /><em>sans tout ressaisir.</em></h1>
                <p className={s.lead}>{description}</p>
                <div className={s.actions}><DemoButton /><VideoButton /></div>
                {NB_CLIENTS !== null && <p className={s.proof}>Environ {NB_CLIENTS} entreprises utilisent déjà Proboost · Depuis 2024</p>}
              </div>
              <ProposalPreview />
            </div>
          </section>

          <section id="fonctionnement" className={s.process}>
            <div className={s.split}>
              <div>
                <p className={s.eyebrow}>La plateforme en action</p>
                <h2>Vous gardez la main <em>sur chaque offre.</em></h2>
                <p className={s.lead}>Une flotte mobile à renouveler ou un parc de copieurs à équiper ? Proboost reprend les informations des documents du client. À vous de construire la solution qui répond à ses besoins.</p>
                <ul className={s.list}>
                  <li><Check />Vérifiez et corrigez les données extraites.</li>
                  <li><Check />Sélectionnez les produits et services de votre catalogue.</li>
                  <li><Check />Ajustez les quantités et les tarifs avant de générer l’offre.</li>
                </ul>
              </div>
              <figure id="demo">
                <VideoButton>
                  <Image src="/videos/proboost-presentation-v3-poster.jpg" alt="" width={1920} height={1080} sizes="(max-width: 950px) 90vw, 600px" />
                </VideoButton>
                <figcaption>Présentation animée · Exemples télécom et bureautique</figcaption>
              </figure>
            </div>
          </section>

          {CAPTURES && <section className={s.captures} aria-label="Aperçu du produit">
            <div className={s.wrap}>
              <p className={s.eyebrow}>Exemple avec des données fictives</p>
              <div className={s.gallery}>
                <figure>
                  <a href={CAPTURES.verification}>
                    <Image src={CAPTURES.verification} alt="Agrandir la vérification des quatre lignes de facture dans Proboost" width={2080} height={1058} sizes="(max-width: 950px) 90vw, 600px" />
                  </a>
                  <figcaption>Vérification de la facture · 1 184,40 € HT par mois</figcaption>
                </figure>
                <figure>
                  <a href={CAPTURES.word}>
                    <Image src={CAPTURES.word} alt="Agrandir le tableau de la nouvelle offre dans la proposition Word" width={1810} height={1110} sizes="(max-width: 950px) 90vw, 600px" />
                  </a>
                  <figcaption>Extrait de la proposition Word · 1 050,40 € HT par mois</figcaption>
                </figure>
              </div>
            </div>
          </section>}

          <Comparison />

          <section id="modeles" className={s.models}>
            <div className={s.split}>
              <div className={s.documents} aria-hidden="true">
                <div className={s.workbook}>
                  <strong>Excel</strong>
                  <div className={s.cells} />
                </div>
                <div className={s.letter}>
                  <strong>Word</strong>
                  <div className={s.identity}>Votre logo</div>
                  <div className={s.textLines} />
                  <div className={s.textLines} />
                </div>
              </div>
              <div>
                <p className={s.eyebrow}>Vos modèles Word et Excel</p>
                <h2>Vos modèles, <em>votre mise en page.</em></h2>
                <p className={s.lead}>Nous partons des fichiers Word ou Excel que votre équipe utilise déjà. Vous choisissez les informations à y faire figurer. Nous configurons les champs et les tableaux à remplir en conservant vos rubriques, votre logo et vos couleurs.</p>
              </div>
            </div>
          </section>

          {!!TEMOIGNAGES?.length && <section className={s.team}>
            <div className={s.wrap}>
              <p className={s.eyebrow}>Témoignages clients</p>
              <h2>Trois situations du <em>quotidien commercial</em></h2>
              <div className={s.quotes}>
                {TEMOIGNAGES.map(item => <figure key={item.citation}>
                  <h3>{item.resultat}</h3>
                  <blockquote>« {item.citation} »</blockquote>
                  <figcaption>{item.fonction}<br />{item.secteur}{item.equipe && <> · {item.equipe}</>}</figcaption>
                </figure>)}
              </div>
            </div>
          </section>}

          <section className={s.simulator} id="simulateur">
            <div className={s.wrap}>
              <p className={s.eyebrow}>Simulateur de gain de temps</p>
              <h2>Quel gain de temps <em>pour votre équipe ?</em></h2>
              <TimeCalculator />
            </div>
          </section>

          <section className={s.team} id="equipe">
            <div className={s.wrap}>
              <p className={s.eyebrow}>Le suivi commercial</p>
              <h2>Un dossier, jusqu’à la signature.</h2>
              <div className={s.features}>
                {features.map(([Icon, title, body]) => (
                  <article key={title}>
                    <Icon aria-hidden="true" />
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className={s.security}>
            <div className={s.split}>
              <h2>Les factures de vos clients <em>restent protégées.</em></h2>
              <p className={s.lead}>{security}</p>
            </div>
          </section>

          <section id="faq" className={s.faq}>
            <div className={s.split}>
              <div><p className={s.eyebrow}>Questions fréquentes</p><h2>Avant de démarrer</h2></div>
              <div>
                {questions.map(([question, answer]) => (
                  <details key={question} id={question === 'Combien coûte Proboost ?' ? 'tarif' : undefined}>
                    <summary>{question}<ChevronDown aria-hidden="true" /></summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>

          <section className={s.contact} id="contact">
            <div className={s.wrap}>
              <h2>Et si on partait de <em>votre modèle ?</em></h2>
              <p className={s.lead}>Montrez-nous comment vous préparez vos offres. Nous vous présenterons Proboost sur un cas adapté à votre activité.</p>
              {CONTACT && <address className={s.person}>
                <a href={'mailto:' + CONTACT.email}>{CONTACT.email}</a>
                <a href={CONTACT.whatsappUrl}>{CONTACT.whatsapp} · WhatsApp uniquement</a>
              </address>}
              <DemoButton />
            </div>
          </section>
        </main>
        <footer className={s.footer}>
          <div className={s.wrap}>
            <BrandLogo variant="dark" className={s.logo} />
            <Link href="/login">Se connecter</Link>
            <Link href="/confidentialite">Confidentialité</Link>
            {CONTACT && <a href={'mailto:' + CONTACT.email}>{CONTACT.email}</a>}
            <Link href="/mentions-legales">Mentions légales</Link>
            <Link href="/cgu">Conditions d’utilisation</Link>
            <span>© {new Date().getFullYear()} Livenot</span>
          </div>
        </footer>
      </LandingActions>
    </div>
  );
}
