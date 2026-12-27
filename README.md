# Meowcoin Core dashboard

The page the Meowcoin Core Umbrel app opens to. Plain Node.js, no npm packages,
no build step.

`server.js` serves the files in `public/` and a small JSON API. The browser never
talks to the node. The calls that change something all come from the page's own
buttons: `stop`, which the Settings tab uses to restart the node with new settings,
and the wallet's actions below.

| Endpoint | Calls |
|---|---|
| `/api/status` | `getblockchaininfo`, `getnetworkinfo`, `getpeerinfo`, `getmempoolinfo`, `getnettotals`, then `getblockheader` for the tip |
| `/api/blocks` | `getblockcount`, `getblockhash`, `getblockheader` |
| `/api/network` | `getblockchaininfo`, `getdifficulty "meowpow"` and `"scrypt"`, `getnetworkhashps 120 -1 "meowpow"` and `"scrypt"`, and block counts per algorithm from the chart history |
| `/api/wallet` | `listwallets` (and `listwalletdir`, `loadwallet` when none is loaded), `getbalances`, `getwalletinfo`, `listunspent`, `listreceivedbyaddress`, `listtransactions` |
| `/api/wallet/<action>` (POST) | `create`: `createwallet`; `address`: `getnewaddress`; `unlock`: `walletpassphrase`; `lock`: `walletlock`; `encrypt`: `encryptwallet`; `passphrase`: `walletpassphrasechange`; `quote`: `fundrawtransaction`; `send`: `sendtoaddress`; `key`: `getaddressinfo`, `listdescriptors true`; `import`: `importdescriptors` |
| `/api/wallet-backup` (POST) | `getwalletinfo`, `backupwallet` into `TRANSFER_DIR`; the file is sent and removed |
| `/api/wallet-restore` (POST, the file as `application/octet-stream`) | `restorewallet` from the uploaded file in `TRANSFER_DIR`, only while the node has no wallet |
| `/api/charts` | `getblockchaininfo`, then `getblockcount`, `getblockhash` and `getblockheader` for the last 7 days of blocks, read once and kept in memory |
| `/api/events` | `getblockcount` and `getbestblockhash` every 3 seconds; a new tip is passed on to every open page as a server-sent event |
| `/api/settings` | none to read; saving writes `settings.conf` and calls `stop` |
| `/api/connect` | none; the P2P and RPC addresses from the environment |
| `/api/widget/*` | the umbrelOS home-screen widgets, from the cached status and network readings |

Wallet calls go to `/wallet/<name>`: the wallet named by `WALLET_NAME` (default `main`,
the one the page creates) when it is loaded, or else the first one loaded. Each round is
cached briefly and shared between open tabs.

## Two algorithms

Meowcoin is proof of work with two algorithms on one chain, each with its own difficulty:
MeowPoW, a ProgPoW variant mined with GPUs, and Scrypt, merge mined alongside Litecoin
(AuxPoW). A merge-mined block sets the AuxPoW bit of its version (`1 << 8`,
`CBlockVersion::VERSION_AUXPOW`; mainnet MeowPoW blocks are `0x30090000`, Scrypt blocks
`0x30090100`), so the dashboard tells them apart from `getblockheader`'s `version`. A
header's `difficulty` is that of its own algorithm.

`getdifficulty` and `getnetworkhashps` take the algorithm as an argument in Meowcoin Core 30.
Without one they answer for MeowPoW unless the node runs with `auxpow=1`, and `getdifficulty`
then gives the tip's difficulty, whichever algorithm made it, so the dashboard always names
the algorithm. The charts estimate each algorithm's hashrate from its blocks' difficulty the
way the node does: difficulty x 2^32 hashes per block.

The block subsidy is 5000 MEWC, halving every 2,100,000 blocks, and 40% of it (not of the
fees) goes to the Community Autonomous Fund on mainnet, 15% on testnet. The Network tile
shows both shares for the next block.

## What it shows

- A slowly turning globe, which can be dragged, with a line from the node to each peer.
  Each address is placed at the nearest city DB-IP knows, by `geo.js` from a table shipped
  in the image, so no address is sent anywhere. Peers on Tor or a private network are not
  drawn. The map code and data come from the
  [Avian Core dashboard](https://github.com/AvianNetwork/avian-core-ui).
- Synchronisation: percentage, block height against headers, a progress bar.
- Peers in and out, mempool, the latest block's age and the chain's size, and traffic.
- **Mining**: hashrate, difficulty and blocks in 24 hours for MeowPoW and for Scrypt, with
  a pointer to the Meowcoin Solo Pool app for GPU mining.
- **Network**: blocks in 24 hours, the average time between them, and the next block's
  reward and fund share.
- Tabs: the latest eight blocks with each one's algorithm, Charts (MeowPoW and Scrypt
  hashrate, and blocks per period by algorithm, over 24 hours or 7 days), the peer list, the
  Wallet, Connect (the P2P address and the RPC host, port, user and password) and Settings.
- When the node is too busy to answer, the last figures stay on screen, dimmed, with the
  time they were taken.

Umbrel's login is in front of the app, so the dashboard has none of its own. The page
sends a strict Content-Security-Policy, loads nothing from outside (Inter and the logo are
bundled), and serves only the files in `public/`. There are no explorer links: blocks,
transactions and addresses are shown as text.

## Settings

