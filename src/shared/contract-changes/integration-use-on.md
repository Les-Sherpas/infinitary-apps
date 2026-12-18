Adds the optional fields `takesUseOn`, `useOn`, `useOnUnread` and `several` to a row of the integrations view: the row takes Use on, the project ids whose work may reach it (absent means All projects), that the app could not read its Use on and serves no work on it, and that another row reaches the same service.
Adds the optional `useOn` field to `inf:integrations:configure`'s patch, the project ids to keep, or null for All projects.
A newer home omits the four row fields for views that do not list this change, so such a view offers no Use on and its rows read as before.
A newer view with an older home gets no `takesUseOn`, so it offers no Use on and never sends the patch field.
Adds the optional `stoppedBy` field to an automation rule (`inf:automation:list`, `inf:automation:save`, `inf:automation:state`, `inf:automation:apply`): `connection` for a rule whose connection was removed or replaced, which a save with `reconnect` picks again, and `use-on` for a rule its connection's Use on keeps out, which only a new project for the rule or a change to the connection's Use on clears.
A newer home omits `stoppedBy` for views that do not list this change, which read every stop as before.
A newer view with an older home gets no `stoppedBy` and reads every stop as a lost connection, as that home has no other.
The iPhone and Android apps list this change in their hello, since their Settings pages read the row fields and `stoppedBy` from the same views.
