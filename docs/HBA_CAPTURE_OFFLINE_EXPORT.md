# HBA Capture Offline and Export

## Storage

Capture records and projects use IndexedDB object stores in `hba-capture-offline-v1`. Original media is stored as `Blob` objects in a separate media object store. Browser localStorage is not used for Capture binary data.

The adapter is intended to retain records and media across refresh and browser restart, but that behavior has not been verified in a browser. There is no cloud synchronisation. Synchronisation status is never set to `SYNCED` by this interface.

## Recovery

On load, the interface restores records, projects and media, then reconciles each media reference against IndexedDB. Missing media is marked `MISSING`. Browser recovery and removal have not been verified end to end.

## GPS

Latitude and longitude, altitude, horizontal accuracy, capture timestamp and source method are preserved. Ordinary coordinates use EPSG:4326. Phone GPS records remain `UNVERIFIED` and are not treated as survey-grade GCP coordinates.

## Export

The export preview checks record IDs, schema versions, coordinate ranges and media presence/size. It reports record, spatial-record, media and missing-media counts. It does not verify media checksums or ownership.

Packages are ZIP files containing:

- `manifest.json`
- `records.geojson`
- `records.json`
- `media/<record-id>/<media-id>-<safe-filename>`

GeoJSON uses a `FeatureCollection` of point features in longitude, latitude coordinate order. Non-spatial records remain in `records.json`.

## Limits

- Browser storage availability and quota vary by device.
- IndexedDB storage may be cleared by browser privacy controls or site-data deletion.
- Media is held locally until a ZIP export is downloaded.
- This is a development prototype, not yet reliable for real field collection. Save failures, concurrent updates, cancelling media removal, and browser restart/offline recovery need further work and tests.
- Package generation can include unreferenced media associated with selected record IDs. Review and fix this before exporting sensitive media.
- GPS and mobile interactions have not been browser-tested.
- 360 Mapping Studio and GRAHAM are not connected.
- No automatic export, upload or cloud sync is performed.
