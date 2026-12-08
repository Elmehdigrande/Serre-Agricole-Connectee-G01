#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <MQTT.h>
#include <DHT.h>
#include <BH1750.h>
#include <ESP32Servo.h>
#include <time.h>

#include <FirebaseESP32.h>
#include <addons/TokenHelper.h>

// ==================================================
// WIFI
// ==================================================

#include "secrets.h"

// ==================================================
// MQTT
// ==================================================

const char* ROOT = "iotm/g01/serre/node1/";

const char* TOPIC_AVAILABILITY = "iotm/g01/serre/node1/status/availability";
const char* TOPIC_CLIMATE = "iotm/g01/serre/node1/tele/climate";
const char* TOPIC_STATE = "iotm/g01/serre/node1/state/actuators";
const char* TOPIC_PUMP = "iotm/g01/serre/node1/cmd/pump";
const char* TOPIC_VENT = "iotm/g01/serre/node1/cmd/vent";
const char* TOPIC_MODE = "iotm/g01/serre/node1/cmd/mode";
const char* TOPIC_ALARM = "iotm/g01/serre/node1/evt/alarm";
const char* TOPIC_CONFIG = "iotm/g01/serre/node1/cfg";

// ==================================================
// FIREBASE
// ==================================================

const char* FIREBASE_PATH = "/sites/serre/node1";

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

bool firebaseInitialized = false;

// Firebase timers
unsigned long lastFirebaseMeasure = 0;
unsigned int climateCount = 0;
const unsigned long FIREBASE_MEASURE_INTERVAL = 60000UL;

  // ==================================================
  // FIREBASE EVENT QUEUE - S6
  // ==================================================

#define MAX_PENDING_EVENTS 20

struct PendingEvent {
  char type[48];
  bool active;
};

PendingEvent pendingEvents[MAX_PENDING_EVENTS];

int eventQueueHead = 0;
int eventQueueCount = 0;

unsigned long lastFirebaseEventAttempt = 0;
const unsigned long FIREBASE_EVENT_RETRY_INTERVAL = 2000UL;

// ==================================================
// PINS
// ==================================================

#define DHT_PIN 15
#define DHT_TYPE DHT22

#define SOIL_PIN 34

#define I2C_SDA 21
#define I2C_SCL 22

#define RELAY_PIN 26
#define SERVO_PIN 2

#define RELAY_ACTIVE_LEVEL LOW
#define RELAY_INACTIVE_LEVEL HIGH

// ==================================================
// CONFIGURATION
// ==================================================

int SOIL_LOW_THRESHOLD = 20;
int SOIL_HIGH_THRESHOLD = 45;

// À calibrer avec ton capteur réel
const int SOIL_DRY_RAW = 3000;
const int SOIL_WET_RAW = 1200;

float TEMP_MIN = 18.0;
float TEMP_MAX = 33.0;

// TEST: 1 minute ON, 2 minutes pause.
// FINAL: 5 minutes ON, 10 minutes pause.
const unsigned long PUMP_MAX_RUNTIME = 5UL * 60UL * 1000UL;
const unsigned long PUMP_PAUSE_TIME = 10UL * 60UL * 1000UL;

const unsigned long SENSOR_INTERVAL = 2000UL;
const unsigned long PUBLISH_INTERVAL = 30000UL;
const unsigned long RECONNECT_INTERVAL = 5000UL;
const unsigned long SOIL_VERIFY_DELAY = 10000UL;

// ==================================================
// OBJECTS
// ==================================================

DHT dht(DHT_PIN, DHT_TYPE);
Servo windowServo;
BH1750 lightMeter;

WiFiClientSecure espClient;
MQTTClient mqtt(512);

// Gestion des deux réseaux Wi-Fi.
int currentWiFiNetwork = 0; // 0 = maison, 1 = hotspot
bool wifiAttemptStarted = false;
unsigned long wifiAttemptStartedAt = 0;
const unsigned long WIFI_CONNECT_TIMEOUT = 15000UL;

int mqttFailureCount = 0;
const int MQTT_FAILURES_BEFORE_WIFI_SWITCH = 3;

const char* activeBroker = nullptr;

// ==================================================
// SYSTEM STATES
// ==================================================

bool pumpOn = false;
bool autoMode = true;

bool soilValid = false;
int validSensorCycles = 0;

int ventPercent = 0;

float temperature = 0;
float humidity = 0;

