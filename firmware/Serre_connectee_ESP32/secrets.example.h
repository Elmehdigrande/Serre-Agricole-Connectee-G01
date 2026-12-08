#pragma once

// Copier vers secrets.h (local uniquement).
const char* WIFI_HOME_SSID = "YOUR_WIFI_SSID";
const char* WIFI_HOME_PASSWORD = "YOUR_WIFI_PASSWORD";

const char* WIFI_HOTSPOT_SSID = "YOUR_SECOND_WIFI_SSID";
const char* WIFI_HOTSPOT_PASSWORD = "YOUR_SECOND_WIFI_PASSWORD";

// Identifiants Mosquitto.
const char* MQTT_USER = "TO_FILL";
const char* MQTT_PASSWORD = "TO_FILL";

// Adresse du broker selon le réseau Wi-Fi utilisé.
const char* MQTT_BROKER_HOME = "TO_FILL";
const char* MQTT_BROKER_HOTSPOT = "TO_FILL";
const int MQTT_PORT = 8883;

// Certificat public de l'autorité SmartGreenhouse-Root-CA.
static const char ROOT_CA[] PROGMEM = R"CA(
-----BEGIN CERTIFICATE-----
****TO_FILL****
-----END CERTIFICATE-----
)CA";

#define FIREBASE_API_KEY "TO_FILL"
#define FIREBASE_DATABASE_URL "TO_FILL"

#define FIREBASE_EMAIL "TO_FILL"
#define FIREBASE_PASSWORD "TO_FILL"

