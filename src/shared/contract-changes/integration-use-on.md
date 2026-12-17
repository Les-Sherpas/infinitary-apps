Adds the optional fields `takesUseOn`, `useOn`, `useOnUnread` and `several` to a row of the integrations view: the row takes Use on, the project ids whose work may reach it (absent means All projects), that the app could not read its Use on and serves no work on it, and that another row reaches the same service.
Adds the optional `useOn` field to `inf:integrations:configure`'s patch, the project ids to keep, or null for All projects.
A newer home omits the four row fields for views that do not list this change, so such a view offers no Use on and its rows read as before.
A newer view with an older home gets no `takesUseOn`, so it offers no Use on and never sends the patch field.
