import sys
o, b = sys.argv[1:]
R = {
    "old-behavior": ("reviewReads.ts", "if (!review || keepsFirstAssignment(review)) return false;", "return false;"),
    "no-lane-hold": ("crewFacts.ts", 'if (this.core.reviewAwaitsBuilder(record)) return { kind: "out-of-reach" };', ""),
    "no-wait-when-lost": ("reviewReads.ts", "if (lostComputer(caught) && this.awaitsBuilder(review))", "if (false)"),
    "no-turn-hold": ("reviewReads.ts", "throw new BuilderNotTakenUp(builder.id, { cause: caught });", "throw new Error(builder.id, { cause: caught });"),
    "no-review-sweep": ("crewSessionPlacement.ts", 'if (review?.status === "active")', "if (false)"),
}
f, a, c = R[b]
p = f"{o}/{f}"
s = open(p).read()
if s.count(a) != 1:
    sys.exit(1)
open(p, "w").write(s.replace(a, c))
