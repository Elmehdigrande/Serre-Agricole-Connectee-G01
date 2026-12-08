import mqtt from "mqtt";
import Chart from "chart.js/auto";
import "./style.css";

import { initializeApp, getApps } from "firebase/app";

import {
  getDatabase,
  ref,
  query,
  orderByChild,
  startAt,
  endAt,
  get,
  set,
  serverTimestamp
} from "firebase/database";

import {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    signOut
} from "firebase/auth";

// =============================================
// FIREBASE CONFIGURATION
// =============================================

const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_API_KEY",
  authDomain: "YOUR_FIREBASE_AUTH_DOMAIN",
  databaseURL: "YOUR_FIREBASE_DATABASE_URL",
  projectId: "YOUR_FIREBASE_PROJECT_ID",
  appId: "YOUR_FIREBASE_APP_ID"
};

const firebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

const database = getDatabase(firebaseApp);
const auth = getAuth(firebaseApp);
let dashboardUser = null;


const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const authMessage = document.getElementById("authMessage");

loginBtn.addEventListener("click", async () => {
    try {
        authMessage.textContent = "Connexion en cours...";

        await signInWithEmailAndPassword(
            auth,
            loginEmail.value.trim(),
            loginPassword.value
        );

        loginPassword.value = "";
        authMessage.textContent = "Connexion réussie !";
    } catch (error) {
        console.error("Erreur Firebase Auth :", error);
        authMessage.textContent = "Erreur : " + error.message;
    }
});

logoutBtn.addEventListener("click", async () => {
    try {
        await signOut(auth);
        authMessage.textContent = "Déconnecté";
    } catch (error) {
        console.error(error);
    }
});

onAuthStateChanged(auth, (user) => {
    dashboardUser = user;

    console.log("Firebase Auth :", user);
    console.log("Dashboard connecté :", !!user);

    if (user) {
        authMessage.textContent =
            "Connecté : " + user.email;

        loginBtn.hidden = true;
        loginEmail.hidden = true;
        loginPassword.hidden = true;
        logoutBtn.hidden = false;
    } else {
        authMessage.textContent = "Non connecté";

        loginBtn.hidden = false;
        loginEmail.hidden = false;
        loginPassword.hidden = false;
        logoutBtn.hidden = true;
    }
});


// ==================================================
// MQTT CONFIGURATION
// ==================================================

const MQTT_URL = "wss://YOUR_BROKER_HOST:9002";

const ROOT = "iotm/g01/serre/node1/";

const TOPIC_CLIMATE = ROOT + "tele/climate";
const TOPIC_STATE = ROOT + "state/actuators";

const TOPIC_PUMP = ROOT + "cmd/pump";
const TOPIC_VENT = ROOT + "cmd/vent";
const TOPIC_MODE = ROOT + "cmd/mode"; 
const TOPIC_CONFIG = ROOT + "cfg";

const TOPIC_ALARM = ROOT + "evt/alarm";
const TOPIC_AVAILABILITY = ROOT + "status/availability";

// ==================================================
// HTML ELEMENTS
// ==================================================

// D1: Connection status

const connection = document.getElementById("connection");
const connectionMirror = document.getElementById("connectionMirror");
const mqttDot = document.getElementById("mqttDot");
const espStatus = document.getElementById("espStatus");

// D2: Climate data

const temperature = document.getElementById("temperature");
const humidity = document.getElementById("humidity");
const soil = document.getElementById("soil");
const lux = document.getElementById("lux");

const lastUpdate = document.getElementById("lastUpdate");

// Actuator states

const pumpState = document.getElementById("pump");
const vent = document.getElementById("vent");
const modeState = document.getElementById("mode");

// Controls

const ventSlider = document.getElementById("ventSlider");
const ventValue = document.getElementById("ventValue");

// Alarm elements

const alarmStatus = document.getElementById("alarmStatus");

const temperatureAlarm =
  document.getElementById("temperatureAlarm");

const dhtAlarm =
  document.getElementById("dhtAlarm");

const soilAlarm =
  document.getElementById("soilAlarm");


// ==================================================
// D6: ALARM JOURNAL
// ==================================================

const alarmJournal = document.getElementById("alarmJournal");
const journalCount = document.getElementById("journalCount");
const exportAlarmsButton = document.getElementById("exportAlarms");

const ALARM_STORAGE_KEY = "greenhouse_alarm_journal";

let alarmHistory = [];

// Load saved journal from localStorage

try {
  const savedHistory = localStorage.getItem(ALARM_STORAGE_KEY);

  if (savedHistory) {
    const parsedHistory = JSON.parse(savedHistory);

    if (Array.isArray(parsedHistory)) {
      alarmHistory = parsedHistory;
    }
  }
} catch (error) {
  console.error("Impossible de charger le journal :", error);
}

// Save journal

function saveAlarmHistory() {
  try {
    localStorage.setItem(
      ALARM_STORAGE_KEY,
      JSON.stringify(alarmHistory)
    );
  } catch (error) {
    console.error("Impossible de sauvegarder le journal :", error);
  }
}

// Alarm names

const alarmNames = {
  TEMPERATURE_OUT_OF_RANGE: "Température hors limites",
  DHT22_FAILURE: "Défaillance du capteur DHT22",
  DRY_SOIL_AFTER_IRRIGATION: "Sol toujours sec après irrigation"
};

// Format date

