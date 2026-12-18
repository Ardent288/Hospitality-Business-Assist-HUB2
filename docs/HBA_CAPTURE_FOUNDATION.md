# HBA Capture Foundation

## Implemented

This foundation adds provider-neutral TypeScript contracts and an isolated fixture store for HBA Capture. A subsequent development UI and IndexedDB adapter are described in [the interface documentation](./HBA_CAPTURE_INTERFACE.md); no Capture API routes, cloud media uploads or mapping synchronisation are implemented.

### Capture record

`src/capture/captureTypes.ts` defines:

- Stable `recordId`, `organisationId`, optional `projectId` and optional `propertyId`
- Extensible `recordType`
- Coordinates, accuracy, timestamp and collection provenance
- Media references, tags and related entities
- Verification and sync status
- `EPSG:4326` coordinate reference system
- Capture metadata and `schemaVersion`

Records may omit coordinates. A `PHONE_GPS` record must remain `UNVERIFIED`; there is no independent GPS verification workflow yet.

Supported types:

`GENERAL_NOTE`, `FIELD_OBSERVATION`, `POI`, `ASSET`, `PHOTO_LOCATION`, `SURVEY_OBSERVATION`, `GCP_CANDIDATE`, `ROUTE_NOTE`, and `PROJECT_DOCUMENT`.

No survey-grade calculation or survey-coordinate claim is made.

### Projects

`CaptureProject` is independent of hospitality properties. It may have multiple `propertyIds`, one property or no property.

### Service interface

`src/capture/captureService.ts` provides isolated:

- `createCaptureDraft`
- `validateCaptureRecord`
- `getCaptureRecord`
- `listCaptureRecords`
- `updateCaptureDraft`
- `prepareCaptureExport`

The fixture store is in-memory only. `prepareCaptureExport` produces ordinary EPSG:4326 exchange records and performs no external synchronisation.

### Media references

Media is represented by metadata rather than embedded binary data. The contract includes media ID, record ID, media type, filename, MIME type, size, checksum, storage reference, capture timestamp and optional GPS metadata.

## Mapping exchange

Future exchange with 360 Mapping Studio or GRAHAM may consume stable IDs, EPSG:4326 coordinates, provenance, accuracy and verification status. Coordinate conversion is never implicit. Ordinary coordinate exchange should use WGS84/EPSG:4326; source coordinates in another CRS must be converted only by a later explicit, tested process.

## Security boundaries

- Capture remains separate from guests, enquiries, tasks and PMS bookings.
- Capture uses an in-memory fixture service and a development-only IndexedDB adapter.
- Capture does not access Firestore; other application modules may do so.
- No production API route or live service configuration.
- No 360 Mapping Studio or GRAHAM connection.
- Existing hospitality, authentication, Knowledge, reporting and mapping features remain unchanged.

## Deferred

- Production-ready Capture UI and storage
- Cloud media upload/storage
- Live Capture API and persistence
- Mapping Studio/GRAHAM synchronisation
- Project-management workflow
- Survey-grade calculations or coordinate certification
