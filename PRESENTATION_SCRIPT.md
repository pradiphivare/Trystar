# SiteBoss Dynamic Dashboard: presentation script

Use this as speaker notes for a demonstration. Values and available sensors depend on the selected datasource, sites and time range. Do not promise that every panel will contain data.

## 1. Introduction and data flow

**Say:** "SiteBoss is a Grafana app for monitoring site health, alarms, fuel, power and sensor readings. We can start with all sites or a group, then investigate an individual site."

**Show:** Open the app and point to the site selector, time picker and refresh controls.

**Say:** "The app sends read-only SQL queries through Grafana's configured PostgreSQL datasource. It reads site and group information, sensor names and values, and alarm records. Grafana returns the results to the app, which applies the panel rules and renders the dashboard."

**Q: Does the app generate Grafana dashboard JSON?**  
**A:** No. It renders React panels inside a Grafana app page. The provisioned Site Overview dashboard is separate.

**Q: What changes when we select a group?**  
**A:** The global panels use the sites in that group and its child site groups. Selecting one site opens the single-site view.

**Q: Does the time picker affect everything?**  
**A:** No. Trends, sensor readings and the state timeline use the selected range. Health, active alarms and latest equipment states are current/latest data. Fuel site bars use the last 20 minutes; power site bars use the selected range.

## 2. Global view: site health

**Show:** Select **All Sites** and point to the six summary cards.

| Panel | Presenter explanation |
| --- | --- |
| **Sites in selection** | Count of non-deleted sites in the current selection. |
| **Online** | Latest sensor reading is within 30 minutes and there is no active connectivity alarm. |
| **Offline** | The site has an active connectivity alarm for sensor code 99 with severity above 1. This takes precedence over the reading age. |
| **Stale data** | The latest reading is older than 30 minutes and the site has no active connectivity alarm. |
| **No readings** | No sensor reading was found for the site, and it has no active connectivity alarm. |
| **Active alarms** | Count of current alarms above informational severity across the selected sites. This is a count of alarms, not sites. |

**Q: Can an offline site have a recent reading?**  
**A:** Yes. An active connectivity alarm takes precedence in the health classification.

**Q: Does the historical time picker change these health counts?**  
**A:** No. They use the latest sensor timestamp and current alarm state.

## 3. Globe, attention and alarm details

**Show:** Hover a site marker, click it, and then open its site dashboard.

**Say:** "The globe uses the coordinates stored for each site. Hover shows the site identity, latitude and longitude, city if present, status, last reading, active alarm count and available fuel and power details. Click a marker to focus the site and load detailed alarms. Drag to rotate the globe."

**Say:** "Green means online, red indicates offline and yellow indicates stale. Sites without usable coordinates remain in the selector and table, even though they cannot be plotted. The blue halo is decorative."

**Show:** Point to **Sites that need attention** and the site details and alarm severity panels.

**Say:** "The attention list prioritizes offline, stale and missing sites, then sites with active alarms. The site details card shows the latest equipment information. Alarm details show current alarm states and severity counts."

**Q: Why can the globe tooltip show an alarm count while the details panel is still loading?**  
**A:** The count comes from site health data. Detailed alarms are loaded separately after a site is focused.

**Q: Why is city missing?**  
**A:** It is shown only when the datasource has a populated city for that site; the app does not infer a city from coordinates.

## 4. Global view: six metric cards

**Show:** Point to each card. Use the information icon for source and limitations.

| Panel | What to say about the displayed value |
| --- | --- |
| **Reported fuel total** | Sum of latest qualifying litre readings from the last 20 minutes. A site must have exactly one qualifying litre fuel sensor. Gallon, missing-unit and duplicate qualifying sensors are excluded. This is a partial reported total, not necessarily all fuel. |
| **Average reported fuel per site** | The same qualifying litre readings are averaged across the reporting sites, not across every selected site. |
| **Sites running on generator** | Counts sites with one explicit recognized running generator state. Sites with unknown or ambiguous states are not counted as running; generator frequency alone is not used as proof. |
| **Total power draw** | Adds the latest valid power bucket for sites with exactly one reporting power sensor in the selected range. Watts are converted to kW. Sites with multiple reporting sensors are excluded to avoid double counting. |
| **Average power factor** | Average of valid latest dimensionless power-factor readings from the last three hours, using one qualifying sensor per site. Values outside 0–1 are excluded. |
| **Sites reporting power** | Number of distinct sites represented by valid power sensor bars in the selected range, including sites whose multiple sensors are excluded from the total. |

**Q: Why can the fuel total be much smaller than the sum of the fuel bars?**  
**A:** The card only includes unambiguous litre sensors; the bars can show individual gallon and litre readings without converting them.

