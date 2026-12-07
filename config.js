// config.js — shared config object for the legacy antilink modules.
//
// FIXED 2026-12-06: antilink.js, commands/antilink.js and
// handlers/antilink.js all required '../config', which did not exist.
// ANTI_LINK is persisted in the root setting.json (the same file
// Settings.js reads). The bot's live antilink lives in drenox.js (per-chat
// settings); this is only the legacy modules' view of the global switch.
const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(__dirname, 'setting.json');

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function writeSettings(data) {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(data, null, 2));
}

const config = {};
Object.defineProperty(config, 'ANTI_LINK', {
  get() {
    const s = readSettings();
    return s.ANTI_LINK || 'false';
  },
  set(value) {
    const s = readSettings();
    s.ANTI_LINK = String(value);
    writeSettings(s);
  },
  enumerable: true,
  configurable: true
});

module.exports = config;
