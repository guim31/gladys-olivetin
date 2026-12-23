# OliveTin

[OliveTin](https://www.olivetin.app/) donne un accès simple et sûr à des
commandes shell prédéfinies depuis une interface web : chaque « action » de son
`config.yaml` devient un bouton. Cette intégration amène ces actions dans
Gladys : chacune devient un appareil avec le résultat de sa dernière exécution,
une scène peut **lancer une action** (avec des arguments, et attendre sa fin),
les scènes peuvent réagir quand une exécution **réussit** ou **échoue** (avec la
fin de sa sortie), et un widget du tableau de bord affiche leur dernier
résultat avec un bouton **Lancer**.

Testée contre un vrai OliveTin 3000.24 (Docker, accès invité et utilisateurs
locaux avec clés d'API) ; pas encore contre une vraie instance Gladys : vos
retours sont les bienvenus dans
[les issues](https://github.com/guim31/gladys-olivetin/issues).

## Ce qu'il vous faut

- Gladys Assistant 5.1.0 ou plus récent.
- OliveTin 3000 (3k) ou plus récent, joignable depuis la machine de Gladys.
  OliveTin 2k (l'ancienne API) n'est pas pris en charge.
- Si OliveTin exige une connexion : un utilisateur local avec une `apiKey`
  pour Gladys.

**Sécurité.** OliveTin exécute des commandes shell sur son serveur. C'est
pourquoi Gladys ne lance rien tant que vous n'avez pas coché **Autoriser Gladys
à lancer les actions**, pourquoi aucun appareil de cette intégration n'est
commandable (ni assistant vocal ni appui malencontreux ne peut lancer une
commande), et pourquoi chaque bouton du widget demande une confirmation. La
vraie protection reste les permissions qu'OliveTin donne à l'utilisateur de la
clé : donnez à Gladys un utilisateur qui ne peut lancer que ce qu'il doit.

À chaque actualisation (une minute par défaut), l'intégration lit les 100
dernières exécutions (une requête), et toutes les 10 minutes les actions
elles-mêmes ; toutes les 5 secondes pendant qu'une action tourne. OliveTin
n'impose aucune limite de requêtes à son API.

## Mise en route

### 1. Préparer OliveTin

Donnez un `id:` aux actions que vous voulez dans Gladys (`id: backup_nas`) :
l'id nomme l'appareil et garde son historique si vous renommez l'action. Une
action sans id en reçoit un tiré de son titre et de sa commande, qui change
avec eux.

Si OliveTin exige une connexion (`authRequireGuestsToLogin`), créez un
utilisateur local pour Gladys avec une clé d'API, et une liste de contrôle
d'accès qui lui permet de voir (`view`), lancer (`exec`) et lire les journaux
(`logs`) des actions concernées :

```yaml
authLocalUsers:
  enabled: true
  users:
    - username: gladys
      usergroup: automation
      apiKey: '{{ .Env.OLIVETIN_GLADYS_KEY }}'
accessControlLists:
  - name: automation
    matchUsergroups: [automation]
    permissions: { view: true, exec: true, logs: true }
```

Sans connexion, Gladys agit en invité d'OliveTin, avec ses permissions. OAuth2,
les en-têtes de confiance et JWT sont faits pour les navigateurs : utilisez une
clé d'API pour Gladys.

### 2. Configurer l'intégration

Dans Gladys, ouvrez l'intégration → **Configuration** :

- **Adresse d'OliveTin** : l'adresse avec laquelle vous ouvrez OliveTin
  (`http://192.168.1.2:1337`) ; le port 1337 est ajouté à une adresse IP seule.
  Un sous-chemin derrière un proxy inverse fonctionne.
- **Clé d'API (facultative)** : l'`apiKey` de l'utilisateur, s'il y en a un.
- **Actions suivies (id)** : vide pour suivre toutes les actions affichées sur
  un tableau de bord (50 au plus), ou les id à suivre, séparés par des
  virgules. Les actions masquées (`hidden: true`) ne sont suivies que listées.
- **Autoriser Gladys à lancer les actions** : désactivé par défaut ; cochez-le
  pour utiliser l'action de scène et les boutons du widget.

Cliquez sur **Tester la connexion** : elle indique en tant que qui Gladys agit
et liste les actions des tableaux de bord avec leur id, les suivies marquées.

### 3. Ajouter les appareils

Dans l'onglet **Découverte**, un appareil par action suivie : ajoutez ceux que
vous voulez. Les déclencheurs et l'action de scène fonctionnent pour les
appareils ajoutés.

## Les appareils

Chaque action devient un appareil (modèle « OliveTin action ») avec :

| Fonctionnalité                 | Contenu                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| Dernière exécution             | Réussie, En échec, Délai dépassé, Non lancée, En cours, En file d'attente, Jamais lancée |
| Dernière exécution réussie     | 1 quand la dernière exécution qui a tourné s'est terminée avec le code 0                 |
| En cours                       | 1 pendant qu'une exécution tourne ou attend dans une file                                |
| Code retour                    | code retour de la dernière exécution qui a tourné                                        |
| Dernier lancement              | début de la dernière exécution (jour/mois hh:mm)                                         |
| Durée de la dernière exécution | en secondes                                                                              |

« Non lancée » est un lancement refusé par OliveTin : limite de fréquence,
limite de simultanéité, permission manquante ou argument invalide. Il ne masque
pas le résultat de la dernière exécution qui a tourné. Les noms suivent
**Langue des noms**, fixés à l'ajout d'un appareil.

## Tableau de bord

Le widget **Actions OliveTin** liste les actions suivies (ou celles choisies
dans ses réglages), celles en échec d'abord, avec le résultat de leur dernière
exécution, son heure et sa durée. Quand le lancement est autorisé, un bouton
**Lancer** (avec confirmation) pour les trois premières actions qui peuvent
tourner sans valeur à saisir (chaque argument a une valeur par défaut), et un
bouton **Actualiser**. Les réglages masquent les boutons Lancer ou le bouton
Actualiser.

## Scènes

### Déclencheurs

- **Une action OliveTin réussit** : une exécution d'une action suivie se
  termine avec le code retour 0, quel que soit qui l'a lancée (Gladys,
  l'interface web, un cron d'OliveTin…).
- **Une action OliveTin échoue** : une exécution échoue (code retour, délai
  dépassé) ou n'est pas lancée (limite, permission, argument).

Les deux peuvent se limiter à certaines actions, et donnent le nom de l'action,
le statut, le code retour, la durée, la fin de la sortie (500 caractères) et qui
l'a lancée. Désactivez **Transmettre la sortie aux scènes** si vos commandes
affichent des secrets.

### Actions

**Lancer une action OliveTin** lance une action suivie. **Arguments (JSON)** :
les valeurs des arguments de l'action, ex. `{"host": "web1"}` ; les valeurs par
défaut de l'action complètent le reste (OliveTin ne les applique pas lui-même
par son API). Avec **Attendre la fin**, la scène attend jusqu'à 90 secondes et
récupère le résultat : terminée, réussie, statut, code retour, durée, sortie.
Une commande en échec n'est pas une erreur de la scène : testez la sortie
**Réussie**. Un lancement refusé (non autorisé, argument inconnu, limite,
OliveTin qui ne répond pas) arrête la scène avec la raison.

### Idées de scènes

- Chaque nuit, lancer `backup_nas`, attendre la fin, et envoyer un message avec
  la sortie quand elle ne réussit pas.
- Quand une action OliveTin échoue, envoyer son nom et la fin de sa sortie sur
  Telegram.
- Quand l'alarme est activée, lancer l'action qui éteint le serveur multimédia.

## Dépannage

- **« OliveTin exige une connexion »** : collez la clé d'API d'un utilisateur
  local ; vérifiez que l'utilisateur existe et que la clé est chargée (page
  Diagnostics d'OliveTin).
- **« clé d'API inconnue d'OliveTin »** : OliveTin répond en invité ; la clé ne
  correspond à aucune `apiKey`.
- **« aucune API OliveTin 3k à cette adresse »** : mauvaise adresse, ou
  OliveTin 2k.
- **Une action manque** : elle doit être sur un tableau de bord, ou listée par
  son id (actions masquées) ; l'utilisateur de la clé doit avoir `view` dessus.
- **Heures décalées de quelques heures** : OliveTin donne ses dates sans fuseau,
  dans celui de son serveur (UTC dans son image Docker sauf si `TZ` est
  défini). L'intégration l'apprend de la première exécution qu'elle voit
  démarrer ; d'ici là, elle suppose le fuseau de Gladys.

## Limites

- Les 100 dernières exécutions d'OliveTin sont lues à chaque actualisation : si
  d'autres actions tournent plus de 100 fois entre deux, la fin d'une action
  suivie peut échapper aux déclencheurs.
- Pas de bouton d'arrêt : une exécution ne s'arrête que depuis OliveTin.
- Les actions générées par des entités sont suivies si elles sont affichées sur
  un tableau de bord ; 50 actions au plus.
- L'action de scène attend 90 secondes au plus ; une exécution plus longue est
  signalée par les déclencheurs.
- Sans lien avec OliveTin ni ses auteurs.
