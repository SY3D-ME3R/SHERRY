require('dotenv').config();
require('./setting/config');

const fs = require('fs');
const path = require('path');
const chalk = require('chalk');
const figlet = require('figlet');
const startpairing = require('./pair');

const PAIRING_DIR = path.join(__dirname, 'kingbadboitimewisher', 'pairing');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function autoLoadSessions() {
  fs.mkdirSync(PAIRING_DIR, { recursive: true });
  const entries = await fs.promises.readdir(PAIRING_DIR, { withFileTypes: true });
  const sessions = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{7,15}@s\.whatsapp\.net$/.test(entry.name)) continue;
    const credsFile = path.join(PAIRING_DIR, entry.name, 'creds.json');
    try {
      const creds = JSON.parse(await fs.promises.readFile(credsFile, 'utf8'));
      if (creds.registered === true) sessions.push(entry.name);
    } catch {
      console.warn(chalk.yellow(`⚠️ Skipping incomplete session: ${entry.name}`));
    }
  }

  console.log(chalk.cyan(`🔄 Restoring ${sessions.length} saved WhatsApp session(s)...`));
  for (let i = 0; i < sessions.length; i++) {
    try {
      await startpairing(sessions[i], true);
      console.log(chalk.green(`✅ Session restored: ${sessions[i]}`));
    } catch (error) {
      console.error(chalk.red(`❌ Could not restore ${sessions[i]}: ${error.message}`));
    }
    if (i < sessions.length - 1) await delay(1500);
  }
}

async function initialize() {
  console.log(chalk.cyan(figlet.textSync('sherryXploit', { font: 'Standard' })));
  console.log(chalk.yellow('\n═══════════════════════════════════════════════'));
  console.log(chalk.green('   sherryXploit WhatsApp Multi-Device'));
  console.log(chalk.yellow('═══════════════════════════════════════════════\n'));

  // Load the existing WhatsApp command handler before any session connects.
  require('./drenox');
  await autoLoadSessions();

  const panel = require('./web-panel');
  panel.startWebPanel();

  console.log(chalk.green('\n✅ WhatsApp command handler: loaded'));
  console.log(chalk.green('✅ Web pairing panel: active'));
  console.log(chalk.green('✅ Telegram subsystem: removed'));
  console.log(chalk.blue('🌐 Open the service URL to link a WhatsApp device.'));

  // FIXED 2026-12-06: ecosystem.config.js sets PM2 wait_ready: true, but
  // nothing ever sent the 'ready' signal, so PM2 killed/restarted the app
  // after listen_timeout (30s) on every boot.
  if (typeof process.send === 'function') process.send('ready');
}

process.on('unhandledRejection', error => {
  console.error(chalk.red('Unhandled promise rejection:'), error?.stack || error);
});
process.on('uncaughtException', error => {
  console.error(chalk.red('Uncaught exception:'), error?.stack || error);
});

async function shutdown(signal) {
  console.log(chalk.yellow(`\n${signal} received; shutting down...`));
  try { require('./web-panel').stopWebPanel(); } catch {}
  process.exit(0);
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

initialize().catch(error => {
  console.error(chalk.red('Fatal startup error:'), error?.stack || error);
  process.exit(1);
});