int soilPercent = 0;

float lightLux = 0;
String lightStatus = "UNKNOWN";

bool bh1750Valid = false;

//50 lux est une valeur initiale à ajuster
const float DAY_NIGHT_THRESHOLD_LUX = 50.0;

bool dhtValid = false;

// IMPORTANT: prevents pump activation before first reading.
bool sensorsInitialized = false;

// ==================================================
// TIMERS
// ==================================================

unsigned long lastSensorRead = 0;
unsigned long lastPublish = 0;

unsigned long lastWiFiReconnectAttempt = 0;
unsigned long lastMQTTReconnectAttempt = 0;

unsigned long pumpStartedAt = 0;
unsigned long cooldownStartedAt = 0;

bool irrigationCooldown = false;

bool ntpConfigured = false;

// ==================================================
// ALARMS
// ==================================================

int consecutiveDHTErrors = 0;

bool temperatureAlarmActive = false;
bool dhtAlarmActive = false;
bool drySoilAfterIrrigationAlarmActive = false;

bool soilVerificationPending = false;
unsigned long irrigationCompletedAt = 0;

// ==================================================
// FIREBASE MEASUREMENT AVERAGES
// ==================================================

float sumTemperature = 0;
float sumHumidity = 0;
float sumSoil = 0;
float sumLux = 0;

int validDHTSamples = 0;
int totalSamples = 0;

// ==================================================
// NTP
// ==================================================

void configureNTP() {
  if (ntpConfigured) return;

  Serial.println("Configuring NTP...");

  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

  ntpConfigured = true;
}

unsigned long getRealTimestamp() {
  time_t now = time(nullptr);

  if (now < 1700000000) return 0;

  return (unsigned long)now;
}

// ==================================================
// FIREBASE INITIALIZATION
// ==================================================

void initializeFirebase() {

  if (firebaseInitialized) return;

  if (WiFi.status() != WL_CONNECTED) return;

  Serial.println("Initializing Firebase...");

  config.api_key = FIREBASE_API_KEY;
  config.database_url = FIREBASE_DATABASE_URL;

  auth.user.email = FIREBASE_EMAIL;
  auth.user.password = FIREBASE_PASSWORD;

  config.token_status_callback = tokenStatusCallback;

  // SSL buffer configuration
  fbdo.setBSSLBufferSize(4096, 1024);
  fbdo.setResponseSize(4096);

  config.timeout.socketConnection = 15000;
  config.timeout.serverResponse = 15000;

  Firebase.begin(&config, &auth);

  Firebase.reconnectWiFi(true);

  firebaseInitialized = true;

  Serial.println("Firebase initialized.");
}

// ==================================================
// FIREBASE EVENT QUEUE
// ==================================================

void publishFirebaseEvent(
  const char* eventType,
  bool active
  ) {

  // Vérifier si la file est pleine
  if (eventQueueCount >= MAX_PENDING_EVENTS) {

    Serial.println("WARNING: Firebase event queue FULL!");
    Serial.print("Event lost: ");
    Serial.println(eventType);

    return;
  }

  // Calculer la prochaine position
  int index =
    (eventQueueHead + eventQueueCount) % MAX_PENDING_EVENTS;

  // Enregistrer l'événement
  strncpy(
    pendingEvents[index].type,
    eventType,
    sizeof(pendingEvents[index].type) - 1
  );

  pendingEvents[index].type[
    sizeof(pendingEvents[index].type) - 1
  ] = '\0';

  pendingEvents[index].active = active;

  eventQueueCount++;

  Serial.print("Firebase event queued: ");
  Serial.println(eventType);

  Serial.print("Pending events: ");
  Serial.println(eventQueueCount);
}

// ==================================================
// PROCESS PENDING FIREBASE EVENTS
// ==================================================