function formatAlarmDate(timestamp) {
  return new Date(timestamp).toLocaleString("fr-FR");
}

// Add a new alarm event

function addAlarmToJournal(alarm) {

  const timestamp = Number(alarm.ts);

  const date = (
    Number.isFinite(timestamp) &&
    timestamp > 0
  )
    ? timestamp * 1000
    : Date.now();

  const event = {
    id:
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).substring(2, 9),

    type: alarm.type,

    name: alarmNames[alarm.type],

    status: alarm.active === true
      ? "Active"
      : "Résolue",

    timestamp: date,

    acknowledged: false
  };

  // Add newest event at the beginning

  alarmHistory.unshift(event);

  saveAlarmHistory();

  renderAlarmJournal();
}

// Render journal

function renderAlarmJournal() {

  alarmJournal.replaceChildren();

  journalCount.textContent =
    alarmHistory.length +
    (alarmHistory.length > 1
      ? " événements enregistrés"
      : " événement enregistré");

  if (alarmHistory.length === 0) {

    const emptyMessage = document.createElement("p");

    emptyMessage.textContent =
      "Aucun événement enregistré pour le moment.";

    alarmJournal.appendChild(emptyMessage);

    return;
  }

  alarmHistory.forEach((event) => {

    const item = document.createElement("article");
    item.className = "journal-item";

    const information = document.createElement("div");
    information.className = "journal-information";

    const name = document.createElement("strong");
    name.textContent = event.name;

    const date = document.createElement("small");
    date.textContent = formatAlarmDate(event.timestamp);

    const status = document.createElement("span");
    status.className =
      event.status === "Active"
        ? "journal-status active"
        : "journal-status resolved";

    status.textContent = event.status;

    information.appendChild(name);
    information.appendChild(date);
    information.appendChild(status);

    const actions = document.createElement("div");
    actions.className = "journal-actions";

    if (event.acknowledged) {

      const acknowledgedLabel = document.createElement("span");

      acknowledgedLabel.className = "acknowledged-label";
      acknowledgedLabel.textContent = "✓ Acquittée";

      actions.appendChild(acknowledgedLabel);

    } else {

      const acknowledgeButton = document.createElement("button");

      acknowledgeButton.type = "button";
      acknowledgeButton.textContent = "Acquitter";
      acknowledgeButton.dataset.alarmId = event.id;

      acknowledgeButton.addEventListener("click", () => {
        acknowledgeAlarm(event.id);
      });

      actions.appendChild(acknowledgeButton);
    }

    item.appendChild(information);
    item.appendChild(actions);

    alarmJournal.appendChild(item);
  });
}

// Acknowledge an event

function acknowledgeAlarm(id) {

  const event = alarmHistory.find(
    (item) => item.id === id
  );

  if (!event || event.acknowledged) {
    return;
  }

  event.acknowledged = true;

  saveAlarmHistory();

  renderAlarmJournal();
}

// Export journal as CSV

