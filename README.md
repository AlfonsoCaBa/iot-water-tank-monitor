# IoT Water Tank Monitor

An IoT water monitoring system built with an **ESP32**, an **HC-SR04 ultrasonic sensor**, and **Firebase**. It estimates the water available in a small tank and displays current measurements, historical trends, and low-water alerts in a web dashboard.

The prototype uses a fixed sensor mount and a calibrated **2 L usable capacity**.

## Features

- **Water monitoring:** filtered distance, estimated liters, water-height percentage, and volume-fill percentage.
- **Container-specific calibration:** nine measured distance/volume pairs with piecewise interpolation.
- **Reading validation:** pulse timeouts, invalid distances, median filtering, and explicit calibration-boundary indicators.
- **Wi-Fi recovery:** automatic reconnection attempts while measurements continue.
- **Cloud storage:** authenticated HTTPS uploads, latest readings, and timestamped history in Firebase Realtime Database.
- **Web dashboard:** a compact overview, history charts for 1/6/24-hour windows, and recent measurement records.
- **Alerts and preferences:** low-water thresholds, stale-data warnings, connection states, and browser-local settings.
- **Separate access roles:** a device account for uploads and a reader account for dashboard access.

## Architecture

```text
Water surface → HC-SR04 → ESP32 → Wi-Fi / HTTPS → Firebase → Web dashboard
```

The sensor measures the distance to the water surface. The ESP32 validates and filters the readings, converts them to estimated volume, and periodically uploads the latest valid result. The dashboard listens for changes in Firebase and retrieves bounded history queries.

Water height and water volume are calculated separately: they are not assumed to be proportional for an irregular container. The tank illustration represents height; the main fill indicator represents calibrated volume.

| Component | Technology |
| --- | --- |
| Firmware | C++ with Arduino IDE and Espressif's ESP32 core |
| Connectivity | Wi-Fi, HTTPS, and NTP time synchronization |
| Storage and identity | Firebase Realtime Database and Firebase Authentication |
| Dashboard | HTML, CSS, JavaScript, Firebase Web SDK, and SVG charts |

## Hardware

- ESP32 development board.
- HC-SR04 ultrasonic sensor.
- Container with a fixed sensor mount; 2 L usable capacity for this prototype.
- 2.2 kΩ and 3.3 kΩ resistors for the ECHO voltage divider.
- Breadboard, jumper wires, and a USB data cable.

TRIG uses **GPIO18**. ECHO reaches **GPIO19 through the voltage divider**. Review the [wiring guide](docs/wiring.md) before assembling or powering the circuit.

## Getting started

### 1. Prepare the hardware and development environment

Install Arduino IDE and the ESP32 board package. This prototype uses **ESP32 Dev Module** with ESP32 core **4.0.0**. Assemble the circuit and keep the sensor fixed vertically above the water.

See the [environment setup](docs/setup.md), [hardware list](docs/hardware.md), and [calibration guide](docs/calibration.md).

### 2. Configure Firebase

Create a Firebase project with Realtime Database and Email/Password Authentication. Create a dedicated device account and a separate dashboard reader account, then configure their UIDs in [database.rules.json](firebase/database.rules.json) and publish the rules.

Follow the [Firebase setup guide](docs/cloud.md) and [dashboard configuration guide](dashboard/README.md) for the project settings and access rules.

### 3. Configure and upload the firmware

On a fresh checkout, copy `firmware/water_tank_monitor/secrets.example.h` to `secrets.h` in the same directory. Fill in the Wi-Fi credentials, Firebase API key, database URL, and device account credentials.

Open `firmware/water_tank_monitor/water_tank_monitor.ino` in Arduino IDE, select the board and its COM port, and upload. Open Serial Monitor at **115200 baud** to inspect measurements, Wi-Fi status, and upload results.

Actual credentials belong in the ignored `secrets.h` file. Keep them out of the example file and version control.

### 4. Run the dashboard

Complete `dashboard/firebase-config.js` with the Firebase Web app configuration and the device UID. Account passwords are entered through the sign-in form.

From the repository root, start a local HTTP server:

```powershell
python -m http.server 8000 --bind 127.0.0.1 --directory dashboard
```

Open [http://localhost:8000](http://localhost:8000) and sign in with the **reader account**. Python 3 serves the static files; no frontend build step is required. The Firebase modules load from their CDN, so internet access is needed.

## Repository structure

```text
iot-water-tank-monitor/
├── firmware/       # ESP32 firmware, calibration reader, and board check
├── dashboard/      # Web interface, charts, alerts, and display logic
├── firebase/       # Realtime Database access and validation rules
├── docs/           # Hardware, wiring, calibration, and architecture
└── tests/          # C++/JavaScript checks and recorded observations
```

## Testing

The repository includes C++ tests for calibration, filtering, and cloud protocol helpers, plus JavaScript tests for reading validation, history selection, chart gaps, and alert conditions.

Run the dashboard tests with Node.js:

```powershell
node --test tests/dashboard_readings_test.mjs tests/dashboard_monitoring_test.mjs
```

See the [testing guide](tests/README.md) for C++ commands and physical checks. Software tests validate processing logic; measurement accuracy depends on the container calibration, sensor alignment, and water surface.

## Documentation

- [Project booklet (PDF)](docs/iot-water-tank-monitor-booklet.pdf)
- [System architecture](docs/architecture.md)
- [Firmware reference](firmware/README.md)
- [Dashboard setup and behavior](dashboard/README.md)
- [Wiring and voltage divider](docs/wiring.md)
- [Container calibration](docs/calibration.md)
- [Firebase storage and authentication](docs/cloud.md)
- [Technical decisions](docs/decisions.md)

## Prototype notes

Calibration belongs to the current container and sensor mounting. Recalibrate after changing either. Offline measurements are not buffered as a complete history; the uploader keeps the latest result. Dashboard alerts are evaluated while the page is open, and threshold preferences are saved in that browser.
