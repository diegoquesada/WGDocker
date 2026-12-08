let wioUrl = null;

// MQTT over WebSockets. Browsers cannot speak raw MQTT (port 1883),
// so your broker needs a WebSocket listener. Edit this URL to match it.
const MQTT_BROKER_URL = "ws://192.168.1.10:9001";
const MQTT_USERNAME   = "";
const MQTT_PASSWORD   = "";
const STATUS_TOPIC    = "wioLink/1234/sysInfo";
const MQTT_TOPIC      = "wioLink/1234/config";
const MQTT_PAYLOAD    = "hello";

const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

function say(msg, isError) {
  resultEl.textContent = msg;
  resultEl.classList.toggle("error", !!isError);
}

// Keys to show from the /status JSON, with the label for each row.
const STATUS_FIELDS = [
  ["version",    "Version"],
  ["deviceName", "Device name"],
  ["uptime",     "Uptime"],
  ["IP",         "IP address"],
  ["MAC",        "MAC address"]
];

function showStatusMessage(text, isError) {
  statusEl.className = "msg" + (isError ? " error" : "");
  statusEl.textContent = text;
}

  function showStatusTable(data) {
    const table = document.createElement("table");
    const body = document.createElement("tbody");
    for (const [key, label] of STATUS_FIELDS) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.scope = "row";
      th.textContent = label;
      const td = document.createElement("td");
      const value = data[key];
      td.textContent = (value === undefined || value === null) ? "—" : String(value);
      tr.append(th, td);
      body.appendChild(tr);
    }
    table.appendChild(body);
    statusEl.className = "";
    statusEl.replaceChildren(table);
  }

  // Set each toggle from data.relays.relay1, relay2, ... and data.fan
  // (toggle data-relay is the 0-based relayIndex sent to the API, so relayIndex 0 is "relay1").
  const toggles = document.querySelectorAll("[data-relay]");
  function updateToggles(data) {
    for (const t of toggles) {
      const relay = data.relays && data.relays["relay" + (Number(t.dataset.relay) + 1)];
      t.checked = !!(relay && relay.on);
    }
    fanEl.checked = !!(data.fan && data.fan.on);
  }

async function loadStatus() {
  try {
    const res = await fetch(wioUrl + "/status");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    showStatusTable(data);
    updateToggles(data);
  } catch (err) {
    showStatusMessage("Could not load status: " + err.message, true);
  }
}

// POST to the device. no-cors: the request is sent even if the device sends
// no CORS headers, but the response is opaque and cannot be read.
// Returns true if sent.
async function send(path, okMsg) {
  if (!wioUrl) {
    say("Device address not known yet.", true);
    return false;
  }
  say("Sending...");
  try {
    await fetch(wioUrl + path, { method: "POST", mode: "no-cors"});
    say(okMsg);
    loadStatus();
    return true;
  } catch (err) {
    say("Command failed: " + err.message, true);
    return false;
  }
}

  // index: relay number. state: 1 sends on=yes, 0 sends on=no.
  async function setRelay(index, state) {
    const path = "/setRelay?on=" + (state ? "yes" : "no") + "&relayIndex=" + encodeURIComponent(index);
    const ok = await send(path, "Relay " + (index + 1) + " " + (state ? "on" : "off") + " command sent.");
    if (!ok) document.querySelector('[data-relay="' + index + '"]').checked = !state;
  }

  const fanEl = document.getElementById("fan");
  const delayEl = document.getElementById("fanDelay");

  // Only digits, no more than 15 minutes, no leading zeroes.
  delayEl.addEventListener("input", () => {
    let v = delayEl.value.replace(/\D/g, "");
    if (Number(v) > 15) v = "15";
    delayEl.value = v.replace(/^0+(?=\d)/, "");
  });

  fanEl.addEventListener("change", async () => {
    const on = fanEl.checked;
    if (delayEl.value === "") {
        delayEl.value = "0";
    }
    const path = "/setFan?on=" + (on ? "yes&delay=" + delayEl.value * 60000 : "no");
    if (!await send(path, "Fan " + (on ? "on" : "off") + " command sent."))
        fanEl.checked = !on;
  });

  function publishHello() {
    if (typeof mqtt === "undefined") {
      say("MQTT library did not load. Check your internet connection.", true);
      return;
    }
    say("Connecting to broker…");
    const client = mqtt.connect(MQTT_BROKER_URL, { connectTimeout: 5000, reconnectPeriod: 0 });
    client.on("connect", () => {
      client.publish(MQTT_TOPIC, MQTT_PAYLOAD, (err) => {
        if (err) say("Publish failed: " + err.message, true);
        else say('Published "' + MQTT_PAYLOAD + '" to ' + MQTT_TOPIC + ".");
        client.end();
      });
    });
    client.on("error", (err) => {
      say("MQTT error: " + err.message, true);
      client.end();
    });
  }

  for (const t of toggles) {
    t.addEventListener("change", () => setRelay(Number(t.dataset.relay), t.checked ? 1 : 0));
  }
  document.getElementById("publish").addEventListener("click", publishHello);

  //window.addEventListener("load", loadStatus);

// Discover the device: it publishes its status JSON (with an "ip" key) to STATUS_TOPIC
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
let client = null;

function onAnnounce(payload) {
  let ip;
  try {
    ip = JSON.parse(payload).ip;
  } catch {
    showStatusMessage("Unable to parse IP in payload <" + payload + ">.");
    return;
  }
  if (typeof ip !== "string" || !IPV4.test(ip) || "http://" + ip === wioUrl) {
    showStatusMessage("Not a valid IP or same as before: " + ip + ".");
    return;
  }
  wioUrl = "http://" + ip;
  showStatusMessage("Device found at " + ip + ". Loading status...");
  loadStatus();
}

function connectMqtt() {
  if (typeof mqtt == "undefined") {
    showStatusMessage("MQTT library did not load. Check your internet connection.", true);
    return;
  }

  showStatusMessage("Connecting to broker...");
  client = mqtt.connect(MQTT_BROKER_URL,
    { username: MQTT_USERNAME, password: MQTT_PASSWORD, connectTimeout: 5000 });
  client.on("connect", () => {
    client.subscribe(STATUS_TOPIC);
    if (!wioUrl) showStatusMessage("Waiting for the device to announce itself on " + STATUS_TOPIC + "...");
  });

  client.on("message", (topic, payload) => onAnnounce(payload.toString()));
  client.on("error", (err) => {
    if (wioUrl) say("MQTT error: " + err.message, true);
    else showStatusMessage("MQTT error: " + err.message, true);
  });
}

connectMqtt();

