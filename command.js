// command.js — minimal `cmd` registry for the legacy antilink modules.
//
// FIXED 2026-12-06: antilink.js, commands/antilink.js and
// handlers/antilink.js all required '../command', which did not exist, so
// any of those files threw on load (MODULE_NOT_FOUND). This registry makes
// them loadable. NOTE: drenox.js does not load these files — it has its own
// built-in antilink (per-chat settings via Settings.js). This registry only
// collects the definitions so the legacy modules can be required safely.
const registry = [];

function cmd(def, handler) {
  const entry = { ...def, handler };
  registry.push(entry);
  return entry;
}

module.exports = { cmd, registry };
