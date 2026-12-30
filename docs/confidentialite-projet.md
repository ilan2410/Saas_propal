# Projet de politique de confidentialité — à valider avant publication

Ce texte remplace les passages sur les prestataires et les transferts des sections 4 et 5. Les autres dispositions de la politique actuelle sont conservées.

## 4. Prestataires

Nous utilisons des prestataires pour héberger les données, authentifier les utilisateurs, stocker les fichiers et gérer les paiements. Un prestataire d’analyse documentaire par intelligence artificielle traite les documents que vous importez pour extraire et suggérer les données utiles à la préparation de vos propositions.

Si vous connectez votre agenda, le fournisseur de ce service traite les informations nécessaires à la synchronisation de vos événements.

Si vous activez la signature électronique et envoyez une proposition, le service choisi reçoit les documents à signer, les éventuelles annexes, le nom et l’adresse électronique du signataire. Il envoie l’invitation et permet à Proboost de suivre la signature et de récupérer les documents signés et les justificatifs disponibles.

Nous ne vendons ni ne louons vos données personnelles à des tiers à des fins commerciales.

## 5. Transferts hors de l’Union européenne

L’analyse documentaire et la synchronisation des agendas peuvent entraîner un transfert de données hors de l’Union européenne, notamment aux États-Unis. Les pays de traitement et les garanties applicables dépendent du prestataire et de la configuration du service.

## Annexe nominative destinée aux clients — projet

| Prestataire | Traitement |
| --- | --- |
| Hostinger International Ltd | Hébergement du site, de la base et des fichiers |
| Anthropic (Claude) | Analyse des pièces importées et suggestion de données |
| Stripe | Paiement et facturation des crédits |
| Google LLC | Synchronisation facultative avec Google Calendar |
| Microsoft Corporation | Synchronisation facultative avec Microsoft Calendar |
| DocuSign | Envoi des enveloppes, suivi et récupération des documents signés si ce service est activé |
| DocuSeal | Envoi des documents à signer, suivi, récupération du PDF signé et du journal de preuve disponible si ce service est activé |

## Notes internes à retirer avant transmission

Vérifier si Supabase est intégralement auto-hébergé ou intervient également comme prestataire. Confirmer les entités contractantes, les rôles respectifs pour les comptes de signature connectés, les lieux de traitement et les garanties de transfert, y compris les éventuelles clauses contractuelles types. Compléter la liste selon les services réellement déployés, notamment l’hébergement, le stockage des pièces jointes et l’envoi des e-mails.

Les flux de signature sont décrits dans `lib/docusign/send.ts`, `lib/docusign/sync.ts`, `lib/docuseal/client.ts` et `lib/docuseal/sync.ts`.

## Conservation des originaux importés — proposition interne

Prévoir la suppression automatique des factures et contrats sources 90 jours après leur import. Ce délai de travail laisserait le temps de vérifier et de reprendre une offre. Le valider avec les équipes selon la durée réelle des dossiers. Distinguer les données extraites, les offres produites, les contrats signés et les sauvegardes.

Avant de communiquer ce délai, mettre en place et tester la purge, préciser le traitement des sauvegardes, puis harmoniser la section 6 de la politique avec le fonctionnement effectif. Pour les demandes individuelles, orienter vers contact@livenot.net.

## Mesure d’audience — ajout proposé à la section 8

Nous comptons les affichages de la page d’accueil et les interactions avec la vidéo, le comparatif, le simulateur, le tarif, les liens de contact et le formulaire de démonstration. Ces statistiques internes nous servent à améliorer la page. Les compteurs mensuels ne contiennent aucun identifiant visiteur, aucune adresse IP et aucun champ du formulaire. La mesure ne dépose aucun cookie. À chaque mise à jour, seuls le mois en cours et les onze mois précédents sont conservés.
