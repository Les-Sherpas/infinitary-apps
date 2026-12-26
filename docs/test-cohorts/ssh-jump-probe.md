# The SSH jump-host probe

`src/core/devices/remoteLoginJump.test.ts` uses two loopback OpenSSH servers through `tests/helpers/remoteLoginHome.ts`.
The jump host accepts the key and the destination refuses it.
Each case has a 15 s budget.
