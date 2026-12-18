# HBA Capture Interface

## Implemented

- HBA Capture navigation entry, restricted by `capture.view`.
- Capture Inbox with search, type/project/property filters, newest/oldest sorting and record selection.
- Create/edit local Capture drafts, details and read-only spatial export preview.
- EPSG:4326 coordinate entry, coordinate validation and browser geolocation.
- Staged photo, video, audio and document metadata with 25 MB validation and removal.
- Browser MediaRecorder voice-note staging; no Gemini or live voice session is started.
- Development-only local persistence adapter and synthetic project fixtures.

Create/edit controls require `capture.manage`. Existing mapping and hospitality permissions are unchanged.

## Data flow

The interface uses `src/capture/captureService.ts` validation and an in-memory fixture store. The development adapter in `src/capture/captureIndexedDb.ts` stores records and media in IndexedDB. Older localStorage records are not automatically migrated. This is not a production database.

Do not place sensitive production information in local development storage. There is no Firestore or HBA API write, upload or synchronisation.

## GPS and verification

The browser reports ordinary GPS latitude, longitude, altitude and accuracy. Manual coordinate entry is supported. Phone GPS captures are forced to `UNVERIFIED`; the interface does not claim survey-grade or GCP verification.

## Projects and properties

Projects are independent fixtures and may have no property or one or more property associations. The interface can create records with no property or the active hospitality property.

## Media

Selected files and browser MediaRecorder audio are stored as local blobs in IndexedDB; they are not uploaded. Browser recovery has not been verified end to end. See [offline export limitations](./HBA_CAPTURE_OFFLINE_EXPORT.md) before relying on or exporting this data.

## Mapping export

Spatial details can be shown as a JSON preview. ZIP export includes GeoJSON, records and media, subject to the limitations in [offline export](./HBA_CAPTURE_OFFLINE_EXPORT.md). No automatic export or external mapping synchronisation occurs.

## Deferred

- Authenticated backend persistence
- Cloud media storage
- Automatic sync and conflict resolution
- 360 Mapping Studio and GRAHAM exchange
- Survey-grade calculations
- Full project management
