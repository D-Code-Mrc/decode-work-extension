# decode-work Chrome extension

Extension Chrome (Manifest V3, v0.2.1) pour [decode-work.fr](https://decode-work.fr) :

1. **Clipper** : envoyer l'onglet courant vers decode-work
2. **Pastille Meet** : sur Google Meet, signaler le Meet à Yamada

## Prérequis

1. Compte sur [decode-work.fr](https://decode-work.fr) (ou instance locale)
2. Google Chrome (desktop)
3. Être connecté à decode-work **dans le même profil Chrome** que l'extension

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

Adresse par défaut : `https://decode-work.fr`.

Surcharge de dev, dans le popup : `http://127.0.0.1:3100` ou `http://localhost:3100`. Elle est enregistrée dans `chrome.storage.local`. Au premier lancement de la 0.2.1, une ancienne valeur localhost (défaut de la 0.2.0) est remplacée par la prod. Ensuite, la surcharge choisie dans le popup est conservée.

Tuto in-app : [Extension Chrome](https://decode-work.fr/settings/chrome-extension)

## Pastille Meet

Sur une conférence (`meet.google.com/xxx-xxxx-xxx` ou `/lookup/…`) :

- **Commencer la transcription** : envoie `{ meetUri, source: "extension", dismiss: false }` à `POST /api/v1/os/calls/meet-offer`
- **×** : même appel avec `dismiss: true` (ne plus proposer ce Meet)
- **Fermer** : cache la pastille pour cet onglet, jusqu'au rechargement de la page

L'extension ne clique pas sur les boutons Meet (sous-titres, Take notes). Lancez la transcription dans Meet vous-même.

Messages possibles sur la pastille :

- pas connecté sur decode-work.fr
- session expirée
- action refusée pour ce compte
- action pas encore disponible (route absente)
- decode-work injoignable

## Vérifier

```bash
node --test
```

Pas de test dans Chrome ici. À la main : pastille sur un vrai Meet, envoi une fois connecté, message clair si la session manque, et rechargement de l'extension après cette mise à jour.

## Licence

MIT. Voir `LICENSE`.