void processPendingFirebaseEvents() {

  // Rien à envoyer
  if (eventQueueCount == 0) return;

  // Vérifier la connexion Firebase
  if (!firebaseInitialized || !Firebase.ready()) {
    return;
  }

  // Attendre entre deux tentatives
  unsigned long now = millis();

  if (
    now - lastFirebaseEventAttempt <
    FIREBASE_EVENT_RETRY_INTERVAL
  ) {
    return;
  }

  lastFirebaseEventAttempt = now;

  // Lire le premier événement
  PendingEvent event = pendingEvents[eventQueueHead];

  FirebaseJson json;

  // Timestamp généré par Firebase lors de l'enregistrement
  json.set("ts/.sv", "timestamp");

  json.set("type", event.type);
  json.set("active", event.active);

  Serial.print("Sending pending event: ");
  Serial.println(event.type);

  bool success = Firebase.pushJSON(
    fbdo,
    String(FIREBASE_PATH) + "/events",
    json
  );

  if (success) {

    Serial.println("Pending event successfully saved.");

    // Retirer uniquement après confirmation
    eventQueueHead =
      (eventQueueHead + 1) % MAX_PENDING_EVENTS;

    eventQueueCount--;

    Serial.print("Remaining events: ");
    Serial.println(eventQueueCount);

  } else {

    Serial.print("Firebase event error: ");
    Serial.println(fbdo.errorReason());

    // L'événement reste dans la file.
    // Il sera réessayé ultérieurement.
  }
}


// ==================================================
// FIREBASE ACTUATOR STATE
// ==================================================

void publishFirebaseState() {

  if (!Firebase.ready()) return;

  FirebaseJson json;

  json.set("mode", autoMode ? "AUTO" : "MANUAL");
  json.set("pump", pumpOn);
  json.set("vent_pct", ventPercent);
  json.set("ts", (int)getRealTimestamp());

  bool success = Firebase.setJSON(
    fbdo,
    String(FIREBASE_PATH) + "/state",
    json
  );

  if (success) {
    Serial.println("Firebase state updated.");
  } else {
    Serial.print("Firebase state error: ");
    Serial.println(fbdo.errorReason());
  }
}

// ==================================================
// FIREBASE MEASUREMENTS
// Average every minute
// ==================================================

void publishFirebaseMeasures() {


  Serial.println("===== FIREBASE MEASURES =====");

  Serial.print("Firebase ready: ");
  Serial.println(Firebase.ready() ? "YES" : "NO");

  Serial.print("Timestamp: ");
  Serial.println(getRealTimestamp());

  Serial.print("Measurement count: ");
  Serial.println(climateCount);

  Serial.println("=============================");


  if (totalSamples == 0) return;

  if (!Firebase.ready()) {
    Serial.println("Firebase unavailable: measurement skipped.");
    return;
  }

  if (validDHTSamples == 0) {
    Serial.println("Firebase: no valid DHT samples.");
    return;
  }

  unsigned long timestamp = getRealTimestamp();

  if (timestamp == 0) {
    Serial.println("Firebase: waiting for NTP time.");
    return;
  }

  FirebaseJson json;

  json.set("ts", (int)timestamp);

  json.set("temp", sumTemperature / validDHTSamples);
  json.set("hum", sumHumidity / validDHTSamples);

  json.set("soil", sumSoil / totalSamples);
  if (bh1750Valid) {
  json.set("lux", sumLux / totalSamples);
  }

  bool success = Firebase.pushJSON(
    fbdo,
    String(FIREBASE_PATH) + "/measures",
    json
  );

  if (success) {

    Serial.println("Firebase measurement saved.");

    // Reset averages only after successful publication.
    sumTemperature = 0;
    sumHumidity = 0;
    sumSoil = 0;
    sumLux = 0;

    validDHTSamples = 0;
    totalSamples = 0;

  } else {

    Serial.print("Firebase measurement error: ");
    Serial.println(fbdo.errorReason());
  }
}

// ==================================================
// MQTT ACTUATOR STATE
// ==================================================

void publishState() {

  char payload[150];

  snprintf(
    payload,
    sizeof(payload),
    "{\"mode\":\"%s\",\"pump\":%s,\"vent_pct\":%d}",
    autoMode ? "AUTO" : "MANUAL",
    pumpOn ? "true" : "false",
    ventPercent
  );

  if (mqtt.connected()) {

    mqtt.publish(TOPIC_STATE, payload, true, 1);

    Serial.print("MQTT actuator state: ");
    Serial.println(payload);
  }

  // Firebase update is independent of MQTT.
  publishFirebaseState();
}

// ==================================================
// ALARM PUBLICATION
// ==================================================

void publishAlarm(const char* alarmType, bool active) {

  char payload[150];

  snprintf(
    payload,
    sizeof(payload),
    "{\"type\":\"%s\",\"active\":%s,\"ts\":%lu}",
    alarmType,
    active ? "true" : "false",
    getRealTimestamp()
  );

  if (mqtt.connected()) {
    mqtt.publish(TOPIC_ALARM, payload, false, 1);
  }

  Serial.print("Alarm: ");
  Serial.println(payload);

  publishFirebaseEvent(alarmType, active);
}