Saving writes `$SETTINGS_DIR/settings.conf` and stops the node over RPC. The
[node image](https://github.com/cdonnachie/meowcoin-core-docker) reads `listen`,
`maxconnections`, `maxuploadtarget`, `blocksonly`, `dbcache` and `maxmempool` from that file
at each start, ahead of its own lines and `user.conf` (the first value in the file wins), and
starts `meowcoind` again after a stop over RPC.

Changing settings or the wallet needs a JSON request from the page's own origin and, with
`TRUSTED_PROXY` set, a connection from that proxy. umbrelOS 1.x runs the proxy with the
login on the host, so its requests arrive from the Docker network's gateway (`gateway`);
older versions ran it as the app's `app_proxy` container. Started as root, the server gives
`SETTINGS_DIR` and `TRANSFER_DIR` to `RUN_AS` (default `1000:1000`), because an app update
has Docker create those folders owned by root, and then drops to that user. `TRANSFER_DIR`
must be the same folder as the node sees at `NODE_TRANSFER_DIR` (default the same path);
without it, backup and restore are off. A restore upload is not JSON, so it needs the type
`application/octet-stream`, which a form on another site cannot send.

## The wallet

The node starts with no wallet. The Wallet tab creates a descriptor wallet named `main`,
encrypted from the start if a passphrase is given, and loaded at every start. An encrypted
wallet still receives, and mined coins still arrive, while it is locked. Then:

- **Balance**, with mined coins still maturing and unconfirmed amounts when there are any,
  and the progress of a rescan while one runs. A mined coin can be spent at 101
  confirmations (`COINBASE_MATURITY` is 100); the page counts down to the first and the last
  of them from `listtransactions`.
- **Send**: Review builds the transaction with `fundrawtransaction` and shows the fee
  without signing; Send then calls `sendtoaddress`. "Everything" has the node take the fee
  out of the amount. A locked wallet takes its passphrase in the form; it is unlocked for
  the send and locked again after.
- **Receive**: a new address with its QR code, drawn in the page by `public/qr.js`. Any of
  them can be the payout address in the Meowcoin Solo Pool app.
- **Addresses**, held or not, with what each holds and has maturing.
- **Private key** of one address, for `importprivkey` in another wallet. Descriptor wallets
  have no `dumpprivkey`, so `keys.js` derives it (BIP32) from the wallet's private descriptors
  (`listdescriptors true`) and encodes it as WIF with Meowcoin's prefix (112 on mainnet), and
  the server returns it only when its public key is the one `getaddressinfo` reports for the
  address. Behind a warning and a tick box, shown once, and cleared from the page after two
  minutes.
- **Add a private key** from another wallet (WIF, as `dumpprivkey` gives it): imported as
  `combo(<key>)` with `importdescriptors`, then the node rescans the whole chain for its
  coins in the background.
- **Encryption**: encrypt (in place, no restart; the node keeps the old keys and starts a new
  seed for new addresses, so the page asks for a new backup), unlock for 10 minutes, an hour
  or a day, lock, and change the passphrase.
- **Keeping it**: the keys live only in the wallet's folder in the node's data directory,
  and Umbrel's backups include it. **Download a backup** has the node's `backupwallet` write
  the whole wallet into `TRANSFER_DIR`, a folder the node and the dashboard both mount, and
  sends it to the browser; an unencrypted wallet's backup needs a tick box first.
- **Restore a backup**, beside Create while the node has no wallet: the uploaded file goes
  into `TRANSFER_DIR` and the node's `restorewallet` restores it as `main`. A file the node
  cannot use fails at once with its reason; a good one then catches up with the chain from
  where it was taken, which the page shows until it is done.

Only one wallet change runs at a time, a wrong passphrase costs a second, and a passphrase
or key is passed to the node and dropped: never logged, stored or returned.

## A node that is busy

A node verifying blocks holds `cs_main` for long stretches and does not answer while it
does. With a fifteen-second limit on each call, `classifyFetchError` tells a call that
timed out (busy) from one that found nothing listening (starting). Once the server has one
full reading, `/api/status` waits three seconds for a new one and then answers busy with
the old one, so the page shows the last figures, dimmed, with the time they are from.

## The RPC password on the Connect tab

It is shown, masked until the Show button is pressed, because something configured by
hand needs it, and Umbrel's own Bitcoin app shows its credentials for the same reason. The
app's _Require Umbrel login_ setting is what keeps a browser on the home network from
reading it, and the page says so. Other apps on the same Umbrel reach this server directly
on the Docker network and can read it regardless.

## What has been checked

Run `node --test`. The tests cover telling the algorithms apart by version, block counts and
hashrate per algorithm, chart buckets, the block reward and fund share, mined coins
maturing, the wallet's encryption states, the address list, BIP32 test vector 1 through both
descriptor forms, WIF encoding with Meowcoin's prefix, the QR code's fixed patterns, a
warming-up node, a busy node not called absent, the cache, a peer's network and the widget
number formatting.

The page has been checked in a browser against a fake API with Meowcoin-shaped answers. It
has not yet run against a live Meowcoin node.

## Map data

`geo/ip-place.bin.gz` and `public/globe-land.json` are built by `tools/build-geo.js` from
[DB-IP IP to City Lite](https://db-ip.com/db/download/ip-to-city-lite) under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), credited on the page as the
licence requires, and [Natural Earth](https://www.naturalearthdata.com) land, public domain.
See the [Avian Core dashboard](https://github.com/AvianNetwork/avian-core-ui) for how to
refresh it.

## The logo

`public/logomark.png` is the application icon from the Meowcoin Core source
(`share/pixmaps/meowcoin256.png`, v30.2.8), which is released under the MIT licence. The
page's amber on black comes from it.
