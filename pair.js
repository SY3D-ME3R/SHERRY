const {
    default: makeWASocket,
    jidDecode,
    jidNormalizedUser,
    DisconnectReason,
    PHONENUMBER_MCC,
    makeCacheableSignalKeyStore,
    useMultiFileAuthState,
    Browsers,
    getContentType,
    proto,
    downloadContentFromMessage,
    generateWAMessageContent,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");
const handleMessage = require("./drenox");
const NodeCache = require("node-cache");
const _ = require('lodash')
const {
    Boom
} = require('@hapi/boom')
const PhoneNumber = require('awesome-phonenumber')
const pairingCode = true; // Pairing codes are requested by the web panel.
const useMobile = process.argv.includes("--mobile");
const pino = require('pino')
const FileType = require('file-type')
const fs = require('fs')
const path = require('path')
let themeemoji = "😎";
const chalk = require('chalk')
const { writeExif, imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./allfunc/exif');
const { isUrl, generateMessageTag, getBuffer, getSizeMedia, fetch } = require('./allfunc/myfunc')

// 🔥 WHATSAPP VERSION FIX (2026-12-07): the bundled WA version in Baileys
// 7.1.0 ([2,3000,1056491763]) is stale — WhatsApp drops the websocket
// (1006/408, "QR refs attempts ended") and NO pairing code is ever issued.
// Same signature as BOT 2's 2026-12-01 stale-version incident. Fetch the
// latest version and pass it to the socket.
// FIX 2 (2026-12-07 ~18:24 PKT): fetchLatestBaileysVersion() NEVER throws —
// on any failure it silently returns the STALE bundled version with
// isLatest:false, so the old code logged "Using latest" while actually
// using the stale version. Now check isLatest and fall back to the
// hardcoded latest version verified 2026-12-07 ([2,3000,1057620564],
// upstream Defaults/index.ts line 7). A 15s timeout stops a hanging fetch
// from stalling pairing. Concurrent callers share one in-flight fetch.
const HARDCODED_WA_VERSION = [2, 3000, 1057620564];
let waVersionPromise = null;
function getWaVersion() {
    if (!waVersionPromise) {
        waVersionPromise = (async () => {
            try {
                const fetched = await Promise.race([
                    fetchLatestBaileysVersion(),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('version fetch timed out after 15s')), 15000))
                ]);
                if (fetched && fetched.isLatest && Array.isArray(fetched.version)) {
                    console.log(chalk.green(`✓ Using latest WhatsApp version: ${fetched.version.join('.')}`));
                    return fetched.version;
                }
                console.log(chalk.yellow(`⚠️ Version fetch fell back (isLatest=false), using hardcoded latest: ${HARDCODED_WA_VERSION.join('.')}`));
                return HARDCODED_WA_VERSION;
            } catch (e) {
                console.log(chalk.yellow(`⚠️ Could not fetch latest WhatsApp version (${e.message}), using hardcoded latest: ${HARDCODED_WA_VERSION.join('.')}`));
                return HARDCODED_WA_VERSION;
            }
        })();
    }
    return waVersionPromise;
}

// Use the host's configured DNS resolver (Railway/local environments may differ).

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const pairingResultPath = (number) => path.join(__dirname, 'kingbadboitimewisher', 'pairing', `${String(number).replace(/[^0-9]/g, '')}@s.whatsapp.net.pairing.json`);
const sessionDirectory = (number) => {
    const digits = String(number).replace(/\D/g, '');
    if (!/^\d{7,15}$/.test(digits) || digits.startsWith('0')) throw new Error('Invalid international WhatsApp number.');
    return path.join(__dirname, 'kingbadboitimewisher', 'pairing', `${digits}@s.whatsapp.net`);
};
const savePairingResult = (number, result) => {
    ensureDirectoryExists(path.dirname(pairingResultPath(number)));
    fs.writeFileSync(pairingResultPath(number), JSON.stringify({ number, ...result, timestamp: new Date().toISOString() }, null, 2), 'utf8');
};
const waitForQrReady = (socket, timeoutMs = 30000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('WhatsApp connection did not become ready for pairing within 30 seconds.')), timeoutMs);
    const onUpdate = (update) => {
        if (update?.qr) finish(null);
        else if (update?.connection === 'close') finish(new Error('WhatsApp closed the connection before pairing was ready.'));
    };
    const finish = (error) => {
        clearTimeout(timer);
        socket.ev.off('connection.update', onUpdate);
        error ? reject(error) : resolve();
    };
    socket.ev.on('connection.update', onUpdate);
});


// Minimal message store compatible with Baileys 7.x (makeInMemoryStore was removed).
const messageStore = new Map();
const store = {
    bind(ev) {
        ev.on('messages.upsert', ({ messages = [] }) => {
            for (const message of messages) {
                if (message?.key?.remoteJid && message?.key?.id && message.message) {
                    if (messageStore.size >= 5000) messageStore.delete(messageStore.keys().next().value);
                    messageStore.set(`${message.key.remoteJid}:${message.key.id}`, message);
                }
            }
        });
    },
    async loadMessage(jid, id) {
        return messageStore.get(`${jid}:${id}`) || null;
    }
};
let msgRetryCounterCache;

// Newsletter channels to auto-follow
const NEWSLETTER_CHANNELS = [];

// Group invite codes to auto-join
// 🔥 Other/unrelated channel link removed — only the official sherryXploit
// channel above should be referenced anywhere in the bot.
const GROUP_INVITE_LINKS = [
];