// ==================================================
// ALARM MANAGEMENT
// ==================================================

void checkAlarms() {

  // Temperature alarm
  if (dhtValid) {

    bool newAlarm =
      (temperature < TEMP_MIN || temperature > TEMP_MAX);

    if (newAlarm != temperatureAlarmActive) {

      temperatureAlarmActive = newAlarm;

      publishAlarm(
        "TEMPERATURE_OUT_OF_RANGE",
        temperatureAlarmActive
      );
    }
  }

  // DHT22 failure
  if (dhtValid) {
    consecutiveDHTErrors = 0;
  } else {
    consecutiveDHTErrors++;
  }

  bool newDHTAlarm = consecutiveDHTErrors >= 3;

  if (newDHTAlarm != dhtAlarmActive) {

    dhtAlarmActive = newDHTAlarm;

    publishAlarm("DHT22_FAILURE", dhtAlarmActive);
  }

  // Soil verification after irrigation
  if (
    soilVerificationPending &&
    millis() - irrigationCompletedAt >= SOIL_VERIFY_DELAY
  ) {

    soilVerificationPending = false;

    if (soilPercent < SOIL_LOW_THRESHOLD) {

      if (!drySoilAfterIrrigationAlarmActive) {

        drySoilAfterIrrigationAlarmActive = true;

        publishAlarm("DRY_SOIL_AFTER_IRRIGATION", true);
      }

    } else {

      Serial.println("Soil moisture sufficient after irrigation.");
    }
  }

  // Resolve dry soil alarm
  if (
    drySoilAfterIrrigationAlarmActive &&
    soilPercent >= SOIL_LOW_THRESHOLD
  ) {

    drySoilAfterIrrigationAlarmActive = false;

    publishAlarm("DRY_SOIL_AFTER_IRRIGATION", false);
  }
}

// ==================================================
// PUMP COOLDOWN
// ==================================================

bool isPumpCooldownActive() {

  if (!irrigationCooldown) return false;

  if (millis() - cooldownStartedAt >= PUMP_PAUSE_TIME) {

    irrigationCooldown = false;

    Serial.println("Mandatory pump pause completed.");

    return false;
  }

  return true;
}

// ==================================================
// PUMP CONTROL
// ==================================================

void setPump(bool state) {

  // Never start pump before first sensor reading.
  if (state && !sensorsInitialized) {

    Serial.println("Pump start refused: sensors not initialized.");

    return;
  }

  if (state && isPumpCooldownActive()) {

    Serial.println("Pump start refused: mandatory pause active.");

    return;
  }

  if (pumpOn == state) return;

  pumpOn = state;

  digitalWrite(RELAY_PIN, pumpOn ? RELAY_ACTIVE_LEVEL : RELAY_INACTIVE_LEVEL);

  if (pumpOn) {

    pumpStartedAt = millis();

    Serial.println("PUMP ON");

    publishFirebaseEvent("IRRIGATION_START", true);

  } else {

    Serial.println("PUMP OFF");

    publishFirebaseEvent("IRRIGATION_END", false);

    soilVerificationPending = true;
    irrigationCompletedAt = millis();
  }

  publishState();
}

// ==================================================
// PUMP MAXIMUM RUNTIME
// ==================================================

void checkPumpRuntime() {

  if (!pumpOn) return;

  if (millis() - pumpStartedAt >= PUMP_MAX_RUNTIME) {

    Serial.println("MAXIMUM PUMP RUNTIME REACHED!");

    setPump(false);

    irrigationCooldown = true;
    cooldownStartedAt = millis();

    Serial.println("Mandatory pump pause activated.");
  }
}

// ==================================================
// AUTOMATIC IRRIGATION
// ==================================================

void controlAutomaticIrrigation() {

  if (!sensorsInitialized) return;

  if (!autoMode) return;

  if (isPumpCooldownActive()) return;

  if (!pumpOn && soilPercent < SOIL_LOW_THRESHOLD) {

    Serial.println("Soil dry: automatic pump ON");

    setPump(true);
  }

  else if (pumpOn && soilPercent > SOIL_HIGH_THRESHOLD) {

    Serial.println("Soil humidity sufficient: pump OFF");

    setPump(false);
  }
}

// ==================================================
// VENTILATION
// ==================================================

