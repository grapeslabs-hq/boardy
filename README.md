# Boardy

### A calm workspace for work that moves.

Boardy is a focused kanban workspace you run yourself: boards, lists and rich cards, shared with the people you invite. Accounts, boards and uploaded files stay on your server, in one data directory. It is a small Node.js application with no npm dependencies and no build step, and it sends nothing anywhere: no telemetry, no outside services.

![A Boardy board](public/landing/board.webp)

## At a glance

| Organize | Collaborate | Personalize | Operate |
| --- | --- | --- | --- |
| Boards, columns, rich cards, checklists, labels, search, due dates | Invitations with read-only or editor access, public board links | Themes, wallpapers, board colors, responsive layout, keyboard shortcuts | One container, one data folder, per-account limits, JSON exports |

## What makes Boardy useful

- **A familiar board, with room to grow.** Reorder columns and cards with drag and drop, including cards within the same column.
- **Cards that hold the real context.** Add descriptions, safe clickable URLs, labels with autocomplete, checklists, members, comments, due dates, stars, and attachments with previews.
- **Sharing with clear boundaries.** Invite people by email as read-only or editors, keep ownership with the creator, and remove access whenever needed.
- **Public when you choose.** Publish one board through a revocable read-only link without exposing an account or the rest of the workspace.
- **A workspace that feels like yours.** Choose from light and dark themes, add wallpapers, set board colors, and use a layout that works on mobile as well as desktop.
- **Portable.** Export the complete workspace, files included, to one backup file.
- **Capture from your browser.** Optional Chrome and Firefox extensions turn the current page into a card on a board and column you choose, with the page URL and any selected text saved in its description, plus an optional label and due date.

## Feature highlights

### Boards and workflow

- Multiple boards per account with human-friendly routes such as `/finance`.
- Remembered last-opened board when returning to the workspace root.
- Custom board colors and board-specific image backgrounds.
- Archive, restore, or permanently delete boards.
- Board descriptions with compact previews, card search, due-soon cards, and starred-card views.

### Rich card details

- Titles, descriptions, clickable URLs, labels, due dates, stars, assigned members, comments, and activity.
- Checklists with completion tracking, inline editing, reordering, and deletion.
- Attachments of up to 1 MB each, with image previews and card covers.
- Duplicate, archive, and restore actions.
- Clear save feedback so edits never feel ambiguous.

### Collaboration and sharing

- Owner-controlled invitations by email.
- **Can edit** and **Read-only** member roles.
- Visible board members and shared-board markers in the sidebar.
- Revocable public read-only links for people without an account.
- Public viewers can see only the selected board and cannot make changes. The owner can hide comments and attachments (including card covers) from the public link; the server leaves them out of the public response.
- A board activity log, recorded by the server, shows who added, moved, renamed, archived, completed, deleted or commented on cards and changed lists; each card has its own history. The most recent 300 entries per board are kept in the data file and included in account exports.

### Accounts and limits

- Email and password accounts, stored by Boardy itself. Signed-out visitors see a product page with the sign-in card.
- Account settings to change your name, email address or password, sign out other sessions, see storage used, export your data, or delete your account.
- Limits: 1 MB per attachment, 4 MB per wallpaper or board image, 50 MB of files per account, about 2 MB of board text per account, and 100 accounts (all adjustable).

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose. Clone this repository, then from its folder:

~~~bash
cp .env.example .env     # every setting can stay as it is for a first try
docker compose up -d     # builds the image and starts Boardy
~~~

Open http://localhost:8080 and choose **Create an account**. You get a first board to start from.

On a server that others can reach, decide who may sign up: set `ALLOW_REGISTRATION=0` in `.env` once your own account exists, then invite people to boards by email (they can create an account from the invitation), and run `docker compose up -d` again to apply it. The very first account can always be created, even with sign-up closed.

## Settings

All settings are environment variables; `.env.example` lists them with comments. Change `.env`, then `docker compose up -d`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port on this machine (with Docker), or the port Boardy listens on (without Docker, default `4173`). |
| `PUBLIC_URL` | from the request | The address people use, such as `https://boardy.example.com`. Used in invitation and password reset links. Set it behind a reverse proxy. |
| `ALLOW_REGISTRATION` | `1` | `0`: only people with a board invitation can create an account (and the first account, on a new installation). |
| `MAX_ACCOUNTS` | `100` | No new accounts past this number. |
| `STORAGE_LIMIT_MB` | `50` | File storage per account. Each attachment is at most 1 MB, each wallpaper or board image 4 MB. |
| `TRUST_PROXY` | `loopback` | Whose `X-Forwarded-*` headers count: `loopback`, `private`, `never`, `always`, or the proxy's host names or IP addresses. |
| `BOARDY_SENDMAIL_PATH` | `/usr/sbin/sendmail` | A sendmail-compatible program for invitation and password reset emails. The Docker image has none. |
| `BOARDY_MAIL_FROM`, `BOARDY_MAIL_HOST` | `Boardy <boardy@localhost>` | Sender of those emails. |
| `BOARDY_ENABLE_DEMO` | off in production | A shared demo workspace anyone can open without an account. |
| `DATA_DIR` | `./data` (`/data` in the image) | Where everything is stored. |
| `HOST` | `0.0.0.0` | Listen address. |

