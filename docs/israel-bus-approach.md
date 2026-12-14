# Israeli bus approach route

## Bus route before the boarding stop

Where an Israeli journey leg contains an exact `mot:route:<id>` and verified
boarding `stopId`, the trip map may show a thin, light-blue **planned** route
segment from the route's first stop up to the selected boarding stop. The
normal ride segment remains the strong route-color line and walking remains
dashed. This added line does **not** show the actual live bus position or
predict its arrival. Live vehicles remain a separate, real-GPS-only feature.

The map refuses to draw the approach if the selected route identifier,
unique ordered stop, or route polyline cannot be reconciled, if a repeated
stop makes the geometry ambiguous, or if the route shape is too distant from
the boarding point. Network lookup happens after the primary itinerary
camera fit so a slow response cannot freeze or change the user's map zoom.
The contract test is `npm run test:israel-approach` (Node 24, five scenarios).
