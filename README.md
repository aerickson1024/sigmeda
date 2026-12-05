# Sigmeda

Angular front end for [sigmeda-api](../sigmeda-api), a FastAPI service that runs a Monte Carlo simulation of managed put credit spreads. The `/symbols` endpoint returns live Tastytrade data, while the Monte Carlo market data is simulated, so nothing here is a market prediction.

Keep this file current with every change to the site.

## Capabilities

- Homepage with the app title and a live API health indicator.
- Header, visually separated from the page, with the "Sigmeda" title at the left and a nav bar at the right. The only link is Stocks, the homepage (`/`).
- Stocks page: a table loaded in two steps. First the symbols come from the API's `/symbols` endpoint, then their volume and IV rank are requested from `POST /market-data` with `{"symbols": [...]}`. The table stays in its loading state until both finish, so it is never partly filled. It shows Description, Symbol, Price, Volume, IV Rank (percent) and Liq. Rank columns. Price comes from `/market-data` as US dollars, with the number green when above the open price and red when below; Liq. Rank always shows three decimals, and an error message if either request fails. Clicking a column header sorts by that column: first descending, then ascending, then back to the API order. Rows with missing values always sort last. A filter icon next to the result count opens a filter window (text, minimum price defaulting to 50, volume range, an IV rank range set by two thumbs, lower and upper bound, kept at least one point apart, defaulting to 30 to 70; an IV index range with the same two-thumb control, defaulting to 30 to 70; and ADCV and ADPV filters at the far right, each with a >10, >100, >1000 or >10000 choice, defaulting to >1000); closing the window clears the filters and reopening it restores the default ranges.
- A large checkmark to the right of the header title opens a WebSocket to `/api/ws/health` on the API. It is green when the server reports `ok`, yellow when it reports anything else, red when the socket is down (retrying every 3 seconds), and grey while first connecting.
- Failure ticker on every page, below the sticky header: it reads today's `GET /table-update-log` (polled every 60 seconds) and scrolls each failed table's message (`FAILURE - Update: table | Message: message`) from right to left. The first pass starts on page load, and each next pass starts as soon as the previous message has left the left edge. The strip is hidden when no table's latest update failed.
- Dark theme in shades of grey, defined as CSS variables in [src/styles.css](src/styles.css).

- Evaluate page (`/evaluate`): opened from the Stocks page with the selected rows. A parameter form (target DTE 45, min and max absolute delta 20 to 35 percent, width 10, close DTE 21, risk-free rate 5 percent, drift 8 percent, profit target 50 percent, optional stop loss, 200,000,000 paths) feeds a Sample button, disabled while the parameters are invalid or a run is in progress. Sample opens one WebSocket to `/api/ws/evaluate` with the whole selection. The API keeps up to five DXLink sessions busy and simulates each symbol as soon as its chain is ready. A failing symbol shows its error and the rest continue. A Status column shows each symbol's progress (Pending, Running, Simulating, then the result). If the socket drops early, unfinished rows are marked as failed. Symbols that cannot be simulated (a symbol error, or no spreads in range) are removed from the table as their results arrive, and a note below the table reports how many weren't able to be processed. Removed symbols are not sent again on later runs during the same page visit, and later runs only send the symbols still in the table. If every symbol is removed, the table shows "All symbols were dropped." and Sample is disabled. Each finished row can be expanded to show a table of spreads (short and long strike, short delta, credit, max loss, expected P&L, win rate, average days held, APR, and CAGR). APR and CAGR are calculated from Expected P&L over width minus credit, annualized by 365 divided by average days held. Values above 999% show HIGH (yellow) and values below -100% show BROKE (red). Target APR % sets the MVP column, the minimum credit at which the row reaches that APR. It is an estimate that shifts expected P&L one for one with credit, since the simulated profit target and stop loss also scale with credit. MVP shows red when the row's credit is below it. Symbols are sortable by Symbol, Status, and Description, and clicking a symbol copies it. Description sorts by each symbol's best APR and is the default. A Live button is enabled once a Sample run completes with at least one profitable symbol (expected P&L above zero). Live opens one WebSocket to `/api/ws/evaluate/live` with only the profitable symbols and the Sample parameters. Live results update rows in place, a counter shows active subscriptions, and a last-updated time is shown. Clicking Live again sends stop. A socket that closes without a stop shows a notice, a rejection from the API is kept on screen, and Sample waits for Live to stop before it starts. Spread values that change during Live flash green for 1.5 seconds, and the flash is off when reduced motion is requested. The spread column headers sort the same way, and spreads default to highest APR first. Rows with no positive Expected P&L are dimmed in both the symbol table and the spreads tables. The arrow in the dropdown column header expands or collapses every finished row. Once no symbol is still running, the heading shows how many symbols have a spread with a positive Expected P&L.

