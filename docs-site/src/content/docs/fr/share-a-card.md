---
source:
  start:
    "1e3c8adbe8b641eb"
  "#share-a-card":
    "3a25002ff4a71dab"
  "#after-you-share":
    "525caa733147e387"
  "#free-links":
    "f0e2ca74a5aec849"
  "#sealed-so-we-cannot-read-it":
    "2d608dd67a1b25da"
title: Partager une carte sous forme de lien
description: Envoyez une carte à qui vous voulez, sous forme de page web qu’on peut lire, où l’on peut voter et laisser des notes, et mettez fin au lien quand vous avez terminé.
---

Vous pouvez partager une carte sous forme de lien.
Toute personne qui a le lien voit la carte sur une page web, dessinée comme Infinitary la dessine, sur un ordinateur ou un téléphone.
Elle peut voter sur ses options et ses boutons et laisser des notes sur ses mots et ses images, en direct avec tous ceux qui ont le lien.
Il n’y a ni comptes ni autorisations : le lien est l’accès.

## Partager une carte {#share-a-card}

Ouvrez le menu **⋯** de la carte, dans son coin supérieur, et choisissez **Partager…**.
Ou ouvrez la recherche de commandes avec ⌘K (Ctrl+K sous Linux et Windows) et choisissez **Partager la carte sous forme de lien**.
Le panneau de partage s’ouvre.
Rien ne quitte votre ordinateur tant que vous n’appuyez pas sur **Créer le lien**.

Le panneau montre la page que les gens verront, et ce que vous pouvez changer avant qu’elle parte :

- **Mots à masquer** : sélectionnez des mots dans la page et appuyez sur **Masquer les mots sélectionnés**, ou saisissez-les. Ils sont masqués partout où ils apparaissent.
- **Informations privées trouvées** : les chemins de fichiers, les noms de vos ordinateurs, les adresses e-mail et les adresses réseau sont masqués jusqu’à ce que vous les affichiez. Les clés et les jetons ne sont jamais affichés.
- **Images** : le texte contenu dans une image n’est pas détecté, alors excluez une image qui montre quelque chose de privé. Les images perdent leurs métadonnées cachées, comme l’endroit où elles ont été prises.
- **Votre nom sur la page** : facultatif. Personne ne le vérifie.
- **Durée du lien** : combien de jours le lien reste actif.

Certaines choses ne partent jamais : le fil de la carte, ses versions précédentes, la tâche, le projet et le modèle, ainsi que votre réponse.
Les fichiers joints restent sur votre ordinateur, et la page n’en indique que le nom.
Une carte qui exécute ses propres scripts n’affiche qu’une page d’avertissement sur le web, et le panneau le dit avant que vous créiez le lien.

Les cartes qui se connectent, paient, ouvrent un secret ou demandent votre consentement ne peuvent pas être partagées, pas plus que les cartes qu’Infinitary soulève lui-même.

## Après le partage {#after-you-share}

Appuyez sur **Copier le lien** et envoyez le lien comme vous voulez.

- **Mettre à jour le lien** envoie la version actuelle de la carte, quand elle a changé depuis que vous l’avez partagée. La page indique qu’elle a été mise à jour.
- **Mettre fin au lien** supprime du web la carte, ses votes et ses notes.
- **Afficher ma décision** : quand vous répondez à la carte, le vote est clos et la page indique seulement que vous avez décidé. Activez cette option pour montrer aussi ce que vous avez choisi. Une fois affiché, cela le reste.

Réglages → **Général** liste chaque lien actif sous **Liens de carte**, sous **Partage**, où vous pouvez copier chacun ou y mettre fin.
**Réinitialiser Infinitary** met d’abord fin à chaque lien actif, et **Effacer les données des tâches** met fin aux liens des cartes qu’il supprime.

## Liens gratuits {#free-links}

Le partage est gratuit pour le moment, dans certaines limites : jusqu’à 10 liens actifs, chacun durant jusqu’à 30 jours.
Pendant votre première semaine de partage, la limite est de 3 liens d’au plus 7 jours ; le panneau de partage indique quand elle augmente.

## Scellée pour que nous ne puissions pas la lire {#sealed-so-we-cannot-read-it}

La carte est scellée sur votre ordinateur avec une clé qui fait partie du lien, après le `#`.
Les navigateurs n’envoient jamais cette partie, donc le service de partage ne garde que ce qu’il ne peut pas ouvrir.
Voir [Ce qui quitte votre ordinateur](/fr/what-leaves-your-computer/#a-card-you-share-as-a-link).

Une organisation peut désactiver le partage avec `disableCardSharing` ; voir [Gérer Infinitary dans votre organisation](/fr/manage-in-your-organization/).
