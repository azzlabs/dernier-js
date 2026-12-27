<p align="center">
  <img src="public/dernier_ico.png" alt="Dernier-JS logo" width="120">
</p>

<h1 align="center">Dernier-JS</h1>

<p align="center">
  A multiplayer card game you can play with friends in the browser.<br>
  Totally not a UNO ripoff.
</p>

<p align="center">
  <a href="https://github.com/azzlabs/dernier-js/actions/workflows/ci.yml"><img src="https://github.com/azzlabs/dernier-js/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.13-339933?logo=node.js&logoColor=white" alt="Node.js >= 22.13">
  <img src="https://img.shields.io/badge/socket.io-2.x-010101?logo=socket.io&logoColor=white" alt="Socket.IO 2.x">
  <img src="https://img.shields.io/badge/database-SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite">
  <img src="https://img.shields.io/badge/license-ISC-blue" alt="License: ISC">
</p>

<p align="center">
  <img src="docs/screenshots/board.png" alt="Game board" width="800">
</p>

## Features

- Real-time games over WebSockets, with no account needed
- Password-protected rooms, plus invite links you can share
- Room master controls: reset the board, reshuffle the deck, skip turns
- Turn timer, STOP and UNO calls, card withdraw, sounds and a small chat
- No external services: everything is stored in a local SQLite file

## Getting started

You need [Node.js](https://nodejs.org/) 22.13 or newer. It ships the built-in `node:sqlite` module, so you don't need to set up a database server.

```bash
git clone https://github.com/azzlabs/dernier-js.git
cd dernier-js
npm install
npm start
```

Then open [http://localhost:3000](http://localhost:3000), create a room and send the invite link to your friends.

### Docker

Prebuilt images for `linux/amd64` and `linux/arm64` are published on GitHub Container Registry:

```bash
docker run -d -p 3000:3000 -v dernier-data:/data ghcr.io/azzlabs/dernier-js:latest
```

Or with Docker Compose, using the [`compose.yaml`](compose.yaml) in this repo:

```bash
docker compose up -d
```

The SQLite database is stored in the `/data` volume.

### Configuration

Defaults are in [`src/shared/default_config.json`](src/shared/default_config.json). You can override them with environment variables or a `.env` file:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `data/dernier.sqlite` (`/data/dernier.sqlite` in Docker) | SQLite database file (relative paths start from the project root) |
| `TRUST_PROXY` | unset | Set it when running behind a reverse proxy, so login rate limiting uses the client IP from `X-Forwarded-For` |

### Running with pm2

```bash
pm2 start dernier_pm2.json
```

## How to play

The in-game guide is in [`src/server/views/start.md`](src/server/views/start.md), and the app serves it at `/info`. The card rules are at `/rules`.

## Project structure

```
public/            Client-side game script, styles, fonts, images and sounds
src/server/        Express + Socket.IO server, game logic and SQLite storage
src/server/views/  EJS templates and the Markdown pages served by the app
src/shared/        Card definitions and default configuration
```

## Releases

Pushing a version tag (for example `v1.3.0`, matching the version in `package.json`) builds and publishes the Docker image to GHCR and creates a GitHub release.

```bash
git tag v1.3.0
git push origin v1.3.0
```

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Authors

Made by [azzlabs](https://azzari.dev).

## License

ISC