Not built yet: pages or UI for the API's `/compute` and `/analyze` endpoints, and routing beyond the two pages.

## Prerequisites

- Node.js and npm. Developed with Node 26 and npm 11.20 (see `packageManager` in [package.json](package.json)).
- The sibling API repo, `sigmeda-api`, set up per its own README.

## Run locally

1. Start the API (it must listen on `http://localhost:8000`, the uvicorn default):

   ```bash
   cd ../sigmeda-api
   ./run.sh
   ```

2. In this repo, install dependencies once and start the dev server:

   ```bash
   npm install
   npm start
   ```

3. Open `http://localhost:4200`. The header checkmark should be green.

The dev server proxies `/api/*` to `http://localhost:8000/*` and strips the `/api` prefix, as configured in [proxy.conf.json](proxy.conf.json). The API has no CORS configuration, so the browser must always reach it through this proxy. If the API is down, the page still loads and the header checkmark turns red.

## Debugging

- Browser dev tools: the Network tab's WS filter shows the `/api/ws/health` socket, which sends a frame about every 5 seconds. A failed handshake or a closed socket means the proxy cannot reach the API.
- Proxy changes in `proxy.conf.json` need a dev server restart.
- The API's interactive docs are at `http://localhost:8000/docs`.
- `npm run watch` rebuilds in development mode (source maps, no optimization).

## Test

```bash
npm test
```

Runs the unit tests with Vitest through the Angular CLI.

## Build and deploy

```bash
npm run build
```

Output goes to `dist/sigmeda/browser`, a set of static files.

Both the front end and the API run locally during development. External hosting is TBD. Any host will have to serve the static files and route `/api/*` to the API, because the front end calls the API with relative `/api` URLs.

## Environment variables

The front end needs no environment variables. Tastytrade credentials are read by the API from `sigmeda-api/.env`; see its README.

Configuration lives in files:

| Setting | Where | Value |
|---|---|---|
| API address for local dev | [proxy.conf.json](proxy.conf.json) | `http://localhost:8000` |
| API path prefix used by the app | [src/app/api.service.ts](src/app/api.service.ts) | `/api` |

## Project layout

- [src/app/app.ts](src/app/app.ts), [src/app/app.html](src/app/app.html), [src/app/app.css](src/app/app.css): root component and homepage.
- [src/app/api.service.ts](src/app/api.service.ts): HTTP client wrapper for the API (health WebSocket, `getStocks()`, and `evaluateStream()` for the batch WebSocket. `evaluateSymbol()` and the `/option-chain` and `/evaluate` routes it uses are deprecated and kept for compatibility).
- [src/app/stocks/](src/app/stocks/): Stocks page and its tests.
- [src/app/evaluate/](src/app/evaluate/): Evaluate page and its tests.
- [src/app/app.config.ts](src/app/app.config.ts): application providers (`HttpClient`).
- [proxy.conf.json](proxy.conf.json): dev server proxy, referenced from [angular.json](angular.json).

Stack: Angular 22 with standalone components and signals, plain CSS, Vitest for tests.
