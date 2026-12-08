# Serre agricole connectée — G01

Université Ibn Tofail – EST Kénitra | Master IoT | 2026–2027  
Groupe 1 : Zakaria Tahiri et Toumi Elmehdi  
Encadrant : Pr. Abdelkader Mezouari

## Projet

Surveillance du climat et du sol, irrigation à hystérésis et commande de l’ouvrant. ESP32, DHT22, BH1750 (réel), capteur de sol, relais et SG90. Supervision par MQTT.js et Vite, historique Firebase Realtime Database.

## Simulation

[Projet Wokwi](https://wokwi.com/projects/482315594412683265). Le dossier `wokwi/` contient le lien ; les fichiers définitifs de simulation restent à ajouter.

## Organisation

- `firmware/` : firmware réel Arduino et modèle de configuration sans secrets.
- `dashboard-wokwi/` et `dashboard-reel/` : sources Vite.
- `mosquitto/` : configuration Windows et ACL.
- `firebase/` : règles Realtime Database anonymisées.
- `documentation/` : versions de travail du dossier de conception, du rapport, du cahier de tests et des schémas.

## Installation

1. Firmware : installer Arduino-ESP32 et les bibliothèques MQTT (arduino-mqtt), DHT, BH1750, ESP32Servo et FirebaseESP32 utilisées dans le sketch. Copier `secrets.example.h` en `secrets.h` et renseigner localement les paramètres et le certificat CA. Ne jamais publier `secrets.h`.
2. Broker : adapter les chemins de `mosquitto.conf` ; générer localement les mots de passe et certificats. Ports 1883 (MQTT), 8883 (TLS), 9001 (WS), 9002 (WSS). Restreindre au LAN, ne pas exposer le broker à Internet.
3. Dashboard : compléter localement les paramètres Firebase dans `src/main.js` ; pour le réel, configurer l’adresse WSS du broker et le compte dashboard. Les identifiants MQTT utilisés dans un navigateur restent accessibles au client : utiliser un compte dédié, limité par ACL, et ne pas publier le mot de passe.
4. Dans le dossier du dashboard choisi, exécuter :

```sh
npm install
npm run dev
```

Ouvrir http://localhost:5173.

5. Firebase : remplacer les UID fictifs des règles par ceux des comptes dédiés, puis déployer les règles dans la base verrouillée.

## MQTT et stockage

Racine : `iotm/g01/serre/node1/`. Sujets : `tele/climate`, `state/actuators`, `status/availability`, `evt/alarm`, `cmd/pump`, `cmd/vent`, `cmd/mode`, `cfg`. Firebase : `/sites/serre/node1/`.

## État de validation

Les sources sont celles transmises, avec paramètres de connexion anonymisés et séparés pour le firmware. La compilation et les essais matériels n’ont pas été réalisés dans le cadre de cette préparation du dépôt. La lecture DHT22 du firmware réel, le protocole HTTP/REST météo, les preuves de tests et les fichiers définitifs de simulation restent à vérifier ou compléter. Les documents sont provisoires et ne constituent pas des preuves de réussite des essais.
