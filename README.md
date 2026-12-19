# LensLink

**Turn your phone into a wireless webcam and microphone for your PC — right over your local Wi-Fi.**

No phone app to install, no cables, no accounts, and no cloud. Open the LensLink dashboard on your PC, scan the QR code with your phone, and allow camera + microphone access. Your phone's browser streams directly to your PC over an encrypted WebRTC connection.

![Status](https://img.shields.io/badge/status-ready-brightgreen) ![Platform](https://img.shields.io/badge/PC-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey) ![Phone](https://img.shields.io/badge/phone-Android%20Chrome%20%7C%20iPhone%20Safari-lightgrey) ![Node](https://img.shields.io/badge/Node.js-20%2B-339933)

---

## What you get

- **Live preview** on the PC with a clean, studio-style dashboard.
- **Phone microphone** with a live level meter, mute/pause controls, and audio routing to any output device.
- **Remote control from the PC** — switch camera, pause video, mute the mic, retry the stream.
- **Phone-side settings** — front/rear camera switch (or lens picker), 480p / 720p / 1080p, microphone picker, fill light and zoom where the phone supports them.
- **Recording and snapshots** — record the call to WebM (video + audio) and save PNG snapshots straight to your Downloads folder.
- **OBS clean feed** — a chrome-free, black-background video page that OBS Studio can use as a Browser Source.
- **Virtual microphone routing** — one click to send the phone's mic to VB-CABLE's `CABLE Input`, which meeting apps see as `CABLE Output`.
- **Local & private** — video and audio travel directly between phone and PC. Nothing is uploaded, no external STUN/TURN server is contacted by default.
- **Works in any modern browser** — the PC side is a local web app (installable in Chrome/Edge as a standalone window), and the phone side is a web page.

### Using it as a system camera & microphone (Zoom, Meet, Teams, Discord…)

A browser preview cannot register itself as a system camera or microphone by itself. LensLink bridges that gap with two free, well-known helpers:

| Output | Helper | What you select in your call app |
| --- | --- | --- |
| Camera | **OBS Studio** → Browser Source pointed at LensLink's clean feed → **Start Virtual Camera** | `OBS Virtual Camera` |
| Microphone | **VB-CABLE** → LensLink routes the phone mic to `CABLE Input` | `CABLE Output` |

The **Use in calls** tab in the dashboard walks you through both with copy buttons and checks whether the clean feed and `CABLE Input` are detected. Once configured, it works in any app that can pick a camera or microphone — including native Zoom/Teams/Discord desktop apps and browser-based Meet.

---

## Quick start

### Requirements

- **PC:** Windows 10/11, macOS or Linux with **Node.js 20 or newer**. Google Chrome or Microsoft Edge is recommended (needed for choosing a specific audio output device).
- **Phone:** Android with Chrome (or another Chromium browser) or iPhone/iPad with Safari 14.3+. The phone and PC must be on the **same Wi-Fi / local network**.
- No build tools, databases or global npm packages are needed.

### Start it

**Windows (easiest):** double-click **`Start-LensLink.bat`**. It installs dependencies the first time, starts LensLink and opens the dashboard in your default browser.

**From a terminal (any OS):**

```bash
npm install
npm start
```

The terminal prints the dashboard URL and phone link:

```
  LensLink 1.0.0  ·  your phone, now your webcam + mic
  ────────────────────────────────────────────────────────────────
  Dashboard    http://127.0.0.1:8080
  Phone link   https://192.168.31.50:8443/phone?t=…
  Network      Wi-Fi · 192.168.31.50

  OBS clean feed  http://127.0.0.1:8080/receive
```

Keep that terminal window open while you use LensLink. Press `Ctrl+C` to stop it.

### Connect your phone

1. On the PC dashboard, point your phone's camera at the **QR code** (or copy the phone link).
2. Open the link in your phone's browser. The first visit shows a certificate warning because LensLink uses a private, self-signed HTTPS certificate so the phone browser allows camera and microphone access:
   - **Chrome (Android):** tap **Advanced** → **Proceed to … (unsafe)**
   - **Safari (iPhone):** tap **Show Details** → **visit this website**
   - This is a one-time step per phone.
3. Tap **Start sharing** and allow camera + microphone access. The dashboard goes live in a second or two.
4. Tip: add the phone page to your home screen for one-tap access later. Because LensLink stores its pairing token on the phone, opening `/phone` from the home-screen shortcut reconnects without scanning again.

> If the phone cannot reach the dashboard, see [Troubleshooting](#troubleshooting).

---

## Using LensLink in video calls

Open the **Use in calls** tab on the dashboard. Both helpers are free; LensLink does not bundle or redistribute them.

### 1. Virtual camera with OBS Studio

1. Install [OBS Studio](https://obsproject.com/download) if you don't already have it.
2. In LensLink's **Use in calls** tab, press **Copy** next to the clean-feed URL (it looks like `http://127.0.0.1:8080/receive`). The URL stays valid across restarts.
3. In OBS: **Sources** → **+** → **Browser**.
   - Paste the URL.
   - Width `1920`, Height `1080` (or `1280 × 720`; LensLink's video fits inside and letterboxes without cropping).
   - Click **OK**.
4. In OBS's **Controls** dock, click **Start Virtual Camera**.
5. In Zoom, Google Meet, Microsoft Teams, Discord, Slack or any other app, choose **OBS Virtual Camera** as your camera.

Once OBS connects to the clean feed, LensLink's Calls tab shows **Clean feed connected** and the Live tab lists **OBS clean feed** as an output.

> Keep OBS's Browser Source visible (don't enable "Shutdown source when not visible" unless you know you need it). You can keep OBS minimized while the virtual camera is running.

### 2. Virtual microphone with VB-CABLE

1. Download and install [VB-CABLE](https://vb-audio.com/Cable/) from VB-Audio (free, donationware). Run its installer as administrator and restart Windows if it asks.
2. Back in LensLink, press the **refresh** icon next to **Send to** in the Phone microphone card. If your browser hides speaker names, click **Show output names** once.
3. LensLink automatically detects `CABLE Input (VB-Audio Virtual Cable)` and pre-selects it. If it doesn't, pick **CABLE Input** from the **Send to** list.
4. In the **Use in calls** tab, click **Route audio to CABLE Input** (or flip the switch in the Phone microphone card). The button changes to **Stop CABLE Input routing** and the status reads *Virtual mic live → pick “CABLE Output” in your call app.*
5. In your call app, choose **CABLE Output (VB-Audio Virtual Cable)** as the microphone.

Now the meeting app receives OBS Virtual Camera for video and CABLE Output for audio.

### Test it first

Pick **OBS Virtual Camera** and **CABLE Output** inside the same app (for example, Zoom's settings) and watch LensLink's dashboard preview. When you see yourself and the audio meter moves, you're ready.

---

## Controls

### Dashboard

| Control | What it does |
| --- | --- |
| **Audio / switch** | Routes the phone microphone to the selected output device. Off by default to avoid speaker feedback. |
| **Send to** | Picks the output device. `CABLE Input` appears with a *virtual mic* label when VB-CABLE is installed. |
| **Record** | Records the incoming video + audio to a WebM file. Stops and downloads automatically when you press stop; existing recordings remain in the **Recordings** dialog until you reload the tab. |
| **Snapshot** | Saves the current camera frame as a PNG. The preview mirror setting is not baked into the file. |
| **Mirror** | Mirrors the preview on the PC only (useful for a front camera). Does not change what the other side sees in calls. |
| **Fill frame** | Toggles the preview between fitting inside the stage and cropping to fill it. |
| **Fullscreen** | Expands the stage to the whole screen. |
| **Switch camera / Pause video / Mute mic** | Remote controls for the phone. Their labels and active states follow the phone's actual state. |
| **Pair tab** | QR code, pairing link, network info and connection tips. |
| **Live tab** | Device, resolution, frame rate, bitrate, round-trip time, camera facing/zoom, transport and the list of active outputs. **Retry stream** asks the phone to rebuild its connections. |
| **Use in calls tab** | OBS clean-feed URL, CABLE Input detection, one-click routing and setup steps. |

### Phone

- **Main buttons:** mute/unmute mic, switch camera, pause/resume video.
- **Settings sheet (sliders icon):**
  - Camera / lens picker.
  - Video quality: **480p**, **720p (HD)** or **1080p (Full HD)**.
  - **Fill light** (torch) and **Zoom** sliders appear when the current camera exposes those capabilities.
  - Microphone picker.
  - Connection stats: status, active outputs, send rate, resolution, round-trip time, transport and wake-lock state.
  - **Stop sharing**.
- **Fullscreen button** hides browser chrome where supported.
- The phone screen stays awake while LensLink is in the foreground on browsers that support the Screen Wake Lock API.

The dashboard and phone stay in sync: changing mute, pause, camera, quality, torch/zoom or mic on either side updates the other.

---

## How it works

```
 Phone browser (HTTPS, LAN)                         PC browser (loopback HTTP)
 ┌──────────────────────────┐                      ┌──────────────────────────────────┐
 │ getUserMedia camera+mic  │   WebRTC (DTLS-SRTP) │ Dashboard preview / controls     │
 │ RTCPeerConnection ───────┼─────────────────────►│ ◄─ OBS clean feed page (answers  │
 │ one sender per output    │   direct over Wi-Fi  │    the phone's second offer)     │
 └────────────┬─────────────┘                      └───────────────┬──────────────────┘
              │ WSS signaling (token-protected)                     │
              ▼                                                     ▼
        ┌──────────────────────────────────────────────────────────────────┐
        │ Node.js server                                                   │
        │  • HTTPS + self-signed cert on LAN (phone page + phone signaling)│
        │  • HTTP only on 127.0.0.1 (dashboard, clean feed, receiver WS)   │
        │  • signaling hub: relays SDP/ICE, state, controls; sanitizes all │
        └──────────────────────────────────────────────────────────────────┘
```

- **Phone → PC directly:** WebRTC media never passes through the Node server; the server only relays small JSON signaling messages. With no ICE servers configured, only local candidates are used, so media stays on your network.
- **Multiple outputs:** the phone creates one peer connection per connected receiver. Opening the OBS clean feed gives OBS its own stream, independent of the dashboard tab.
- **HTTPS on the phone:** mobile browsers only allow camera/microphone access in a secure context. LensLink runs a small HTTPS server on port `8443` with an auto-generated certificate covering the PC's current LAN IPs. If your IP changes, the certificate is regenerated automatically.
- **Loopback-only dashboard:** the dashboard and clean-feed pages are served only on `127.0.0.1` (port `8080`). Requests with a non-loopback `Host` header and WebSocket upgrades from other origins are rejected.
- **Pairing token:** a random token is generated on first run and stored in `data/session.json`. It is embedded in the QR/link. Rotate it by stopping LensLink, deleting `data/session.json`, and restarting (or set `LENS_TOKEN`). Already-open phones need to scan the new QR code.
- **No external services:** the UI bundles all icons, fonts fall back to system fonts, and there are no analytics, CDNs or accounts.

---

## Privacy & security

- Video and audio are sent over encrypted WebRTC (DTLS-SRTP) and stay on your local network. Nothing is uploaded.
- The phone page and its signaling WebSocket require the pairing token. Receiver connections (dashboard/OBS) are accepted only on the loopback HTTP listener from a page served by that listener.
- The local dashboard API rejects requests whose `Host` header is not `127.0.0.1` / `localhost` on the configured port, which helps block DNS-rebinding tricks.
- Incoming signaling, phone state, control commands and SDP/ICE payloads are validated and size-limited by the server before being relayed.
- Recordings and snapshots are created entirely in the PC browser and downloaded to your Downloads folder. They are not stored by the server.
- Runtime files created by LensLink:
  - `data/session.json` — pairing token
  - `data/certs/` — local HTTPS key + certificate
- Delete the `data/` folder to reset pairing completely.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Phone can't open the pairing link | Make sure both devices are on the same Wi-Fi (not a guest network) and turn off VPNs on the phone and PC. On Windows, allow Node.js through the firewall for **Private** networks, or run **`Allow-Firewall.bat`** once as administrator. Check that the PC's Wi-Fi profile is set to **Private** in Settings → Network & internet. |
| "No Wi-Fi or Ethernet address found" on the dashboard | Connect the PC to your router's Wi-Fi/Ethernet and restart LensLink. |
| Phone shows a certificate warning | Expected on first visit with the self-signed local certificate. Use **Advanced → Proceed** (Chrome) or **Show Details → visit this website** (Safari). |
| Phone page says *Pairing link is no longer valid* | The token changed or the link was truncated. Scan the QR code on the dashboard again. |
| Page stays at "Waiting for PC" on the phone | Open the dashboard on the PC. If the phone and dashboard are both open, press **Retry stream** in the Live tab and make sure no VPN or AP isolation is blocking device-to-device traffic. |
| Video connects then freezes or stutters | Move closer to the router, prefer 5 GHz Wi-Fi, choose **720p** in the phone's settings sheet, and close other camera apps. |
| Audio isn't heard in a call app | Confirm VB-CABLE is installed, choose **CABLE Input** as LensLink's output, turn routing on, then choose **CABLE Output** as the microphone in the call app. Check the call app isn't using its own microphone instead. |
| Speaker names are hidden in the Send to list | Press **Show output names** once and allow microphone access when the browser asks. Browsers hide device names until a media permission is granted. |
| Camera access blocked on phone | Tap the tune/lock icon in the phone browser's address bar and allow camera + microphone for this site, then tap **Start sharing** again. |
| "OBS Virtual Camera" missing in a call app | Start the virtual camera in OBS first, then restart or refresh the camera list in the call app. If OBS is running as administrator, Windows may hide the virtual camera from non-elevated apps. |
| Phone screen off pauses the stream | Mobile browsers suspend cameras in background tabs and when the screen locks. Keep the LensLink page in the foreground and the screen on (LensLink requests a wake lock where supported). |
| Another phone should take over | Open the same pairing link on the new phone and tap **Start sharing**. It replaces the previous phone; the old phone is returned to onboarding. |

### Phone can't connect? Quick network checklist

- Same Wi-Fi SSID and band/router; **guest networks** and **AP/client isolation** block phone-to-PC traffic.
- Windows network profile is **Private**, not Public.
- Firewall rule exists: run `Allow-Firewall.bat` (or allow Node.js on Private networks).
- VPN apps on the PC or phone can reroute local traffic — disable them temporarily.
- If your PC's LAN IP changed, restart LensLink to regenerate the certificate and QR code.

---

## Configuration

All settings are optional environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `LENS_HTTP_PORT` | `8080` | Loopback dashboard + OBS clean-feed port. |
| `LENS_HTTPS_PORT` | `8443` | LAN HTTPS port for the phone page and signaling. |
| `LENS_DATA_DIR` | `./data` | Where the pairing token and certificate are stored. |
| `LENS_TOKEN` | generated | Use a fixed pairing token (16–128 chars of `A–Z a–z 0–9 - _`). |
| `LENS_ICE_SERVERS` | none | Optional JSON array of `RTCIceServer` objects if you need STUN/TURN, e.g. `[{"urls":"stun:stun.l.google.com:19302"}]`. Leaving it unset keeps everything local. |
| `LENS_NO_OPEN` | unset | Set to `1` to stop `npm start` from opening the browser automatically. |

PowerShell example:

```powershell
$env:LENS_HTTPS_PORT = "9443"
$env:LENS_ICE_SERVERS = '[{"urls":"stun:stun.l.google.com:19302"}]'
npm start
```

If you change the ports, update any firewall rule and OBS Browser Source URL accordingly.

---

## Project layout

```
.
├─ Start-LensLink.bat        Windows one-click launcher (installs deps if needed)
├─ Allow-Firewall.bat        Self-elevating firewall rule for TCP 8443 on private/domain networks
├─ server/
│  ├─ index.js               HTTP/HTTPS servers, routes, WebSocket upgrades, CLI entry
│  ├─ hub.js                 Signaling hub + payload sanitizers/validators
│  ├─ certs.js               Self-signed LAN certificate generation/reuse
│  ├─ network.js             LAN interface ranking (prefers Wi-Fi/Ethernet over VPN/virtual adapters)
│  ├─ session.js             Persistent pairing token + constant-time comparison
│  └─ static.js              Safe static file serving, MIME types, CSP/security headers
├─ public/
│  ├─ host/                  PC dashboard (HTML/CSS/JS + manifest)
│  ├─ phone/                 Phone capture UI (HTML/CSS/JS + manifest)
│  ├─ receive/               Chrome-free OBS clean-feed receiver
│  ├─ assets/icons.js        Inline SVG icon set shared by dashboard and phone
│  └─ icons/                 App icons (SVG + generated PNGs)
├─ scripts/generate-icons.mjs  Dev utility to regenerate PNG icons from SVG with Chrome
├─ tests/
│  ├─ unit.test.mjs          Network ranking, token, cert, sanitizer tests
│  ├─ server.test.mjs        HTTP/WS integration tests (auth, origin checks, signaling relay)
│  └─ e2e.mjs                Real Chrome + fake camera/mic end-to-end test (66 checks)
└─ data/                     Created at runtime: pairing token + TLS certificate
```

### npm scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start LensLink and open the dashboard. |
| `npm run dev` | Start with Node's watch mode. |
| `npm test` | Run unit and server integration tests (no browser needed). |
| `npm run test:e2e` | Run the full browser end-to-end test (needs Chrome or Edge installed; set `CHROME_PATH` if it is in a non-standard location). |

The E2E test starts LensLink on ephemeral ports with a temporary data directory, uses Chrome's fake camera/microphone, exercises dashboard + phone + OBS feed + recording/reconnect flows, and writes screenshots plus captured files to `test-results/e2e/`.

---

## Known limitations

- **One phone at a time.** A second phone connecting replaces the first.
- **Local network only by default.** No relay/TURN is bundled; if phone and PC are on different networks, configure `LENS_ICE_SERVERS` with a TURN server (and ensure the phone can reach the PC's HTTPS port or expose it appropriately).
- **System-wide virtual camera/mic requires the OBS + VB-CABLE bridge** (free third-party tools). LensLink provides the clean feed, virtual-mic routing and one-time setup guide, but does not ship a kernel audio driver or native Media Foundation camera driver.
- **Phone capture happens in the browser.** Locking the screen or switching apps can pause the camera; LensLink keeps the stream alive while the page is visible and reconnects when it comes back.
- **iOS Safari** does not support the Screen Wake Lock API or output-device selection; those features gracefully degrade. Desktop Chrome/Edge are recommended for best results. Apple is also stricter about self-signed certificates: if Safari still refuses camera access after **Show Details → visit this website**, use an Android phone with Chrome (or put LensLink behind a certificate your iPhone already trusts).
- **Recording format** follows the browser's `MediaRecorder` support (WebM VP9/VP8 + Opus in Chrome/Edge).
- **No native phone app.** Everything is delivered over the phone's browser, so no APK/IPA install or app-store account is needed.

---

## Credits

- Built with [Node.js](https://nodejs.org), [`ws`](https://github.com/websockets/ws), [`qrcode`](https://github.com/soldair/node-qrcode) and [`selfsigned`](https://github.com/jfromaniello/selfsigned).
- System-wide bridging uses two excellent free tools: [OBS Studio](https://obsproject.com) (virtual camera) and [VB-CABLE](https://vb-audio.com/Cable/) by VB-Audio (virtual audio cable). LensLink is not affiliated with either project.
