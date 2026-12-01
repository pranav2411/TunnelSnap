# `tunnelsnap` CLI

Zero-config localhost tunneling CLI for **TunnelSnap** (`https://tunnel-snap.vercel.app`).

## Usage

```bash
npx tunnelsnap 3000
```

Specify custom duration or backend:
```bash
npx tunnelsnap 5173 --minutes 60
```

## Publishing to npm

```bash
cd cli
npm login
npm publish --access public
```