// Emoji to react with on newsletter messages
const NEWSLETTER_REACTIONS = ["❤️", "🔥", "👍", "🌚", "😮", "🫠", "✨", "🥰", "🖤", "🎉", "🌝", "😍"];

// Track which newsletters we've followed
const followedNewsletters = new Set();

// Function to get random reaction
function getRandomReaction() {
    return NEWSLETTER_REACTIONS[Math.floor(Math.random() * NEWSLETTER_REACTIONS.length)];
}

const rentbotTracker = new Map();
const MAX_RETRIES_440 = 3;
const MAX_CONCURRENT_CONNECTIONS = 2;
const CONNECTION_DELAY = 1000;

const connectionQueue = [];
let activeConnections = 0;

function processQueue() {
    if (activeConnections < MAX_CONCURRENT_CONNECTIONS && connectionQueue.length > 0) {
        activeConnections++;
        const { kingbadboiNumber, isReconnect, resolve, reject } = connectionQueue.shift();
        
        startpairing(kingbadboiNumber, isReconnect)
            .then(result => {
                activeConnections--;
                resolve(result);
                setTimeout(processQueue, CONNECTION_DELAY);
            })
            .catch(error => {
                activeConnections--;
                reject(error);
                setTimeout(processQueue, CONNECTION_DELAY);
            });
    }
}

// 🔥 BUG FIX: every internal reconnect (restartRequired, connectionLost,
// error 440, etc) used to call queuePairing() -> startpairing() from
// scratch with NO way to say "this is just a reconnect, not a fresh
// pairing request". startpairing() would then see state.creds.registered
// still false (saveCreds hadn't caught up to disk yet) and request a
// BRAND NEW pairing code — silently invalidating the code already shown
// to the user on the web page, seconds before they could type it in. That's
// exactly what produced "code incorrect" no matter how fast they were.
// isReconnect=true skips the code-request branch entirely; a reconnect
// should only ever resume the existing session, never mint a new code.
function queuePairing(kingbadboiNumber, isReconnect = false) {
    return new Promise((resolve, reject) => {
        connectionQueue.push({ kingbadboiNumber, isReconnect, resolve, reject });
        processQueue();
    });
}

function deleteFolderRecursive(folderPath) {
    if (fs.existsSync(folderPath)) {
        fs.readdirSync(folderPath).forEach(file => {
            const curPath = path.join(folderPath, file);
            if (fs.lstatSync(curPath).isDirectory()) {
                deleteFolderRecursive(curPath);
            } else {
                fs.unlinkSync(curPath);
            }
        });
        fs.rmdirSync(folderPath);
    }
}

async function validateSession(kingbadboiNumber) {
    const sessionPath = sessionDirectory(kingbadboiNumber);
    const credsPath = path.join(sessionPath, 'creds.json');
    
    if (!fs.existsSync(credsPath)) {
        console.log(chalk.yellow(`⚠️ No creds.json for ${kingbadboiNumber}`));
        return false;
    }
    
    try {
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        if (!creds.me || !creds.me.id) {
            console.log(chalk.yellow(`⚠️ Invalid session for ${kingbadboiNumber}, cleaning up...`));
            deleteFolderRecursive(sessionPath);
            return false;
        }
        return true;
    } catch (e) {
        console.log(chalk.red(`❌ Corrupt session for ${kingbadboiNumber}: ${e.message}`));
        deleteFolderRecursive(sessionPath);
        return false;
    }
}

function forceCleanupSession(kingbadboiNumber) {
    const sessionPath = sessionDirectory(kingbadboiNumber);
    
    try {
        if (fs.existsSync(sessionPath)) {
            deleteFolderRecursive(sessionPath);
            console.log(chalk.red(`🗑️ Force cleaned: ${kingbadboiNumber}`));
        }
        
        if (rentbotTracker.has(kingbadboiNumber)) {
            const tracker = rentbotTracker.get(kingbadboiNumber);
            if (tracker.connection) {
                try {
                    tracker.connection.end();
                    tracker.connection.ws?.close();
                } catch (e) {
                    // Ignore
                }
            }
            rentbotTracker.delete(kingbadboiNumber);
        }
        
        return true;
    } catch (e) {
        console.log(chalk.red(`❌ Error force cleaning ${kingbadboiNumber}: ${e.message}`));
        return false;
    }
}

// Session persistence: never delete a linked WhatsApp session just because
// its directory has not been modified for 24 hours. Users can remove it with /unpair.
function cleanupExpiredSessions() { return; }


function ensureDirectoryExists(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
        console.log(chalk.blue(`📁 Created directory: ${dirPath}`));
    }
}

