# Starlink trains : l'app web sur le téléphone

Une petite app web qui fait tout sur le téléphone : elle prend votre position,
télécharge les orbites, calcule les passages visibles de Starlink trains pour
les 3 prochains jours et programme une alerte ntfy 15 minutes avant chacun.

Pas de serveur, pas de compte, pas de store : quelques fichiers statiques à
mettre en ligne une fois.

## Pourquoi il faut quand même ntfy

Un navigateur de téléphone (surtout sur iPhone) ne fait presque rien quand
l'app est fermée : il ne peut ni recalculer les passages ni déclencher une
alerte à une heure précise. L'app calcule donc les passages **quand vous
l'ouvrez**, puis demande au serveur ntfy.sh d'envoyer chaque alerte à la bonne
heure. ntfy les envoie ensuite même si le téléphone est en veille.

**La limite qui reste :** ntfy ne programme pas plus de 3 jours à l'avance.
Il faut donc **rouvrir l'app au moins une fois tous les 3 jours**. Une
notification de rappel est programmée automatiquement pour vous le dire. Une
ouverture par jour donne des horaires plus précis, car les orbites des trains
qui viennent d'être lancés changent vite.

## Mise en ligne (une seule fois, environ 5 minutes)

L'app doit être servie en HTTPS pour avoir accès à la position et pouvoir
s'installer sur l'écran d'accueil. Le plus simple et gratuit : GitHub Pages.

1. Créez un compte sur [github.com](https://github.com) si besoin.
2. Créez un nouveau dépôt **public** (par exemple `starlink-trains`). Le dépôt
   ne contient ni votre position ni votre sujet ntfy : ils restent dans le
   téléphone.
3. Cliquez sur **Add file → Upload files** et déposez tous les fichiers de ce
   dossier (`index.html`, `app.js`, `core.js`, `satellite.bundle.js`, `sw.js`,
   `manifest.webmanifest` et les icônes). Validez avec **Commit changes**.
4. Allez dans **Settings → Pages**, choisissez **Deploy from a branch**, branche
   `main`, dossier `/ (root)`, puis **Save**.
5. Au bout d'une minute, l'app est en ligne à
   `https://VOTRE-NOM.github.io/starlink-trains/`.

## Sur le téléphone

1. Installez **ntfy** ([Android](https://play.google.com/store/apps/details?id=io.heckel.ntfy),
   [iPhone](https://apps.apple.com/app/ntfy/id1625396347)).
2. Ouvrez l'adresse de l'app dans le navigateur, puis ajoutez-la à l'écran
   d'accueil (Safari : **Partager → Sur l'écran d'accueil** ; Chrome : menu
   **⋮ → Installer l'application**).
3. Dans **Réglages → Position et notifications** :
   * touchez **Ma position** et acceptez la demande ;
   * l'app a créé un sujet ntfy au nom aléatoire. Touchez **Ouvrir dans ntfy**
     (Android) ou **Copier**, puis abonnez-vous à ce sujet dans l'appli ntfy ;
   * touchez **Notification de test** : elle doit arriver sur le téléphone.
4. C'est tout. À chaque ouverture, l'app recalcule et reprogramme les alertes,
   et la liste montre l'heure de chaque alerte programmée. Touchez un passage
   pour voir sur la carte du ciel où regarder.

## Bon à savoir

* Un train n'est bien visible que pendant 1 à 2 semaines après son lancement,
  et seulement au crépuscule ou à l'aube. Il peut se passer des semaines sans
  aucun passage : c'est normal.
* Les réglages avancés permettent de changer l'avance de l'alerte (15 min),
  la hauteur minimale (20°), le nombre de satellites ensemble (5) et
  l'altitude maximale des satellites retenus (450 km).
* Les orbites viennent de CelesTrak (lancements des 30 derniers jours) et sont
  gardées 2 heures dans le téléphone, pour respecter les limites du site.
* Le calcul est le même que celui du script Python du dossier parent. Les deux
  donnent les mêmes passages sur les mêmes données de test.
