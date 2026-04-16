const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'guild-config.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function save(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function getGuildConfig(guildId) {
  return load()[guildId] ?? {};
}

function setGuildConfig(guildId, data) {
  const config = load();
  config[guildId] = { ...config[guildId], ...data };
  save(config);
}

module.exports = { getGuildConfig, setGuildConfig };