function exportAlarmJournal() {

  if (alarmHistory.length === 0) {

    alert("Le journal est vide. Aucun export possible.");

    return;
  }

  const rows = [
    [
      "Date",
      "Type",
      "Description",
      "État",
      "Acquittée"
    ]
  ];

  alarmHistory.forEach((event) => {

    rows.push([
      formatAlarmDate(event.timestamp),
      event.type,
      event.name,
      event.status,
      event.acknowledged ? "Oui" : "Non"
    ]);
  });

  // Escape CSV values

  const csvContent = rows
    .map((row) =>
      row.map((value) => {
        const text = String(value ?? "");
        return '"' + text.replace(/"/g, '""') + '"';
      }).join(";")
    )
    .join("\r\n");

  // BOM helps Excel recognize UTF-8

  const blob = new Blob(
    ["\uFEFF" + csvContent],
    { type: "text/csv;charset=utf-8;" }
  );

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = "journal_alarm_eserre.csv";

  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

// Export button

exportAlarmsButton.addEventListener(
  "click",
  exportAlarmJournal
);

// Display saved events when the page loads

renderAlarmJournal();


// ==================================================
// D1: STATUS DISPLAY FUNCTIONS
// ==================================================

function updateBrokerStatus(status) {

  let message = "";
  let color = "";

  if (status === "online") {
    message = "🟢 MQTT Connecté";
    color = "#2eae65";

  } else if (status === "reconnecting") {
    message = "🟠 Reconnexion MQTT...";
    color = "#d99a27";

  } else {
    message = "🔴 MQTT Déconnecté";
    color = "#dc5555";
  }

  // Indicateur MQTT dans la barre supérieure
  if (connection) {
    connection.textContent = message;
    connection.style.color = color;
  }

  // Carte Broker MQTT dans le dashboard
  if (connectionMirror) {
    connectionMirror.textContent = message.replace(/^.{2}\s*/, "");
    connectionMirror.style.color = color;
  }

  // Point lumineux de connexion
  if (mqttDot) {
    mqttDot.style.backgroundColor = color;
  }
}

function updateESPStatus(status) {

  if (status === "online") {

    espStatus.textContent = "🟢 ESP32 Connecté";
    espStatus.style.color = "#7dff9b";

  } else if (status === "offline") {

    espStatus.textContent = "🔴 ESP32 Déconnecté";
    espStatus.style.color = "#ff8b8b";

  } else {

    espStatus.textContent = "⚪ Statut ESP32 inconnu";
    espStatus.style.color = "#eeeeee";
  }
}

// ==================================================
// D3: CHART CONFIGURATION
// ==================================================

const MAX_DATA_POINTS = 100;

const sensorHistory = {
  labels: [],
  temperature: [],
  humidity: [],
  soil: []
};

const commonChartOptions = {
  responsive: true,
  maintainAspectRatio: false,

  animation: {
    duration: 300
  },

  interaction: {
    intersect: false,
    mode: "index"
  },

  plugins: {
    legend: {
      display: true,
      position: "top"
    }
  },

  scales: {
    x: {
      title: {
        display: true,
        text: "Heure de mesure"
      }
    },

    y: {
      beginAtZero: true
    }
  }
};

// Temperature chart

const temperatureChart = new Chart(
  document.getElementById("temperatureChart"),
  {
    type: "line",

    data: {
      labels: [],

      datasets: [{
        label: "Température (°C)",
        data: [],
        borderColor: "#e76f51",
        backgroundColor: "#e76f5120",
        borderWidth: 2,
        tension: 0.3,
        fill: true,
        pointRadius: 2
      }]
    },

    options: {
      ...commonChartOptions,

      scales: {
        ...commonChartOptions.scales,

        y: {
          title: {
            display: true,
            text: "Température (°C)"
          }
        }
      }
    }
  }
);

// Air humidity chart

const humidityChart = new Chart(
  document.getElementById("humidityChart"),
  {
    type: "line",

    data: {
      labels: [],

      datasets: [{
        label: "Humidité de l'air (%)",
        data: [],
        borderColor: "#397da8",
        backgroundColor: "#397da820",
        borderWidth: 2,
        tension: 0.3,
        fill: true,
        pointRadius: 2
      }]
    },

    options: {
      ...commonChartOptions,

      scales: {
        ...commonChartOptions.scales,

        y: {
          min: 0,
          max: 100,

          title: {
            display: true,
            text: "Humidité (%)"
          }
        }
      }
    }
  }
);

// Soil moisture chart

const soilChart = new Chart(
  document.getElementById("soilChart"),
  {
    type: "line",

    data: {
      labels: [],

      datasets: [{
        label: "Humidité du sol (%)",
        data: [],
        borderColor: "#2e8b57",
        backgroundColor: "#2e8b5720",
        borderWidth: 2,
        tension: 0.3,
        fill: true,
        pointRadius: 2
      }]
    },

    options: {
      ...commonChartOptions,

      scales: {
        ...commonChartOptions.scales,

        y: {
          min: 0,
          max: 100,

          title: {
            display: true,
            text: "Humidité du sol (%)"
          }
        }
      }
    }
  }
);

// ==================================================
// D3: ADD NEW SENSOR MEASUREMENT
// ==================================================

function addSensorMeasurement(data) {

  const timestamp = Number(data.ts);

  let date = null;

  if (
    Number.isFinite(timestamp) &&
    timestamp > 1700000000
  ) {
    date = new Date(timestamp * 1000);
  }

  // If ESP32 time is not synchronized,
  // use browser reception time for the graph.
  if (!date || Number.isNaN(date.getTime())) {
    date = new Date();
  }

  const label = date.toLocaleTimeString("fr-FR");

  sensorHistory.labels.push(label);

  sensorHistory.temperature.push(
    data.temp == null ? null : Number(data.temp)
  );

  sensorHistory.humidity.push(
    data.hum == null ? null : Number(data.hum)
  );

  sensorHistory.soil.push(
    data.soil == null ? null : Number(data.soil)
  );

  // Keep only the latest 100 measurements

  if (sensorHistory.labels.length > MAX_DATA_POINTS) {

    sensorHistory.labels.shift();
    sensorHistory.temperature.shift();
    sensorHistory.humidity.shift();
    sensorHistory.soil.shift();
  }

  // Update temperature chart

  temperatureChart.data.labels = [...sensorHistory.labels];

  temperatureChart.data.datasets[0].data =
    [...sensorHistory.temperature];

  temperatureChart.update("none");

  // Update humidity chart

  humidityChart.data.labels = [...sensorHistory.labels];

  humidityChart.data.datasets[0].data =
    [...sensorHistory.humidity];

  humidityChart.update("none");

  // Update soil chart

  soilChart.data.labels = [...sensorHistory.labels];

  soilChart.data.datasets[0].data =
    [...sensorHistory.soil];

  soilChart.update("none");

  // Update measurement counter

  document.getElementById("chartCount").textContent =
    `${sensorHistory.labels.length} / ${MAX_DATA_POINTS} mesures enregistrées`;
}

// ==================================================
// MQTT CONNECTION
// ==================================================

const client = mqtt.connect(MQTT_URL, {

  clientId:
    "dashboard-g01-" +
    Math.random().toString(16).substring(2, 10),

  username: "dashboard",
  password: "YOUR_MQTT_PASSWORD",

  clean: true,

  connectTimeout: 10000,

  reconnectPeriod: 3000
});

// ==================================================
// D4: SEND COMMAND FUNCTION
// ==================================================

function sendCommand(topic, message) {

  if (!client.connected) {

    console.warn("Commande impossible : MQTT déconnecté.");

    return;
  }

  // Commands are not retained.
  // The ESP32 must receive and validate each new command.

  client.publish(
    topic,
    String(message),
    {
      qos: 1,
      retain: false
    },
    (error) => {

      if (error) {

        console.error("Erreur d'envoi de commande :", error);

      } else {

        console.log(
          "Commande envoyée :",
          topic,
          message
        );
      }
    }
  );
}

// ==================================================
// MQTT CONNECTION SUCCESS
// ==================================================

client.on("connect", () => {

  console.log("MQTT connected!");

  // D1: Broker connected

  updateBrokerStatus("online");

  // Wait for the retained ESP32 availability message

  updateESPStatus("unknown");

  // Subscribe to required topics

  const topics = [
    TOPIC_CLIMATE,
    TOPIC_STATE,
    TOPIC_AVAILABILITY,
    TOPIC_ALARM
  ];

  topics.forEach((topic) => {

    client.subscribe(topic, { qos: 1 }, (error) => {

      if (error) {

        console.error(
          "Subscription error:",
          topic,
          error
        );

      } else {

        console.log("Subscribed to:", topic);
      }
    });
  });
});

// ==================================================
// D1: MQTT CONNECTION EVENTS
// ==================================================

client.on("reconnect", () => {

  console.log("Reconnecting to MQTT...");

  updateBrokerStatus("reconnecting");
});

client.on("offline", () => {

  console.log("MQTT client offline");

  updateBrokerStatus("offline");

  updateESPStatus("unknown");
});

client.on("close", () => {

  console.log("MQTT connection closed");

  updateBrokerStatus("offline");

  updateESPStatus("unknown");
});

client.on("error", (error) => {

  console.error("MQTT error:", error.message);
});

// ==================================================
// D4: SEND PUMP COMMANDS
// ==================================================

document.getElementById("pumpOn").addEventListener("click", () => {

  // Send command only.
  // Do NOT change pumpState here.

  sendCommand(TOPIC_PUMP, "ON");
});

document.getElementById("pumpOff").addEventListener("click", () => {

  // Send command only.
  // The actual state will come from the ESP32.

  sendCommand(TOPIC_PUMP, "OFF");
});

// ==================================================
// D4: SEND VENTILATION COMMAND
// ==================================================

ventSlider.addEventListener("input", () => {

  // This is only the selected command value,
  // not the actual ventilation state.

  ventValue.textContent = ventSlider.value;
});

document.getElementById("sendVent").addEventListener("click", () => {

  const value = Number(ventSlider.value);

  if (!Number.isFinite(value) || value < 0 || value > 100) {

    console.warn("Valeur de ventilation invalide.");

    return;
  }

  // Send command only.
  // Actual ventilation is updated by state/actuators.

  sendCommand(TOPIC_VENT, value);
});

// ==================================================
// D4: SEND MODE COMMANDS
// ==================================================

document.getElementById("autoMode").addEventListener("click", () => {

  // Send command only.
  // Do NOT change modeState here.

  sendCommand(TOPIC_MODE, "AUTO");
});

document.getElementById("manualMode").addEventListener("click", () => {

  // Send command only.
  // The ESP32 will publish the accepted mode.

  sendCommand(TOPIC_MODE, "MANUAL");
});


// ==================================================
// D5: CONFIGURATION FORM
// ==================================================

const soilMinInput = document.getElementById("soilLow");
const soilMaxInput = document.getElementById("soilHigh");

const tempMinInput = document.getElementById("tempMin");
const tempMaxInput = document.getElementById("tempMax");

const saveConfigButton = document.getElementById("saveConfig");
const configMessage = document.getElementById("configMessage");

// Display configuration feedback

function showConfigMessage(message, success = false) {

  configMessage.textContent = message;

  configMessage.style.color = success
    ? "#245c3b"
    : "#b32626";
}

// Validate and publish configuration

saveConfigButton.addEventListener("click", (event) => {
  
  event.preventDefault();
  // Check MQTT connection

  if (!client.connected) {

    showConfigMessage(
      "Erreur : connexion MQTT indisponible."
    );

    return;
  }

  // Read form values

  const soilMin = Number(soilMinInput.value);
  const soilMax = Number(soilMaxInput.value);

  const tempMin = Number(tempMinInput.value);
  const tempMax = Number(tempMaxInput.value);

  // Check empty or invalid values

  const inputs = [
    soilMinInput,
    soilMaxInput,
    tempMinInput,
    tempMaxInput
  ];

  if (inputs.some(input => input.value.trim() === "")) {

    showConfigMessage(
      "Veuillez remplir tous les champs."
    );

    return;
  }

  const values = [soilMin, soilMax, tempMin, tempMax];

  if (!values.every(Number.isFinite)) {

    showConfigMessage(
      "Erreur : les valeurs doivent être numériques."
    );

    return;
  }

  // Validate soil thresholds

  if (soilMin < 0 || soilMin > 100) {

    showConfigMessage(
      "L'humidité minimale doit être entre 0 et 100 %."
    );

    return;
  }

  if (soilMax < 0 || soilMax > 100) {

    showConfigMessage(
      "L'humidité maximale doit être entre 0 et 100 %."
    );

    return;
  }

  if (soilMin >= soilMax) {

    showConfigMessage(
      "Le seuil minimal du sol doit être inférieur au seuil maximal."
    );

    return;
  }

  // Validate temperature thresholds

  if (tempMin < -30 || tempMin > 70) {

    showConfigMessage(
      "La température minimale doit être entre -30 et 70 °C."
    );

    return;
  }

  if (tempMax < -30 || tempMax > 70) {

    showConfigMessage(
      "La température maximale doit être entre -30 et 70 °C."
    );

    return;
  }

  if (tempMin >= tempMax) {

    showConfigMessage(
      "La température minimale doit être inférieure à la température maximale."
    );

    return;
  }

  // Create configuration payload

  const configuration = {
    soil_min: soilMin,
    soil_max: soilMax,
    temp_min: tempMin,
    temp_max: tempMax
  };

  const payload = JSON.stringify(configuration);

  // Publish configuration
  // Retained = true so the latest configuration
  // remains available to the ESP32 after reconnection.

    // ================================================
    // SAVE CONFIGURATION: MQTT + FIREBASE
    // ================================================

  client.publish(
    TOPIC_CONFIG,
    payload,
    {
      qos: 1,
      retain: true
    },
    async (error) => {

      if (error) {

        showConfigMessage(
          "Erreur lors de l'envoi MQTT."
        );

        console.error(
          "Configuration MQTT error:",
          error
        );

        return;
      }

      console.log(
        "Configuration published to MQTT:",
        configuration
      );

      // ============================================
      // FIREBASE CONFIGURATION
      // ============================================

      try {

        if (!auth.currentUser) {
          throw new Error(
            "Connecte-toi au dashboard Firebase."
          );
        }

        const firebaseConfigData = {
          ...configuration,
          ts: serverTimestamp()
        };

        await set(
          ref(
            database,
            "sites/serre/node1/config"
          ),
          firebaseConfigData
        );

        showConfigMessage(
          "Configuration envoyée à MQTT et enregistrée dans Firebase.",
          true
        );

        console.log(
          "Firebase configuration saved:",
          firebaseConfigData
        );

      } catch (firebaseError) {

        console.error(
          "Firebase configuration error:",
          firebaseError
        );

        showConfigMessage(
          "Configuration MQTT envoyée, mais erreur Firebase : " +
          firebaseError.message
        );
      }
    }
  );

});


// ==================================================
// D2: DISPLAY CLIMATE DATA
// ==================================================

function displayClimateData(data) {

  console.log("Climate data:", data);

  // Temperature

  temperature.textContent =
    data.temp == null
      ? "-- °C"
      : `${data.temp} °C`;

  // Air humidity

  humidity.textContent =
    data.hum == null
      ? "-- %"
      : `${data.hum} %`;

  // Soil moisture

  soil.textContent =
    data.soil == null
      ? "-- %"
      : `${data.soil} %`;

  // Light status

  if (data.lux === "DAY") {

    lux.textContent = "☀️ DAY";

  } else if (data.lux === "NIGHT") {

    lux.textContent = "🌙 NIGHT";

  } else {

    lux.textContent = data.lux ?? "--";
  }

  // Real measurement timestamp from ESP32

  const timestamp = Number(data.ts);

  if (
    Number.isFinite(timestamp) &&
    timestamp > 1700000000
  ) {

    const measurementDate = new Date(timestamp * 1000);

    if (!Number.isNaN(measurementDate.getTime())) {

      lastUpdate.textContent =
        "Dernière mesure : " +
        measurementDate.toLocaleString("fr-FR");

    } else {

      lastUpdate.textContent = "Date de mesure invalide";
    }

  } else {

    lastUpdate.textContent =
      "Dernière mesure : heure non synchronisée";
  }
}

// ==================================================
// D4: DISPLAY ACTUAL ACTUATOR STATES
// ==================================================

function displayActuatorState(data) {

  console.log("Actual actuator state received:", data);

  // ================================================
  // PUMP STATE
  // ================================================

  const pumpValue = String(data.pump).toUpperCase();

  const pumpIsOn =
    data.pump === true ||
    data.pump === 1 ||
    pumpValue === "1" ||
    pumpValue === "ON" ||
    pumpValue === "TRUE";

  pumpState.textContent = pumpIsOn ? "ON" : "OFF";

  // ================================================
  // VENTILATION STATE
  // ================================================

  if (data.vent_pct != null) {

    const percentage = Number(data.vent_pct);

    if (
      Number.isFinite(percentage) &&
      percentage >= 0 &&
      percentage <= 100
    ) {

      vent.textContent = percentage + " %";

      // Synchronize controls with the actual ESP32 state

      ventSlider.value = percentage;
      ventValue.textContent = percentage;
    }
  }

  // ================================================
  // OPERATING MODE
  // ================================================

  if (data.mode != null) {

    modeState.textContent =
      String(data.mode).toUpperCase();
  }
}

// ==================================================
// F5: DISPLAY ALARMS
// ==================================================

function displayAlarm(payload) {

  let alarm;

  try {

    alarm = JSON.parse(payload);

  } catch (error) {

    console.error("Invalid alarm JSON:", payload);

    return;
  }

  console.log("Alarm received:", alarm);

  const alarmTypes = {

    TEMPERATURE_OUT_OF_RANGE: {
      element: temperatureAlarm,
      name: "Température hors limites"
    },

    DHT22_FAILURE: {
      element: dhtAlarm,
      name: "Défaillance du capteur DHT22"
    },

    DRY_SOIL_AFTER_IRRIGATION: {
      element: soilAlarm,
      name: "Sol toujours sec après irrigation"
    }
  };

  const selectedAlarm = alarmTypes[alarm.type];

  if (!selectedAlarm) {

    console.warn("Unknown alarm type:", alarm.type);

    return;
  }
    
  // D6: Save every alarm activation and resolution
  addAlarmToJournal(alarm);

  const element = selectedAlarm.element;

  const status = element.querySelector("strong");

  if (alarm.active === true) {

    element.classList.add("active");
    element.classList.remove("resolved");

    status.textContent = "⚠️ ALARME ACTIVE";

  } else {

    element.classList.remove("active");
    element.classList.add("resolved");

    status.textContent = "🟢 Résolue";
  }

  // Count active alarms

  const activeAlarms =
    document.querySelectorAll(".alarm-item.active").length;

  if (activeAlarms > 0) {

    alarmStatus.textContent =
      "🔴 " + activeAlarms + " anomalie(s) détectée(s)";

    alarmStatus.style.background = "#fde4e4";
    alarmStatus.style.color = "#b32626";

  } else {

    alarmStatus.textContent =
      "🟢 Aucune anomalie détectée";

    alarmStatus.style.background = "#e3f5e8";
    alarmStatus.style.color = "#245c3b";
  }
}
// ==================================================
  // D7: FIREBASE HISTORY
  // ==================================================

  const historyPeriod = document.getElementById("historyPeriod");
  const historyDate = document.getElementById("historyDate");
  const loadHistoryButton = document.getElementById("loadHistory");

  const historyMessage = document.getElementById("historyMessage");
  const historyTableBody = document.getElementById("historyTableBody");
  const historyCount = document.getElementById("historyCount");

  const historyAvgTemp = document.getElementById("historyAvgTemp");
  const historyAvgHum = document.getElementById("historyAvgHum");
  const historyAvgSoil = document.getElementById("historyAvgSoil");
  const historyAvgLux = document.getElementById("historyAvgLux");

  const MEASURES_PATH = "sites/serre/node1/measures";

  let historyCharts = {};

  function localDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  // Default date: today, using the browser's local date
  historyDate.value = localDateString(new Date());

  function createHistoryChart(canvasId, label, color) {
    const canvas = document.getElementById(canvasId);

    if (!canvas) {
        console.error("Canvas introuvable :", canvasId);
        return null;
    }

    // Détruire l'ancien graphique avant d'en créer un nouveau
    const existingChart = Chart.getChart(canvas);

    if (existingChart) {
        existingChart.destroy();
    }

    return new Chart(canvas, {
        type: "line",
        data: {
            labels: [],
            datasets: [{
                label: label,
                data: [],
                borderColor: color,
                backgroundColor: color,
                tension: 0.3,
                fill: false
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    title: {
                        display: true,
                        text: "Heure"
                    }
                },
                y: {
                    beginAtZero: false
                }
            }
        }
    });
}

  historyCharts.temperature = createHistoryChart(
    "historyTemperatureChart",
    "Température (°C)",
    "#e76f51",
    null,
    null
  );

  historyCharts.humidity = createHistoryChart(
    "historyHumidityChart",
    "Humidité de l'air (%)",
    "#397da8",
    0,
    100
  );

  historyCharts.soil = createHistoryChart(
    "historySoilChart",
    "Humidité du sol (%)",
    "#2e8b57",
    0,
    100
  );

  historyCharts.lux = createHistoryChart(
    "historyLuxChart",
    "Luminosité (ADC)",
    "#d18a32",
    0,
    4095
  );

  function clearHistoryDisplay() {
    Object.values(historyCharts).forEach((chart) => {
      chart.data.labels = [];
      chart.data.datasets[0].data = [];
      chart.update();
    });

    historyAvgTemp.textContent = "-- °C";
    historyAvgHum.textContent = "-- %";
    historyAvgSoil.textContent = "-- %";
    historyAvgLux.textContent = "--";

    historyTableBody.replaceChildren();

    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 5;
    cell.textContent = "Aucune donnée disponible.";

    row.appendChild(cell);
    historyTableBody.appendChild(row);

    historyCount.textContent = "0 mesure(s)";
  }

  function calculateAverage(measurements, field) {
    const values = measurements
      .map((item) => Number(item[field]))
      .filter((value) => Number.isFinite(value));

    if (values.length === 0) {
      return null;
    }

    return values.reduce((sum, value) => sum + value, 0)
      / values.length;
  }

  function formatAverage(value, suffix = "") {
    return value === null
      ? "--"
      : value.toFixed(2) + suffix;
  }

  function displayHistoryTable(measurements) {
    historyTableBody.replaceChildren();

    if (measurements.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");

      cell.colSpan = 5;
      cell.textContent = "Aucune mesure pour cette période.";

      row.appendChild(cell);
      historyTableBody.appendChild(row);
      return;
    }

    measurements.forEach((measurement) => {
      const row = document.createElement("tr");

      const date = new Date(Number(measurement.ts) * 1000);

      const values = [
        date.toLocaleString("fr-FR"),
        Number(measurement.temp).toFixed(2),
        Number(measurement.hum).toFixed(2),
        Number(measurement.soil).toFixed(2),
        Number(measurement.lux).toFixed(0)
      ];

      values.forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.appendChild(cell);
      });

      historyTableBody.appendChild(row);
    });
  }

  function displayHistory(measurements) {
    const labels = measurements.map((item) =>
      new Date(Number(item.ts) * 1000).toLocaleString("fr-FR")
    );

    const fields = {
      temperature: "temp",
      humidity: "hum",
      soil: "soil",
      lux: "lux"
    };

    Object.entries(fields).forEach(([chartName, field]) => {
      historyCharts[chartName].data.labels = labels;

      historyCharts[chartName].data.datasets[0].data =
        measurements.map((item) => {
          const value = Number(item[field]);
          return Number.isFinite(value) ? value : null;
        });

      historyCharts[chartName].update();
    });

    historyAvgTemp.textContent = formatAverage(
      calculateAverage(measurements, "temp"),
      " °C"
    );

    historyAvgHum.textContent = formatAverage(
      calculateAverage(measurements, "hum"),
      " %"
    );

    historyAvgSoil.textContent = formatAverage(
      calculateAverage(measurements, "soil"),
      " %"
    );

    historyAvgLux.textContent = formatAverage(
      calculateAverage(measurements, "lux")
    );

    displayHistoryTable(measurements);

    historyCount.textContent =
      `${measurements.length} mesure(s) trouvée(s)`;
  }


  async function loadFirebaseHistory() {

    console.log("Utilisateur actuel :", auth.currentUser);

    if (!auth.currentUser) {
      historyMessage.textContent =
        "Connecte-toi avec ton compte dashboard Firebase pour consulter l'historique.";
      return;
    }

    if (!historyDate.value) {
      historyMessage.textContent = "Sélectionne une date.";
      return;
    }

    const selectedDate = new Date(historyDate.value + "T00:00:00");

    if (Number.isNaN(selectedDate.getTime())) {
      historyMessage.textContent = "Date invalide.";
      return;
    }

    const startDate = new Date(selectedDate);

    const numberOfDays = historyPeriod.value === "week" ? 7 : 1;

    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + numberOfDays);

    // Ancien format : secondes
    const startSeconds = Math.floor(startDate.getTime() / 1000);
    const endSeconds = Math.floor(endDate.getTime() / 1000) - 1;

    // Nouveau format : millisecondes
    const startMilliseconds = startDate.getTime();
    const endMilliseconds = endDate.getTime() - 1;

    historyMessage.textContent =
      "Chargement des mesures depuis Firebase...";

    loadHistoryButton.disabled = true;
    loadHistoryButton.textContent = "Chargement...";

    try {

      const measuresReference = ref(database, MEASURES_PATH);

      // Requête pour les anciennes mesures en secondes
      const oldHistoryQuery = query(
        measuresReference,
        orderByChild("ts"),
        startAt(startSeconds),
        endAt(endSeconds)
      );

      // Requête pour les nouvelles mesures en millisecondes
      const newHistoryQuery = query(
        measuresReference,
        orderByChild("ts"),
        startAt(startMilliseconds),
        endAt(endMilliseconds)
      );

      // Exécuter les deux requêtes simultanément
      const [oldSnapshot, newSnapshot] = await Promise.all([
        get(oldHistoryQuery),
        get(newHistoryQuery)
      ]);

      const measurements = [];

      function collectMeasurements(snapshot) {

        snapshot.forEach((childSnapshot) => {

          const value = childSnapshot.val();

          if (!value) return;

          const timestamp = Number(value.ts);

          if (
            !Number.isFinite(timestamp) ||
            !Number.isFinite(Number(value.temp)) ||
            !Number.isFinite(Number(value.hum)) ||
            !Number.isFinite(Number(value.soil)) ||
            !Number.isFinite(Number(value.lux))
          ) {
            return;
          }

          // Convertir tous les timestamps en millisecondes
          const timestampMs = timestamp < 1e12
            ? timestamp * 1000
            : timestamp;

          // Vérifier que la mesure appartient à la période sélectionnée
          if (
            timestampMs < startMilliseconds ||
            timestampMs > endMilliseconds
          ) {
            return;
          }

          // Conserver les secondes pour compatibilité
          // avec le code existant de displayHistory()
          measurements.push({
            ...value,
            ts: Math.floor(timestampMs / 1000)
          });

        });
      }

      collectMeasurements(oldSnapshot);
      collectMeasurements(newSnapshot);

      // Trier les mesures par date
      measurements.sort((a, b) => Number(a.ts) - Number(b.ts));

      displayHistory(measurements);

      const periodLabel = numberOfDays === 1
        ? "la journée"
        : "les sept jours";

      historyMessage.textContent =
        `${measurements.length} mesure(s) chargée(s) pour ${periodLabel} à partir du ${historyDate.value}.`;

      console.log("Historique Firebase :", measurements);

    } catch (error) {

      console.error("Firebase history error:", error);

      historyMessage.textContent =
        "Erreur de lecture Firebase : " + error.message;

    } finally {

      loadHistoryButton.disabled = false;
      loadHistoryButton.textContent = "Afficher l'historique";

    }
  }

  loadHistoryButton.addEventListener("click", loadFirebaseHistory);

  // ==================================================
  // RECEIVE MQTT MESSAGES
  // ==================================================

  // ESP32 communication monitoring

  let lastESPMessage = 0;

  function markESPOnline() {
    lastESPMessage = Date.now();
    updateESPStatus("online");
  }

  // Détecter une absence de communication
  setInterval(() => {

    if (
      lastESPMessage > 0 &&
      Date.now() - lastESPMessage > 90000
    ) {
      updateESPStatus("offline");
    }

  }, 5000);

  client.on("message", (topic, message) => {

    const payload = message.toString().trim();

    console.log("MQTT MESSAGE RECEIVED");
    console.log("Topic:", topic);
    console.log("Payload:", payload);


    // ================================================
    // D1: ESP32 AVAILABILITY
    // ================================================

    if (topic === TOPIC_AVAILABILITY) {

      console.log("ESP32 availability:", payload);

      const availability = payload.toLowerCase();

      if (availability === "online") {

        updateESPStatus("online");

      } else if (availability === "offline") {

        updateESPStatus("offline");

      } else {

        updateESPStatus("unknown");
      }

      return;
    }

    // ================================================
    // F5: ALARM MESSAGES
    // ================================================

    if (topic === TOPIC_ALARM) {

      displayAlarm(payload);

      return;
    }

    // ================================================
    // PARSE JSON MESSAGES
    // ================================================

    let data;

    try {

      data = JSON.parse(payload);

    } catch (error) {

      console.error("Invalid JSON received:", payload);

      return;
    }

    // ================================================
    // D2 + D3: CLIMATE DATA
    // ================================================

    if (topic === TOPIC_CLIMATE) {

      markESPOnline();

      displayClimateData(data);

      addSensorMeasurement(data);

      return;
    }

    // ================================================
    // D4: ACTUAL ACTUATOR STATES
    // ================================================

    if (topic === TOPIC_STATE) {

      markESPOnline();

      // states are updated in the dashboard.
      displayActuatorState(data);

      return;
    }
  });