void setVent(int percentage) {

  ventPercent = constrain(percentage, 0, 100);

  int angle = map(ventPercent, 0, 100, 0, 125);

  windowServo.write(angle);

  Serial.print("Window opening: ");
  Serial.print(ventPercent);
  Serial.println("%");

  publishState();
}

void controlAutomaticVentilation() {

  if (!sensorsInitialized) return;

  if (!autoMode || !dhtValid) return;

  int targetVent = 0;

  if (temperature > TEMP_MAX) {

    targetVent = 100;

  } else if (lightStatus == "NIGHT") {

    targetVent = 0;

  } else if (temperature <= TEMP_MIN) {

    targetVent = 0;

  } else {

    float percentage =
      ((temperature - TEMP_MIN) /
      (TEMP_MAX - TEMP_MIN)) * 100.0;

    targetVent = (int)round(percentage);
  }

  targetVent = constrain(targetVent, 0, 100);

  if (targetVent != ventPercent) {

    setVent(targetVent);
  }
}

// ==================================================
// CONFIGURATION VALIDATION
// ==================================================

bool getJsonNumber(
  const char* json,
  const char* key,
  float* result
) {

  char searchKey[40];

  snprintf(searchKey, sizeof(searchKey), "\"%s\"", key);

  const char* position = strstr(json, searchKey);

  if (position == nullptr) return false;

  position = strchr(position, ':');

  if (position == nullptr) return false;

  position++;

  while (*position == ' ' || *position == '\t') {
    position++;
  }

  char* endPtr;

  float value = strtof(position, &endPtr);

  if (position == endPtr || !isfinite(value)) {
    return false;
  }

  while (*endPtr == ' ' || *endPtr == '\t') {
    endPtr++;
  }

  if (*endPtr != ',' && *endPtr != '}') {
    return false;
  }

  *result = value;

  return true;
}

void processConfiguration(const char* message) {

  float soilLow, soilHigh, tempMin, tempMax;

  bool validFields =
    getJsonNumber(message, "soil_min", &soilLow) &&
    getJsonNumber(message, "soil_max", &soilHigh) &&
    getJsonNumber(message, "temp_min", &tempMin) &&
    getJsonNumber(message, "temp_max", &tempMax);

  if (!validFields) {

    Serial.println("Invalid configuration fields.");

    return;
  }

  if (
    soilLow < 0 || soilLow > 100 ||
    soilHigh < 0 || soilHigh > 100 ||
    soilLow >= soilHigh
  ) {

    Serial.println("Invalid soil thresholds.");

    return;
  }

  if (
    tempMin < -30 || tempMin > 70 ||
    tempMax < -30 || tempMax > 70 ||
    tempMin >= tempMax
  ) {

    Serial.println("Invalid temperature thresholds.");

    return;
  }

  SOIL_LOW_THRESHOLD = (int)soilLow;
  SOIL_HIGH_THRESHOLD = (int)soilHigh;

  TEMP_MIN = tempMin;
  TEMP_MAX = tempMax;

  Serial.println("Configuration accepted.");

  controlAutomaticVentilation();
}

// ==================================================
// MQTT COMMANDS
// ==================================================

void processCommand(const char* topic, const char* message) {

  Serial.print("Received topic: ");
  Serial.println(topic);

  Serial.print("Received message: ");
  Serial.println(message);

  if (strcmp(topic, TOPIC_CONFIG) == 0) {

    processConfiguration(message);

    return;
  }

  if (strcmp(topic, TOPIC_PUMP) == 0) {

    if (autoMode) {

      Serial.println("Pump command rejected: AUTO mode.");

      return;
    }

    if (strcmp(message, "ON") == 0) {

      setPump(true);

    } else if (strcmp(message, "OFF") == 0) {

      setPump(false);

    } else {

      Serial.println("Invalid pump command.");
    }
  }

  else if (strcmp(topic, TOPIC_VENT) == 0) {

    if (autoMode) {

      Serial.println("Vent command rejected: AUTO mode.");

      return;
    }

    char* endPtr;

    long percentage = strtol(message, &endPtr, 10);

    if (
      message[0] != '\0' &&
      *endPtr == '\0' &&
      percentage >= 0 &&
      percentage <= 100
    ) {

      setVent((int)percentage);

    } else {

      Serial.println("Invalid ventilation percentage.");
    }
  }

  else if (strcmp(topic, TOPIC_MODE) == 0) {

    if (strcmp(message, "AUTO") == 0) {

      autoMode = true;

      Serial.println("AUTO mode selected.");

      publishState();

    } else if (strcmp(message, "MANUAL") == 0) {

      autoMode = false;

      Serial.println("MANUAL mode selected.");

      publishState();

    } else {

      Serial.println("Invalid mode.");
    }
  }
}