async function startpairing(kingbadboiNumber, isReconnect = false) {
    ensureDirectoryExists(path.join(__dirname, 'kingbadboitimewisher', 'pairing'));

    // Store each pairing result separately; simultaneous users cannot receive
    // another user's stale/overwritten code.
    if (!isReconnect) {
        try { fs.unlinkSync(pairingResultPath(kingbadboiNumber)); } catch {}
    }
    
    if (!rentbotTracker.has(kingbadboiNumber)) {
        rentbotTracker.set(kingbadboiNumber, {
            connection: null,
            retryCount: 0,
            disconnected: false,
            lastActivity: Date.now()
        });
    }
    
    const tracker = rentbotTracker.get(kingbadboiNumber);
    tracker.retryCount++;
    tracker.disconnected = false;
    tracker.lastActivity = Date.now();

    // WhatsApp version: fetch the latest (see getWaVersion above) instead of
    // relying on the version bundled with the installed Baileys release.
    const waVersion = await getWaVersion();

    const sessionPath = sessionDirectory(kingbadboiNumber);
    ensureDirectoryExists(sessionPath);
    
    const {
        state,
        saveCreds
    } = await useMultiFileAuthState(sessionPath);

    const bad = makeWASocket({
        logger: pino({ level: "silent" }),
        auth: state,
        ...(waVersion ? { version: waVersion } : {}),
        // NOTE: no autoConnect here — the ITACHI-BAILEYS fork (rc14)
        // has no autoConnect option and no socket.connect(); the
        // socket connects on creation, like BOT 2's lib/qrPair.js.
        // 🔥 SOCKET CONFIG FIX (2026-12-07 ~18:35 PKT): v11 proved the
        // version is NOT the problem — with the correct latest version
        // [2,3000,1057620564] the WS still died 1006/408 with
        // "QR refs attempts ended". Align with BOT 2's proven pairing
        // config (lib/qrPair.js, same Heroku platform):
        // - browser: static Chrome UA, not Edge (BOT 2 uses
        //   ['Ubuntu','Chrome','20.0.04']).
        // - syncFullHistory: false — full sync stalls the fragile
        //   connection (v11 logs showed "Loading Chat [undefined%]" x7
        //   at connect); BOT 2 sets false with the same warning.
        // - defaultQueryTimeoutMs: undefined — BOT 2 never times out
        //   queries; SHERRY's 60s timeout killed the slow QR-refs query
        //   and Baileys gave up after retries.
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        getMessage: async key => {
            if (!store) return { conversation: '' };
            const jid = key.remoteJid;
            const msg = await store.loadMessage(jid, key.id);
            return msg?.message || '';
        },
        shouldSyncHistoryMessage: msg => {
            console.log(`\x1b[32mLoading Chat [${msg.progress}%]\x1b[39m`);
            return !!msg.syncType;
        },
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: undefined,
        keepAliveIntervalMs: 30000,
        emitOwnEvents: true,
        fireInitQueries: true,
        generateHighQualityLinkPreview: true,
        syncFullHistory: false,
        markOnlineOnConnect: true,
    })
    
    tracker.connection = bad;
    tracker.authState = state;
    
    if (store) store.bind(bad.ev);

    // 🔎 DIAGNOSTICS: "Socket never opened" was a dead end — it told us the
    // socket didn't open in time, but not WHY (network block, TLS/handshake
    // failure, WhatsApp rejecting the connection, etc). We hook the raw ws
    // events so the real reason gets logged and saved to per-number pairing result file instead
    // of the generic 'socket_not_ready' string.
    const wsDiag = { lastError: null, lastCloseCode: null, lastCloseReason: null };
    if (bad.ws) {
        bad.ws.on('error', (err) => {
            wsDiag.lastError = err?.message || String(err);
            console.log(chalk.red(`🛑 WS error for ${kingbadboiNumber}: ${wsDiag.lastError}`));
        });
        bad.ws.on('unexpected-response', (_req, res) => {
            wsDiag.lastError = `unexpected-response status=${res?.statusCode}`;
            console.log(chalk.red(`🛑 WS unexpected response for ${kingbadboiNumber}: ${res?.statusCode}`));
        });
        bad.ws.on('close', (code, reason) => {
            wsDiag.lastCloseCode = code;
            wsDiag.lastCloseReason = reason ? reason.toString() : null;
            console.log(chalk.yellow(`🔌 WS closed for ${kingbadboiNumber} before opening: code=${code} reason=${wsDiag.lastCloseReason}`));
        });
    }

    if (isReconnect) {
        // A reconnect (restartRequired / connectionLost / etc) must NEVER
        // request a new code — it only exists to let Baileys finish/resume
        // the handshake on the SAME session that was already issued a code.
        // Falls straight through to the event listeners below and lets the
        // socket connect on its own.
    } else if (pairingCode && !state.creds.registered) {
        if (useMobile) throw new Error('Pairing codes are not supported in mobile API mode.');
        const phoneNumber = kingbadboiNumber.replace(/[^0-9]/g, '');
        if (!/^\d{7,15}$/.test(phoneNumber) || phoneNumber.startsWith('0')) {
            throw new Error('Invalid phone number. Use country code and digits only.');
        }

        (async () => {
            try {
                // ITACHI-BAILEYS fork (rc14) has no socket.connect() and no
                // autoConnect option — the socket connects on creation, like
                // BOT 2's lib/qrPair.js. Just wait for connection.update.qr
                // (readiness signal), then request exactly one code.
                // Blind retries can invalidate a code already shown.
                await waitForQrReady(bad, 30000);
                const rawCode = await bad.requestPairingCode(phoneNumber);
                if (!rawCode) throw new Error('WhatsApp returned an empty pairing code.');
                const code = rawCode.match(/.{1,4}/g)?.join('-') || rawCode;
                savePairingResult(kingbadboiNumber, { code });
                console.log(chalk.green(`✓ Fresh pairing code generated for ${phoneNumber}`));
            } catch (err) {
                console.error(chalk.red(`Pairing code request failed for ${phoneNumber}: ${err.message}`));
                savePairingResult(kingbadboiNumber, { error: err.message || 'pairing_failed' });
                try { bad.end?.(err); } catch {}
            }
        })();
    } else if (pairingCode && state.creds.registered) {
        // If this number is already
        // linked, say so immediately instead of making the web panel wait
        // out the full web-panel polling window only to time out with a confusing error.
        try {
            ensureDirectoryExists(path.join(__dirname, 'kingbadboitimewisher', 'pairing'));
            savePairingResult(kingbadboiNumber, { alreadyLinked: true });
        } catch {}
    }

    bad.newsletterMsg = async (key, content = {}, timeout = 5000) => {
        const { type: rawType = 'INFO', name, description = '', picture = null, react, id, newsletter_id = key, ...media } = content;
        const type = rawType.toUpperCase();
        if (react) {
            if (!(newsletter_id.endsWith('@newsletter') || !isNaN(newsletter_id))) throw [{ message: 'Use Id Newsletter', extensions: { error_code: 204, severity: 'CRITICAL', is_retryable: false }}]
            if (!id) throw [{ message: 'Use Id Newsletter Message', extensions: { error_code: 204, severity: 'CRITICAL', is_retryable: false }}]
            const hasil = await bad.query({
                tag: 'message',
                attrs: {
                    to: key,
                    type: 'reaction',
                    'server_id': id,
                    id: generateMessageTag()
                },
                content: [{
                    tag: 'reaction',
                    attrs: {
                        code: react
                    }
                }]
            });
            return hasil
        } else if (media && typeof media === 'object' && Object.keys(media).length > 0) {
            const msg = await generateWAMessageContent(media, { upload: bad.waUploadToServer });
            const anu = await bad.query({
                tag: 'message',
                attrs: { to: newsletter_id, type: 'text' in media ? 'text' : 'media' },
                content: [{
                    tag: 'plaintext',
                    attrs: /image|video|audio|sticker|poll/.test(Object.keys(media).join('|')) ? { mediatype: Object.keys(media).find(key => ['image', 'video', 'audio', 'sticker','poll'].includes(key)) || null } : {},
                    content: proto.Message.encode(msg).finish()
                }]
            })
            return anu
        } else {
            if ((/(FOLLOW|UNFOLLOW|DELETE)/.test(type)) && !(newsletter_id.endsWith('@newsletter') || !isNaN(newsletter_id))) return [{ message: 'Use Id Newsletter', extensions: { error_code: 204, severity: 'CRITICAL', is_retryable: false }}]
            const _query = await bad.query({
                tag: 'iq',
                attrs: {
                    to: 's.whatsapp.net',
                    type: 'get',
                    xmlns: 'w:mex'
                },
                content: [{
                    tag: 'query',
                    attrs: {
                        query_id: type == 'FOLLOW' ? '9926858900719341' : type == 'UNFOLLOW' ? '7238632346214362' : type == 'CREATE' ? '6234210096708695' : type == 'DELETE' ? '8316537688363079' : '6563316087068696'
                    },
                    content: new TextEncoder().encode(JSON.stringify({
                        variables: /(FOLLOW|UNFOLLOW|DELETE)/.test(type) ? { newsletter_id } : type == 'CREATE' ? { newsletter_input: { name, description, picture }} : { fetch_creation_time: true, fetch_full_image: true, fetch_viewer_metadata: false, input: { key, type: (newsletter_id.endsWith('@newsletter') || !isNaN(newsletter_id)) ? 'JID' : 'INVITE' }}
                    }))
                }]
            }, timeout);
            const res = JSON.parse(_query.content[0].content)?.data?.xwa2_newsletter || JSON.parse(_query.content[0].content)?.data?.xwa2_newsletter_join_v2 || JSON.parse(_query.content[0].content)?.data?.xwa2_newsletter_leave_v2 || JSON.parse(_query.content[0].content)?.data?.xwa2_newsletter_create || JSON.parse(_query.content[0].content)?.data?.xwa2_newsletter_delete_v2 || JSON.parse(_query.content[0].content)?.errors || JSON.parse(_query.content[0].content)
            res.thread_metadata ? (res.thread_metadata.host = 'https://mmg.whatsapp.net') : null
            return res
        }
    }

    bad.decodeJid = (jid) => {
        if (!jid) return jid;
        if (/:\d+@/gi.test(jid)) {
            let decode = jidDecode(jid) || {};
            return decode.user && decode.server && `${decode.user}@${decode.server}` || jid;
        } else {
            return jid;
        }
    };
    
    // 🔥 MESSAGE HANDLER - This processes ALL incoming messages
    bad.ev.on('messages.upsert', async chatUpdate => {
        try {
            const badboijid = chatUpdate.messages[0];
            if (!badboijid.message) return;
            
            badboijid.message = (Object.keys(badboijid.message)[0] === 'ephemeralMessage') 
                ? badboijid.message.ephemeralMessage.message 
                : badboijid.message;
            
            let botNumber = await bad.decodeJid(bad.user.id);
            let antiswview = global.db?.data?.settings?.[botNumber]?.antiswview || false;
            
            // Auto-read status
            if (antiswview) {
                if (badboijid.key && badboijid.key.remoteJid === 'status@broadcast'){  
                    await bad.readMessages([badboijid.key]);
                }
            }

            // 🔥 NEWSLETTER AUTO-REACT (runs in background, doesn't block commands)
            if (badboijid.key && badboijid.key.remoteJid && badboijid.key.remoteJid.endsWith('@newsletter')) {
                const newsletterJid = badboijid.key.remoteJid;
                const messageId = badboijid.key.id;
                const serverId = badboijid.key.server_id || messageId;
                
                // Check if this is one of our tracked newsletters
                if (NEWSLETTER_CHANNELS.includes(newsletterJid)) {
                    // Process in background without blocking
                    setImmediate(async () => {
                        const delay = Math.floor(Math.random() * 3000) + 3000;
                        
                        setTimeout(async () => {
                            try {
                                const randomReaction = getRandomReaction();
                                
                                // Ensure we're following (only once per session)
                                if (!followedNewsletters.has(newsletterJid)) {
                                    try {
                                        await bad.newsletterMsg(newsletterJid, { type: 'FOLLOW' });
                                        followedNewsletters.add(newsletterJid);
                                        await sleep(1500);
                                    } catch (followErr) {
                                        console.log(chalk.yellow(`⚠️ Follow error: ${followErr.message}`));
                                    }
                                }
                                
                                // Send reaction
                                const reactionResult = await bad.query({
                                    tag: 'message',
                                    attrs: {
                                        to: newsletterJid,
                                        type: 'reaction',
                                        'server_id': serverId,
                                        id: generateMessageTag()
                                    },
                                    content: [{
                                        tag: 'reaction',
                                        attrs: {
                                            code: randomReaction
                                        }
                                    }]
                                });
                                
                                if (!reactionResult.error) {
                                    console.log(chalk.green(`✅ Reacted with ${randomReaction} to newsletter`));
                                }
                                
                            } catch (err) {
                                // Silently fail - don't spam console
                            }
                        }, delay);
                    });
                    
                    // Don't process newsletter messages as regular messages
                    return;
                }
            }

            // 🔥 REGULAR MESSAGE PROCESSING - This handles all your commands
            if (!bad.public && !badboijid.key.fromMe && chatUpdate.type === 'notify') return;
            if (badboijid.key.id.startsWith('BAE5') && badboijid.key.id.length === 16) return;
            
            // Make bad socket available globally
            badboiConnect = bad;
            
            // Create message object
            mek = smsg(badboiConnect, badboijid, store);
            
            // Pass to your command handler (drenox.js)
            handleMessage(badboiConnect, mek, chatUpdate, store);
            
        } catch (err) {
            console.log(chalk.red(`❌ Message handler error: ${err.message}`));
        }
    });

    bad.sendFromOwner = async (jid, text, quoted, options = {}) => {
        for (const a of jid) {
            await bad.sendMessage(a + '@s.whatsapp.net', { text, ...options }, { quoted });
        }
    }
    
    bad.sendImageAsSticker = async (jid, path, quoted, options = {}) => {
        let buff = Buffer.isBuffer(path) ? path : /^data:.*?\/.*?;base64,/i.test(path) ? Buffer.from(path.split`,`[1], 'base64') : /^https?:\/\//.test(path) ? await (await getBuffer(path)) : fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0)
        let buffer
        if (options && (options.packname || options.author)) {
            buffer = await writeExifImg(buff, options)
        } else {
            buffer = await imageToWebp(buff)
        }
        await bad.sendMessage(jid, { sticker: { url: buffer }, ...options }, { quoted })
        .then( response => {
            fs.unlinkSync(buffer)
            return response
        })
    }

    bad.public = true
    bad.sendText = (jid, text, quoted = '', options) => bad.sendMessage(jid, { text: text, ...options }, { quoted })

    bad.getFile = async (PATH, save) => {
        let res
        let data = Buffer.isBuffer(PATH) ? PATH : /^data:.*?\/.*?;base64,/i.test(PATH) ? Buffer.from(PATH.split`,`[1], 'base64') : /^https?:\/\//.test(PATH) ? await (res = await getBuffer(PATH)) : fs.existsSync(PATH) ? (filename = PATH, fs.readFileSync(PATH)) : typeof PATH === 'string' ? PATH : Buffer.alloc(0)
        let type = await FileType.fromBuffer(data) || {
            mime: 'application/octet-stream',
            ext: '.bin'
        }
        filename = path.join(__filename, '../src/' + new Date * 1 + '.' + type.ext)
        if (data && save) fs.promises.writeFile(filename, data)
        return {
            res,
            filename,
            size: await getSizeMedia(data),
            ...type,
            data
        }
    }
    
    bad.ments = (teks = "") => {
        return teks.match("@")
        ? [...teks.matchAll(/@([0-9]{5,16}|0)/g)].map(
            (v) => v[1] + "@s.whatsapp.net"
            )
        : [];
    };
    
    bad.sendFile = async (jid, path, filename = '', caption = '', quoted, ptt = false, options = {}) => {
        let type = await bad.getFile(path, true);
        let { res, data: file, filename: pathFile } = type;

        if (res && res.status !== 200 || file.length <= 65536) {
            try {
                throw {
                    json: JSON.parse(file.toString())
                };
            } catch (e) {
                if (e.json) throw e.json;
            }
        }

        let opt = {
            filename
        };

        if (quoted) opt.quoted = quoted;
        if (!type) options.asDocument = true;

        let mtype = '',
            mimetype = type.mime,
            convert;

        if (/webp/.test(type.mime) || (/image/.test(type.mime) && options.asSticker)) mtype = 'sticker';
        else if (/image/.test(type.mime) || (/webp/.test(type.mime) && options.asImage)) mtype = 'image';
        else if (/video/.test(type.mime)) mtype = 'video';
        else if (/audio/.test(type.mime)) {
            convert = await (ptt ? toPTT : toAudio)(file, type.ext);
            file = convert.data;
            pathFile = convert.filename;
            mtype = 'audio';
            mimetype = 'audio/ogg; codecs=opus';
        } else mtype = 'document';

        if (options.asDocument) mtype = 'document';

        delete options.asSticker;
        delete options.asLocation;
        delete options.asVideo;
        delete options.asDocument;
        delete options.asImage;

        let message = { ...options, caption, ptt, [mtype]: { url: pathFile }, mimetype };
        let m;

        try {
            m = await bad.sendMessage(jid, message,  { ...opt, ...options });
        } catch (e) {
            m = null;
        } finally {
            if (!m) m = await bad.sendMessage(jid, { ...message, [mtype]: file }, { ...opt, ...options });
            file = null;
            return m;
        }
    }

    bad.sendTextWithMentions = async (jid, text, quoted, options = {}) => bad.sendMessage(jid, { text: text, mentions: [...text.matchAll(/@(\d{0,16})/g)].map(v => v[1] + '@s.whatsapp.net'), ...options }, { quoted })

    bad.downloadAndSaveMediaMessage = async (message, filename, attachExtension = true) => {
        let quoted = message.msg ? message.msg : message
        let mime = (message.msg || message).mimetype || ''
        let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
        const stream = await downloadContentFromMessage(quoted, messageType)
        let buffer = Buffer.from([])
        for await(const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk])
        }
        let type = await FileType.fromBuffer(buffer)
        let trueFileName = attachExtension ? ('./sticker/' + filename + '.' + type.ext) : './sticker/' + filename
        await fs.writeFileSync(trueFileName, buffer)
        return trueFileName
    }

    bad.downloadMediaMessage = async (message) => {
        let mime = (message.msg || message).mimetype || ''
        let messageType = message.mtype ? message.mtype.replace(/Message/gi, '') : mime.split('/')[0]
        const stream = await downloadContentFromMessage(message, messageType)
        let buffer = Buffer.from([])
        for await(const chunk of stream) {
            buffer = Buffer.concat([buffer, chunk])
        }
        return buffer
    }

    // 🔥 ENHANCED CONNECTION HANDLER WITH KEEP-ALIVE
    bad.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect } = update;
        const tracker = rentbotTracker.get(kingbadboiNumber);

        if (connection === "close") {
            if (tracker?.disconnected) return;
            let reason = new Boom(lastDisconnect?.error)?.output.statusCode;
            console.log(chalk.yellow(`🔌 Connection closed for ${kingbadboiNumber}, reason: ${reason}`));

            if (reason === 405) {
                console.log(chalk.red.bold(`❌ Error 405 for ${kingbadboiNumber}: Session logged out or invalid`));
                console.log(chalk.yellow(`🗑️ Force cleaning session for ${kingbadboiNumber}...`));
                
                forceCleanupSession(kingbadboiNumber);
                
                tracker.disconnected = true;
                tracker.connection = null;
                
                console.log(chalk.red(`🚫 ${kingbadboiNumber} will NOT reconnect. User must re-pair.`));
                return;
            } else if (reason === 440) {
                if (tracker.retryCount < MAX_RETRIES_440) {
                    console.warn(chalk.yellow(`⚠️ Error 440 for ${kingbadboiNumber}. Retry ${tracker.retryCount}/${MAX_RETRIES_440}...`));
                    await sleep(3000);
                    queuePairing(kingbadboiNumber, true);
                } else {
                    console.error(chalk.red.bold(`❌ Failed after ${MAX_RETRIES_440} attempts for ${kingbadboiNumber}`));
                    forceCleanupSession(kingbadboiNumber);
                    tracker.disconnected = true;
                }
            } else if (reason === DisconnectReason.badSession) {
                console.log(chalk.red(`❌ Invalid Session for ${kingbadboiNumber}`));
                forceCleanupSession(kingbadboiNumber);
                tracker.disconnected = true;
            } else if (reason === DisconnectReason.loggedOut) {
                console.log(chalk.bgRed(`❌ ${kingbadboiNumber} logged out`));
                forceCleanupSession(kingbadboiNumber);
                tracker.disconnected = true;
            } else if (reason === DisconnectReason.connectionClosed || 
                       reason === DisconnectReason.connectionLost || 
                       reason === DisconnectReason.timedOut) {
                const isValid = await validateSession(kingbadboiNumber);
                if (isValid) {
                    console.log(chalk.yellow(`🔄 Reconnecting ${kingbadboiNumber}...`));
                    await sleep(3000);
                    queuePairing(kingbadboiNumber, true);
                } else {
                    console.log(chalk.red(`❌ Invalid session for ${kingbadboiNumber}`));
                    tracker.disconnected = true;
                }
            } else if (reason === DisconnectReason.restartRequired) {
                console.log(chalk.blue(`🔄 Restart required for ${kingbadboiNumber}`));
                await sleep(2000);
                queuePairing(kingbadboiNumber, true);
            } else {
                console.log(chalk.magenta(`❓ Unknown DisconnectReason ${reason} for ${kingbadboiNumber}`));
                if (tracker.retryCount < 2) {
                    await sleep(5000);
                    queuePairing(kingbadboiNumber, true);
                } else {
                    console.log(chalk.red(`❌ Max retries for ${kingbadboiNumber}`));
                    tracker.disconnected = true;
                }
            }
        } else if (connection === "open") {
            savePairingResult(kingbadboiNumber, { linked: true });
            console.log(chalk.bgGreen.black(`✅ Connected: ${kingbadboiNumber}`));
            tracker.retryCount = 0;
            tracker.disconnected = false;
            tracker.lastActivity = Date.now();

            // 🔥 Attitude-style "connected" DM to the user's own number —
            // there was no confirmation message being sent to WhatsApp at all
            // before this, only server console logs the user could never see.
            try {
                const selfJid = jidNormalizedUser(bad.user.id);
                await bad.sendMessage(selfJid, {
                    text: `╭━━━━━━━━━━━━━━━╮
┃   ⚡ 𝗖𝗢𝗡𝗡𝗘𝗖𝗧𝗘𝗗 ⚡   ┃
╰━━━━━━━━━━━━━━━╯

☠︎︎ sherryXploit ☠︎︎ 𝗶𝘀 𝗻𝗼𝘄 𝗹𝗶𝘃𝗲 𝗼𝗻 𝘁𝗵𝗶𝘀 𝗻𝘂𝗺𝗯𝗲𝗿.

𝗬𝗼𝘂'𝗿𝗲 𝗰𝗼𝗻𝗻𝗲𝗰𝘁𝗲𝗱. 𝗘𝘃𝗲𝗿𝘆𝗼𝗻𝗲 𝗲𝗹𝘀𝗲 𝗶𝘀 𝘀𝘁𝗶𝗹𝗹 𝗹𝗼𝗮𝗱𝗶𝗻𝗴 𝗲𝘅𝗰𝘂𝘀𝗲𝘀. 💀

✅ 𝗔𝗹𝗹 𝗰𝗼𝗺𝗺𝗮𝗻𝗱𝘀 𝗮𝗿𝗲 𝗻𝗼𝘄 𝗮𝗰𝘁𝗶𝘃𝗲.
📌 𝗧𝘆𝗽𝗲 .𝗺𝗲𝗻𝘂 𝘁𝗼 𝘀𝗲𝗲 𝘄𝗵𝗮𝘁'𝘀 𝗽𝗼𝘀𝘀𝗶𝗯𝗹𝗲.`
                });
                console.log(chalk.green(`✓ Sent connected confirmation to ${kingbadboiNumber}`));
            } catch (e) {
                console.log(chalk.yellow(`⚠️ Failed to send connected confirmation: ${e.message}`));
            }
            
            // 🔥 KEEP-ALIVE MECHANISM - Runs in background without blocking commands
            const keepAliveInterval = setInterval(async () => {
                if (tracker.disconnected) {
                    clearInterval(keepAliveInterval);
                    return;
                }
                
                try {
                    // Only send presence if connection is active
                    if (bad.ws?.readyState === 1) {
                        await bad.sendPresenceUpdate('available');
                        tracker.lastActivity = Date.now();
                        // Removed console.log to reduce spam - keep-alive is silent
                    }
                } catch (err) {
                    // Silently fail - keep-alive errors are non-critical
                }
            }, 45000); // Every 45 seconds
            
            // Wait before performing auto-actions
            await sleep(10000);
            
            try {
                console.log(chalk.blue('🚀 Starting auto-actions...'));
                
                // Setup event listeners from drenox if available
                const drenoxModule = require('./drenox');
                if (drenoxModule.setupEventListeners && typeof drenoxModule.setupEventListeners === 'function') {
                    try {
                        drenoxModule.setupEventListeners(bad, store);
                        console.log(chalk.green(`✓ Event listeners set up for ${kingbadboiNumber}`));
                    } catch (err) {
                        console.log(chalk.yellow(`⚠️ Event listener setup error: ${err.message}`));
                    }
                }
                
                await sleep(3000);
                
                // Auto-follow newsletters with better error handling
                console.log(chalk.cyan('📰 Following newsletters...'));
                for (const channel of NEWSLETTER_CHANNELS) {
                    try {
                        const result = await bad.newsletterMsg(channel, { type: 'FOLLOW' });
                        followedNewsletters.add(channel);
                        console.log(chalk.green(`✓ Followed: ${channel}`));
                        await sleep(3000);
                    } catch (e) {
                        console.log(chalk.yellow(`✗ Newsletter follow failed for ${channel}: ${e.message}`));
                    }
                }
                
                await sleep(3000);
                
                // Auto-join groups
                console.log(chalk.cyan('👥 Joining groups...'));
                for (const inviteLink of GROUP_INVITE_LINKS) {
                    try {
                        const inviteCode = inviteLink.split('/').pop();
                        const result = await bad.groupAcceptInvite(inviteCode);
                        console.log(chalk.green(`✓ Joined group: ${inviteCode}`));
                        await sleep(3000);
                    } catch (e) {
                        console.log(chalk.yellow(`⚠️ Failed to join ${inviteLink.split('/').pop()}: ${e.message}`));
                    }
                }
                
                console.log(chalk.green.bold(`🎉 𓆩 ☠︎︎ sherryXploit ☠︎︎online: ${kingbadboiNumber}`));
                console.log(chalk.cyan(`📰 Newsletter auto-react is ACTIVE`));
                console.log(chalk.cyan(`💓 Keep-alive running (silent mode)`));
                console.log(chalk.green(`✅ All commands are functional!`));
            } catch (e) {
                console.log(chalk.yellow(`⚠️ Auto-actions failed: ${e.message}`));
            }
        } else if (connection === "connecting") {
            console.log(chalk.blue(`🔄 Connecting ${kingbadboiNumber}...`));
        }
    });

    bad.ev.on('creds.update', saveCreds);

    return bad;
}