// ==================================================
// PROFESSIONAL DASHBOARD NAVIGATION
// ==================================================

const pageTitles = {
  dashboard: ["Dashboard", "Vue d'ensemble de votre serre"],
  monitoring: ["Monitoring", "Surveillance des conditions environnementales"],
  history: ["Historique", "Analysez les mesures enregistrées dans Firebase"],
  control: ["Contrôle", "Pilotez les équipements de votre serre"],
  alerts: ["Alertes", "Surveillez les anomalies et leur historique"],
  settings: ["Paramètres", "Configuration et accès au tableau de bord"]
};

function showPage(pageName) {
  const page = document.querySelector(`[data-page="${pageName}"]`);
  if (!page) return;

  document.querySelectorAll(".app-page").forEach((section) => {
    section.hidden = section !== page;
  });

  document.querySelectorAll("[data-nav]").forEach((link) => {
    const active = link.dataset.nav === pageName;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  const title = pageTitles[pageName] || pageTitles.dashboard;
  const titleElement = document.getElementById("pageTitle");
  const subtitleElement = document.getElementById("pageSubtitle");
  if (titleElement) titleElement.textContent = title[0];
  if (subtitleElement) subtitleElement.textContent = title[1];

  document.body.classList.remove("sidebar-open");

  // Charts created while their page was hidden need a resize after becoming visible.
  requestAnimationFrame(() => {
    if (typeof Chart !== "undefined") {
      document.querySelectorAll("canvas").forEach((canvas) => {
        const chart = Chart.getChart(canvas);
        if (chart && canvas.getClientRects().length) chart.resize();
      });
    }
  });

  if (pageName === "history" && auth.currentUser) {
    // History is loaded only when the user explicitly requests it.
  }
}

document.querySelectorAll("[data-nav]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    showPage(link.dataset.nav);
    history.replaceState(null, "", `#${link.dataset.nav}`);
  });
});