## Behind a reverse proxy with HTTPS

Put any reverse proxy (Caddy, nginx, Traefik, Apache…) in front of Boardy for HTTPS, and forward everything to Boardy's port. The proxy must pass:

- `Host` (the original host name),
- `X-Forwarded-For` (the client's address, used for sign-in rate limits),
- `X-Forwarded-Proto` (`https`), so Boardy sets `Secure`, `__Host-` session cookies.

Then tell Boardy to trust the proxy and where it lives, in `.env`:

~~~bash
PUBLIC_URL=https://boardy.example.com
TRUST_PROXY=private        # the proxy reaches Boardy over a Docker or private network
~~~

Use `TRUST_PROXY=loopback` when the proxy runs on the same host outside Docker and connects to `127.0.0.1`, or the proxy container's name (for example `TRUST_PROXY=proxy`) when both are on one Docker network: only that container is then trusted. With the published port mapped to every interface, prefer binding it to the host only, `"127.0.0.1:${PORT:-8080}:8080"` in `compose.yml`, so that nobody can bypass the proxy. Boardy must be served from the root of its host name (`https://boardy.example.com/`), not from a sub-path.

A minimal Caddy example:

~~~
boardy.example.com {
    reverse_proxy 127.0.0.1:8080
}
~~~

## Email, and forgotten passwords

Boardy sends email only through a local sendmail-compatible program (`BOARDY_SENDMAIL_PATH`), which the Docker image does not include. Without one, Boardy works the same, except:

- **Invitations:** the board owner copies the invitation link from the Share dialog and sends it however they like.
- **Forgotten passwords:** the "Forgot your password?" link is hidden. Whoever runs the server sets a new password with the reset command, while Boardy is stopped:

~~~bash
docker compose stop
docker compose run --rm boardy node server/reset-password.js person@example.com
docker compose up -d
~~~

It prints a new random password and signs the account out everywhere. The person signs in with it and changes it under **Settings → Account**. Without Docker: stop Boardy and run `node server/reset-password.js person@example.com` with the same `DATA_DIR`.

## Data, backups and restore

Everything is in the data directory (the `boardy-data` Docker volume, mounted at `/data`):

- `boardy.json`: accounts, sessions, boards, cards, comments, activity and file records.
- `files/`: attachments, wallpapers and board images.

Back up the two together. Boardy reads `boardy.json` once at startup and keeps it in memory, so stop it for a consistent copy, and before restoring or editing anything by hand:

~~~bash
docker compose stop
docker run --rm -v boardy_boardy-data:/data -v "$PWD":/backup alpine tar czf /backup/boardy-backup.tgz -C /data .
docker compose start
~~~

To restore, stop Boardy, then empty the volume and unpack the archive into it:

~~~bash
docker compose stop
docker run --rm -v boardy_boardy-data:/data -v "$PWD":/backup alpine sh -c 'rm -rf /data/* && tar xzf /backup/boardy-backup.tgz -C /data && chown -R 1000:1000 /data'
docker compose start
~~~

(The volume is named after the folder Compose runs in: `boardy_boardy-data` for a folder called `boardy`. `docker volume ls` shows it.)

If `boardy.json` exists but cannot be read, Boardy refuses to start instead of starting empty. A file that nothing refers to any more is deleted after a day.

Each person can also export their own workspace, files included, to one JSON file under **Settings → Backup** or **Account → Export my data**, and import a workspace backup again. Keep backup files private: they contain everything on the boards.

## Upgrading

~~~bash
git pull
docker compose up -d --build
~~~

Data stays in the volume. Back it up first; Boardy converts older data files itself when it starts.

## Running without Docker

Needs Node.js 26 (the version in the Dockerfile). There is nothing to install:

~~~bash
cp .env.example .env     # optional; export the variables you change
npm start                # http://localhost:4173, data in ./data
~~~

`npm start` does not read `.env` by itself: export the variables, or use `node --env-file=.env server/index.js`. Run it under a process manager (systemd, for example) that restarts it, and back up `DATA_DIR` as above. On a machine with a working `sendmail`, invitation and password reset emails are sent automatically.

## Browser extension: Chrome and Firefox

The Boardy Quick Add extension saves the current web page as a card without copying its URL by hand. Choose a board and column, edit the suggested card title if needed, and add the card. The full page URL is stored in the card description. Text you select on the page before opening Quick Add is filled in as a note and saved under the URL, and you can add one of the board's existing labels and a due date. Boards shared with you are available when you have editor access; read-only boards cannot be selected.

The extension uses the existing Boardy sign-in in your browser. It does not ask for or store your password. To keep access narrow, it asks for permission only for the Boardy site address you enter. If you are not signed in yet, open Boardy in a regular tab, sign in, and then use Quick Add again. Pages with browser-internal addresses (such as `chrome://`) cannot be captured.

### Build and install for local testing

Run these commands from the Boardy repository on a computer with Node.js:

~~~bash
npm run build:extension
~~~

This creates `extension/dist/chrome` and `extension/dist/firefox`; no npm packages need to be installed.

- **Chrome:** open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/dist/chrome`.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…**, and select `extension/dist/firefox/manifest.json`. Temporary add-ons are removed when Firefox restarts. For permanent installation, the extension must be signed and distributed through Mozilla Add-ons or an organization’s approved deployment method.

Pin **Boardy — Quick Add** to the browser toolbar. On first use, enter your Boardy home address (for example `https://boardy.example.com/`) and approve access to that site. Your current page title is suggested as the card title. Choose a board and column, optionally adjust the note, label and due date, then select **Add card**. Open Quick Add from the keyboard with Ctrl+Shift+Y (⌘⇧Y on macOS); change the shortcut at `chrome://extensions/shortcuts` in Chrome or under **Manage Extension Shortcuts** in Firefox's add-ons settings. The extension remembers the Boardy address and last-used board/column on that browser profile. Those preferences stay in the extension’s local storage.

The extension calls a dedicated authenticated card-creation endpoint. The server checks that you own the selected board or have editor access, validates the destination column and URL, and creates only that card. It does not expose other boards or bypass read-only sharing.

## The sharing model

| Role | Access |
| --- | --- |
| **Owner** | Full board access, settings, invitations, permissions, member removal, and archive/delete controls. |
| **Can edit** | Can work with board content, including cards and columns. Cannot manage access. |
| **Read-only** | Can view the shared board without changing it. |
| **Public viewer** | Can view one published board through its private link, without an account. |

## Invitations and public links

Open a board and choose **Share**. Type the person's email address, pick **Can edit** or **Read-only**, and Boardy gives you an invitation link to send them. They join by signing in with that email address. The owner can change the permission or remove access later. If a sendmail-compatible program is available to the server, Boardy also emails the link; the Docker image has none, so there the link is copied by hand.

Enable **Allow public viewing** for a revocable, read-only link to one board. Anyone with the link can view that board, including its lists, cards, descriptions, checklists, comments, labels and files, and nothing else. The owner can hide comments or attachments from the link. Turn it off in the same dialog to revoke it.

## Development and tests

~~~bash
npm run dev        # restarts on changes; http://localhost:4173, with the demo workspace
npm run check      # syntax check of the server, the browser app, the extension and the tests
npm run test:api   # the tests, each on a temporary data directory and port
~~~

There are no dependencies to install. Outside production (`NODE_ENV` not `production`) the shared demo workspace is on.

## How saving and conflicts work

- The browser saves the whole workspace to PUT /api/data about 350 ms after each change, flushes pending changes when the tab is hidden or closed, and retries failed saves up to three times.
- Every board has an integer revision (`rev`). The server increments it whenever the board's content changes, including cards added by the browser extension through POST /api/cards.
- If a tab saves a board based on an older revision, the server keeps the stored board and reports a conflict. The tab then loads the newer board and replays its own changes on top: board and list settings, cards and card fields edited in this tab win, while cards, comments and checklist items added or removed elsewhere are kept. It shows "Your changes were combined with newer changes made elsewhere" and saves the result. After three conflicts in a row it falls back to reloading the workspace. Tabs also check GET /api/revisions when they regain focus and every 25 seconds while visible, so collaborators' changes and clipped cards appear without a manual refresh. The background check waits while you are typing, dragging a card or adding cards, and keeps the open card and scroll position.
- Boards are only removed when the client lists them in `deletedBoardIds`; a board that is merely missing from a stale payload is kept.
- Files are uploaded on their own (`POST /api/files`) and the workspace only refers to them. Saves larger than about 8 MB, or board text beyond about 2 MB per account, are rejected with a clear message.
- The server reads boardy.json once at startup and keeps it in memory. Stop Boardy before editing or restoring the file by hand, then start it again.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `?` | Show shortcuts |
| `/` or `⌘/Ctrl K` | Focus card search (Esc clears it) |
| `N` | Create a card (editors and owners) |
| `L` | Create a list (editors and owners) |
| `S` | Open settings |
| `J` / `K` | Focus the next or previous card in a list (starts at the first card) |
| `E` or `Enter` | Open the focused card |
| `[` / `]` | Move the focused card to the previous or next list (editors and owners) |
| `Esc` | Close the current dialog |
| `⌘/Ctrl Enter` | Post a card comment, or save one you are editing |
| `Enter` / `Esc` in a checklist field | Add or save the item / cancel the edit |

## Security notes

- Passwords are hashed with scrypt and a random salt per account. Sign-in, registration and reset attempts are rate limited per client address.
- Sessions are random `HttpOnly` cookies, with the `__Host-` prefix and `Secure` over HTTPS.
- Writes must come from Boardy's own origin (or the Quick Add extension) with the expected content type.
- User-controlled values are escaped or validated before they reach the page, and a content security policy allows only Boardy's own scripts.
- Uploaded files are served only to people who can see them; anything but common image types is only ever downloaded.
- The server makes no outgoing requests. The pages load the DM Sans and Space Grotesk fonts from Google Fonts.
- The built-in JSON store suits a small installation, such as a team or a family. A larger one should move to a database.

## License

[MIT](LICENSE)