function smsg(bad, m, store) {
    if (!m) return m
    let M = proto.WebMessageInfo
    if (m.key) {
        m.id = m.key.id
        m.isBaileys = m.id.startsWith('BAE5') && m.id.length === 16
       
        m.chat = m.key.remoteJid
        m.fromMe = m.key.fromMe
        m.isGroup = m.chat.endsWith('@g.us')
        m.sender = bad.decodeJid(m.fromMe && bad.user.id || m.participant || m.key.participant || m.chat || '')
        if (m.isGroup) m.participant = bad.decodeJid(m.key.participant) || ''
    }
    if (m.message) {
        m.mtype = getContentType(m.message)
        m.msg = (m.mtype == 'viewOnceMessage' ? m.message[m.mtype]?.message?.[getContentType(m.message[m.mtype]?.message)] : m.message[m.mtype]) || {}
        m.body = m.message.conversation || m.msg?.caption || m.msg?.text || (m.mtype == 'listResponseMessage' && m.msg?.singleSelectReply?.selectedRowId) || (m.mtype == 'buttonsResponseMessage' && m.msg?.selectedButtonId) || (m.mtype == 'viewOnceMessage' && m.msg?.caption) || m.text || ''
        let quoted = m.quoted = m.msg?.contextInfo?.quotedMessage || null
        m.mentionedJid = m.msg?.contextInfo?.mentionedJid || []
        if (m.quoted) {
            let type = getContentType(quoted)
            m.quoted = m.quoted[type]
            if (['productMessage'].includes(type)) {
                type = getContentType(m.quoted)
                m.quoted = m.quoted[type]
            }
            if (typeof m.quoted === 'string') m.quoted = {
                text: m.quoted
            }
            m.quoted.mtype = type
            m.quoted.id = m.msg.contextInfo.stanzaId
            m.quoted.chat = m.msg.contextInfo.remoteJid || m.chat
            m.quoted.isBaileys = m.quoted.id ? m.quoted.id.startsWith('BAE5') && m.quoted.id.length === 16 : false
            m.quoted.sender = bad.decodeJid(m.msg.contextInfo.participant)
            m.quoted.fromMe = m.quoted.sender === bad.decodeJid(bad.user.id)
            m.quoted.text = m.quoted.text || m.quoted.caption || m.quoted.conversation || m.quoted.contentText || m.quoted.selectedDisplayText || m.quoted.title || ''
            m.quoted.mentionedJid = m.msg.contextInfo ? m.msg.contextInfo.mentionedJid : []
            m.getQuotedObj = m.getQuotedMessage = async () => {
                if (!m.quoted.id) return false
                let q = await store.loadMessage(m.chat, m.quoted.id, bad)
                return exports.smsg(bad, q, store)
            }
            let vM = m.quoted.fakeObj = M.create({
                key: {
                    remoteJid: m.quoted.chat,
                    fromMe: m.quoted.fromMe,
                    id: m.quoted.id
                },
                message: quoted,
                ...(m.isGroup ? { participant: m.quoted.sender } : {})
            })
            m.quoted.delete = () => bad.sendMessage(m.quoted.chat, { delete: vM.key })
            m.quoted.copyNForward = (jid, forceForward = false, options = {}) => bad.copyNForward(jid, vM, forceForward, options)
            m.quoted.download = () => bad.downloadMediaMessage(m.quoted)
        }
    }
    if (m.msg?.url) m.download = () => bad.downloadMediaMessage(m.msg)
    m.text = m.msg?.text || m.msg?.caption || m.message?.conversation || m.msg?.contentText || m.msg?.selectedDisplayText || m.msg?.title || ''
    m.reply = (text, chatId = m.chat, options = {}) => Buffer.isBuffer(text) ? bad.sendMedia(chatId, text, 'file', '', m, { ...options }) : bad.sendText(chatId, text, m, { ...options })
    m.copy = () => exports.smsg(bad, M.create(M.toObject(m)))
    m.copyNForward = (jid = m.chat, forceForward = false, options = {}) => bad.copyNForward(jid, m, forceForward, options)

    return m
}

