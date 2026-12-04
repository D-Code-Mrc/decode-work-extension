# decode-work Chrome extension

Extension Chrome (Manifest V3, v0.3.2) pour [decode-work.fr](https://decode-work.fr) :

1. **Clipper** : envoyer l'onglet courant vers decode-work
2. **Pastille Meet** : sur Google Meet, signaler le Meet à Yamada

## Prérequis

1. Compte sur [decode-work.fr](https://decode-work.fr) (ou instance locale)
2. Google Chrome (desktop)
3. Être connecté à l'adresse enregistrée **dans le même profil Chrome** que l'extension (decode-work.fr, local, ou la preview)

La pastille et le clipper envoient leurs requêtes depuis l'extension, pour que la session Chrome soit jointe. Un onglet Meet seul ne suffit pas.

## Installer ou recharger l'extension décompressée

Branche de ce correctif : `cursor/meet-pill-prod-base-565d` (remote Origin `decode-pro/decode-work-extension`).

```bash
git fetch origin cursor/meet-pill-prod-base-565d
git checkout cursor/meet-pill-prod-base-565d
```

Puis dans Chrome :

1. Ouvrir `chrome://extensions`
2. Activer **Mode développeur**
3. **Charger l'extension non empaquetée** et choisir ce dossier
4. Si l'extension est déjà chargée : cliquer **Recharger** sur la carte « decode-work Clipper »
5. Si Chrome demande d'accepter de nouvelles autorisations, accepter. Sinon retirer l'extension et la charger à nouveau
6. Recharger l'onglet Google Meet déjà ouvert

Après un changement d'adresse dans le popup : `chrome://extensions`, **Recharger** sur la carte « decode-work Clipper », puis recharger l'onglet Meet.

Adresse par défaut : `https://decode-work.fr`.

Surcharges, dans le champ Adresse :

- dev local : `http://127.0.0.1:3100` ou `http://localhost:3100`
- preview Vercel, tant que `POST /api/v1/os/calls/meet-offer` n'est pas en prod : une origine `https://<slug>-d-code-mrc.vercel.app`

Origine seule : pas de chemin, de query, d'identifiant, ni de hash. Un autre hôte `*.vercel.app` est refusé.

Chrome ne peut pas exprimer le motif `*-d-code-mrc.vercel.app` : le joker d'hôte doit être une étiquette entière, suivie d'un point. Le manifeste déclare donc `https://*.vercel.app/*` dans `optional_host_permissions` seulement. Cet accès n'est pas accordé au chargement. Quand vous cliquez **Enregistrer l'adresse** (ou Entrée dans le champ), le popup appelle `chrome.permissions.request` pour `https://<cette-preview>/*` et rien d'autre. Acceptez la demande. Le service worker envoie ensuite le POST avec `credentials: include` : le cookie `decode_work_session` de cette preview part avec la requête. Quitter le champ ne suffit pas pour une preview qui n'est pas encore autorisée, parce que `permissions.request` exige un clic ou Entrée.

L'adresse est enregistrée dans `chrome.storage.local`. Au premier lancement de la 0.2.1, une ancienne valeur localhost (défaut de la 0.2.0) est remplacée par la prod. La 0.3.0 garde cette règle : une surcharge déjà validée (local ou preview) reste en place.

Si le popup se ferme pendant la demande Chrome, rouvrez-le et cliquez encore sur **Enregistrer l'adresse**. L'accès déjà accepté reste, et l'adresse s'enregistre.

Repassez ensuite par `chrome://extensions`, **Recharger**, puis rechargez l'onglet Meet. Le service worker redémarre avec l'accès à cette preview, et la pastille reprend le script courant.

Tuto in-app : [Extension Chrome](https://decode-work.fr/settings/chrome-extension)

## Pastille Meet

Sur une conférence (`meet.google.com/xxx-xxxx-xxx` ou `/lookup/…`) :

- **Commencer la transcription** : envoie `{ meetUri, source: "extension", dismiss: false }` à `POST /api/v1/os/calls/meet-offer`. Pendant la capture le bouton affiche **Capture en cours**. Après une interruption ou un échec, il affiche **Relancer la capture**.
- **Réduire** : glisse la pastille hors de l'écran, en bas à gauche. Une bande de 24 px à gauche la fait réapparaître. Un clic, ou Entrée au clavier, la remet en place. L'état réduit est gardé pour l'onglet. La capture continue.
- **×** (aria-label Fermer) : cache la pastille pour cet onglet, jusqu'au rechargement de la page

Après un consentement visible, l'extension active les sous-titres Meet (Activer les sous-titres / Turn on captions) s'ils ne le sont pas déjà, puis lit la région Sous-titres. Si le bouton Meet dit que les sous-titres sont éteints, la pastille le dit et indique le geste : CC en bas, ou les trois points puis Sous-titres.

Messages possibles sur la pastille :

- pas connecté sur l'adresse enregistrée
- session expirée
- action refusée pour ce compte
- action pas encore disponible (route absente)
- decode-work injoignable

## Vérifier

```bash
node --test
```

Pas de test dans Chrome ici. À la main : coller la preview, **Enregistrer l'adresse**, accepter l'accès, `chrome://extensions` puis **Recharger**, recharger l'onglet Meet, pastille une fois connecté sur cette preview.

## Licence

MIT. Voir `LICENSE`.
