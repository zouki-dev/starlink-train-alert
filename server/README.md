# Alertes Starlink trains : version multi-utilisateurs

Chaque personne ouvre un lien sur son téléphone, touche **Partager ma position
et m'inscrire**, puis s'abonne dans l'appli ntfy au sujet qui s'affiche. Ensuite
elle n'a plus rien à faire : elle reçoit une notification 15 minutes avant
chaque passage visible d'un Starlink train au-dessus de chez elle.

## Architecture (gratuite, sans serveur à entretenir)

```
 Téléphone ──inscription──▶ Cloudflare Worker (page + liste des inscrits, KV)
                                    ▲
                                    │ liste des positions (jeton secret)
                                    │
             GitHub Actions, toutes les 4 h : télécharge les orbites (CelesTrak),
             calcule les passages de chaque inscrit, programme les alertes ▶ ntfy.sh ──▶ Téléphones
```

* **Cloudflare Worker** (gratuit) : sert la page d'inscription et garde la liste
  des inscrits. Il ne calcule rien, car l'offre gratuite limite fortement le
  temps de calcul.
* **GitHub Actions** (gratuit) : fait tourner le calcul toutes les 4 heures pour
  tous les inscrits. Le script est `starlink_train_alert.py`, dans le dossier parent.
* **ntfy.sh** (gratuit) : envoie les alertes aux heures programmées, même si le
  téléphone est en veille.

## Confidentialité

* La position est **arrondie à environ 5 km** avant d'être enregistrée. Un train
  se voit sur des centaines de kilomètres, cela ne change rien aux alertes.
* Seul GitHub Actions, avec le jeton `ADMIN_TOKEN`, peut lire la liste des
  inscrits. La page publique ne montre à chacun que sa propre inscription.
* Les journaux GitHub Actions n'affichent ni les positions ni les sujets ntfy.
* Chaque inscrit reçoit un sujet ntfy aléatoire. Sur ntfy.sh, les sujets sont
  publics mais impossibles à deviner.
* Chacun peut se désinscrire depuis la page, ce qui efface sa position.

## La limite qui reste : les déplacements

Un navigateur de téléphone ne peut pas envoyer la position en arrière-plan.
La position enregistrée est donc celle du moment de l'inscription. Pour
quelqu'un qui déménage ou part à plus d'une centaine de kilomètres, il suffit de
rouvrir la page et de toucher **Mettre à jour ma position**. Pour de petits
trajets, rien à faire.

## Installation (une seule fois, environ 15 minutes)

### 1. Cloudflare : la page d'inscription

1. Créez un compte gratuit sur [dash.cloudflare.com](https://dash.cloudflare.com).
2. **Workers & Pages → Create application → Start with Hello World! → Get started**.
   Nommez le Worker `starlink-trains`, puis **Deploy**.
3. **Workers KV → Create instance**, nommez-le `starlink-users`, puis **Create**.
4. Revenez sur le Worker, onglet **Bindings → Add binding → KV namespace**.
   Variable name : `USERS`. Namespace : `starlink-users`. **Add binding**.
5. Onglet **Settings → Variables and Secrets → Add** : type **Secret**, nom
   `ADMIN_TOKEN`, valeur une longue suite aléatoire (au moins 32 caractères, par
   exemple générée par votre gestionnaire de mots de passe). Gardez-la pour l'étape 2.
   Facultatif : une variable texte `MAX_USERS` (50 par défaut).
6. **Edit Code** : effacez le code d'exemple, collez tout le contenu de
   `worker.js`, puis **Deploy**. (Si le bouton propose **Save**, enregistrez,
   puis déployez la version depuis l'onglet **Deployments**.)
7. Ouvrez l'adresse du Worker (`https://starlink-trains.VOTRE-SOUS-DOMAINE.workers.dev`) :
   la page d'inscription s'affiche.

Les menus de Cloudflare changent parfois de nom. En cas de doute, le guide
officiel [KV get started](https://developers.cloudflare.com/kv/get-started) montre les mêmes étapes.

### 2. GitHub : le calcul toutes les 4 heures

1. Créez un dépôt **privé** sur GitHub et envoyez-y le contenu du dossier
   parent `starlink-train-alert` (avec le dossier caché `.github/workflows/`).
   Le dossier `webapp/` n'est pas nécessaire.
2. **Settings → Secrets and variables → Actions → New repository secret** :
   * `USERS_URL` : `https://starlink-trains.VOTRE-SOUS-DOMAINE.workers.dev/api/users`
   * `ADMIN_TOKEN` : la même valeur qu'à l'étape 1.5
3. Onglet **Actions → Starlink train alert → Run workflow → dry-run** : le
   journal doit afficher le nombre d'inscrits et de passages trouvés.

Ensuite le calcul tourne tout seul toutes les 4 heures. À chaque exécution, les
alertes déjà programmées sont remplacées par les horaires recalculés, sans doublon.

### 3. Partager le lien

Envoyez l'adresse du Worker aux personnes intéressées, et inscrivez-vous en premier.

## À savoir

* GitHub met en pause les tâches planifiées d'un dépôt sans aucune activité
  depuis 60 jours, et prévient par e-mail. Un clic sur **Enable workflow** dans
  l'onglet Actions suffit à les relancer.
* ntfy.sh limite le nombre de messages par jour et par adresse. La configuration
  convient à quelques dizaines d'inscrits. Au-delà, il faudra un compte ntfy
  payant ou un serveur ntfy à soi (variable `NTFY_SERVER`).
* CelesTrak n'autorise qu'un téléchargement par mise à jour (environ toutes les
  2 h) et par adresse. Les serveurs GitHub étant partagés, une exécution peut
  être refusée de temps en temps. Elle s'arrête alors sans erreur, et la
  suivante réessaie.
* Un train n'est bien visible que pendant 1 à 2 semaines après son lancement,
  au crépuscule ou à l'aube. Il peut se passer des semaines sans alerte.