**Q: Does the power total represent one simultaneous instant?**  
**A:** Not necessarily. It sums each eligible site's latest bucket, and those buckets can have different timestamps.

**Q: Why is a card blank or marked with a dash?**  
**A:** There may be no qualifying reading or recognized state. A dash is not the same as zero.

## 5. Global view: time-series panels

**Show:** Point to the charts and hover over a line. Drag across a chart to choose a narrower time range.

**Say:** "Each point is an average over a time bucket, not necessarily an individual sample. Hover shows an actual nearest bucket and series value. The chart's min, max and mean summarize its displayed points, not necessarily all raw samples. The bucket interval changes with the selected range."

| Panel | What it shows and how it is selected |
| --- | --- |
| **Total power draw trend** | Sum of per-site power bucket averages, in kW. A site with multiple power sensors reporting within the selected range is excluded from the total. |
| **Phase voltage comparison** | Per-site, per-sensor phase voltage bucket averages; enabled live sensor names and compatible voltage units must match. |
| **Power factor comparison** | Per-site, per-sensor bucket averages of valid dimensionless readings between 0 and 1. |
| **Phase current comparison** | Per-site, per-sensor phase current bucket averages, using matching names and compatible current units. |
| **Frequency comparison** | Per-site, per-sensor frequency bucket averages, using matching names and Hz units. Frequency does not itself prove a generator is running. |
| **Total fuel level trend** | Sum of per-site fuel bucket averages for sites with exactly one qualifying litre sensor. Other units and duplicate qualifying sensors are excluded. |
| **Generator runtime** | Per-sensor runtime bucket averages for matching names and hour units. This is not a calculated utilization or a sum of all generator runtime. |
| **Battery voltage** | Per-sensor battery voltage bucket averages for matching names and compatible voltage units. |
| **Temperature comparison** | Optional Celsius and Fahrenheit charts are separate and appear when matching readings exist in the range. |

**Q: Why does a comparison show no readings?**  
**A:** The selected range may contain no data, or the enabled sensor names or units may not match the query's rules. Check the information icon and datasource metadata.

**Q: Does hovering the total trend identify one site?**  
**A:** No. That line is an aggregate. Use a comparison or site bar for site-specific data.

## 6. Global view: site bars and table

**Show:** Hover and scroll the **Power draw by site** and **Fuel level by site** charts.

**Say:** "Power bars show the latest valid bucket for each qualifying site and sensor in the selected range. Multiple sensors at one site appear separately; the site is excluded from the power total. The exact name `Total Power KW` implies kW when its unit is missing; otherwise missing or incompatible units are not guessed."

**Say:** "Fuel bars show the latest qualifying sensor readings from the last 20 minutes, with their reported units. Litres and gallons are not directly comparable. Open **Data availability** to see omissions or multiple-sensor notes."

**Show:** Sort the **All sites** table and select a row.

**Say:** "The table shows site, health, fuel, power source, power draw, last reading and critical active alarms. Fuel and power use the last 20 minutes, while power source is based on the latest recognized alarm state. Clicking a row focuses the site on the globe. Click a column heading to change its sort direction."

**Q: Why can a power bar differ from the table?**  
**A:** The bar uses the selected time range and a bucket average; the table uses the latest reading from the last 20 minutes. Their timestamps and values can differ.

**Q: Why does the table show fewer alarms than the summary card?**  
**A:** The table column counts **critical** active alarms only; the summary counts all active alarms above informational severity.

**Q: How are fuel and power sorted?**  
**A:** Within reported units, by the lowest verified reading per site. Missing, mixed-unit and unverified readings sort last.

## 7. Single-site view

**Show:** Open one site from the globe or selector.

**Say:** "The site map shows the location, latest equipment details and active alarms. The comparison row shows phase voltage, phase current, frequency, generator runtime and battery voltage for the selected site. Optional temperature comparisons can appear when matching readings are available."

**Say:** "Below the comparisons, the app discovers sensor codes for this site and matches them to its sensor catalog. It then renders the appropriate individual panels. The actual panel names and number of panels depend on the site's sensors and metadata."

| Dynamic panel type | What to say |
| --- | --- |
| **Equipment status** | Latest active or cleared alarm state and severity. It is not a historical value from the time picker. No alarm history is displayed as Normal; check the metadata and history before treating that as proof of health. |
| **Stat / status** | Latest eligible value or mapped state in the selected range, subject to the sensor rule. |
| **Gauge** | Latest eligible value and configured range/thresholds. An out-of-range value is shown explicitly instead of being forced onto the gauge. |
| **Time series** | Latest value plus bucket-averaged readings in the selected range where the rule enables a trend. Units and thresholds follow verified sensor metadata and rules. |
| **Sensor timeline** | A sensor-specific visualization of its available trend values or mapped states according to its rule. Do not automatically interpret bucket averages as recorded alarm events. |
| **Sensor state timeline** | Separate recorded alarm and clear transitions from `Alarms` and `ClearedAlarms` in the selected range. Time before the first event is unknown; only eligible sensors with transitions appear. |