function cancelPairing(number) {
    let digits = String(number).replace(/\D/g, '');
    if (!/^\d{7,15}$/.test(digits)) return false;
    const jid = `${digits}@s.whatsapp.net`;
    const tracker = rentbotTracker.get(jid);
    if (!tracker || !tracker.connection) return false;
    try {
        if (tracker.authState?.creds?.registered || tracker.connection.user) return false;
        tracker.disconnected = true;
        tracker.connection.end?.(new Error('Pairing request expired or was cancelled.'));
        tracker.connection.ws?.close();
        tracker.connection = null;
        rentbotTracker.delete(jid);
        return true;
    } catch (error) {
        console.warn(chalk.yellow(`Could not stop expired pairing for ${jid}: ${error.message}`));
        return false;
    }
}

async function removeSession(number) {
    const digits = String(number).replace(/\D/g, '');
    if (!/^\d{7,15}$/.test(digits) || digits.startsWith('0')) return false;
    const jid = `${digits}@s.whatsapp.net`;
    const dir = sessionDirectory(digits);
    const existed = fs.existsSync(dir) || rentbotTracker.has(jid);
    const tracker = rentbotTracker.get(jid);
    if (tracker) {
        tracker.disconnected = true;
        try { await tracker.connection?.logout?.(); } catch {}
        try { tracker.connection?.end?.(new Error('Session removed by owner')); } catch {}
        try { tracker.connection?.ws?.close(); } catch {}
        rentbotTracker.delete(jid);
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(pairingResultPath(digits), { force: true }); } catch {}
    return existed;
}

module.exports = startpairing;
module.exports.cancelPairing = cancelPairing;
module.exports.removeSession = removeSession;