# SiteBoss Dynamic Grafana App

SiteBoss is a Grafana **app plugin** for monitoring sites, alarms, and sensors stored in PostgreSQL. It renders custom React panels inside a Grafana app page; it does not generate Grafana dashboard JSON or use Grafana Scenes. The included Docker Compose file also provisions a separate Site Overview dashboard.

## Quick start

### Requirements

- Node.js 22.18 or later and npm. The Node-based tests use type stripping and JSON import attributes.
- Docker Desktop with Docker Compose.
- A Grafana PostgreSQL datasource with access to the SiteBoss schema. The app does not supply a database or sample data.

### Install in 6 simple steps

1. **Install the tools.** Install [Node.js](https://nodejs.org) 22.18 or later and Docker Desktop, then start Docker Desktop.
2. **Get the code.** Clone the repository and open a terminal in its folder:
   ```sh
   git clone https://github.com/pradiphivare/Trystar.git
   cd Trystar
   ```
3. **Install dependencies and build the plugin.** This creates the `dist/` folder that Grafana loads:
   ```sh
   npm install
   npm run build
   ```
4. **Start Grafana.**
   ```sh
   docker compose up -d
   ```
5. **Sign in.** Open [http://localhost:3000](http://localhost:3000) and log in with `admin` / `admin` (local development only).
6. **Connect your database.** Add a PostgreSQL datasource (**Connections > Data sources**), then open **Plugins > SiteBoss Dynamic Dashboard > Configuration**, select that datasource and save. Open **Apps > SiteBoss Dynamic Dashboard** to see your sites.

To update after pulling new code, run `npm run build` again, then `docker compose restart grafana` if `src/plugin.json` changed, and reload the browser. To stop Grafana, run `docker compose down`.

The full commands and extra options are below.

### Detailed commands

From the project directory (PowerShell or a shell on macOS/Linux):

```sh
npm install
npm run typecheck
npm run build
docker compose up -d
```

Open [Grafana](http://localhost:3000), sign in with `admin` / `admin` for the **local development container**, and open **Apps > SiteBoss Dynamic Dashboard**. Change the default credentials and do not use this Compose configuration as a production security setup. It permits an unsigned plugin and exposes Grafana on port 3000.

For development, run `npm run dev` instead of `npm run build` in a separate terminal and leave it running to rebuild `dist` on changes. Compose mounts the local `dist/` directory into Grafana. After changing `src/plugin.json`, restart Grafana with `docker compose restart grafana`; reload the browser after rebuilding. If using a different container or mount, check its actual plugin mount before copying a build.

```sh
docker compose logs grafana
docker compose down
```

`docker compose down` stops the services but preserves the named Grafana data volume. A container already using port 3000 or the name `siteboss-grafana-dev` can prevent startup; inspect it before changing or removing it.

### Configure the datasource

1. Add a PostgreSQL datasource in Grafana and verify its connection.
2. Open **Plugins > SiteBoss Dynamic Dashboard > Configuration**, select the datasource, and save.
3. Give the datasource user read access to `Groups`, `Sites`, `Sensors`, `SensorNames`, `AllowedSensorNames`, `Alarms`, `ClearedAlarms`, and `AlarmListVw2`.
4. Open or reload the app. Database schema and field names must match the SQL in [`src/query.ts`](src/query.ts).

The app stores a datasource UID in Grafana plugin settings. It sends SQL through Grafana's `/api/ds/query`; database credentials stay in Grafana's datasource configuration. Users need permission to query that datasource. Use a least-privilege, read-only database account.

## How the app works

### Architecture at a glance

The plugin runs entirely in the browser inside Grafana. There is no custom backend: every number on screen comes from a read-only SQL query that the page sends to Grafana, which forwards it to PostgreSQL using the configured datasource.

```mermaid
flowchart LR
    subgraph Browser["Browser (Grafana app plugin)"]
        UI["SiteBossPage.tsx<br/>state, refresh, layout"]
        Q["query.ts<br/>SQL builders, cache, parallel loading"]
        R["panel-definitions.ts<br/>+ sensorRules.json"]
        V["Panels<br/>charts, globe, tables, timeline"]
    end
    G["Grafana server<br/>POST /api/ds/query"]
    DB[("PostgreSQL<br/>Groups, Sites, Sensors,<br/>SensorNames, Alarms, ...")]

    UI -->|"scope + time range"| Q
    Q -->|"SQL text"| G
    G -->|"datasource credentials"| DB
    DB -->|"rows"| G
    G -->|"result frames"| Q
    Q -->|"typed rows"| UI
    R -->|"which sensors get panels"| UI
    UI --> V
```

| Layer | Files | Role |
| --- | --- | --- |
| Page and state | `SiteBossPage.tsx` | Holds the selected scope (All Sites, group or site), time range and refresh interval, starts queries and passes results to panels. |
| Query layer | `query.ts`, `sensor-query-batches.ts` | Builds SQL, sends it through `/api/ds/query`, parses frames into rows, caches and de-duplicates requests. |
| Rules | `sensorRules.json`, `panel-definitions.ts`, `equipment-status.ts` | Decide which sensor codes become panels, their units, state mappings and severity labels. |
| Presentation | `DashboardPanelGrid.tsx`, `GlobalOverview.tsx`, `SiteGlobe.tsx`, `state-timeline.ts`, CSS files | Lay out and draw panels, legends, tables, the globe and the alarm timeline. |

### How data gets to a panel

1. **Choose a scope.** The user picks All Sites, a group or a single site. The selection is turned into a `selected_sites` SQL fragment that every query reuses, so a group automatically includes its child groups.
2. **Choose a time range and refresh rate.** The time range applies to readings and trends. The page refreshes every 5 seconds by default (options 5s to 5m), and the interval is kept in the URL.
3. **Query.** Each panel's data is requested as its own SQL query. Queries run in parallel and each panel draws as soon as its own query returns, so one slow query does not hold back the others.
4. **Parse.** Grafana returns result frames. `query.ts` converts them into typed rows and reports any error instead of substituting sample data.
5. **Interpret.** For a single site, discovered sensor codes are matched against `sensorRules.json`. Only catalogued codes become individual sensor panels. Multi-site measurement panels (phase voltage and current, frequency, runtime, battery, temperature) are classified in SQL from the live sensor name and reported unit.
6. **Draw.** `DashboardPanelGrid.tsx` places panels in rows. Time-series panels show a legend table (Min, Mean, Max, Last for each series). Missing or conflicting metadata is excluded and noted, not guessed.

| Request | Cache | Why |
| --- | --- | --- |
| Health, alarms, site equipment | 1 second | Keeps the 5-second refresh cheap while staying current. |
| Multi-site current readings, equipment, fuel events | 1 second | Same as above. |
| Trends (multi-site and per sensor) | 30 seconds | Trends are heavier; manual refresh bypasses this cache. |
| Selector (groups and sites) | 30 seconds | Loaded when the selector is opened. |

Identical requests that are already in flight are shared, so two panels asking the same question cause one database query.

### Simple flow

```mermaid
flowchart TD
    A[Open SiteBoss app] --> B[Load configured datasource and groups]
    B --> C[Select All Sites, group, or site]
    C --> D[Load site health and alarm counts]
    D --> E{Selection}
    E -->|All Sites or group| F[Load overview metrics, equipment and trends]
    F --> G[Show globe, attention cards, charts and sites table]
    G --> H[Focus a site to load its alarm details]
    E -->|Single site| I[Discover catalogued sensors]
    I --> J[Load sensor readings, comparisons, equipment and state transitions]
    J --> K[Apply sensor rules and show site panels]
    L[Time range or refresh changes] --> D
    L --> F
    L --> J
```

The time range applies to sensor readings, trends, and the state timeline. Site health and latest alarm/equipment states are based on current or latest data and do not become historical when the range changes. The selector loads its site list when opened and searches groups, site names, serial numbers, and IP addresses.

### Query sequence

The sequence below shows who talks to whom. Steps marked "in parallel" are sent at the same time.

```mermaid
sequenceDiagram
    actor User
    participant Page as SiteBossPage.tsx
    participant Query as query.ts
    participant Cache as Cache + in-flight sharing
    participant Grafana as Grafana /api/ds/query
    participant DB as PostgreSQL
    participant Rules as sensorRules.json / panel-definitions.ts
    User->>Page: Open app, choose scope and time range
    Page->>Query: queryDashboard(scope)
    par in parallel
        Query->>Grafana: Site health, alarm counts, equipment, active alarms
    and
        Query->>Grafana: Sensor discovery (single site only)
    end
    Grafana->>DB: SQL
    DB-->>Grafana: Rows
    Grafana-->>Query: Result frames
    Query-->>Page: Health, alarms, discovered sensors
    alt All Sites or group
        Page->>Query: queryMultiSitePanels(scope, range)
        par each panel is its own request
            Query->>Cache: Current readings, 1 s TTL
        and
            Query->>Cache: Equipment status, 1 s TTL
        and
            Query->>Cache: Fuel events, 1 s TTL
        and
            Query->>Cache: Trends, 30 s TTL
        end
        Cache->>Grafana: Only on cache miss
        Grafana->>DB: SQL
        DB-->>Grafana: Rows
        Grafana-->>Page: Each panel renders as its rows arrive
    else Single site
        Page->>Rules: Match discovered sensor codes
        Rules-->>Page: Panel definitions and metadata flags
        par in parallel
            Page->>Query: querySensorPanels (batches of up to 32 codes, 6 batches at a time)
        and
            Page->>Query: queryMultiSitePanels (comparisons, equipment, fuel events)
        and
            Page->>Query: queryStateTimeline (alarm transitions)
        end
        Query->>Grafana: Snapshot and trend queries per batch
        Grafana->>DB: SQL
        DB-->>Grafana: Readings and transitions
        Grafana-->>Page: Sensor, comparison and timeline rows
    end
    Page-->>User: Render panels, loading states or errors
    loop every refresh interval (default 5 s)
        Page->>Query: Re-run queries (trends served from cache for 30 s)
    end
```
Queries are asynchronous and each panel renders when its own query returns. Focusing a site on the global view additionally loads that site's alarm details. Dragging on a time-series chart or the state timeline updates the shared time range. Hovering a chart shows its nearest actual bucket time, series and value; site bars show the site, sensor, value and reading or bucket time. Aggregate trends show totals, not individual site values. Use the information icon on a panel to see what it shows, its source and applicable sensor-code or data limitations; chart explanations are kept there rather than repeated under the titles.

## Data and behavior

| Data | Source and behavior |
| --- | --- |
| Groups and sites | `Groups` and non-deleted `Sites`; `Sites` supplies serial number, IP, name, group, and coordinates. Group scope includes child site groups. |
| Site health | Latest `Sensors` timestamp plus active `AlarmListVw2` alarms. Offline means an active code-99 connectivity alarm with severity > 1; otherwise no reading is missing, a reading older than 30 minutes is stale, and a newer reading is online. |
| Active alarms | `AlarmListVw2`, severity > 1. Site details show the total and the highest nonzero severity count; the All Sites table's Active alarms column counts **critical only**. Info events are counted separately. |
| Sensor discovery | Enabled `SensorNames`, recent `Sensors` codes, and eligible equipment metadata; only codes in `sensorRules.json` become individual site panels. |
| Sensor readings | `Sensors.value` within the selected range. A panel's latest value uses the latest reading; trend points are time-bucket averages, not individual samples. |
| Alarm state timeline | `Alarms` and `ClearedAlarms` events inside the range, named by `SensorNames`; only listed contact/relay codes with transitions appear. Time before the first event is unknown. |
| Equipment and site bars | Enabled, recognized `SensorNames`; equipment and fuel bars use the last 20 minutes, while power bars use the selected time range. Source/status states use the latest `Alarms` or `ClearedAlarms` event. |
| Measurement comparisons | Phase voltage/current, frequency, runtime, battery voltage and temperature use enabled live sensor names and compatible reported units, including codes outside the catalog. The global view also compares power factor using valid readings from 0 to 1. Celsius and Fahrenheit are separate. Lines show per-sensor bucket averages for the selected time range; missing or conflicting metadata is excluded. Empty charts mean no qualifying readings in range. |

Important interpretation details:

- The fuel-by-site chart displays each reported unit without conversion; gallons and litres are not directly comparable. Missing or conflicting data is omitted and summarized under **Data availability**.
- Fuel totals and averages include only sites with exactly one qualifying litre-reported fuel sensor. Gallon and unitless sensors are excluded, so these are partial reported totals, not necessarily all fuel at a site. No gallon conversion is assumed.
- Power-by-site bars show the latest valid bucket for each qualifying real-power sensor in the selected range; W values are converted to kW. The exact sensor name `Total Power KW` implies kW when its unit is missing, as in the site table; other missing or conflicting units are excluded. Sites with multiple reporting sensors are shown separately in the bars but excluded from the total card and trend to avoid double counting. The total card sums the latest buckets for the remaining sites, which may have different timestamps and are not necessarily live or simultaneous.
- Sites reporting power counts the sites represented by those bars, not all selected sites or all sites with telemetry.
- Generator counts require a single explicit recognized generator alarm state per site; frequency alone does not establish that a generator is running. Power factor requires a compatible dimensionless unit and a value between 0 and 1.
- When a live sensor name or reported unit conflicts with its catalog entry, individual sensor panels show unscaled numeric readings using the live name and unit, instead of applying the catalog's state mappings, thresholds, or equipment-status interpretation.
- Energy, fuel consumption, refill/loss, and DC/rectifier calculations are not inferred from ambiguous units, counter semantics, or vendor-specific scales.
- Power source is shown as Grid, Generator, or Battery only for a recognized explicit source state. Missing or conflicting metadata is not treated as a valid state.
- All Sites columns can be sorted in either direction. Fuel and power are grouped by reported unit, then sorted by the lowest verified reading per site; missing, unverified, unitless, or mixed-unit readings appear last. Unknown power sources also appear last.
- Heat Detector (146), Water Leak (147), Smoke / Fire (152), Multiple Rectifier (154), Rectifier (155), Temperature 2 (156), and Airflow (212) use numeric time-series panels even when equipment status is available. Bucket averages are **not alarm states**; use the separate state timeline and active alarms for recorded events.
- Time-series axes use reported units where available; no unit conversion or guessed unit is applied by the chart. Catalog conflicts are flagged separately from live metadata conflicts.
- Hover over a globe marker for its coordinates, city when available, site health, latest reading, alarm count and available fuel and power details; click it for full site details. The globe's blue halo is decorative. Offline markers blink red and stale markers have yellow rings; reduced-motion settings disable blinking. Sites without coordinates remain in the selector and table.

Use **Edit layout** to move or resize panels, **Save layout** to persist changes in the browser, and **Reset layout** to restore defaults. Layouts are scoped by datasource and site/group selection.
The global overview groups four equally sized time-series charts per row on wide screens. The power and fuel site bars occupy their own row after the core time-series charts; optional temperature comparisons follow. Charts wrap on narrower screens. The single-site comparison panels sit above the sensor charts, beside the status column. On wide screens, sensor charts flow beneath the status column after its first two grid rows; comparisons share one row and wrap on narrower screens. A custom order or width is preserved; reset the layout to restore the default arrangement.

## Developer file guide

The application has no `sensor.ts`; sensor rules, data, and visualization are split across the files below.

### App and data

| File | Responsibility / when to edit |
| --- | --- |
| [`src/plugin.json`](src/plugin.json) | Grafana plugin ID, metadata, version, and app route. Restart Grafana after changes. |
| [`src/module.tsx`](src/module.tsx) | Registers the app root page and configuration page with Grafana. |
| [`src/pages/SiteBossConfig.tsx`](src/pages/SiteBossConfig.tsx) | Datasource selection and saving the datasource UID in plugin settings. |
| [`src/data.ts`](src/data.ts) | Maps group and site selector query rows into typed models. |
| [`src/query.ts`](src/query.ts) | PostgreSQL SQL, selected-site scope, Grafana query requests, response parsing, caching, site health, alarms, sensor discovery, readings, and trends. Start here to change database tables, fields, filters, or query behavior. |
| [`src/sensor-query-batches.ts`](src/sensor-query-batches.ts) | Validates sensor codes and batches up to 32 per request. |
| [`src/types.ts`](src/types.ts) | Shared TypeScript types for selections, site health, query results, sensors, panel definitions, and plugin settings. |

### Sensor rules and panels

| File | Responsibility / when to edit |
| --- | --- |
| [`src/config/sensorRules.json`](src/config/sensorRules.json) | Code-keyed catalog of 273 sensors, names, groups, units, panel types, mappings, conflict flags, and selected time-series overrides. Edit here to change a catalogued sensor's presentation. Do not invent units or state mappings. |
| [`src/config/sensorRules.js`](src/config/sensorRules.js) and [`sensorRules.d.ts`](src/config/sensorRules.d.ts) | CommonJS loader and TypeScript declaration for the JSON catalog; retained for Grafana toolkit and Node test compatibility. |
| [`src/panel-definitions.ts`](src/panel-definitions.ts) | Converts catalog rules into typed panel definitions, identifies catalog conflicts, defines summary/severity labels and axis labels, and contains fallback inference. |
| [`src/equipment-status.ts`](src/equipment-status.ts) | Reference equipment-status sensor codes and severity labels/colors. |
| [`src/pages/SiteBossPage.tsx`](src/pages/SiteBossPage.tsx) | Main page: selection, refresh and time-range state, query orchestration, dashboard composition, sensor charts, and state-timeline rendering. |
| [`src/pages/panel-information.ts`](src/pages/panel-information.ts) | Panel information text and data-source descriptions, including dynamic sensor details. |
| [`src/pages/state-timeline.ts`](src/pages/state-timeline.ts) | Converts alarm transitions into timeline segments and resolves hover position. |
| [`src/pages/GlobalOverview.tsx`](src/pages/GlobalOverview.tsx) | Globe panel, site details, alarm severity/details, attention cards, and All Sites table. |
| [`src/pages/global-sites.ts`](src/pages/global-sites.ts) | Pure helpers for alarm counts, equipment interpretation, site sorting, attention ranking, and fuel/power bars. |
| [`src/pages/SiteGlobe.tsx`](src/pages/SiteGlobe.tsx) | Three.js globe, site markers, selection, and reduced-motion behavior. |
| [`src/pages/DashboardPanelGrid.tsx`](src/pages/DashboardPanelGrid.tsx) | Editable panel grid, resizing, and saved browser layouts. |
| [`src/pages/dashboard-layout.ts`](src/pages/dashboard-layout.ts) | Panel ordering, category grouping, and default sizing rules. |
| [`src/pages/siteboss.css`](src/pages/siteboss.css), [`siteboss-selector.css`](src/pages/siteboss-selector.css), [`global-overview.css`](src/pages/global-overview.css), [`dashboard-panel-grid.css`](src/pages/dashboard-panel-grid.css) | Styles for charts/app, selector, global map/table, and editable grid respectively. |

### Configuration, reference material, and tests

| File or directory | Purpose |
| --- | --- |
| [`docker-compose.yaml`](docker-compose.yaml) | Local Grafana service, unsigned plugin setting, `dist/` mount, and persistent Grafana volume. |
| [`provisioning/dashboards/`](provisioning/dashboards/) | Grafana provisioning configuration and the separate Site Overview dashboard. |
| [`package.json`](package.json), [`package-lock.json`](package-lock.json), [`tsconfig.json`](tsconfig.json) | Dependencies, build/test commands, lockfile, and TypeScript compiler settings. |
| [`jest.config.js`](jest.config.js), [`.prettierrc.js`](.prettierrc.js) | Grafana toolkit test/build and formatting configuration. |
| [`src/REF-CONTENT/`](src/REF-CONTENT/) | Reference dashboard JSON, source sensor export, panel notes, and the readable sensor catalog workbook. These are reference materials, not the live SQL or panel rule source. The workbook has 273 actual codes; its cached summary says 274. |
| [`tests/`](tests/) | Focused tests for panel definitions, layout, overview, batching, and state timeline. |

### Common changes

1. **Add/change a sensor panel:** check the code and source unit in the reference catalog, update `sensorRules.json`, then validate `panel-definitions.ts` and the relevant tests. Update the separate workbook only when its reference content needs revision.
2. **Change query data:** modify the relevant builder in `query.ts`, update shared types and the consuming component if the result shape changes, and verify against the actual PostgreSQL schema.
3. **Change a chart or map:** edit its component and matching stylesheet; keep time-range and missing-data behavior intact.
4. **Change alarm rules:** inspect both the query filters in `query.ts` and counting/display helpers in `global-sites.ts` and `GlobalOverview.tsx`; distinguish total active alarms from critical-only counts.

## Validation and troubleshooting

```sh
npm run typecheck
npm run test:rules
npm run test:layout
npm run test:overview
node --experimental-strip-types --test tests/sensor-query-batches.test.mts tests/state-timeline.test.mts
npm run build
```

The build uses `@grafana/toolkit`, which is deprecated; the current project still depends on it for build/watch and its configuration. The Node test runner may print a module-type warning for this project. Selector data is loaded once when opened; sensor batches run up to six requests concurrently, and trends are cached for 30 seconds. Multi-site current readings, equipment, fuel events and trends are each requested separately and displayed independently as their queries finish; pending panels show a loading state. Manual refresh bypasses the trend cache. Query errors are shown in the app rather than replaced with sample values.

If installation fails, capture the complete error and run `npm config get registry`, `node -v`, and `npm -v`. Use only your organization's approved npm registry/proxy settings. If Grafana or the plugin fails to load, check the build output, `docker compose logs grafana`, datasource permissions, and the container's plugin mount. Keep `package-lock.json` for reproducible installs; do not delete it as a first troubleshooting step.
