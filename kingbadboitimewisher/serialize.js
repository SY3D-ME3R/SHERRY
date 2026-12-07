// serialize.js — message serializer for kingbadboitimewisher/oke.js.
//
// FIXED 2026-12-06: oke.js required './serialize' but the file did not
// exist, so sock.serializeM() always threw MODULE_NOT_FOUND. This module
// delegates to the existing smsg serializer in allfunc/myfunc1.js — the
// same (conn, message, store) shape the rest of the bot already uses.
const { smsg } = require('../allfunc/myfunc1');

module.exports = (m, sock, store) => smsg(sock, m, store);