const sidebarToggle = document.getElementById("sidebarToggle");
if (sidebarToggle) {
  sidebarToggle.addEventListener("click", () => {
    document.body.classList.toggle("sidebar-open");
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") document.body.classList.remove("sidebar-open");
});

const initialPage = location.hash.replace("#", "");
showPage(pageTitles[initialPage] ? initialPage : "dashboard");

// Keep duplicate presentation-only values in sync across the overview and monitoring views.
const mirrorPairs = [
  ["temperature", "temperatureMonitor"],
  ["humidity", "humidityMonitor"],
  ["soil", "soilMonitor"],
  ["lux", "luxMonitor"],
  ["lastUpdate", "monitorLastUpdate"]
];
mirrorPairs.forEach(([sourceId, targetId]) => {
  const source = document.getElementById(sourceId);
  const target = document.getElementById(targetId);
  if (source && target) {
    const sync = () => { target.textContent = source.textContent; };
    new MutationObserver(sync).observe(source, { childList: true, characterData: true, subtree: true });
    sync();
  }
});

// Mirror actuator states for the dedicated control page.
[
  ["pump", "pumpControlState"],
  ["pump", "pump"],
  ["vent", "ventControlState"],
  ["mode", "modeControlState"]
].forEach(([sourceId, targetId]) => {
  const source = document.getElementById(sourceId);
  const target = document.getElementById(targetId);
  if (source && target && source !== target) {
    new MutationObserver(() => { target.textContent = source.textContent; })
      .observe(source, { childList: true, characterData: true, subtree: true });
  }
});

const alarmMirrorPairs = [
  ["alarmStatus", "alarmStatusOverview"],
  ["temperatureAlarm", "temperatureAlarmOverview"],
  ["dhtAlarm", "dhtAlarmOverview"],
  ["soilAlarm", "soilAlarmOverview"]
];
alarmMirrorPairs.forEach(([sourceId, targetId]) => {
  const source = document.getElementById(sourceId);
  const target = document.getElementById(targetId);
  if (source && target) {
    const sync = () => {
      target.className = source.className;
      target.innerHTML = source.innerHTML;
      target.style.background = source.style.background;
      target.style.color = source.style.color;
    };
    new MutationObserver(sync).observe(source, { attributes: true, childList: true, subtree: true, characterData: true });
    sync();
  }
});
