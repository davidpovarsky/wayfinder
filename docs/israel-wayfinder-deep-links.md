# Wayfinder Israel: agent and Telegram deep links

Use the HTTPS origin \`https://wayfinder-130-110-238-163.nip.io/\`.
Comma agents can send a regular clickable URL. Opening a native Telegram
\`web_app\` button requires Telegram connector support and a user tap; do not
claim Comma supports that when it exposes text links only.

## Journey plan (Israel local wall clock)

\`\`\`
?from=31.816586,35.202785&to=31.788564,35.224251&date=2026-11-08&time=09:30
\`\`\`

- \`from\` / \`to\`: \`latitude,longitude\`. Both are required to plan.
- \`date\`: \`YYYY-MM-DD\` valid calendar date.
- \`time\`: \`HH:mm\` 24-hour local time in **Asia/Jerusalem** (not UTC).
- Alternative shortcut: \`departAt=2026-11-08T09:30\` instead of both
  \`date\` and \`time\` (must NOT use with either of them).
- \`arriveBy=true\`: search to **arrive** by the specified local time;
  omit for departure search. Supported with either date/time form.
- \`fromName\` / \`toName\`: optional percent-encoded human-readable labels.
- Do not attach a timezone offset or \`Z\` to date/time or departAt; links
  with malformed/ambiguous schedule values are rejected.
- All old links with only \`from\`/\`to\` still work and plan as "leave now".
- An empty planner remains \`?plan=1\`.
- The app normalizes successful shared itineraries to \`date\` and \`time\`
  in its own share URL and drops a stale schedule for "leave now" trips.

## More screens

- Route (use _actual numeric MOT routeId_, not public line number):
  \`?route=33285\` -> bus line 31 (one specified direction)
- Stop: \`/map/stops/mot%3Astop%3A5997\`
- Map center: \`?lat=31.815188&lng=35.203022\`

## Requirements for agents

1. Resolve actual locations/route IDs using the transport skill first.
2. Encode query parameters as URL parameters. Do not invent a coordinate.
3. Supply the requested local calendar date and 24-hour wall clock; when
   the user did not specify timing, leave date/time/arriveBy out entirely.
4. If the user says "arrive by", append \`arriveBy=true\`.
5. Link opens the app UI, which asks the Ministry of Transport for real
   itineraries; never claim any itinerary was verified from a link alone.
6. If a user's browser cannot access MOT live data, a link will not
   manufacture bus routes or departure times.

Example (home -> Mir on Nov 8, 2026 at 09:30 Israel time):
\`https://wayfinder-130-110-238-163.nip.io/?from=31.816586%2C35.202785&to=31.788564%2C35.224251&date=2026-11-08&time=09%3A30\`

## Human-readable coordinate labels

When names are missing from a shared link, the private Israel adapter calls
the installed shared TransitIL/Comma address engine (the same engine used by
the existing authenticated address service). It does not duplicate the
provider logic or copy the API credential into Wayfinder.

The browser and native consumers can use
`/api/oba/reverse-geocode?lat=...&lng=...`. It returns the verified address
fields (street, house number when available, city, and display name) with
`source: "israel_mot_address"`. Coordinates are never changed. A house
number is shown only if returned by the provider. On missing or unavailable
address data, the existing verified stop catalog may supply an explicitly
approximate nearby-stop label within 150 m. Otherwise the UI displays
`מיקום במפה`. The result distinguishes matched, no_match, and unavailable.
The shared installation at /opt/transit-shared is an operational dependency
on the production host; missing code or a provider error is not a no-match.
Address lookups are bounded, cached by exact coordinates, and deduplicated.
Failed or late replies must not change navigation coordinates or overwrite
a newer user selection.

## Comma API parity (plan and compare)

Use the API's returned wayfinder_url verbatim. Its date/time are Israel-local.

- Repeat via=latitude,longitude in visit order (up to three intermediate points).
- max_results=1..5 limits the itinerary list.
- rank_by=arrival_time|duration|transfers|walking sorts alternatives.
- Multi-stop journeys are computed as connected segments with actual departure
  and arrival times. One feasible itinerary is returned, not a global optimum.
  A missing segment returns no complete itinerary, never a fabricated route.
- No authorization tokens or other credentials belong in a shared URL.

## Combined planned route comparison

Use `/compare?route=mot%3Aroute%3A33285&route=mot%3Aroute%3A10459`
with two to four distinct exact MOT route IDs returned by the transport
service. Do not substitute public line numbers for route IDs. The view
reuses the existing stops-for-route API and map provider, shows separate
colors and missing-shape warnings, and counts exact shared stop IDs only
when every route's stop list is verified. It is not a live vehicle map.
Single-route and journey links retain their existing behavior.
