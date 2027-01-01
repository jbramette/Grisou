# Grisou

Jeu de déduction au laser, en ligne, de 1 à 6 joueurs. Création originale : nom, gemmes, mélanges de lumière, visuels et sons.

![Une partie en cours : le plan de la mine adverse, les lasers tracés et la liste des tirs](docs/partie.jpg)

## Aperçu

**Accueil** : ouvrir une galerie, avec ou sans mot de passe, ou en rejoindre une.

![Écran d'accueil avec le formulaire de création et les galeries ouvertes](docs/accueil.jpg)

**Placement** : cacher ses gemmes à la souris ou au clavier, et tester sa mine avec des tirs d'essai.

![Grille de placement avec les sept gemmes posées et quatre tirs d'essai](docs/placement.jpg)

**Fin de partie** : la vraie mine et le trajet réel des lasers sont révélés.

![Écran de victoire avec la mine adverse révélée](docs/victoire.jpg)

## Lancer

    npm install
    npm start        # http://localhost:3000, ou PORT=8080 npm start
    npm test

- **Même réseau** : vos amis ouvrent `http://<votre-adresse-locale>:3000`.
- **Par Internet** : hébergez le dossier sur un service Node.js qui accepte les WebSockets (commande `npm start`, variable `PORT`), de préférence en HTTPS. Une seule instance : les parties vivent en mémoire et disparaissent au redémarrage.

## Anti-triche

Les mines restent sur le serveur. Un tir renvoie seulement l'entrée, la sortie et la couleur, jamais le trajet ; la mine visée n'est envoyée qu'à la fin. Le trajet affiché pendant la partie est calculé par le navigateur à partir du plan du joueur. Tout ce qui part vers un client passe par `viewFor()` dans `server.js`.

## Fichiers

- `server.js` : galeries, tours, arbitrage
- `public/js/engine.js` : gemmes, placement, trajet des lasers (partagé)
- `public/js/board.js` : plateau et édition
- `public/js/main.js` : écrans
- `public/js/gems.js`, `audio.js`, `fx.js` : dessin, sons, effets
