import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import koffi from "koffi";

/**
 * A real program paused whole by its system, as macOS paused the first mate
 * (docs/run.md, "When the system pauses it"), with nothing a signal's stop
 * leaves behind: its state still reads running and its processor time stands
 * still. `once` is a pause one wake lifts; `held` stays through every wake
 * until `letGo`, or until the program is killed.
 */
export type Pauses = {
  /** Null where only the program can pause itself so: it runs `MAC_PAUSES_ITSELF`. */
  once: (() => void) | null;
  held: () => void;
  letGo: () => void;
};

const ROOT = resolve(import.meta.dirname, "../..");
const CGROUPS = "/sys/fs/cgroup";

/**
 * What a program on a Mac runs to pause itself as the system does, one count
 * a continue signal lifts. macOS gives no other program its task port.
 */
export const MAC_PAUSES_ITSELF = `(() => {
  const { createRequire } = process.getBuiltinModule("node:module");
  const koffi = createRequire(${JSON.stringify(join(ROOT, "package.json"))})("koffi");
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const self = koffi.decode(system.symbol("mach_task_self_"), "uint32");
  system.func("int task_suspend(uint32_t task)")(self);
})()`;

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

export function pausesOf(pid: number): Pauses {
  if (process.platform === "darwin") return macPauses(pid);
  return process.platform === "win32" ? windowsPauses(pid) : linuxPauses(pid);
}

function macPauses(pid: number): Pauses {
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const call = (name: string) => {
    if (system.func(`int ${name}(int pid)`)(pid) !== 0) throw new Error(`${name} refused ${pid}`);
  };
  return { once: null, held: () => call("pid_suspend"), letGo: () => call("pid_resume") };
}

/** Each resume lifts one count, so a held pause has more than any test's wakes. */
const HELD_COUNTS = 100;

function windowsPauses(pid: number): Pauses {
  const kernel32 = koffi.load("kernel32.dll");
  const ntdll = koffi.load("ntdll.dll");
  const open = kernel32.func(
    "void * __stdcall OpenProcess(uint32_t access, int32_t inherit, uint32_t pid)",
  );
  const close = kernel32.func("int32_t __stdcall CloseHandle(void *handle)");
  const each = (name: "NtSuspendProcess" | "NtResumeProcess", times: number) => {
    const call = ntdll.func(`int32_t __stdcall ${name}(void *process)`);
    // PROCESS_SUSPEND_RESUME
    const handle = open(0x0800, 0, pid);
    if (!handle) throw new Error(`Windows would not open ${pid}`);
    try {
      for (let i = 0; i < times; i++) call(handle);
    } finally {
      close(handle);
    }
  };
  return {
    once: () => each("NtSuspendProcess", 1),
    held: () => each("NtSuspendProcess", HELD_COUNTS),
    letGo: () => each("NtResumeProcess", HELD_COUNTS),
  };
}

/**
 * The program alone in a group this account may thaw, as systemd gives a
 * user's own service, inside one it may not.
 */
function linuxPauses(pid: number): Pauses {
  const outer = join(CGROUPS, `infinitary-test-${randomUUID()}`);
  const own = join(outer, "server");
  const sudo = (...args: string[]) => execFileSync("sudo", ["-n", ...args], { stdio: "pipe" });
  const write = (file: string, text: string) =>
    execFileSync("sudo", ["-n", "tee", file], {
      input: text,
      stdio: ["pipe", "ignore", "inherit"],
    });
  sudo("mkdir", "-p", own);
  sudo("chown", String(process.getuid?.()), join(own, "cgroup.freeze"));
  write(join(own, "cgroup.procs"), String(pid));
  return {
    once: () => writeFileSync(join(own, "cgroup.freeze"), "1"),
    held: () => write(join(outer, "cgroup.freeze"), "1"),
    letGo: () => write(join(outer, "cgroup.freeze"), "0"),
  };
}