// ==================================================
// MQTT CALLBACK
// ==================================================

#define MQTT_COMMAND_QUEUE_SIZE 5

struct PendingMQTTCommand {
  char topic[128];
  char payload[256];
};

PendingMQTTCommand mqttCommandQueue[MQTT_COMMAND_QUEUE_SIZE];

int mqttCommandHead = 0;
int mqttCommandCount = 0;

void callback(String &topic, String &payload) {

  if (mqttCommandCount >= MQTT_COMMAND_QUEUE_SIZE) {
    Serial.println("MQTT command queue full.");
    return;
  }

  if (topic.length() >= sizeof(mqttCommandQueue[0].topic) ||
      payload.length() >= sizeof(mqttCommandQueue[0].payload)) {
    Serial.println("MQTT command too long.");
    return;
  }

  int tail = (mqttCommandHead + mqttCommandCount)
             % MQTT_COMMAND_QUEUE_SIZE;

  topic.toCharArray(
    mqttCommandQueue[tail].topic,
    sizeof(mqttCommandQueue[tail].topic)
  );

  payload.toCharArray(
    mqttCommandQueue[tail].payload,
    sizeof(mqttCommandQueue[tail].payload)
  );

  mqttCommandCount++;
}

void processPendingMQTTCommands() {

  while (mqttCommandCount > 0) {

    PendingMQTTCommand command =
      mqttCommandQueue[mqttCommandHead];

    mqttCommandHead =
      (mqttCommandHead + 1) % MQTT_COMMAND_QUEUE_SIZE;

    mqttCommandCount--;

    processCommand(command.topic, command.payload);
  }
}

// ==================================================
// WIFI
// ==================================================

const char* getCurrentSSID() {
  return (currentWiFiNetwork == 0)
    ? WIFI_HOME_SSID
    : WIFI_HOTSPOT_SSID;
}

const char* getCurrentWiFiPassword() {
  return (currentWiFiNetwork == 0)
    ? WIFI_HOME_PASSWORD
    : WIFI_HOTSPOT_PASSWORD;
}

void beginCurrentWiFiAttempt() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, false);

  Serial.print("Connecting to ");
  Serial.println(currentWiFiNetwork == 0 ? "home Wi-Fi..." : "phone hotspot...");

  WiFi.begin(getCurrentSSID(), getCurrentWiFiPassword());

  wifiAttemptStarted = true;
  wifiAttemptStartedAt = millis();
}

void switchToNextWiFiNetwork(const char* reason) {
  Serial.print("Switching Wi-Fi network: ");
  Serial.println(reason);

  mqtt.disconnect();
  WiFi.disconnect(false, false);

  currentWiFiNetwork = (currentWiFiNetwork + 1) % 2;
  mqttFailureCount = 0;

  beginCurrentWiFiAttempt();
}

void connectWiFi() {
  currentWiFiNetwork = 0; // Essayer d'abord le Wi-Fi de la maison.
  beginCurrentWiFiAttempt();
}

// Choisit l'adresse IP du PC selon le sous-réseau obtenu par l'ESP32.
bool configureBrokerForCurrentNetwork() {
  IPAddress localIP = WiFi.localIP();

  if (localIP[0] == 192 && localIP[1] == 168 && localIP[2] == 1) {
    activeBroker = MQTT_BROKER_HOME;
  } else if (localIP[0] == 10 && localIP[1] == 194 && localIP[2] == 230) {
    activeBroker = MQTT_BROKER_HOTSPOT;
  } else {
    Serial.print("Unknown local network IP: ");
    Serial.println(localIP);
    return false;
  }

  mqtt.setHost(activeBroker, MQTT_PORT);

  Serial.print("Selected local Mosquitto broker: ");
  Serial.println(activeBroker);

  return true;
}

// ==================================================
// MQTT CONNECTION
// ==================================================

