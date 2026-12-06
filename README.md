<div align="center">

<img src="docs/logo.svg" width="72" alt="Boardy logo" />

# Boardy

### A calm workspace for work that moves.

A focused, self-hosted **kanban workspace**: boards, lists and rich cards, shared with the people you invite.<br/>
One small Node.js app with no npm dependencies and no build step. Accounts, boards and files stay on your server, and it sends nothing anywhere.

![Node 26](https://img.shields.io/badge/node-26-17b897?style=flat-square)
![Docker](https://img.shields.io/badge/self--hosted-docker%20compose-338ced?style=flat-square)
![No dependencies](https://img.shields.io/badge/npm%20dependencies-0-9887ef?style=flat-square)
![No telemetry](https://img.shields.io/badge/telemetry-none-e76624?style=flat-square)

<br/>

<img src="public/landing/board.webp" alt="A Boardy board" width="100%" />

</div>

---

## Why Boardy

Most boards either do too little or ask you to rent a whole platform. Boardy sits in between: a familiar board with cards that hold the real context, sharing with clear boundaries, and everything in one data folder you can copy.

<table>
<tr>
<td width="33%" valign="top">

**🗂️ Cards that hold the context**<br/>
Descriptions, checklists, labels, members, comments, due dates and attachments with previews.

</td>
<td width="33%" valign="top">

**🤝 Sharing with clear boundaries**<br/>
Invite people as editors or read-only, or publish one board through a revocable link.

</td>
<td width="33%" valign="top">

**🏠 Yours to run**<br/>
One container, one data folder, no outside services. Export everything to one file.

</td>
</tr>
</table>

## Features

### Boards that keep up with you

<img src="public/landing/overview.webp" alt="All cards across every board" width="100%" />

- **Multiple boards** per account, with human-friendly routes such as `/finance`. Boardy reopens the last board you used.
- **Drag and drop** for columns and cards, including within the same column.
- **Custom board colors** and board-specific image backgrounds.
- **Board descriptions** with compact previews, **card search**, and **due-soon**, **starred** and **all cards** views across every board.
- **Archive, restore** or permanently delete boards.

### Cards with room for the details

<img src="public/landing/card.webp" alt="A card with a description, checklist and attachments" width="100%" />

- Titles, Markdown descriptions, safe clickable URLs, **labels** with autocomplete, **due dates**, stars, assigned **members**, **comments** and activity.
- **Checklists** with completion tracking, inline editing, reordering and deletion.
- **Attachments** up to 1 MB each, with image previews and card covers.
- Duplicate, move, archive and restore, with clear save feedback so edits never feel ambiguous.

### Share with clear boundaries

<img src="public/landing/share.webp" alt="The Share dialog" width="100%" />

- **Owner-controlled invitations** by email, as **Can edit** or **Read-only**. Change the permission or remove access at any time.
- **Public links**: publish one board read-only for people without an account, and revoke it whenever you like. The owner can hide comments and attachments (card covers included) from the link; the server leaves them out of the public response.
- **Board activity**, recorded by the server: who added, moved, renamed, archived, completed, deleted or commented on cards and changed lists. Each card has its own history. The latest 300 entries per board are kept and included in exports.

| Role | Access |
| --- | --- |
| **Owner** | Everything: board settings, invitations, permissions, member removal, archive and delete |
| **Can edit** | Works with the board's content, cards and columns. Cannot manage access |
| **Read-only** | Views the shared board without changing it |
| **Public viewer** | Views one published board through its link, without an account |

### Make it feel like yours

<table>
<tr>
<td width="65%"><img src="public/landing/themes.webp" alt="The light theme" /></td>
<td width="35%"><img src="public/landing/phone.webp" alt="Boardy on a phone" /></td>
</tr>
</table>

Light and dark themes, wallpapers, board colors, and a layout that works on a phone as well as on a desktop.

### Capture from your browser

The optional **Quick Add** extension for Chrome and Firefox turns the current page into a card on the board and column you choose, with the page URL and any selected text in its description, plus an optional label and due date. See [Browser extension](#browser-extension).

### And the details

- **Keyboard first**: `?` lists every shortcut (see [Keyboard shortcuts](#keyboard-shortcuts)).
- **Safe in several tabs**: if two tabs change the same board, Boardy combines the changes instead of overwriting one with the other (see [How saving works](#how-saving-works)).
- **Portable**: export your whole workspace, files included, to one JSON file, and import it again.
- **Account settings**: change your name, email address or password, sign out other sessions, see storage used, export your data or delete your account.
- **Sensible limits**, all adjustable: 1 MB per attachment, 4 MB per wallpaper or board image, 50 MB of files and about 2 MB of board text per account, 100 accounts.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose. Clone this repository, then from its folder:

```bash
cp .env.example .env     # every setting can stay as it is for a first try
docker compose up -d     # builds the image and starts Boardy
```

Open **http://localhost:8080** and choose **Create an account**. You get a first board to start from.

On a server others can reach, decide who may sign up: once your own account exists, set `ALLOW_REGISTRATION=0` in `.env` and run `docker compose up -d` again. People you invite to a board can still create an account from the invitation. The very first account can always be created, even with sign-up closed.

## Settings

All settings are environment variables, read from `.env` by Docker Compose; `.env.example` lists them with comments. Change one, then `docker compose up -d` to apply it.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port on this machine (with Docker), or the port Boardy listens on (without Docker, default `4173`) |
| `PUBLIC_URL` | from the request | The address people use, such as `https://boardy.example.com`. Used in invitation and password reset links. Set it behind a reverse proxy |
| `ALLOW_REGISTRATION` | `1` | `0`: only people with a board invitation can create an account (and the first account, on a new installation) |
| `MAX_ACCOUNTS` | `100` | No new accounts past this number |
| `STORAGE_LIMIT_MB` | `50` | File storage per account. Each attachment is at most 1 MB, each wallpaper or board image 4 MB |
| `TRUST_PROXY` | `loopback` | Whose `X-Forwarded-*` headers count: `loopback`, `private`, `never`, `always`, or the proxy's host names or IP addresses. See [HTTPS and a reverse proxy](#https-and-a-reverse-proxy) |
| `BOARDY_SENDMAIL_PATH` | `/usr/sbin/sendmail` | A sendmail-compatible program for invitation and password reset emails. The Docker image has none |
| `BOARDY_MAIL_FROM`, `BOARDY_MAIL_HOST` | `Boardy <boardy@localhost>` | Sender of those emails |
| `BOARDY_ENABLE_DEMO` | off in production | A shared demo workspace anyone can open without an account |
| `DATA_DIR` | `./data` (`/data` in the image) | Where everything is stored |
| `HOST` | `0.0.0.0` | Listen address |

There are no secrets to generate: password hashes and session tokens are created by Boardy and kept in the data directory.

## Accounts and email

- People sign up with an email address and a password, stored by Boardy itself. Signed-out visitors see a product page with the sign-in card.
- Boardy sends email only through a local sendmail-compatible program (`BOARDY_SENDMAIL_PATH`), which the Docker image does not include. Without one, everything works the same, except:
  - **Invitations**: the board owner copies the link from the **Share** dialog and sends it however they like. The invited person joins by signing in with that email address.
  - **Forgotten passwords**: the "Forgot your password?" link is hidden, and whoever runs the server sets a new password with the reset command.

To reset a password, stop Boardy and run:

```bash
docker compose stop
docker compose run --rm boardy node server/reset-password.js person@example.com
docker compose up -d
```

It prints a new random password and signs the account out everywhere. The person signs in with it and changes it under **Settings → Account**. Without Docker, stop Boardy and run `node server/reset-password.js person@example.com` with the same `DATA_DIR`.

## HTTPS and a reverse proxy

Boardy serves plain HTTP. To reach it from outside your own network, put it behind a reverse proxy that terminates HTTPS (Caddy, nginx, Traefik, Apache…) and serve it at the root of its own host name, for example `https://boardy.example.com/` (it does not support living under a sub-path).

The proxy must pass these headers, and Boardy must trust the proxy (`TRUST_PROXY`) to read them:

| Header | Used for |
| --- | --- |
| `Host` | The original host name |
| `X-Forwarded-Proto: https` | `Secure`, `__Host-` prefixed session cookies |
| `X-Forwarded-For` | The client's address, for sign-in rate limits |

Set `PUBLIC_URL=https://boardy.example.com` in `.env`, and pick `TRUST_PROXY` by where the proxy runs:

- **On the same host, outside Docker**, connecting to `127.0.0.1`: `loopback`. Bind the port to the host only (`"127.0.0.1:${PORT:-8080}:8080"` in `compose.yml`) so nobody can bypass the proxy.
- **Over a Docker or private network**: `private`.
- **In a container on the same Docker network**: the proxy container's name (for example `TRUST_PROXY=proxy`), so only that container is trusted.

A minimal Caddy example:

```
boardy.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

## Your data

Everything lives in one directory, the `boardy-data` volume (mounted at `/data`):

| Path | What it is |
| --- | --- |
| `boardy.json` | Accounts, sessions, boards, cards, comments, activity and file records |
| `files/` | Attachments, wallpapers and board images |

**Back up** the two together. Boardy reads `boardy.json` once at startup and keeps it in memory, so stop it for a consistent copy:

```bash
docker compose stop
docker run --rm -v boardy_boardy-data:/data -v "$PWD":/backup alpine tar czf /backup/boardy-backup.tgz -C /data .
docker compose start
```

**Restore** into an emptied volume:

```bash
docker compose stop
docker run --rm -v boardy_boardy-data:/data -v "$PWD":/backup alpine sh -c 'rm -rf /data/* && tar xzf /backup/boardy-backup.tgz -C /data && chown -R 1000:1000 /data'
docker compose start
```

(The volume is named after the folder Compose runs in: `boardy_boardy-data` for a folder called `boardy`. `docker volume ls` shows it.) Stop Boardy before editing `boardy.json` by hand, too.

If `boardy.json` exists but cannot be read, Boardy refuses to start instead of starting empty. A file nothing refers to any more is deleted after a day.

Each person can also export their own workspace, files included, under **Settings → Backup** or **Account → Export my data**, and import it again. Keep those files private: they contain everything on the boards.

## Upgrading

```bash
git pull
docker compose up -d --build
```

Data stays in the volume. Take a backup first; Boardy converts older data files itself when it starts.

## Running without Docker

Boardy needs Node.js 26 (the version in the Dockerfile). There is nothing to install:

```bash
cp .env.example .env                    # then edit it
node --env-file=.env server/index.js    # http://localhost:4173, data in ./data
```

`npm start` also works, but does not read `.env` by itself. Run Boardy under a process manager (systemd, for example) that restarts it, and back up `DATA_DIR` as above. On a machine with a working `sendmail`, invitation and password reset emails are sent automatically.

## Browser extension

**Boardy — Quick Add** saves the current web page as a card. Choose a board and column, edit the suggested title, and add the card. The full page URL goes in the card description; text you selected on the page is added as a note under it, and you can add one of the board's labels and a due date. Boards shared with you appear when you have editor access.

It uses your existing Boardy sign-in in the browser and never asks for or stores your password. It requests access only to the Boardy address you enter, and the server checks that you own or can edit the board before creating the card.

```bash
npm run build:extension   # creates extension/dist/chrome and extension/dist/firefox
```

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `extension/dist/chrome`.
- **Firefox**: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…** and select `extension/dist/firefox/manifest.json`. Temporary add-ons are removed when Firefox restarts; a permanent install needs a signed extension from Mozilla Add-ons or your organization.

Pin it to the toolbar, enter your Boardy address (for example `https://boardy.example.com/`) on first use, and approve access to that site. Open it with **Ctrl+Shift+Y** (**⌘⇧Y** on macOS); change the shortcut at `chrome://extensions/shortcuts` or under **Manage Extension Shortcuts** in Firefox. If you are not signed in, sign in to Boardy in a regular tab first. Browser-internal pages (such as `chrome://`) cannot be captured.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `?` | Show shortcuts |
| `/` or `⌘/Ctrl K` | Focus card search (Esc clears it) |
| `N` | Create a card (editors and owners) |
| `L` | Create a list (editors and owners) |
| `S` | Open settings |
| `J` / `K` | Focus the next or previous card in a list |
| `E` or `Enter` | Open the focused card |
| `[` / `]` | Move the focused card to the previous or next list (editors and owners) |
| `Esc` | Close the current dialog |
| `⌘/Ctrl Enter` | Post a card comment, or save one you are editing |
| `Enter` / `Esc` in a checklist field | Add or save the item / cancel the edit |

## Security

- Passwords are hashed with **scrypt** and a random salt per account. Sign-in, registration and reset attempts are **rate limited** per client address.
- Sessions are random `HttpOnly` cookies, `Secure` and `__Host-` prefixed over HTTPS.
- Writes must come from Boardy's own origin (or the Quick Add extension) with the expected content type.
- User-controlled values are escaped or validated before they reach the page, and a **content security policy** allows only Boardy's own scripts.
- Uploaded files are served only to people who can see them; anything but common image types is only ever downloaded.
- The server makes **no outgoing requests**. The pages load the DM Sans and Space Grotesk fonts from Google Fonts.
- The built-in JSON store suits a small installation, such as a team or a family. A larger one should move to a database.

## Development

```bash
npm run dev        # restarts on changes; http://localhost:4173, with the demo workspace
npm run check      # syntax check of the server, the browser app, the extension and the tests
npm run test:api   # the tests, each on a temporary data directory and port
```

There are no dependencies to install. Outside production (`NODE_ENV` not `production`) the shared demo workspace is on. CI (`.github/workflows/test.yml`) runs the check and the tests on every push and pull request.

| Path | What's there |
| --- | --- |
| `server/` | The HTTP server, accounts, storage and API, with zero dependencies |
| `public/` | The browser app and the landing page, in plain JavaScript and CSS |
| `extension/` | The Quick Add extension for Chrome and Firefox |
| `test/` | API and server tests |

### How saving works

- The browser saves the whole workspace to `PUT /api/data` about 350 ms after each change, flushes pending changes when the tab is hidden or closed, and retries failed saves up to three times.
- Every board has an integer revision (`rev`), incremented whenever its content changes, including cards added by the extension through `POST /api/cards`.
- If a tab saves a board based on an older revision, the server keeps the stored board and reports a conflict. The tab loads the newer board and replays its own changes on top: settings, cards and card fields edited in this tab win, while cards, comments and checklist items added or removed elsewhere are kept. After three conflicts in a row it reloads the workspace.
- Tabs check `GET /api/revisions` when they regain focus and every 25 seconds while visible, so collaborators' changes appear without a refresh. The check waits while you type, drag or add cards, and keeps the open card and scroll position.
- Boards are only removed when the client lists them in `deletedBoardIds`; a board merely missing from a stale payload is kept.
- Files are uploaded on their own (`POST /api/files`) and the workspace only refers to them. Saves over about 8 MB, or board text beyond about 2 MB per account, are rejected with a clear message.

## License

[MIT](LICENSE)

---

<div align="center">
<sub>Boardy keeps your boards, cards and files on your own server.</sub>
</div>
