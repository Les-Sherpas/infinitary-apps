Adds the request `inf:integrations:group-rule`, which sets every action of one effect on one connection that its place does not mark destructive, and answers with the integrations view.
Adds the optional field `groupRules` to each integration in the integrations view, naming the effects whose standing group rule is Always allowed.
Adds the optional field `destructive` to an action in the integrations view, set when its place marks it destructive.
A view of an older home gets no `groupRules`, so it draws each action on its own line as before and sends no group press.
An older view ignores both fields and never sends the new request.
