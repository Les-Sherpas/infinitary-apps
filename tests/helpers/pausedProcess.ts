import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import koffi from "koffi";

/**
 * A real program paused whole by its system, as macOS paused the first mate
 * (docs/run.md, "When the system pauses it"), with nothing a signal's stop
 * leaves behind: its state still reads running and its processor time stands
 * still.
 */
export type Pauses = {
  /** A pause one wake lifts, on a system where `WAKE_LIFTS_A_PAUSE`. */
  once: () => void;
  /** A pause that stays through every wake, until `letGo` or until the program is killed. */
  held: () => void;
  /** False where the system lets no other program lift it, as macOS for Electron: only a kill ends that pause. */
  letGo: () => boolean;
};

const ROOT = resolve(import.meta.dirname, "../..");
const CGROUPS = "/sys/fs/cgroup";

/** What a program on a Mac runs to make one system call on itself, which macOS lets no other program make on Electron. */
const macCall = (call: string) => `(() => {
  const { createRequire } = process.getBuiltinModule("node:module");
  const koffi = createRequire(${JSON.stringify(join(ROOT, "package.json"))})("koffi");
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  ${call};
})()`;
/** One count, which a continue signal lifts. */
const MAC_ONCE = macCall(
  'system.func("int task_suspend(uint32_t task)")(koffi.decode(system.symbol("mach_task_self_"), "uint32"))',
);
/** The system's own pause of one program, which no continue signal lifts. */
const MAC_HELD = macCall('system.func("int pid_suspend(int pid)")(process.pid)');

/** Linux pauses no single program by itself, so the guard has no pause there to wake a server from. */
export const WAKE_LIFTS_A_PAUSE = process.platform !== "linux";

/** Linux freezes only a control group, and making one takes an administrator, as a hosted runner's account is. */
export function canPause(): boolean {
  if (process.platform !== "linux") return true;
  if (!existsSync(join(CGROUPS, "cgroup.controllers"))) return false;
  try {
    execFileSync("sudo", ["-n", "true"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** `inside` runs a script in the program itself, which is how it is paused on a Mac. */
export function pausesOf(pid: number, inside: (source: string) => unknown): Pauses {
  if (process.platform === "darwin")
    return {
      once: () => void inside(MAC_ONCE),
      held: () => void inside(MAC_HELD),
      letGo: () =>
        koffi.load("/usr/lib/libSystem.B.dylib").func("int pid_resume(int pid)")(pid) === 0,
    };
  return process.platform === "win32" ? windowsPauses(pid) : linuxPauses(pid);
}

/** Each resume lifts one count, so a held pause has more than any test's wakes. */
const HELD_COUNTS = 100;

/** Suspends a Windows program `counts` times over, so that many wakes bring it back and fewer do not. */
export function suspendOnWindows(pid: number, counts: number): void {
  changeCounts(pid, "NtSuspendProcess", counts);
}

function windowsPauses(pid: number): Pauses {
  return {
    once: () => suspendOnWindows(pid, 1),
    held: () => suspendOnWindows(pid, HELD_COUNTS),
    letGo: () => {
      changeCounts(pid, "NtResumeProcess", HELD_COUNTS);
      return true;
    },
  };
}

function changeCounts(pid: number, name: "NtSuspendProcess" | "NtResumeProcess", times: number) {
  const kernel32 = koffi.load("kernel32.dll");
  const ntdll = koffi.load("ntdll.dll");
  const open = kernel32.func(
    "void * __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)",
  );
  const close = kernel32.func("int32_t __stdcall CloseHandle(void *handle)");
  const call = ntdll.func(`int32_t __stdcall ${name}(void *process)`);
  // PROCESS_SUSPEND_RESUME
  const handle = open(0x0800, 0, pid);
  if (!handle) throw new Error(`Windows would not open ${pid}`);
  try {
    for (let i = 0; i < times; i++) call(handle);
  } finally {
    close(handle);
  }
}

/**
 * The program alone in a frozen group, for a server in which nothing runs. The
 * app's own service keeps the guard in the server's group, so no wake is meant
 * to lift this one.
 */
function linuxPauses(pid: number): Pauses {
  const group = join(CGROUPS, `infinitary-test-${randomUUID()}`);
  const write = (file: string, text: string) =>
    execFileSync("sudo", ["-n", "tee", join(group, file)], {
      input: text,
      stdio: ["pipe", "ignore", "inherit"],
    });
  execFileSync("sudo", ["-n", "mkdir", group], { stdio: "pipe" });
  write("cgroup.procs", String(pid));
  return {
    once: () => {
      throw new Error("no wake lifts a pause on Linux");
    },
    held: () => write("cgroup.freeze", "1"),
    letGo: () => {
      write("cgroup.freeze", "0");
      return true;
    },
  };
}
