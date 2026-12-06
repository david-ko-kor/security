/* UNO + HC-SR04 + SG90 + two LEDs.
 * USB: 115200, newline-delimited ASCII.
 * Sensor never authorizes entry by itself. OPEN requires ARM + fresh presence.
 * V2: AUTO_CLOSE requires confirmed clearance; re-detection reverses auto closing.
 * STOP/communication loss: red lamp, hold last commanded angle; no automatic close.
 */
#include <Servo.h>

const byte TRIG_PIN = 9, ECHO_PIN = 10, SERVO_PIN = 6;
const byte RED_LED = 3, GREEN_LED = 4;
const int CLOSED_ANGLE = 90, OPEN_ANGLE = 60;
const float DETECT_CM = 15.0, CLEAR_CM = 25.0;
const unsigned long LINK_TIMEOUT = 3500;

Servo gate;
int currentAngle = CLOSED_ANGLE, targetAngle = CLOSED_ANGLE;
bool moving = false, settling = false, present = false;
bool sensorValid = false, armed = false, linked = false;
bool green = false;
bool automaticClosing = false, clearTiming = false;
unsigned long clearSince = 0;
byte nearCount = 0, farCount = 0;
unsigned long lastPing = 0, lastSensor = 0, lastStep = 0;
unsigned long settleStart = 0, lastStatus = 0;
const char* state = "CLOSING";
char input[48];
byte inputLength = 0;
bool overflow = false;

void lamp(bool allow) {
  green = allow;
  digitalWrite(RED_LED, allow ? LOW : HIGH);
  digitalWrite(GREEN_LED, allow ? HIGH : LOW);
  Serial.println(allow ? F("LAMP:GREEN") : F("LAMP:RED"));
}

void status() {
  Serial.print(F("STATE:")); Serial.println(state);
  Serial.println(green ? F("LAMP:GREEN") : F("LAMP:RED"));
}

void hold() {
  armed = false;
  automaticClosing = false;
  clearTiming = false;
  if (moving || settling) {
    moving = settling = false;
    targetAngle = currentAngle;
    state = "HOLD";
  }
  lamp(false);
  status();
}

void moveTo(bool open) {
  if (open) automaticClosing = false;
  lamp(false);
  targetAngle = open ? OPEN_ANGLE : CLOSED_ANGLE;
  moving = true;
  settling = false;
  state = open ? "OPENING" : "CLOSING";
  status();
}

void command(const char* text) {
  if (!strcmp(text, "HELLO")) {
    Serial.println(F("READY:AI_GATE_V2"));
    status();
    return;
  }
  if (!strcmp(text, "PING")) {
    lastPing = millis();
    linked = true;
    return;
  }
  if (!strcmp(text, "STOP")) { hold(); return; }
  if (!linked || millis() - lastPing > LINK_TIMEOUT) {
    Serial.println(F("ERR:NO_HEARTBEAT")); return;
  }
  if (!strcmp(text, "ARM")) {
    if (strcmp(state, "CLOSED")) {
      Serial.println(F("ERR:NOT_CLOSED")); return;
    }
    armed = true;
    Serial.println(F("ARMED"));
  } else if (!strcmp(text, "OPEN")) {
    if (armed && present && sensorValid && !strcmp(state, "CLOSED")) {
      moveTo(true);
    } else {
      Serial.println(F("ERR:OPEN_REJECTED"));
    }
  } else if (!strcmp(text, "MANUAL_OPEN")) {
    armed = false; moveTo(true);
  } else if (!strcmp(text, "AUTO_CLOSE")) {
    // Recheck on the MCU, not just in the computer app.
    if (armed && sensorValid && !present && clearTiming
        && millis() - clearSince >= 2000 && !strcmp(state, "OPEN")) {
      automaticClosing = true;
      moveTo(false);
    } else {
      Serial.println(F("EVENT:CLOSE_BLOCKED"));
    }
  } else if (!strcmp(text, "CLOSE")) {
    armed = false; automaticClosing = false; moveTo(false);
  } else {
    Serial.println(F("ERR:UNKNOWN_COMMAND"));
  }
}

void readCommands() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      if (overflow) Serial.println(F("ERR:COMMAND_TOO_LONG"));
      else if (inputLength) {
        input[inputLength] = '\0';
        command(input);
      }
      inputLength = 0; overflow = false;
    } else if (inputLength < sizeof(input) - 1 && !overflow) {
      input[inputLength++] = ch;
    } else { overflow = true; }
  }
}

void measure() {
  digitalWrite(TRIG_PIN, LOW); delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 25000UL);
  float cm = duration * 0.0343 / 2.0;
  sensorValid = duration && cm >= 2 && cm <= 400;
  if (!sensorValid) {
    nearCount = farCount = 0;
    clearTiming = false;
    Serial.println(F("SENSOR_INVALID"));
    if (automaticClosing) {
      hold();
      Serial.println(F("FAULT:CLOSE_SENSOR_INVALID"));
    }
    return;
  }
  Serial.print(F("DIST:")); Serial.println(cm, 1);
  if (cm >= CLEAR_CM) {
    if (!clearTiming) { clearTiming = true; clearSince = millis(); }
  } else {
    clearTiming = false;
    // React to the first near sample while closing; do not wait for debounce.
    if (automaticClosing) {
      Serial.println(F("EVENT:REOPEN"));
      moveTo(true);
    }
  }
  if (cm <= DETECT_CM) {
    farCount = 0;
    if (nearCount < 3) nearCount++;
    if (nearCount >= 3) present = true;
  } else if (cm >= CLEAR_CM) {
    nearCount = 0;
    if (farCount < 3) farCount++;
    if (farCount >= 3) present = false;
  } else { nearCount = farCount = 0; }
  Serial.println(present ? F("PRESENT:1") : F("PRESENT:0"));
}

void updateMotor() {
  unsigned long now = millis();
  if (moving && now - lastStep >= 20) {
    lastStep = now;
    if (currentAngle < targetAngle) currentAngle++;
    if (currentAngle > targetAngle) currentAngle--;
    gate.write(currentAngle);
    if (currentAngle == targetAngle) {
      moving = false; settling = true; settleStart = now;
    }
  }
  if (settling && now - settleStart >= 300) {
    settling = false;
    bool open = targetAngle == OPEN_ANGLE;
    automaticClosing = false;
    state = open ? "OPEN" : "CLOSED";
    lamp(open && linked);
    status();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT); pinMode(ECHO_PIN, INPUT);
  pinMode(RED_LED, OUTPUT); pinMode(GREEN_LED, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  gate.write(CLOSED_ANGLE);
  gate.attach(SERVO_PIN);
  lamp(false);
  settling = true; settleStart = millis();
  Serial.println(F("READY:AI_GATE_V2"));
  status();
}

void loop() {
  readCommands();
  unsigned long now = millis();
  if (linked && now - lastPing > LINK_TIMEOUT) {
    linked = false;
    hold();
    Serial.println(F("FAULT:LINK_TIMEOUT"));
  }
  updateMotor();
  if (now - lastSensor >= 120) { lastSensor = now; measure(); }
  if (now - lastStatus >= 1000) { lastStatus = now; status(); }
}