void connectMQTT() {

  if (mqtt.connected()) return;

  if (getRealTimestamp() == 0) {
    Serial.println("Waiting for NTP time before MQTT/TLS...");
    return;
  }

  if (!configureBrokerForCurrentNetwork()) {
    mqttFailureCount++;

    if (mqttFailureCount >= MQTT_FAILURES_BEFORE_WIFI_SWITCH) {
      switchToNextWiFiNetwork("unsupported local subnet");
    }

    return;
  }

  String clientId = "g01-serre-";
  clientId += String((uint32_t)esp_random(), HEX);

  // LWT : QoS 1, retained.
  mqtt.setWill(TOPIC_AVAILABILITY, "offline", true, 1);

  bool connected = mqtt.connect(
    clientId.c_str(),
    MQTT_USER,
    MQTT_PASSWORD
  );

  if (connected) {

    mqttFailureCount = 0;
    Serial.println("MQTT/TLS connected!");

    mqtt.subscribe(TOPIC_PUMP, 1);
    mqtt.subscribe(TOPIC_VENT, 1);
    mqtt.subscribe(TOPIC_MODE, 1);
    mqtt.subscribe(TOPIC_CONFIG, 1);

    // Availability : QoS 1, retained.
    mqtt.publish(TOPIC_AVAILABILITY, "online", true, 1);

    publishState();

  } else {

    mqttFailureCount++;

    Serial.print("MQTT/TLS failed, error: ");
    Serial.println(mqtt.lastError());

    if (mqttFailureCount >= MQTT_FAILURES_BEFORE_WIFI_SWITCH) {
      switchToNextWiFiNetwork(
        "Mosquitto unreachable or MQTT/TLS connection failed"
      );
    }
  }
}

// ==================================================
// SENSOR READING
// ==================================================

void sampleSensors() {

  int soilRaw = analogRead(SOIL_PIN);

  soilValid =
    soilRaw >= min(SOIL_DRY_RAW, SOIL_WET_RAW) - 300 &&
    soilRaw <= max(SOIL_DRY_RAW, SOIL_WET_RAW) + 300;

  if (soilValid) {
    soilPercent = map(
      soilRaw,
      SOIL_DRY_RAW,
      SOIL_WET_RAW,
      0,
      100
    );

    soilPercent = constrain(soilPercent, 0, 100);
  } else {
    Serial.println("Soil sensor invalid!");
  }

  soilPercent = map(
    soilRaw,
    SOIL_DRY_RAW,
    SOIL_WET_RAW,
    0,
    100
  );

  soilPercent = constrain(soilPercent, 0, 100);

  // BH1750 luminosity reading
  if (bh1750Valid) {

    float measuredLux = lightMeter.readLightLevel();

    if (isfinite(measuredLux) && measuredLux >= 0) {

      lightLux = measuredLux;

      lightStatus =
        (lightLux > DAY_NIGHT_THRESHOLD_LUX)
        ? "DAY"
        : "NIGHT";

    } else {

      Serial.println("BH1750 read error.");

    }

  } else {

    lightStatus = "UNKNOWN";

  }

  if (dhtValid && soilValid) {
  validSensorCycles++;
  } else {
    validSensorCycles = 0;
  }

  sensorsInitialized = (validSensorCycles >= 3);

  if (!sensorsInitialized && pumpOn) {
    Serial.println("Safety stop: invalid sensors!");
    setPump(false);
  }

  // Firebase averages
  sumSoil += soilPercent;
  
  if (bh1750Valid) {
  sumLux += lightLux;
  }

  totalSamples++;

  if (dhtValid) {

    sumTemperature += temperature;
    sumHumidity += humidity;

    validDHTSamples++;
  }

  // Serial monitor
  Serial.println("----- MEASUREMENTS -----");

  if (dhtValid) {

    Serial.print("Temperature: ");
    Serial.println(temperature);

    Serial.print("Humidity: ");
    Serial.println(humidity);

  } else {

    Serial.println("DHT22 invalid.");
  }

  Serial.print("Soil: ");
  Serial.println(soilPercent);

  Serial.print("Light: ");
  Serial.println(lightStatus);

  if (bh1750Valid) {

    Serial.print("Luminosity: ");
    Serial.print(lightLux);
    Serial.println(" lux");

  } else {

    Serial.println("BH1750 unavailable.");

  }
}

// ==================================================
// MQTT CLIMATE PUBLICATION
// ==================================================

