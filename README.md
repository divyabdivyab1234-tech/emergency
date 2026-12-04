# emergency

## Staff account provisioning

Public registration creates witness accounts only. An authenticated administrator can
create staff accounts, including police dashboard users, with
`POST /api/admin/users` and a JSON body containing `name`, `email`, `password`, and
`role` (`hospital`, `ambulance`, `police`, or `admin`). The initial administrator
account must be provisioned through a trusted deployment/database setup; do not make
staff roles selectable during public registration.

Police alerts are application notifications only. They are not delivered to an
official police dispatch service unless a separately authorized integration is added.

The SOS progress screen captures GPS or accepts a manually entered address/coordinate
when location access is unavailable. It starts hospital and police-station discovery
independently, shows separate hospital/police dashboard delivery receipts, and keeps
hospital selection and ambulance tracking available. The status-only endpoint
`GET /api/emergencies/notification-status/:reportId` uses the generated high-entropy
report ID and does not return medical or witness information.

The `112` link is a user-initiated `tel:` link for official emergency services; the
application never calls it automatically. A dashboard receipt confirms only that an
authorized application dashboard received the internal alert, not that any real-world
station or dispatch service was contacted.