**Q: Why don't two sites have the same individual panels?**  
**A:** Sensor discovery, enabled metadata and catalog matches differ by site. Only catalogued codes become individual sensor panels; comparisons can also use compatible live names and units.

**Q: What does a metadata warning mean?**  
**A:** The live name or unit may conflict with another record or the catalog. Depending on the case, the app flags the issue, withholds interpretation, or shows an unscaled live reading rather than applying an unsafe catalog mapping.

## 8. Interaction, refresh and layout

**Show:** Hover a chart and the information icon. Expand a panel, then demonstrate **Edit layout** without saving unwanted changes.

**Say:** "Hover reveals the actual bucket or reading, timestamp, series or site and unit. The info icon explains a panel's purpose, source and limitations. Expand makes a panel larger. Layout editing lets us move and resize panels; saved layouts are stored in the browser for the datasource and selection. Reset restores defaults."

**Q: Why do panels load at different times?**  
**A:** Current readings and historical trend queries run independently. Trend results are cached for 30 seconds; manual refresh bypasses that cache. Query errors are displayed rather than replaced with sample values.

**Q: Why did the default layout not appear after an update?**  
**A:** A saved custom layout is preserved. Use **Edit layout → Reset layout** if the default arrangement is desired.

## 9. Troubleshooting questions

**Q: Why are some sites missing from the globe?**  
**A:** Check for valid latitude and longitude. The globe displays at most 1,000 located sites, but other sites remain available in the selector and table.

**Q: Why is power source Unknown?**  
**A:** Grid, generator or battery is shown only when an explicit recognized source state exists. Missing, unrecognized or conflicting states are not inferred.

**Q: Can we display energy, fuel consumption, refill/loss, efficiency, rectifier load or DC bus voltage?**  
**A:** Not as verified global calculations in the current app. Their source fields, units, scaling and counter or event semantics must be confirmed first. A rectifier contact is not automatically a rectifier-load measurement; a fuel change is not automatically a refill or loss.

**Q: What should we check when data is missing?**  
**A:** Confirm the datasource and permissions, selected scope and time range, enabled sensor name and unit, reading timestamps, metadata conflicts and any displayed query error. Use the panel information icon to check its eligibility rules.

**Q: Does a successful build prove every panel has been tested?**  
**A:** No. Use the focused test commands in the README and verify representative data and interactions in Grafana. The tagged `coverage/junit.xml` currently records zero Jest tests; it is not evidence that panel behavior passed.

## 10. Close and developer handoff

**Say:** "The global view helps us prioritize sites; the site view helps us investigate the sensors and recorded events. Always check the source, time window and units before comparing or aggregating values."

| Change needed | Start here |
| --- | --- |
| SQL, time windows, sensor matching, datasource requests | [`src/query.ts`](src/query.ts) |
| Shared site, sensor and result types | [`src/types.ts`](src/types.ts) |
| Sensor-code catalog, thresholds and visualizations | [`src/config/sensorRules.json`](src/config/sensorRules.json), [`src/panel-definitions.ts`](src/panel-definitions.ts) |
| Page composition, comparisons, charts and query orchestration | [`src/pages/SiteBossPage.tsx`](src/pages/SiteBossPage.tsx) |
| Site table, attention and equipment interpretation | [`src/pages/GlobalOverview.tsx`](src/pages/GlobalOverview.tsx), [`src/pages/global-sites.ts`](src/pages/global-sites.ts) |
| Globe and hover | [`src/pages/SiteGlobe.tsx`](src/pages/SiteGlobe.tsx) |
| Panel descriptions and information icons | [`src/pages/panel-information.ts`](src/pages/panel-information.ts), [`src/pages/DashboardPanelGrid.tsx`](src/pages/DashboardPanelGrid.tsx) |
| Order, resizing and layout | [`src/pages/dashboard-layout.ts`](src/pages/dashboard-layout.ts), [`src/pages/dashboard-panel-grid.css`](src/pages/dashboard-panel-grid.css) |
| Recorded alarm timeline | [`src/pages/state-timeline.ts`](src/pages/state-timeline.ts) |

For setup, data assumptions and validation commands, see the [README](README.md).