void publishClimate() {

  if (!mqtt.connected() || !sensorsInitialized) return;

  unsigned long timestamp = getRealTimestamp();

  String payload = "{";

  payload += "\"ts\":";
  payload += String(timestamp);
  payload += ",";

  if (dhtValid) {

    payload += "\"temp\":";
    payload += String(temperature, 1);
    payload += ",";

    payload += "\"hum\":";
    payload += String(humidity, 1);
    payload += ",";

  } else {

    payload += "\"temp\":null,";
    payload += "\"hum\":null,";
  }

  payload += "\"soil\":";
  payload += String(soilPercent);
  payload += ",";

  payload += "\"lux\":";

  if (bh1750Valid) {
    payload += String(lightLux, 1);
  } else {
    payload += "null";
  }

  payload += ",";
  payload += "\"light_status\":\"";
  payload += lightStatus;
  payload += "\"";

  payload += "}";

  if (mqtt.publish(TOPIC_CLIMATE, payload.c_str(), false, 0)) {

    Serial.println("MQTT climate publication:");
    Serial.println(payload);

  } else {

    Serial.println("MQTT climate publication failed.");
  }
}

// ==================================================
// SETUP
// ==================================================

void setup() {

  Serial.begin(115200);

  // I2C initialization
  Wire.begin(I2C_SDA, I2C_SCL);

  // BH1750 initialization
  if (lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE)) {

    bh1750Valid = true;

    Serial.println("BH1750 initialized.");

  } else {

    bh1750Valid = false;

    Serial.println("BH1750 initialization FAILED!");
  }

  // PUMP: keep OFF at startup.
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, RELAY_INACTIVE_LEVEL);

  // Sensors
  analogReadResolution(12);

  dht.begin();

  // Servo
  windowServo.setPeriodHertz(50);

  windowServo.attach(SERVO_PIN, 500, 2400);

  windowServo.write(0);

  ventPercent = 0;

  // TLS: validation du certificat du broker avec notre CA.
  espClient.setCACert(ROOT_CA);

  // MQTT
  mqtt.begin(espClient);
  mqtt.onMessage(callback);

  mqtt.setOptions(60, true, 10000);

  // WiFi
  connectWiFi();

  Serial.println("System initialized.");
  Serial.println("Pump is OFF until the first sensor reading.");
}

// ==================================================
// MAIN LOOP
// ==================================================

void loop() {

  unsigned long now = millis();

  // ================================================
  // WIFI
  // ================================================

  if (WiFi.status() != WL_CONNECTED) {

    if (!wifiAttemptStarted) {
      beginCurrentWiFiAttempt();
    } else if (now - wifiAttemptStartedAt >= WIFI_CONNECT_TIMEOUT) {
      switchToNextWiFiNetwork("Wi-Fi connection timeout");
    }

  } else {

    // NTP
    if (!ntpConfigured) {
      configureNTP();
    }

    // Firebase initialization
    if (!firebaseInitialized) {
      initializeFirebase();
    }

    // Firebase background authentication management
    if (firebaseInitialized) {
      Firebase.ready();
    }

    // MQTT
    if (!mqtt.connected()) {

      if (now - lastMQTTReconnectAttempt >= RECONNECT_INTERVAL) {

        lastMQTTReconnectAttempt = now;

        connectMQTT();
      }

    } else {

      mqtt.loop();
      processPendingMQTTCommands();
    }
  }


  // ================================================
  // FIREBASE PENDING EVENTS
  // ================================================

  processPendingFirebaseEvents();
  
  // ================================================
  // SENSOR SAMPLING
  // ================================================

  now = millis();

  if (now - lastSensorRead >= SENSOR_INTERVAL) {

    lastSensorRead = now;

    sampleSensors();

    checkAlarms();
  }

  // ================================================
  // PUMP SAFETY AND AUTOMATION
  // ================================================

  checkPumpRuntime();

  controlAutomaticIrrigation();

  // ================================================
  // VENTILATION
  // ================================================

  controlAutomaticVentilation();

  // ================================================
  // MQTT CLIMATE: EVERY 30 SECONDS
  // ================================================

  now = millis();

  if (now - lastPublish >= PUBLISH_INTERVAL) {

    lastPublish = now;

    publishClimate();
  }

  // ================================================
  // FIREBASE MEASUREMENTS: EVERY MINUTE
  // ================================================

  if (now - lastFirebaseMeasure >= FIREBASE_MEASURE_INTERVAL) {

    lastFirebaseMeasure = now;

    publishFirebaseMeasures();
  }
}
