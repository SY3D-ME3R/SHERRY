# sherryXploit WhatsApp Bot v3.1.0

Owner: **sherryXploit** (+9647839484900) · Multi-device · Web pairing panel

## Chalane ka tareeqa
```bash
cp .env.example .env
npm install
npm start
```
Browser mein `http://localhost:3000` kholein, number likhein, code WhatsApp → Linked devices → "Link with phone number" mein dalein.

## HTML alag host karni hai?
**Nahi.** `public/index.html` isi bot server (`web-panel.js`) ke saath chalti hai. Bot jahan host hoga (Railway/Render/VPS), wahi domain panel ka link hoga. Static host (GitHub Pages/Netlify) par sirf HTML nahi chalegi, kyunke code banane ke liye bot server chahiye.

## Railway
1. GitHub par push karein, Railway se connect karein.
2. Variables: `OWNER_NUMBER=9647839484900`, `OWNER_NAME=sherryXploit`, `BOT_NAME=sherryXploit`, `PREFIX=.`
3. **Volume** lagayein: mount path `/app/kingbadboitimewisher/pairing` (warna restart par sessions ud jayenge).
4. Public domain generate karein, wahi panel hai.

## Owner commands
`.public` `.self` `.addowner` `.delowner` `.listowner` `.ban` `.unban` `.listbanned` `.addprem` `.delprem` `.block` `.unblock` `.broadcast` `.join` `.leave` `.setname` `.setbio` `.botinfo` `.restart`
Sirf main owner (OWNER_NUMBER): `.sessions` `.unlink <number>` `.shutdown` aur `$` `>` `<`.

## Security
- Sirf OWNER_NUMBER + `.addowner` se jore gaye log owner hain. Pair karne wala banda owner nahi banta.
- `$`, `>`, `<` (shell/eval) sirf main owner ke liye.
- Sessions (`kingbadboitimewisher/pairing`) kisi ko na dein, git par na dalein.
