# The hours a computer takes work the app places

A device in the home's list, and the home's own names (`inf:devices:own-name`), may carry `workHours`: the weekday windows and time zone in which that computer takes work the app places on its own (`src/shared/workHours.ts`; docs/devices.md, "Work hours").
A view whose hello does not list this change is sent both without `workHours`, since it reads them strictly, and its rows show no hours.
The request `inf:devices:set-hours` sets or clears a computer's hours, or the home's own as `"this"`; a home without the change has no such request.
A computer that runs work hears nothing new: the home alone reads the hours when it places work and when they end.
